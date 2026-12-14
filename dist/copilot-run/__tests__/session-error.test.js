import { rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CopilotRunManager } from '../job.js';
import { describeSessionError, quotaResetDate, sessionErrorEndsTurn, sessionErrorKind, sessionErrorOf } from '../session-error.js';
import { fakeDeps, newCalls, QUOTA_SNAPSHOTS, scratchRepo } from './fake-sdk.js';
describe('session error classification (SDK v2 session.error data)', () => {
    it('quota: errorType quota, HTTP 402 or errorCode quota_exceeded', () => {
        expect(sessionErrorKind('quota')).toBe('quota');
        expect(sessionErrorKind('query', 402)).toBe('quota');
        expect(sessionErrorKind('query', undefined, 'quota_exceeded')).toBe('quota');
    });
    it('rate limit (429, rate_limit, rate_limited), auth (401, 403, authentication, authorization), else other', () => {
        expect(sessionErrorKind('rate_limit')).toBe('rate-limit');
        expect(sessionErrorKind('query', 429)).toBe('rate-limit');
        expect(sessionErrorKind('query', undefined, 'rate_limited')).toBe('rate-limit');
        expect(sessionErrorKind('authentication')).toBe('auth');
        expect(sessionErrorKind('authorization')).toBe('auth');
        expect(sessionErrorKind('query', 401)).toBe('auth');
        expect(sessionErrorKind('query', 403)).toBe('auth');
        expect(sessionErrorKind('context_limit')).toBe('other');
        expect(sessionErrorKind('query', 500, 'server_error')).toBe('other');
    });
    it('reads the event data, drops the trailing request id and keeps the reset date only for quota', () => {
        const quota = sessionErrorOf({ errorType: 'quota', message: 'You have exceeded your monthly quota (Request ID: AB:12:CD)', statusCode: 402, errorCode: 'quota_exceeded' }, '2026-12-01T00:00:00.000Z');
        expect(quota).toEqual({ kind: 'quota', errorType: 'quota', message: 'You have exceeded your monthly quota', statusCode: 402, errorCode: 'quota_exceeded', resetDate: '2026-12-01T00:00:00.000Z' });
        expect(describeSessionError(quota)).toBe('Copilot quota exhausted (HTTP 402 quota_exceeded): You have exceeded your monthly quota');
        const limited = sessionErrorOf({ errorType: 'rate_limit', message: 'Slow down', statusCode: 429 }, '2026-12-01T00:00:00.000Z');
        expect(limited).toEqual({ kind: 'rate-limit', errorType: 'rate_limit', message: 'Slow down', statusCode: 429 });
        expect(describeSessionError(limited)).toBe('Copilot rate limit (HTTP 429): Slow down');
        expect(sessionErrorOf({})).toEqual({ kind: 'other', errorType: 'unknown', message: 'session.error unknown' });
        expect(describeSessionError(sessionErrorOf({ errorType: 'context_limit', message: 'too long' }))).toBe('Copilot session error (context_limit): too long');
    });
    it('ai_credit_soft_cap_exhausted (errorType session_limits) is the session\'s own credit cap, not the account quota', () => {
        const e = sessionErrorOf({ errorType: 'session_limits', message: 'AI credit limit reached', errorCode: 'ai_credit_soft_cap_exhausted' }, '2026-12-01T00:00:00.000Z');
        expect(e).toEqual({ kind: 'credit-cap', errorType: 'session_limits', message: 'AI credit limit reached', errorCode: 'ai_credit_soft_cap_exhausted' });
        expect(describeSessionError(e)).toBe('Copilot session AI-credit limit reached (the session\'s --max-ai-credits cap, not the account quota) (ai_credit_soft_cap_exhausted): AI credit limit reached');
        expect(sessionErrorEndsTurn({}, e)).toBe(true);
    });
    it('strips control characters from the message and keeps errorType and errorCode only as short tokens', () => {
        const e = sessionErrorOf({ errorType: 'Quota\u001b[31m', message: 'bad\u001b[2J\u0000thing\r\nhere', errorCode: 'code with spaces' });
        expect(e).toEqual({ kind: 'other', errorType: 'unknown', message: 'bad [2J thing here' });
        expect(sessionErrorOf({ errorType: 'x'.repeat(41), message: 'm' }).errorType).toBe('unknown');
        expect(sessionErrorOf({ errorType: 'context_limit', message: '\u0007' }).message).toBe('session.error context_limit');
    });
    it('a failed model call ends the turn (turnId, status or a known kind); a timeline error does not', () => {
        const log = { errorType: 'mcp', message: 'MCP server failed' };
        expect(sessionErrorEndsTurn(log, sessionErrorOf(log))).toBe(false);
        const turn = { errorType: 'query', message: 'boom', turnId: '3' };
        expect(sessionErrorEndsTurn(turn, sessionErrorOf(turn))).toBe(true);
        const status = { errorType: 'query', message: 'server error', statusCode: 500 };
        expect(sessionErrorEndsTurn(status, sessionErrorOf(status))).toBe(true);
        const quota = { errorType: 'quota', message: 'q' };
        expect(sessionErrorEndsTurn(quota, sessionErrorOf(quota))).toBe(true);
    });
    it('the reset date: premium_interactions first, else an exhausted snapshot; only a parseable date', () => {
        expect(quotaResetDate({ quotaSnapshots: QUOTA_SNAPSHOTS })).toBe('2026-12-01T00:00:00.000Z');
        expect(quotaResetDate({ quotaSnapshots: { other: { remainingPercentage: 0, resetDate: '2027-01-01T00:00:00Z' }, chat: { remainingPercentage: 100, resetDate: '2026-12-15T00:00:00Z' } } })).toBe('2027-01-01T00:00:00.000Z');
        expect(quotaResetDate({ quotaSnapshots: { premium_interactions: { resetDate: 'soon' } } })).toBeUndefined();
        expect(quotaResetDate({ quotaSnapshots: [] })).toBeUndefined();
        expect(quotaResetDate({})).toBeUndefined();
    });
});
describe('copilot_run: a session that ended on session.error', () => {
    let root;
    let repo;
    let calls;
    const manager = (behavior) => new CopilotRunManager(fakeDeps(root, behavior, calls, { OMG_COPILOT_RUN_ALLOW: '1' }));
    beforeEach(() => {
        calls = newCalls();
        ({ root, repo } = scratchRepo('omg-copilot-run-session-error-'));
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));
    it('a quota error with no model call after it fails the job and carries the classified error with its reset date', async () => {
        const m = manager('quota');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('failed');
        expect(done.error).toBe('Copilot quota exhausted (HTTP 402 quota_exceeded): You have exceeded your monthly quota');
        expect(done.sessionError).toEqual({ kind: 'quota', errorType: 'quota', message: 'You have exceeded your monthly quota', statusCode: 402, errorCode: 'quota_exceeded', resetDate: '2026-12-01T00:00:00.000Z' });
        expect(done.finalText).toBeNull();
    });
    it('a session.error followed by a successful model call is a normal completion', async () => {
        const m = manager('error-recovered');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('completed');
        expect(done.sessionError).toBeUndefined();
        expect(done.finalText).toBe('Done.');
    });
    it('a session.error whose call the runtime retries successfully in the same turn (no new turn) is a normal completion', async () => {
        const m = manager('error-retried');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('completed');
        expect(done.sessionError).toBeUndefined();
        expect(done.finalText).toBe('Done.');
    });
    it('a timeline session.error (no turnId, no status) after the last model call stays completed', async () => {
        const m = manager('log-error');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('completed');
        expect(done.sessionError).toBeUndefined();
        expect(done.finalText).toBe('Done.');
    });
    it('a sub-agent\'s successful call after the root agent\'s quota failure does not clear it: failed', async () => {
        const m = manager('subagent-after-quota');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('failed');
        expect(done.sessionError).toMatchObject({ kind: 'quota', statusCode: 402 });
    });
    it('a session.error during teardown, after the job was decided completed, is not attached', async () => {
        const m = manager('teardown-error');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('completed');
        expect(done.sessionError).toBeUndefined();
        expect(done.error).toBeNull();
    });
    it('a job that failed on the quota keeps its clean error text when a late session.error arrives during teardown', async () => {
        const m = manager('quota-teardown-error');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('failed');
        expect(done.error).toBe('Copilot quota exhausted (HTTP 402 quota_exceeded): You have exceeded your monthly quota');
        expect(done.sessionError).toMatchObject({ kind: 'quota', message: 'You have exceeded your monthly quota' });
    });
    it('a session without an error has no sessionError', async () => {
        const m = manager('idle');
        const done = await m.wait(m.start({ prompt: 'x', cwd: repo }).jobId, 10_000);
        expect(done.status).toBe('completed');
        expect(done.sessionError).toBeUndefined();
    });
});
//# sourceMappingURL=session-error.test.js.map