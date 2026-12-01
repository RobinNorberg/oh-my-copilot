/**
 * A lane whose Copilot session failed on the exhausted quota (HTTP 402)
 * parks the run at quota-exceeded at once: no fresh retry, no retry budget
 * used, and the rerun after the reset runs the same step with a new lane.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readShipState } from '../../../ship/state.js';
import { EXIT_AWAITING_HUMAN } from '../engine.js';
import { QUOTA_EXCEEDED_GATE, readFactoryState } from '../state.js';
import { renderFactoryRunState } from '../../../cli/commands/factory.js';
import { commitFile, ISSUE, PR, quotaLane, QUOTA_RESET, review } from './fake-lanes.js';
import { h, run, useEngineHarness } from './engine-harness.js';
useEngineHarness();
const ids = (started) => started.map((s) => s.laneId.replace(`issue-${ISSUE}-`, ''));
const QUOTA_ERROR = { kind: 'quota', errorType: 'quota', message: 'You have exceeded your monthly quota', statusCode: 402, errorCode: 'quota_exceeded' };
const finding = { severity: 'major', file: 'src/greet.ts', line: 1, summary: 'greet must return hi' };
/** A lane whose session ended on a rate limit (HTTP 429): an ordinary failure with the message. */
const rateLimited = () => ({
    state: 'failed',
    credits: 0,
    error: 'Copilot rate limit (HTTP 429 rate_limited): Too many requests',
    sessionError: { kind: 'rate-limit', errorType: 'rate_limit', message: 'Too many requests', statusCode: 429, errorCode: 'rate_limited' },
});
describe('factory run: a lane that failed on the Copilot quota', () => {
    it('implement: parks quota-exceeded with no retry, names the reset and the rerun; the rerun redoes implement', async () => {
        const first = run([quotaLane]);
        const out = await first.done;
        expect(out.exitCode, out.message).toBe(EXIT_AWAITING_HUMAN);
        expect(out.gate?.name).toBe(QUOTA_EXCEEDED_GATE);
        expect(ids(first.lanes.started)).toEqual(['implement-1']);
        const s = readFactoryState(h.root, ISSUE);
        expect(s.phase).toBe('implement');
        expect(s.retries).toEqual({});
        expect(s.gate?.reason).toContain('the Copilot quota is exhausted (Copilot quota exhausted (HTTP 402 quota_exceeded): You have exceeded your monthly quota)');
        expect(s.gate?.reason).toContain(`The quota resets at ${QUOTA_RESET}.`);
        expect(s.gate?.reason).toContain(`Rerun omg factory run ${ISSUE} after the reset`);
        expect(s.gate?.reason).toContain('not retried');
        expect(s.history.some((x) => /fresh retry/.test(x.note))).toBe(false);
        expect(s.lanes[0]).toMatchObject({ status: 'failed', note: expect.stringContaining('Copilot quota exhausted') });
        // run status shows the park and the lane's error.
        const status = renderFactoryRunState(s);
        expect(status).toContain(`awaiting-human: ${QUOTA_EXCEEDED_GATE}: implement lane issue-${ISSUE}-implement-1: the Copilot quota is exhausted`);
        expect(status).toContain('Copilot quota exhausted (HTTP 402 quota_exceeded)');
        const second = run([commitFile('a.ts'), review('approve')]);
        const resumed = await second.done;
        expect(resumed.gate?.name, resumed.message).toBe('merge');
        expect(ids(second.lanes.started)).toEqual(['implement-2', 'review-1']);
        const after = readFactoryState(h.root, ISSUE);
        expect(after.history.map((x) => x.note)).toContain(`rerun after awaiting-human: ${QUOTA_EXCEEDED_GATE}`);
    });
    it('review: parks quota-exceeded with no retry and an invalid verdict; the rerun reviews the same head', async () => {
        const first = run([commitFile('a.ts'), quotaLane]);
        const out = await first.done;
        expect(out.gate?.name, out.message).toBe(QUOTA_EXCEEDED_GATE);
        expect(ids(first.lanes.started)).toEqual(['implement-1', 'review-1']);
        const s = readFactoryState(h.root, ISSUE);
        expect(s.phase).toBe('review');
        expect(s.retries).toEqual({});
        expect(s.lanes[1]).toMatchObject({ verdict: 'invalid' });
        expect(s.gate?.reason).toMatch(/^review lane issue-\d+-review-1: the Copilot quota is exhausted/);
        const second = run([review('approve')]);
        const resumed = await second.done;
        expect(resumed.gate?.name, resumed.message).toBe('merge');
        expect(ids(second.lanes.started)).toEqual(['review-2']);
        expect(readShipState(h.root, PR).verdicts.map((v) => v.verdict)).toEqual(['approve']);
    });
    it('fix: parks quota-exceeded with no retry; the rerun runs the same fix round', async () => {
        const first = run([commitFile('src/greet.ts', 'x\n'), review('request-changes', [finding]), quotaLane]);
        const out = await first.done;
        expect(out.gate?.name, out.message).toBe(QUOTA_EXCEEDED_GATE);
        expect(ids(first.lanes.started)).toEqual(['implement-1', 'review-1', 'fix-1']);
        expect(readFactoryState(h.root, ISSUE).retries).toEqual({});
        const rounds = readShipState(h.root, PR).fixRounds;
        const second = run([commitFile('src/greet.ts', 'hi\n'), review('approve')]);
        const resumed = await second.done;
        expect(resumed.gate?.name, resumed.message).toBe('merge');
        expect(ids(second.lanes.started)).toEqual(['fix-2', 'review-2']);
        expect(readShipState(h.root, PR).fixRounds).toBe(rounds);
    });
    it('a write lane that changed files before the quota failure parks quota-exceeded, commits nothing and says its changes stay in its worktree', async () => {
        let tree = '';
        const changedThenQuota = (ctx) => {
            tree = ctx.worktree;
            writeFileSync(join(ctx.worktree, 'partial.ts'), 'half done\n');
            return quotaLane(ctx);
        };
        const first = run([changedThenQuota]);
        const out = await first.done;
        expect(out.gate?.name, out.message).toBe(QUOTA_EXCEEDED_GATE);
        const s = readFactoryState(h.root, ISSUE);
        expect(s.head ?? null).toBeNull();
        expect(s.pendingCommit).toBeUndefined();
        expect(s.retries).toEqual({});
        expect(s.gate?.reason).toContain(`nothing was committed or pushed; the lane's changes (1 file: partial.ts) were not committed and stay in its worktree ${tree}, and the lane was not retried`);
        expect(s.gate?.reason).not.toContain('discarded');
        // The engine leaves the failed lane's worktree, with the change, in place.
        expect(existsSync(join(tree, 'partial.ts'))).toBe(true);
        expect(s.gate?.reason).toContain('the implement step runs again from the start with a new lane');
    });
    it('a completed lane that carries a quota session error is not parked', async () => {
        const completedWithError = (ctx) => {
            writeFileSync(join(ctx.worktree, 'a.ts'), 'work\n');
            return { finalText: 'Changed a.ts.', sessionError: QUOTA_ERROR };
        };
        const out = await run([completedWithError, review('approve')]).done;
        expect(out.gate?.name, out.message).toBe('merge');
    });
    it('another session error (a rate limit) keeps the fresh retry and its message reaches the park, not "left no changes"', async () => {
        const out = await run([rateLimited, rateLimited]).done;
        expect(out.gate?.name, out.message).toBe('implement-failed');
        const s = readFactoryState(h.root, ISSUE);
        expect(s.gate?.reason).toContain('ended failed: Copilot rate limit (HTTP 429 rate_limited): Too many requests');
        expect(s.gate?.reason).not.toContain('left no changes');
        expect(s.history.some((x) => /fresh retry 1\/1/.test(x.note) && x.note.includes('Copilot rate limit'))).toBe(true);
    });
});
//# sourceMappingURL=engine.quota.test.js.map