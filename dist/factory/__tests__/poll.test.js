/**
 * `omg factory poll` on GitHub (a scripted gh + git): tick order, the intake
 * diff and its seen file, the PR resume hint, the board diff, the heal
 * capability gate, the owner lock, the rate-limit backoff, the stop signal,
 * the idle seam, and the read guard: a tick never spawns and never writes to
 * the tracker or forge.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { engineWroteAll } from '../board/__tests__/trusted-states.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { factoryRunJson } from '../../cli/commands/factory.js';
import { factoryPollCommand } from '../../cli/commands/factory-poll.js';
import { createForge } from '../../forge/index.js';
import { reviewFeedbackArgs } from '../../forge/github/graphql.js';
import { FactorySafetyError } from '../run/exec.js';
import { HealRunRefused } from '../heal/run.js';
import { writeTamperHold } from '../run/tamper-quarantine.js';
import { HEAL_PIPELINE_MISSING } from '../heal/cli.js';
import { adoConfig } from '../../forge/ado/__tests__/world.js';
import { DEFAULT_HEAL_CONFIG } from '../heal/config.js';
import { DEFAULT_FACTORY_RUN_LIMITS } from '../run/budget.js';
import { healStateDir } from '../heal/state.js';
import { computeFactoryIntegrity, createFactoryState, factoryRepoOwnerPath, factoryStateDir, factoryStatePath, moveTo, runKeyOf, setGate } from '../run/state.js';
import { EngineLedger } from '../run/ledger.js';
import { acquirePoller, defaultPollHealScan, holdForRefs, nextInterval, parseInterval, PollBusyError, pollAuditPath, pollStatePath, POLL_JSON_SCHEMA_VERSION, POLL_MAX_INTERVAL_MS, autoStartTimeoutMs, defaultPollAutoStart, defaultPollBudget, parseRunNextOutcome, pollParallel, runFactoryPoll, } from '../poll.js';
const SHA = 'a'.repeat(40);
const HEAD = 'b'.repeat(40);
const T0 = '2026-10-31T10:00:00.000Z';
const NOW = Date.parse('2026-10-31T12:00:00.000Z');
const AC = '## Acceptance criteria\n- `omg x` exits 0\n';
const REPO = 'https://github.com/o/r';
const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const MIN = 60_000;
let root;
let out;
let err;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'omg-poll-'));
    // A git checkout, so the poll and run state live under it (outside a repository the state root climbs to the home directory).
    execFileSync('git', ['init', '-q', root]);
    if (!pollStatePath(root).startsWith(root) || !factoryStateDir(root).startsWith(root))
        throw new Error('state dir is outside the test root');
    out = [];
    err = [];
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); rmSync(`${root}-ledger`, { recursive: true, force: true }); });
/** The review feedback GraphQL answer for PR 9: `threads` as [id, login] pairs; `me` (the viewer) has write access. */
const DONE = { hasNextPage: false };
const feedbackJson = (threads = [], collaboratorsMore = false) => JSON.stringify({
    data: {
        viewer: { login: 'me' },
        repository: {
            viewerPermission: 'WRITE', collaborators: { pageInfo: { hasNextPage: collaboratorsMore }, edges: [] },
            pullRequest: {
                headRefOid: HEAD, latestReviews: { pageInfo: DONE, nodes: [] }, latestOpinionatedReviews: { pageInfo: DONE, nodes: [] }, reviewRequests: { pageInfo: DONE, nodes: [] },
                reviewThreads: {
                    pageInfo: DONE,
                    nodes: threads.map(([id, login]) => ({
                        id, isResolved: false, isOutdated: false, comments: { pageInfo: DONE, nodes: [{ body: 'x', path: 'a.ts', line: 1, createdAt: T0, author: { __typename: 'User', login } }] },
                    })),
                },
            },
        },
    },
});
/** gh + git: issues 1 and 2 in the label source; PR 9 (run #4) with `prState` and `feedback` (the GraphQL stdout). `onCall` sees each command first. */
function scripted(o = {}) {
    const calls = [];
    const exec = (cmd, args) => {
        const a = args.join(' ');
        calls.push(`${cmd} ${a}`);
        const hooked = o.onCall?.(cmd, args);
        if (hooked)
            return hooked;
        if (cmd === 'git') {
            if (a === 'rev-parse --show-toplevel')
                return ok(`${root}\n`);
            if (a === 'remote get-url origin')
                return ok('https://github.com/o/r.git\n');
            if (a === 'fetch origin dev')
                return ok();
            if (a === 'rev-parse --verify refs/remotes/origin/dev')
                return ok(`${SHA}\n`);
            if (a === `cat-file -e ${SHA}^{commit}`)
                return ok();
            if (args[0] === 'ls-remote')
                return ok('');
            if (args[0] === 'ls-tree')
                return { status: 0, stdout: '', stderr: '' }; // readBaseFile's "absent" probe: no entry
            if (args[0] === 'show')
                return { status: 128, stdout: '', stderr: `fatal: path does not exist in '${SHA}'` };
        }
        if (cmd === 'gh') {
            if (args[0] === 'issue' && args[1] === 'list')
                return ok(JSON.stringify((o.listed ?? [1, 2]).map((number) => ({ number }))));
            if (args[0] === 'issue' && args[1] === 'view') {
                const n = Number(args[2]);
                return ok(JSON.stringify({ title: `issue ${n}`, body: n === 1 ? AC : 'no plan', state: 'OPEN', url: `${REPO}/issues/${n}`, author: { login: 'o' }, comments: [], labels: [] }));
            }
            if (args[0] === 'pr' && args[1] === 'list')
                return ok('[]');
            if (args[0] === 'api' && args[1] === 'graphql' && args[11] === 'number=9')
                return ok(o.feedback ?? feedbackJson());
            if (args[0] === 'pr' && args[1] === 'view' && args[2] === '9') {
                return ok(JSON.stringify({ number: 9, state: o.prState ?? 'OPEN', isDraft: false, baseRefName: 'dev', baseRefOid: SHA, headRefName: 'factory/issue-4', headRefOid: HEAD, url: `${REPO}/pull/9` }));
            }
        }
        throw new Error(`unscripted ${cmd} ${a}`);
    };
    return { exec, calls };
}
const scan = (calls = []) => (o) => {
    calls.push(`${o.kind} ${o.base}`);
    return { base: o.base, dryRun: false, entries: [{ runId: '77', event: 'push', headBranch: 'dev', sig8: '0123abcd', class: 'test-failure', reason: 'x', recorded: true }], queued: 0 };
};
function deps(exec, over = {}) {
    return {
        exec,
        base: () => 'dev',
        trustedUser: () => undefined,
        projectConfig: () => undefined,
        createForge,
        now: () => NOW,
        healScan: scan(),
        owner: { pid: 4242, hostname: hostname(), isAlive: () => false },
        onStop: () => () => { },
        sleep: async () => { throw new Error('a --once poll never sleeps'); },
        out: (l) => out.push(l),
        err: (l) => err.push(l),
        ...over,
    };
}
/** The planted states are the engine's own writes (recorded in a ledger), unless the test passes its own ledger. */
const poll = (exec, o = {}, over = {}) => {
    if (over.ledgerDir === undefined)
        engineWroteAll(root, `${root}-ledger`);
    return runFactoryPoll(o, deps(exec, { ledgerDir: `${root}-ledger`, ...over }));
};
const ticks = () => out.map((l) => JSON.parse(l));
const LABEL = { factory: { intake: { source: { type: 'label', label: 'factory' } } } };
function save(s) {
    const path = factoryStatePath(root, runKeyOf(s));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ ...s, integrity: computeFactoryIntegrity(s) }));
}
/** The engine removed the run's state (its ledger records that the file must not exist). */
function engineRemoved(key) {
    const path = factoryStatePath(root, key);
    rmSync(path);
    EngineLedger.open(`${root}-ledger`, root, key).record(path, null);
}
const issueRun = (issue) => ({ ...createFactoryState({ issue, repoUrl: REPO, base: 'dev' }, T0), forgeKind: 'github', issueTitle: `issue ${issue}` });
/** #4 parked at the merge gate with PR 9. */
const seedParked = () => save({ ...setGate(moveTo(issueRun(4), 'gates', 'gates', T0), 'merge', 'gates green; a human merges', T0), pr: 9, head: HEAD });
describe('omg factory poll on GitHub', () => {
    it('--once --json: heal, intake, PRs and board in one tick; the seen file and the audit', async () => {
        seedParked();
        const healCalls = [];
        const w = scripted({ prState: 'MERGED' });
        expect(await poll(w.exec, { once: true, json: true }, { projectConfig: () => LABEL, healScan: scan(healCalls) })).toBe(0);
        const [t] = ticks();
        expect(out).toHaveLength(1);
        expect(t).toMatchObject({
            schemaVersion: POLL_JSON_SCHEMA_VERSION, tick: 1, forge: 'github', repo: REPO,
            heal: { ran: true, entries: 1, recorded: 1, queued: 0 },
            intake: { ran: true, items: 2, new: [{ id: 1, bucket: 'runnable', reasons: [] }, { id: 2, bucket: 'needs-plan' }] },
            prs: [{ id: 4, pr: 9, state: 'MERGED', hint: 'omg factory run 4' }],
            idle: true, rateLimited: false, errors: [],
        });
        expect(t.nextIntervalMs).toBeUndefined();
        expect(healCalls).toEqual(['github dev']);
        // Every row on the first tick: the two backlog items and the parked run (not in the source).
        expect(t.board.map((b) => [b.stage, b.row.id])).toEqual([['backlog', 1], ['backlog', 2], ['outside', 4]]);
        // Tick order: the intake query, then the new items' reads, then the PR read.
        const order = w.calls.filter((c) => /^gh (issue list|issue view|pr view)/.test(c)).map((c) => c.split(' ').slice(1, 3).join(' '));
        expect(order.indexOf('issue list')).toBeLessThan(order.indexOf('issue view'));
        expect(order.indexOf('issue view')).toBeLessThan(order.indexOf('pr view'));
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8'))).toEqual({ seen: [1, 2], at: '2026-10-31T12:00:00.000Z' });
        const audit = readFileSync(pollAuditPath(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        expect(audit.map((a) => [a.kind, a.id])).toEqual([['intake-new', 1], ['intake-new', 2], ['pr-done', 4]]);
        expect(audit[2]).toMatchObject({ pr: 9, state: 'MERGED', hint: 'omg factory run 4' });
    });
    it('F53: the first tick does not list an item a run is already on as new', async () => {
        save(moveTo(issueRun(1), 'implement', 'plan ok', T0));
        const w = scripted({ listed: [1, 2] });
        expect(await poll(w.exec, { once: true, json: true }, { projectConfig: () => LABEL })).toBe(0);
        expect(ticks()[0].intake).toMatchObject({ ran: true, items: 2, new: [{ id: 2 }] });
        // It is not marked seen, so it shows as new once its run is reset.
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).seen).toEqual([2]);
    });
    it('a second tick reports only items new since the seen file', async () => {
        const w = scripted({ listed: [1, 2] });
        expect(await poll(w.exec, { once: true, json: true }, { projectConfig: () => LABEL })).toBe(0);
        out.length = 0;
        const w2 = scripted({ listed: [1, 2, 3] });
        expect(await poll(w2.exec, { once: true, json: true }, { projectConfig: () => LABEL })).toBe(0);
        expect(ticks()[0].intake).toMatchObject({ ran: true, items: 3, new: [{ id: 3 }] });
        // check reads #3 alone; then the board reads each item (GitHub has no batched peek).
        expect(w2.calls.filter((c) => c.startsWith('gh issue view')).map((c) => c.split(' ')[3])).toEqual(['3', '1', '2', '3']);
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).seen).toEqual([1, 2, 3]);
    });
    it('an open PR prints no hint; text output names a merged one', async () => {
        seedParked();
        expect(await poll(scripted().exec, { once: true, json: true })).toBe(0);
        expect(ticks()[0].prs).toEqual([{ id: 4, pr: 9, state: 'OPEN', threads: 0, ignored: 0 }]);
        out.length = 0;
        expect(await poll(scripted({ prState: 'CLOSED' }).exec, { once: true })).toBe(0);
        expect(out.join('\n')).toContain('PR #9 of #4 is closed by a human: run `omg factory run 4` to record it');
        // F33: the board row of #4 no longer repeats its stale merge gate reason.
        expect(out.join('\n')).not.toContain('gates green; a human merges');
        expect(out.join('\n')).toContain('the PR is closed: run `omg factory run 4` to record it');
    });
    it('a sealed state the engine ledger does not record: no PR read, no PR line, never idle', async () => {
        seedParked();
        const w = scripted({ prState: 'CLOSED' });
        // An empty ledger: the planted state fails the trust check (lane code can write a sealed state).
        expect(await poll(w.exec, { once: true, json: true }, { ledgerDir: `${root}-ledger` })).toBe(0);
        expect(ticks()[0].prs).toEqual([]);
        expect(ticks()[0].idle).toBe(false);
        expect(w.calls.filter((c) => c.startsWith('gh pr') || c.startsWith('gh api'))).toEqual([]);
        out.length = 0;
        expect(await poll(scripted({ prState: 'CLOSED' }).exec, { once: true }, { ledgerDir: `${root}-ledger` })).toBe(0);
        expect(out.join('\n')).not.toContain('PR #9');
    });
    it('an open PR: human threads by trusted reviewers are counted, untrusted authors as ignored (one fixed GraphQL read)', async () => {
        seedParked();
        const w = scripted({ feedback: feedbackJson([['T1', 'me'], ['T2', 'me'], ['T3', 'mallory']]) });
        expect(await poll(w.exec, { once: true, json: true })).toBe(0);
        expect(ticks()[0].prs).toEqual([{ id: 4, pr: 9, state: 'OPEN', threads: 2, ignored: 1 }]);
        expect(ticks()[0].errors).toEqual([]);
        expect(w.calls.filter((c) => c.startsWith('gh api'))).toEqual([`gh ${reviewFeedbackArgs({ host: 'github.com', owner: 'o', name: 'r' }, 9).join(' ')}`]);
        out.length = 0;
        expect(await poll(scripted({ feedback: feedbackJson([['T1', 'me'], ['T3', 'mallory']]) }).exec, { once: true })).toBe(0);
        expect(out.join('\n')).toContain('PR #9 of #4: 1 human thread(s) (1 ignored)');
    });
    it('MEDIUM-4: an incomplete collaborator list is reported (JSON row, audit and text line)', async () => {
        seedParked();
        expect(await poll(scripted({ feedback: feedbackJson([['T1', 'mallory']], true) }).exec, { once: true, json: true })).toBe(0);
        expect(ticks()[0].prs).toEqual([{ id: 4, pr: 9, state: 'OPEN', threads: 0, ignored: 1, trustIncomplete: true }]);
        const audit = readFileSync(pollAuditPath(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        expect(audit.find((a) => a.kind === 'pr-threads')).toMatchObject({ pr: 9, active: 0, ignored: 1, trustIncomplete: true });
        out.length = 0;
        expect(await poll(scripted({ feedback: feedbackJson([], true) }).exec, { once: true })).toBe(0);
        expect(out.join('\n')).toContain('PR #9 of #4: 0 human thread(s); trust incomplete: the collaborator list was not read whole, so list reviewers in factory.review.trustedReviewers');
    });
    it('LOW-5 / HIGH-1: a rate-limited or truncated review read is a PR error, never "no threads"; RATE_LIMITED backs off', async () => {
        seedParked();
        const limited = JSON.stringify({ data: null, errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 1.' }] });
        const w = scripted({ onCall: (cmd, args) => (cmd === 'gh' && args[0] === 'api' ? { status: 1, stdout: limited, stderr: 'gh: API rate limit exceeded' } : undefined) });
        expect(await poll(w.exec, { once: true, json: true })).toBe(1);
        expect(ticks()[0]).toMatchObject({ rateLimited: true, prs: [{ id: 4, pr: 9, state: 'OPEN', error: expect.stringMatching(/RATE_LIMITED/) }] });
        expect(ticks()[0].prs[0].threads).toBeUndefined();
        out.length = 0;
        const truncated = feedbackJson([['T1', 'me']]).replace('"reviewThreads":{"pageInfo":{"hasNextPage":false}', '"reviewThreads":{"pageInfo":{"hasNextPage":true}');
        expect(await poll(scripted({ feedback: truncated }).exec, { once: true, json: true })).toBe(1);
        expect(ticks()[0]).toMatchObject({ rateLimited: false, prs: [{ pr: 9, error: expect.stringMatching(/more than 100 review threads .*Delete the spam threads/) }] });
    });
    it('never spawns and never writes: every command is a read, and the guard refuses writes before gh', async () => {
        seedParked();
        let guarded;
        const spy = (exec, cwd, config, options) => {
            guarded = exec;
            return createForge(exec, cwd, config, options);
        };
        const w = scripted({ prState: 'MERGED' });
        expect(await poll(w.exec, { once: true, json: true }, { projectConfig: () => LABEL, createForge: spy })).toBe(0);
        for (const c of w.calls)
            expect(c, c).toMatch(/^(?:git (?:rev-parse|remote get-url|fetch origin dev|cat-file -e|ls-remote|ls-tree --full-tree -z|show)|gh (?:issue (?:list|view)|pr (?:list|view)))\b/);
        const before = w.calls.length;
        const writes = [
            ['issue', 'edit', '1', '--add-label', 'factory:building'],
            ['issue', 'comment', '1', '--body-file', join(root, 'b.md')],
            ['pr', 'ready', '9'],
            ['pr', 'merge', '9', '--squash'],
            ['pr', 'comment', '9', '--body-file', join(root, 'b.md')],
            ['run', 'rerun', '77', '--failed'],
        ];
        for (const args of writes)
            expect(() => guarded('gh', args, { cwd: root }), args.join(' ')).toThrow(FactorySafetyError);
        for (const cmd of ['copilot', 'node', 'omg'])
            expect(() => guarded(cmd, ['-p', 'x'], { cwd: root })).toThrow(FactorySafetyError);
        expect(w.calls.length).toBe(before);
    });
    it('a guard refusal inside a tick propagates instead of being reported as a read failure', async () => {
        const refusing = (exec, cwd, config, options) => {
            const forge = createForge(exec, cwd, config, options);
            return { ...forge, tracker: { ...forge.tracker, queryItems: () => { exec('gh', ['issue', 'edit', '1', '--add-label', 'x']); return []; } } };
        };
        await expect(poll(scripted().exec, { once: true, json: true }, { projectConfig: () => LABEL, createForge: refusing })).rejects.toThrow(FactorySafetyError);
    });
    it('the heal tick runs only with the heal capability, and a refused scan only skips it', async () => {
        const noHeal = (exec, cwd, config, options) => {
            const forge = createForge(exec, cwd, config, options);
            return { ...forge, capabilities: { ...forge.capabilities, heal: false } };
        };
        const calls = [];
        expect(await poll(scripted().exec, { once: true, json: true }, { createForge: noHeal, healScan: scan(calls) })).toBe(0);
        expect(calls).toEqual([]);
        expect(ticks()[0].heal).toEqual({ ran: false, reason: expect.stringContaining('no heal capability') });
        out.length = 0;
        expect(await poll(scripted().exec, { once: true, json: true, heal: false }, { healScan: scan(calls) })).toBe(0);
        expect(calls).toEqual([]);
        expect(ticks()[0].heal).toEqual({ ran: false, reason: '--no-heal' });
        out.length = 0;
        const refused = () => { throw new HealRunRefused('not here'); };
        expect(await poll(scripted().exec, { once: true, json: true }, { healScan: refused })).toBe(0);
        expect(ticks()[0]).toMatchObject({ heal: { ran: false, reason: 'not here' }, errors: [] });
    });
    it('the default heal scan on Azure DevOps without factory.heal.pipeline refuses with heal scan\'s message before any command', () => {
        const exec = () => { throw new Error('no command runs'); };
        const heal = defaultPollHealScan(exec, () => { throw new Error('no config read'); }, join(root, 'ledger'), () => { throw new Error('no az entry'); });
        expect(() => heal({ root, base: 'dev', kind: 'azure-devops', forge: adoConfig(), now: new Date(NOW), warn: () => { } })).toThrow(new HealRunRefused(HEAL_PIPELINE_MISSING));
    });
    it('owner lock: a second poller is refused; a dead owner is taken over and released', async () => {
        const live = acquirePoller(root, T0, { pid: 1, hostname: hostname(), isAlive: () => true });
        await expect(poll(scripted().exec, { once: true, json: true }, { owner: { pid: 2, hostname: hostname(), isAlive: () => true } })).rejects.toThrow(PollBusyError);
        const cli = factoryPollCommand(deps(scripted().exec, { owner: { pid: 2, hostname: hostname(), isAlive: () => true } }));
        await cli.parseAsync(['--once', '--json'], { from: 'user' });
        expect(process.exitCode).toBe(1);
        expect(JSON.parse(out.at(-1))).toEqual({ ok: false, error: expect.stringContaining('omg factory poll already runs in this repository (pid 1') });
        process.exitCode = 0;
        live.release();
        out.length = 0;
        // A recorded owner whose pid is dead on this host is taken over; the run releases it again.
        acquirePoller(root, T0, { pid: 1, hostname: hostname(), isAlive: () => true });
        expect(await poll(scripted().exec, { once: true, json: true }, { owner: { pid: 2, hostname: hostname(), isAlive: () => false } })).toBe(0);
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).pid).toBeUndefined();
    });
    it('the interval: default 5 min, 2 min floor, 60 min ceiling', async () => {
        expect(parseInterval('5m')).toBe(5 * MIN);
        expect(parseInterval('3')).toBe(3 * MIN);
        expect(parseInterval('120s')).toBe(2 * MIN);
        expect(parseInterval('1h')).toBe(60 * MIN);
        for (const bad of ['1m', '90s', '2h', '0', '-5m', '5 min', ''])
            expect(() => parseInterval(bad), bad).toThrow();
        const cli = factoryPollCommand(deps(scripted().exec));
        await cli.parseAsync(['--interval', '1m', '--once'], { from: 'user' });
        expect(process.exitCode).toBe(2);
        expect(err.join('\n')).toMatch(/below the 2 min floor/);
        process.exitCode = 0;
    });
    it('backoff: a rate-limited tick doubles the wait up to 60 min; a clean tick resets it', async () => {
        expect(nextInterval(5 * MIN, 5 * MIN, true)).toBe(10 * MIN);
        expect(nextInterval(40 * MIN, 5 * MIN, true)).toBe(POLL_MAX_INTERVAL_MS);
        expect(nextInterval(40 * MIN, 5 * MIN, false)).toBe(5 * MIN);
        let n = 0;
        const limited = new Set([1, 2]);
        const w = scripted({
            onCall: (cmd, args) => (cmd === 'gh' && args[0] === 'issue' && args[1] === 'list' && limited.has(++n)
                ? { status: 1, stdout: '', stderr: 'HTTP 429: Too Many Requests' } : undefined),
        });
        const waits = [];
        let stop = () => { };
        const code = await poll(w.exec, { json: true }, {
            projectConfig: () => LABEL,
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async (ms) => { waits.push(ms); if (waits.length === 3)
                stop(); },
        });
        expect(code).toBe(0);
        expect(waits).toEqual([10 * MIN, 20 * MIN, 5 * MIN]);
        expect(ticks().map((t) => [t.rateLimited, t.nextIntervalMs])).toEqual([[true, 10 * MIN], [true, 20 * MIN], [false, 5 * MIN]]);
        expect(ticks()[0].errors[0]).toMatch(/^intake: .*429/);
    });
    it('warns once when the budget ledger an earlier tick saw has disappeared', async () => {
        const file = join(root, '.omg', 'state', 'budget-ledger.json');
        mkdirSync(join(root, '.omg', 'state'), { recursive: true });
        writeFileSync(file, '{}');
        let stop = () => { };
        let n = 0;
        const code = await poll(scripted().exec, { json: true }, {
            projectConfig: () => LABEL,
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async () => { n += 1; if (n === 1)
                rmSync(file); if (n === 3)
                stop(); },
        });
        expect(code).toBe(0);
        expect(ticks().map((t) => t.warnings.filter((w) => /disappeared/.test(w)).length)).toEqual([0, 1, 0]);
        expect(ticks()[1].warnings.join('\n')).toMatch(/budget ledger .*budget-ledger\.json disappeared; spend restarts at 0/);
    });
    it('a stop signal during a tick ends the loop after that tick; the board then prints only changed rows', async () => {
        let stop = () => { };
        let ticked = 0;
        const w = scripted({ onCall: (cmd, args) => { if (cmd === 'gh' && args[1] === 'list' && args[0] === 'issue' && ++ticked === 2)
                stop(); return undefined; } });
        const sleeps = [];
        const code = await poll(w.exec, { json: true }, {
            projectConfig: () => LABEL,
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async (ms) => { sleeps.push(ms); },
        });
        expect(code).toBe(0);
        expect(sleeps).toEqual([5 * MIN]);
        expect(ticks().map((t) => t.tick)).toEqual([1, 2]);
        // The second tick finished (output printed) and nothing on the board changed.
        expect(ticks()[1].board).toEqual([]);
        expect(ticks()[0].board.map((b) => b.row.id)).toEqual([1, 2]);
        expect(err.join('\n')).toMatch(/stopping after the current tick/);
    });
    it('idle: a live engine owner or a run in flight is not idle; a parked run is', async () => {
        seedParked();
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(true);
        out.length = 0;
        save(moveTo(issueRun(5), 'implement', 'plan ok', T0));
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(false);
        engineRemoved(5);
        out.length = 0;
        writeFileSync(factoryRepoOwnerPath(root), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '4' }));
        expect(await poll(scripted().exec, { once: true, json: true, prs: false }, { owner: { pid: 2, hostname: hostname(), isAlive: (pid) => pid === 99 } })).toBe(0);
        expect(ticks()[0].idle).toBe(false);
        expect(existsSync(factoryRepoOwnerPath(root))).toBe(true);
    });
    it('the heal tick runs under the engine lock: skipped (no fetch) while a live engine holds the checkout; a reused pid holds nothing', async () => {
        const fetches = [];
        let lockedDuringScan = 'unread';
        // The production heal scan fetches through git; this one records each fetch it would make.
        const fetching = (o) => {
            fetches.push(`fetch origin ${o.base}`);
            lockedDuringScan = JSON.parse(readFileSync(factoryRepoOwnerPath(root), 'utf8'));
            return scan()(o);
        };
        mkdirSync(factoryStateDir(root), { recursive: true });
        writeFileSync(factoryRepoOwnerPath(root), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '4', identity: 'ticks:1' }));
        const live = { pid: 2, hostname: hostname(), isAlive: (pid) => pid === 99, identityOf: (pid) => (pid === 99 ? 'ticks:1' : 'ticks:2') };
        expect(await poll(scripted().exec, { once: true, json: true, prs: false }, { healScan: fetching, owner: live })).toBe(0);
        expect(ticks().at(-1).heal).toEqual({ ran: false, reason: expect.stringMatching(/^skipped: engine busy \(another omg factory engine runs in this repository \(4, pid 99/) });
        expect(ticks().at(-1).idle).toBe(false);
        expect(fetches).toEqual([]);
        expect(JSON.parse(readFileSync(factoryRepoOwnerPath(root), 'utf8'))).toMatchObject({ pid: 99, run: '4' });
        // Pid 99 now runs another program (its start identity changed): not an engine; the tick takes the lock, scans, releases.
        const reused = { ...live, identityOf: (pid) => (pid === 99 ? 'ticks:999' : 'ticks:2') };
        expect(await poll(scripted().exec, { once: true, json: true, prs: false }, { healScan: fetching, owner: reused })).toBe(0);
        expect(ticks().at(-1).heal).toMatchObject({ ran: true });
        expect(ticks().at(-1).idle).toBe(true);
        expect(fetches).toEqual(['fetch origin dev']);
        expect(lockedDuringScan).toMatchObject({ pid: 2, run: 'scan' });
        expect(existsSync(factoryRepoOwnerPath(root))).toBe(false);
    });
    it('L5: a tick step is skipped as "engine busy" only for a busy lock; any other lock error is skipped and goes to the tick\'s errors', () => {
        const me = { pid: 2, hostname: hostname(), isAlive: () => true };
        mkdirSync(factoryStateDir(root), { recursive: true });
        writeFileSync(factoryRepoOwnerPath(root), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '4' }));
        const errors = [];
        expect(holdForRefs(root, T0, me, 'heal', errors)).toMatch(/^skipped: engine busy \(another omg factory engine runs/);
        expect(errors).toEqual([]);
        // A file where the factory state directory goes: the lock cannot be taken at all (not busy, an error).
        rmSync(factoryStateDir(root), { recursive: true });
        writeFileSync(factoryStateDir(root), '');
        const held = holdForRefs(root, T0, me, 'base sync', errors);
        expect(held).toMatch(/^skipped: the engine lock could not be taken \(/);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^base sync: /);
    });
    it('no intake source: the intake tick is skipped and the board shows runs only', async () => {
        seedParked();
        const w = scripted();
        expect(await poll(w.exec, { once: true, json: true })).toBe(0);
        expect(ticks()[0].intake).toEqual({ ran: false, reason: 'no intake source (factory.intake.source)' });
        expect(ticks()[0].board.map((b) => [b.stage, b.row.id])).toEqual([['outside', 4]]);
        expect(w.calls.some((c) => c.startsWith('gh issue'))).toBe(false);
    });
    it('idle: an unreadable or integrity-failed run state is never idle', async () => {
        seedParked();
        const path = factoryStatePath(root, 5);
        // Parked at a gate (would be idle) but its seal fails: readFactoryState still reads it.
        const parked = setGate(moveTo(issueRun(5), 'gates', 'gates', T0), 'merge', 'gates green; a human merges', T0);
        writeFileSync(path, JSON.stringify({ ...parked, integrity: 'f'.repeat(64) }));
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(false);
        out.length = 0;
        save(parked);
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(true);
        out.length = 0;
        writeFileSync(path, '{ not json');
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(false);
        out.length = 0;
        // Gone while the engine ledger records an unfinished write: a missing state may hide a run, never idle.
        rmSync(path);
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(false);
        out.length = 0;
        EngineLedger.open(`${root}-ledger`, root, 5).record(path, null);
        expect(await poll(scripted().exec, { once: true, json: true, prs: false })).toBe(0);
        expect(ticks()[0].idle).toBe(true);
    });
    it('owner: a pid without a hostname is no owner; a stale heartbeat is taken over; the refusal names the file', async () => {
        const path = pollStatePath(root);
        mkdirSync(dirname(path), { recursive: true });
        const me = { pid: 2, hostname: hostname(), isAlive: () => true };
        writeFileSync(path, JSON.stringify({ pid: 1, startedAt: T0, seen: [7] }));
        acquirePoller(root, T0, me).release();
        expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ seen: [7] });
        // Another host, last beat 2 h 1 min ago: stale.
        const beatAt = new Date(NOW - 121 * MIN).toISOString();
        writeFileSync(path, JSON.stringify({ pid: 1, hostname: 'elsewhere', startedAt: T0, beatAt, seen: [7] }));
        const now = new Date(NOW).toISOString();
        acquirePoller(root, now, me);
        expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ pid: 2, hostname: hostname(), startedAt: now, beatAt: now, seen: [7] });
        // A live owner within the window is refused, with the file to delete.
        writeFileSync(path, JSON.stringify({ pid: 1, hostname: 'elsewhere', startedAt: T0, beatAt: new Date(NOW - 119 * MIN).toISOString(), seen: [] }));
        expect(() => acquirePoller(root, now, me)).toThrow(PollBusyError);
        expect(() => acquirePoller(root, now, me)).toThrow(`If no poller runs, delete ${path}`);
    });
    it('owner: each tick writes the heartbeat under the lock', async () => {
        let clock = NOW;
        let stop = () => { };
        const beats = [];
        const code = await poll(scripted().exec, { json: true }, {
            now: () => clock,
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async () => {
                beats.push(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).beatAt);
                clock += 5 * MIN;
                if (beats.length === 2)
                    stop();
            },
        });
        expect(code).toBe(0);
        expect(beats).toEqual([new Date(NOW).toISOString(), new Date(NOW + 5 * MIN).toISOString()]);
        // Released: no owner and no heartbeat left.
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).beatAt).toBeUndefined();
    });
    it('a failed intake check or seen-file write is a tick error, never the end of the loop', async () => {
        // On the first tick item 2 cannot be shaped into a result: checkItems throws.
        const throwing = (exec, cwd, config, options) => {
            const forge = createForge(exec, cwd, config, options);
            return {
                ...forge,
                tracker: {
                    ...forge.tracker,
                    viewItem: (id) => {
                        const item = forge.tracker.viewItem(id);
                        return id === 2 && ticks().length === 0 ? Object.defineProperty({ ...item }, 'title', { get: () => { throw new Error('bad title'); } }) : item;
                    },
                },
            };
        };
        let stop = () => { };
        let lockHeld = false;
        const lock = `${pollStatePath(root)}.lock`;
        const code = await poll(scripted({
            // The second tick's seen-file write meets a held lock (a live pid, fresh).
            onCall: (cmd, args) => {
                if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'list' && ticks().length === 1) {
                    writeFileSync(lock, JSON.stringify({ pid: process.pid, timestamp: Date.now() }));
                    lockHeld = true;
                }
                return undefined;
            },
        }).exec, { json: true }, {
            projectConfig: () => LABEL,
            createForge: throwing,
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async () => {
                if (lockHeld) {
                    rmSync(lock);
                    lockHeld = false;
                }
                if (ticks().length === 3)
                    stop();
            },
        });
        expect(code).toBe(0);
        const [t1, t2] = ticks();
        expect(t1.intake).toEqual({ ran: false, reason: 'the intake check failed' });
        expect(t1.errors).toEqual([expect.stringMatching(/^intake check: bad title/)]);
        expect(t2.errors).toEqual(expect.arrayContaining([expect.stringMatching(/^intake seen: /)]));
        expect(ticks()).toHaveLength(3);
        // Tick 1 marked nothing seen and tick 2 could not write: tick 3 checks both ids again and records them.
        expect(ticks()[2].intake).toMatchObject({ ran: true, new: [{ id: 1 }, { id: 2 }] });
        expect(JSON.parse(readFileSync(pollStatePath(root), 'utf8')).seen).toEqual([1, 2]);
    }, 30_000);
    it('the audit never appends through a symbolic link', async () => {
        const target = join(root, 'elsewhere.jsonl');
        writeFileSync(target, '');
        mkdirSync(dirname(pollAuditPath(root)), { recursive: true });
        let linked = true;
        try {
            symlinkSync(target, pollAuditPath(root), 'file');
        }
        catch {
            linked = false;
        }
        // Without the privilege to make a file link (Windows), a junction is the link.
        if (!linked) {
            mkdirSync(join(root, 'dir-target'));
            symlinkSync(join(root, 'dir-target'), pollAuditPath(root), 'junction');
        }
        seedParked();
        expect(await poll(scripted({ prState: 'MERGED' }).exec, { once: true, json: true }, { projectConfig: () => LABEL })).toBe(0);
        expect(ticks()[0].intake).toMatchObject({ ran: true, items: 2 });
        expect(readFileSync(target, 'utf8')).toBe('');
        expect(lstatSync(pollAuditPath(root)).isSymbolicLink()).toBe(true);
    });
    it('the default heal scan on GitHub: read-only argv, heal state under the repository', () => {
        const calls = [];
        const exec = (cmd, args) => {
            calls.push(`${cmd} ${args.join(' ')}`);
            if (cmd === 'gh' && args[0] === 'run' && args[1] === 'list')
                return ok('[]');
            if (cmd === 'git' && args[0] === 'show')
                return { status: 128, stdout: '', stderr: 'fatal: path does not exist' };
            throw new Error(`unscripted ${cmd} ${args.join(' ')}`);
        };
        const warnings = [];
        const ledger = mkdtempSync(join(tmpdir(), 'omg-poll-ledger-'));
        try {
            const heal = defaultPollHealScan(exec, () => ({ config: { ...DEFAULT_HEAL_CONFIG }, warnings: [] }), ledger);
            expect(heal({ root, base: 'dev', kind: 'github', now: new Date(NOW), warn: (m) => warnings.push(m) })).toMatchObject({ entries: [], queued: 0 });
        }
        finally {
            rmSync(ledger, { recursive: true, force: true });
        }
        expect(calls.length).toBeGreaterThan(0);
        for (const c of calls)
            expect(c, c).toMatch(/^(?:gh run list |git show refs\/remotes\/origin\/dev:)/);
        expect(healStateDir(root).startsWith(root)).toBe(true);
        expect(warnings.join('\n')).toMatch(/known-flaky/);
    });
});
describe('omg factory poll: factory.intake.autoStart', () => {
    const ON = { factory: { intake: { autoStart: true } } };
    /** A fake engine: records each start, optionally leaves a run behind. */
    function engine(r = {}) {
        const starts = [];
        const autoStart = async (o) => {
            starts.push(o.root);
            r.after?.();
            return { exitCode: r.exitCode ?? 0, parsed: r.parsed ?? true, next: r.next === undefined ? 1 : r.next, message: 'parked at awaiting-human: merge' };
        };
        return { starts, autoStart };
    }
    const on = (e, over = {}) => ({ trustedUser: () => ON, projectConfig: () => LABEL, autoStart: e.autoStart, budget: () => null, ...over });
    it('unverified states: a finished one this host has no record of does not block; an unfinished one, a seal or ledger mismatch and a missing state do, each with its reason', async () => {
        const ledger = `${root}-ledger`;
        const DAMAGED = 'a run state is damaged or missing: omg factory attention';
        const UNVERIFIED = 'a run state is not verified on this host: omg factory attention';
        const path6 = factoryStatePath(root, 6);
        const done = moveTo(issueRun(6), 'merged', 'merged', T0);
        const tick = async () => {
            out.length = 0;
            const e = engine();
            expect(await poll(scripted().exec, { once: true, json: true }, on(e, { ledgerDir: ledger }))).toBe(0);
            return { t: ticks()[0], starts: e.starts.length };
        };
        // Sealed, finished, and unknown to this host's ledger (another host, a moved checkout): history, not a run.
        save(done);
        let r = await tick();
        expect(r.t).toMatchObject({ idle: true, autoStart: { started: true } });
        // Sealed, unfinished and unknown to the ledger: it may stand for a run this host cannot see.
        save(moveTo(issueRun(7), 'implement', 'plan ok', T0));
        r = await tick();
        expect(r.t).toMatchObject({ idle: false, autoStart: { started: false, reason: UNVERIFIED } });
        rmSync(factoryStatePath(root, 7));
        // A finished phase whose seal fails: damaged.
        writeFileSync(path6, JSON.stringify({ ...done, integrity: 'f'.repeat(64) }));
        r = await tick();
        expect(r.t).toMatchObject({ idle: false, autoStart: { started: false, reason: DAMAGED } });
        // A real run (the engine ledger records it) whose state a lane replaced with a sealed finished state of its own
        // (seal recomputed): the bytes are not the ledger's, so the exemption does not apply.
        save(setGate(moveTo(issueRun(6), 'gates', 'gates', T0), 'merge', 'gates green; a human merges', T0));
        EngineLedger.open(ledger, root, 6).record(path6, readFileSync(path6, 'utf8'));
        save(moveTo(issueRun(6), 'cancelled', 'x', T0));
        r = await tick();
        expect(r.t).toMatchObject({ idle: false, autoStart: { started: false, reason: DAMAGED } });
        expect(r.starts).toBe(0);
        // The engine's unfinished state is gone (the ledger holds it): damaged.
        rmSync(path6);
        r = await tick();
        expect(r.t).toMatchObject({ idle: false, autoStart: { started: false, reason: DAMAGED } });
    });
    it('is off by default: an idle tick starts nothing', async () => {
        const e = engine();
        expect(await poll(scripted().exec, { once: true, json: true }, on(e, { trustedUser: () => undefined }))).toBe(0);
        expect(ticks()[0]).toMatchObject({ idle: true, autoStart: { started: false, reason: 'factory.intake.autoStart is off' } });
        expect(e.starts).toEqual([]);
    });
    it('a tamper hold on the checkout blocks the auto-start with the release command', async () => {
        const e = engine();
        const ledgerDir = mkdtempSync(join(tmpdir(), 'omg-poll-hold-'));
        try {
            writeTamperHold(ledgerDir, root, { root, at: '2026-11-10T00:00:00.000Z', run: '7', gate: 'lane-tampered', quarantine: join(ledgerDir, 'q'), moved: ['hooks/pre-commit'], restored: [], notRestored: [], refs: [] });
            expect(await poll(scripted().exec, { once: true, json: true }, on(e, { ledgerDir }))).toBe(0);
            expect(ticks()[0].autoStart).toEqual({ started: false, reason: expect.stringMatching(/tamper hold .*omg factory run release --tamper/) });
            expect(e.starts).toEqual([]);
        }
        finally {
            rmSync(ledgerDir, { recursive: true, force: true });
        }
    });
    it('a working-tree key is ignored with a warning', async () => {
        const e = engine();
        const project = { factory: { intake: { ...LABEL.factory.intake, autoStart: true } } };
        expect(await poll(scripted().exec, { once: true, json: true }, on(e, { trustedUser: () => undefined, projectConfig: () => project }))).toBe(0);
        expect(ticks()[0].autoStart).toEqual({ started: false, reason: 'factory.intake.autoStart is off' });
        expect(err.join('\n')).toContain('ignoring factory.intake.autoStart from the working-tree project config');
        expect(e.starts).toEqual([]);
    });
    it('on an idle tick it starts one run --next and reports the item and the exit code (JSON and text)', async () => {
        const e = engine({ exitCode: 3, next: 1 });
        const budget = [];
        expect(await poll(scripted().exec, { once: true, json: true }, on(e, { budget: (r) => { budget.push(r); return null; } }))).toBe(0);
        expect(ticks()[0]).toMatchObject({ idle: true, autoStart: { started: true, next: 1, exitCode: 3, message: 'parked at awaiting-human: merge' } });
        expect([e.starts, budget]).toEqual([[root], [root]]);
        const audit = readFileSync(pollAuditPath(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
        expect(audit.filter((a) => a.kind.startsWith('auto-start')).map((a) => [a.kind, a.next, a.exitCode])).toEqual([['auto-start', undefined, undefined], ['auto-start-done', 1, 3]]);
        out.length = 0;
        expect(await poll(scripted().exec, { once: true }, on(engine({ next: null })))).toBe(0);
        expect(out.join('\n')).toContain('auto-start: omg factory run --next found nothing runnable, exit 0');
        out.length = 0;
        expect(await poll(scripted().exec, { once: true }, on(e))).toBe(0);
        expect(out.join('\n')).toContain('auto-start: omg factory run --next took #1, exit 3: parked at awaiting-human: merge');
    });
    it('starts only on an idle tick with a successful, unthrottled intake read', async () => {
        const e = engine();
        save(moveTo(issueRun(5), 'implement', 'plan ok', T0));
        await poll(scripted().exec, { once: true, json: true, prs: false }, on(e));
        expect(ticks().at(-1)).toMatchObject({ idle: false, autoStart: { started: false, reason: 'a run is in flight' } });
        engineRemoved(5);
        await poll(scripted().exec, { once: true, json: true, intake: false }, on(e));
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'no intake read this tick (--no-intake)' });
        await poll(scripted().exec, { once: true, json: true }, on(e, { projectConfig: () => undefined }));
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'no intake read this tick (no intake source (factory.intake.source))' });
        // A parked run keeps the tick idle; its PR read is throttled.
        seedParked();
        const limited = scripted({ onCall: (cmd, args) => (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view' ? { status: 1, stdout: '', stderr: 'HTTP 429: Too Many Requests' } : undefined) });
        await poll(limited.exec, { once: true, json: true }, on(e));
        expect(ticks().at(-1)).toMatchObject({ idle: true, intake: { ran: true }, rateLimited: true, autoStart: { started: false, reason: 'the tick was rate-limited' } });
        expect(e.starts).toEqual([]);
    });
    it('B2: with factory.run.maxConcurrent 2 and the private layout it starts `--next --parallel <free slots>` while a run is in flight; idle means no slot held; all slots held or a shared engine block it', async () => {
        const PAR = { factory: { intake: { autoStart: true }, run: { layout: 'private', maxConcurrent: 2 } } };
        const seen = [];
        const autoStart = async (o) => { seen.push(o.parallel); return { exitCode: 0, parsed: true, next: null, message: '--parallel 1: 1 run(s) ended; exit 0' }; };
        const alive = { pid: 2, hostname: hostname(), isAlive: (pid) => pid === 99 || pid === 98 };
        mkdirSync(join(factoryStateDir(root), 'slots'), { recursive: true });
        // A private run in flight holds slot 0: not idle, yet one more run may start (one free slot).
        save(moveTo(issueRun(5), 'implement', 'plan ok', T0));
        writeFileSync(join(factoryStateDir(root), 'slots', 'slot-0.owner'), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '5' }));
        await poll(scripted().exec, { once: true, json: true, prs: false }, on({ autoStart }, { trustedUser: () => PAR, owner: alive }));
        expect(ticks().at(-1)).toMatchObject({ idle: false, autoStart: { started: true } });
        expect(seen).toEqual([1]);
        // Both slots held: blocked with the reason.
        writeFileSync(join(factoryStateDir(root), 'slots', 'slot-1.owner'), JSON.stringify({ pid: 98, hostname: hostname(), startedAt: T0, run: '6' }));
        await poll(scripted().exec, { once: true, json: true, prs: false }, on({ autoStart }, { trustedUser: () => PAR, owner: alive }));
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'all 2 parallel slots are held (factory.run.maxConcurrent 2)' });
        rmSync(join(factoryStateDir(root), 'slots'), { recursive: true });
        // A shared engine holds the checkout: blocked.
        writeFileSync(factoryRepoOwnerPath(root), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '4' }));
        await poll(scripted().exec, { once: true, json: true, prs: false }, on({ autoStart }, { trustedUser: () => PAR, owner: alive }));
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'the run lock is held: a shared-layout engine runs in this repository' });
        rmSync(factoryRepoOwnerPath(root));
        engineRemoved(5);
        // Without the private layout the old rule holds: no `parallel`, idle only.
        await poll(scripted().exec, { once: true, json: true, prs: false }, on({ autoStart }, { trustedUser: () => ({ factory: { intake: { autoStart: true }, run: { maxConcurrent: 2 } } }), owner: alive }));
        expect(seen.at(-1)).toBeUndefined();
    });
    it('not started while the run lock is held or without budget headroom', async () => {
        const e = engine();
        const owner = () => writeFileSync(factoryRepoOwnerPath(root), JSON.stringify({ pid: 99, hostname: hostname(), startedAt: T0, run: '4' }));
        const busy = { pid: 2, hostname: hostname(), isAlive: (pid) => pid === 99 };
        mkdirSync(factoryStateDir(root), { recursive: true });
        owner();
        expect(await poll(scripted().exec, { once: true, json: true }, on(e, { owner: busy }))).toBe(0);
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'the run lock is held: an engine runs in this repository' });
        rmSync(factoryRepoOwnerPath(root));
        // idle is advisory: an engine that claims the lock during the board step (after the idle check; the items are
        // seen, so the board reads first) makes poll's own claim refuse at start time; the tick is skipped, not failed.
        let views = 0;
        const late = scripted({ onCall: (cmd, args) => { if (cmd === 'gh' && args[0] === 'issue' && args[1] === 'view' && ++views === 1)
                owner(); return undefined; } });
        expect(await poll(late.exec, { once: true, json: true, prs: false }, on(e, { owner: busy }))).toBe(0);
        expect(ticks().at(-1)).toMatchObject({ idle: true, errors: [], autoStart: { started: false, reason: expect.stringMatching(/^the run lock is held: another omg factory engine runs in this repository \(4, pid 99/) } });
        expect(JSON.parse(readFileSync(factoryRepoOwnerPath(root), 'utf8'))).toMatchObject({ pid: 99, run: '4' });
        rmSync(factoryRepoOwnerPath(root));
        // A successful claim is released before the start, so the run's own claim (the binding one) can take it.
        let held = 'unread';
        const check = async () => { held = existsSync(factoryRepoOwnerPath(root)); return { exitCode: 0, parsed: true, next: null, message: 'nothing runnable' }; };
        expect(await poll(scripted().exec, { once: true, json: true }, on({ autoStart: check }))).toBe(0);
        expect([ticks().at(-1).autoStart.started, held]).toEqual([true, false]);
        expect(await poll(scripted().exec, { once: true, json: true }, on(e, { budget: () => 'the AI credits used (9.00) reached budget.softLimit 5' }))).toBe(0);
        expect(ticks().at(-1).autoStart).toEqual({ started: false, reason: 'the AI credits used (9.00) reached budget.softLimit 5' });
        expect(e.starts).toEqual([]);
    });
    it('a broken run state (failing its integrity check) is never idle and starts nothing', async () => {
        const e = engine();
        const s = moveTo(issueRun(6), 'implement', 'plan ok', T0);
        mkdirSync(factoryStateDir(root), { recursive: true });
        writeFileSync(factoryStatePath(root, 6), JSON.stringify({ ...s, phase: 'merged', integrity: computeFactoryIntegrity(s) }));
        expect(await poll(scripted().exec, { once: true, json: true, prs: false }, on(e))).toBe(0);
        expect(ticks().at(-1)).toMatchObject({ idle: false, autoStart: { started: false, reason: 'a run state is damaged or missing: omg factory attention' } });
        writeFileSync(factoryStatePath(root, 6), '{ not json');
        expect(await poll(scripted().exec, { once: true, json: true, prs: false }, on(e))).toBe(0);
        expect(ticks().at(-1)).toMatchObject({ idle: false, autoStart: { started: false, reason: 'a run state is damaged or missing: omg factory attention' } });
        expect(e.starts).toEqual([]);
    });
    it('at most one run per tick: the started run in flight keeps the next tick from starting another', async () => {
        // The started engine writes its state and its ledger record (a state without one is untrusted: never idle either).
        const e = engine({ after: () => { save(moveTo(issueRun(1), 'implement', 'lane lost', T0)); engineWroteAll(root, `${root}-ledger`); } });
        let stop = () => { };
        let sleeps = 0;
        const code = await poll(scripted().exec, { json: true, prs: false }, on(e, {
            onStop: (h) => { stop = h; return () => { }; },
            sleep: async () => { if (++sleeps === 2)
                stop(); },
        }));
        expect(code).toBe(0);
        expect(e.starts).toHaveLength(1);
        expect(ticks().map((t) => t.autoStart.started)).toEqual([true, false]);
        expect(ticks()[1].autoStart).toEqual({ started: false, reason: 'a run is in flight' });
    });
    it('a busy outcome (exit 6: another engine holds the checkout or the item) renders as busy, not as a failure', async () => {
        expect(await poll(scripted().exec, { once: true }, on(engine({ parsed: true, next: null, exitCode: 6 })))).toBe(0);
        expect(out.join('\n')).toContain('auto-start: omg factory run --next was busy (another engine holds this checkout or the item; retried next tick), exit 6');
    });
    it('an unreadable outcome renders "outcome unreadable", never "found nothing runnable", and the audit logs no next', async () => {
        expect(await poll(scripted().exec, { once: true, json: true }, on(engine({ parsed: false, next: null, exitCode: 1 })))).toBe(0);
        expect(ticks()[0].autoStart).toMatchObject({ started: true, parsed: false, next: null, exitCode: 1 });
        const done = readFileSync(pollAuditPath(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((a) => a.kind === 'auto-start-done');
        expect(done).toHaveLength(1);
        expect(done[0]).toMatchObject({ outcome: 'unreadable', exitCode: 1 });
        expect('next' in done[0]).toBe(false);
        out.length = 0;
        expect(await poll(scripted().exec, { once: true }, on(engine({ parsed: false, next: null, exitCode: 1 })))).toBe(0);
        expect(out.join('\n')).toContain('auto-start: omg factory run --next outcome unreadable, exit 1');
        expect(out.join('\n')).not.toContain('found nothing runnable');
    });
    describe('defaultPollBudget (fails closed)', () => {
        const ledger = (credits) => {
            mkdirSync(join(root, '.omg', 'state'), { recursive: true });
            writeFileSync(join(root, '.omg', 'state', 'budget-ledger.json'), JSON.stringify({
                version: 1, since: T0, sessions: { s1: { credits, premiumRequests: 0, source: 'measured', detail: 'x', updatedAt: T0 } }, teams: {}, notified: {},
            }));
        };
        const limit = (softLimit) => ({ budget: { softLimit } });
        const gate = (l, env = {}) => defaultPollBudget(() => ({ trustedUser: l.trustedUser, base: l.base, project: l.project }), env)(root);
        it('reads budget.softLimit from the user config, then the base branch', () => {
            ledger(4.5);
            expect(gate({ trustedUser: limit(5) })).toBeNull();
            expect(gate({ base: limit(5) })).toBeNull();
            ledger(5);
            expect(gate({ trustedUser: limit(5) })).toMatch(/AI credits used \(5\.00\) reached budget\.softLimit 5/);
            expect(gate({ base: limit(5) })).toMatch(/reached budget\.softLimit 5/);
            // The user config wins over the base branch.
            expect(gate({ trustedUser: limit(10), base: limit(5) })).toBeNull();
        });
        it('a project layer raising the limit does not raise it; lowering it lowers it', () => {
            ledger(5);
            expect(gate({ trustedUser: limit(5), project: limit(100) })).toMatch(/reached budget\.softLimit 5 /);
            expect(gate({ base: limit(5), project: limit(100) })).toMatch(/reached budget\.softLimit 5 /);
            ledger(3);
            expect(gate({ trustedUser: limit(5) })).toBeNull();
            expect(gate({ trustedUser: limit(5), project: limit(2) })).toMatch(/AI credits used \(3\.00\) reached budget\.softLimit 2 /);
        });
        it('no trusted softLimit blocks the start, even with a project value', () => {
            ledger(0);
            expect(gate({})).toBe('autoStart needs budget.softLimit (user config or base branch)');
            expect(gate({ project: limit(5) })).toBe('autoStart needs budget.softLimit (user config or base branch)');
            expect(gate({ trustedUser: limit(-1) })).toMatch(/user config: budget\.softLimit must be a positive number/);
        });
        it('the env kill switch blocks the start instead of opening the gate', () => {
            ledger(0);
            expect(gate({ trustedUser: limit(5) }, { OMC_BUDGET_GOVERNOR: '0' })).toBe('the budget governor is off (OMC_BUDGET_GOVERNOR=0); autoStart needs it on');
            expect(gate({}, { OMC_BUDGET_GOVERNOR: '0' })).toMatch(/OMC_BUDGET_GOVERNOR=0/);
        });
        it('an invalid or corrupt ledger blocks the start; a missing one is empty', () => {
            expect(gate({ trustedUser: limit(5) })).toBeNull();
            mkdirSync(join(root, '.omg', 'state'), { recursive: true });
            writeFileSync(join(root, '.omg', 'state', 'budget-ledger.json'), '{ corrupt');
            expect(gate({ trustedUser: limit(5) })).toMatch(/^the budget ledger is unreadable .*budget-ledger\.json/);
            writeFileSync(join(root, '.omg', 'state', 'budget-ledger.json'), JSON.stringify({ version: 2, since: T0 }));
            expect(gate({ trustedUser: limit(5) })).toMatch(/^the budget ledger is unreadable/);
        });
        it('the factory.run limits must resolve', () => {
            ledger(0);
            expect(gate({ trustedUser: { ...limit(5), factory: { run: { laneMaxCredits: 0 } } } })).toMatch(/laneMaxCredits 0 is below the Copilot CLI minimum/);
        });
        it('runFactoryPoll wires it by default: the working tree alone cannot satisfy it', async () => {
            const e = engine();
            expect(await poll(scripted().exec, { once: true, json: true }, on(e, { budget: undefined, projectConfig: () => ({ ...LABEL, ...limit(5) }) }))).toBe(0);
            expect(ticks()[0].autoStart).toEqual({ started: false, reason: 'autoStart needs budget.softLimit (user config or base branch)' });
            expect(e.starts).toEqual([]);
        });
    });
    it('contract: the real `omg factory run --next --json` documents (next, message, error) parse', () => {
        const state = issueRun(7);
        const outcome = { exitCode: 3, phase: state.phase, state, message: 'parked at awaiting-human: merge', mergeCommand: 'gh pr merge 9' };
        expect(parseRunNextOutcome(factoryRunJson.outcome(outcome, 7))).toEqual({ parsed: true, next: 7, message: 'parked at awaiting-human: merge' });
        expect(parseRunNextOutcome(factoryRunJson.nothingRunnable({ runnable: 0, 'needs-plan': 1, blocked: 2 }))).toEqual({ parsed: true, next: null, message: 'nothing runnable' });
        expect(parseRunNextOutcome(factoryRunJson.error('--next needs the forge config (omg factory setup)'))).toEqual({ parsed: true, next: null, message: '--next needs the forge config (omg factory setup)' });
        // A parked run's gate name rides along (only as a plain token).
        const parked = { exitCode: 4, phase: state.phase, state, gate: { name: 'quota-exceeded', reason: 'r', at: 'x' }, message: 'awaiting-human: quota-exceeded: r' };
        expect(parseRunNextOutcome(factoryRunJson.outcome(parked, 7))).toEqual({ parsed: true, next: 7, message: 'awaiting-human: quota-exceeded: r', gate: 'quota-exceeded' });
        expect(parseRunNextOutcome(JSON.stringify({ message: 'm', gate: { name: 'Bad Gate\u001b' } }))).toEqual({ parsed: true, next: null, message: 'm' });
        // Truncated or foreign stdout is not an outcome.
        expect(parseRunNextOutcome(factoryRunJson.outcome(outcome, 7).slice(0, 40)).parsed).toBe(false);
        expect(parseRunNextOutcome('')).toEqual({ parsed: false, next: null, message: 'no outcome on stdout' });
        expect(parseRunNextOutcome('[1]').parsed).toBe(false);
    });
    it('autoStartTimeoutMs: the run wall time plus one lane and one gates phase, plus 30 min', () => {
        expect(autoStartTimeoutMs({ ...DEFAULT_FACTORY_RUN_LIMITS })).toBe((240 + 30 + 90 + 30) * MIN);
        expect(autoStartTimeoutMs({ ...DEFAULT_FACTORY_RUN_LIMITS, maxRunWallTimeMs: 60 * MIN, laneTimeoutMs: 10 * MIN, gatesTimeoutMs: 20 * MIN })).toBe(120 * MIN);
    });
    describe('defaultPollAutoStart', () => {
        const script = () => join(root, 'fake-omg.cjs');
        it('a child `<entry> factory run --next --json` in the root; the outcome is read from its stdout', async () => {
            writeFileSync(script(), 'process.stdout.write(JSON.stringify({ ok: false, next: 7, message: process.argv.slice(2).join(" ") + " @ " + process.cwd() }, null, 2)); process.exit(3);\n');
            const r = await defaultPollAutoStart(script())({ root });
            expect(r).toMatchObject({ exitCode: 3, parsed: true, next: 7 });
            expect(r.message).toMatch(/^factory run --next --json @ /);
            writeFileSync(script(), 'process.stdout.write("garbage"); process.exit(1);\n');
            expect(await defaultPollAutoStart(script())({ root })).toEqual({ exitCode: 1, parsed: false, next: null, message: 'no outcome on stdout' });
            expect(await defaultPollAutoStart('')({ root })).toMatchObject({ exitCode: 1, parsed: false, next: null });
        });
        it('a truncated stdout is unreadable', async () => {
            writeFileSync(script(), 'const big = "x".repeat(5 * 1024 * 1024); process.stdout.write(JSON.stringify({ ok: true, next: 3, message: big }), () => process.exit(0));\n');
            expect(await defaultPollAutoStart(script())({ root })).toMatchObject({ exitCode: 0, parsed: false, next: null, message: expect.stringMatching(/exceeded/) });
        });
        it('a spawn error resolves (never rejects)', async () => {
            writeFileSync(script(), 'process.exit(0);\n');
            expect(await defaultPollAutoStart(script())({ root: join(root, 'missing') })).toMatchObject({ exitCode: 1, parsed: false, next: null, message: expect.stringMatching(/^omg factory run --next did not start: /) });
        });
        it('past its limit the child gets SIGTERM, then SIGKILL after the grace', async () => {
            // It ignores SIGTERM where it can (POSIX), so the grace's SIGKILL ends it; on Windows SIGTERM already ends it.
            writeFileSync(script(), 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);\n');
            const r = await defaultPollAutoStart(script(), { timeoutMs: () => 300, graceMs: 300 })({ root });
            expect(r).toMatchObject({ exitCode: 1, parsed: false, next: null, message: expect.stringMatching(/ran past its 0 min limit and was stopped \(ended by SIG(?:TERM|KILL)\)$/) });
        });
        it.skipIf(process.platform === 'win32')('past its limit the SIGKILL reaches the child\'s own children (the process group)', async () => {
            // The child ignores SIGTERM and leaves a grandchild that does too; only the group's SIGKILL ends the grandchild.
            const pidFile = join(root, 'grandchild.pid');
            writeFileSync(script(), `process.on("SIGTERM", () => {});
const { spawn } = require("child_process");
const g = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: "ignore" });
require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));
setInterval(() => {}, 1000);
`);
            const r = await defaultPollAutoStart(script(), { timeoutMs: () => 1500, graceMs: 300 })({ root });
            expect(r.message).toMatch(/was stopped \(ended by SIGKILL\)$/);
            const pid = Number(readFileSync(pidFile, 'utf8'));
            let alive = true;
            for (let i = 0; i < 20 && alive; i++) {
                try {
                    process.kill(pid, 0);
                    await new Promise((res) => setTimeout(res, 100));
                }
                catch {
                    alive = false;
                }
            }
            if (alive)
                process.kill(pid, 'SIGKILL');
            expect(alive).toBe(false);
        });
        it('forwards poll\'s stop signal to the child and reports a child ended by a signal', async () => {
            writeFileSync(script(), 'setInterval(() => {}, 1000); process.stdout.write("");\n');
            let forward;
            let unsubscribed = false;
            const run = defaultPollAutoStart(script(), { signals: (f) => { forward = f; return () => { unsubscribed = true; }; } })({ root });
            await new Promise((r) => setTimeout(r, 300));
            forward('SIGTERM');
            expect(await run).toEqual({ exitCode: 1, parsed: false, next: null, message: 'no outcome on stdout (ended by SIGTERM)' });
            expect(unsubscribed).toBe(true);
        });
    });
});
describe('omg factory poll: the parallel auto-start needs the user config opt-in (review-487b F-1)', () => {
    it('maxConcurrent and layout committed only on the base start one ordinary run (no --parallel), silently; with the user opt-in the base key counts', () => {
        const err = [];
        const base = { factory: { run: { maxConcurrent: 3, layout: 'private' } } };
        expect(pollParallel(null, base, (m) => err.push(m))).toBeUndefined();
        expect(pollParallel({ factory: { intake: { autoStart: true } } }, base, (m) => err.push(m))).toBeUndefined();
        expect(err).toEqual([]);
        // The CLI's rule: the user config sets layout "private" (or maxConcurrent / maxInFlightCredits); the base supplies the rest.
        expect(pollParallel({ factory: { run: { layout: 'private' } } }, base, (m) => err.push(m))).toBe(3);
        expect(pollParallel({ factory: { run: { maxConcurrent: 2, layout: 'private' } } }, base, (m) => err.push(m))).toBe(2);
        expect(err).toEqual([]);
    });
});
//# sourceMappingURL=poll.test.js.map