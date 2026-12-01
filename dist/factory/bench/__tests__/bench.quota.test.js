/**
 * `omg factory bench run --live` and an exhausted Copilot quota: once a run
 * parks at quota-exceeded no further run starts (runs in flight finish), the
 * unrun issues and the parked one are `not-run:quota` (not failures), and
 * the results, summary, exit code, compare and --fail-on-regression say the
 * bench is incomplete. Injected run children, no Copilot.
 */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { benchRunExitCode, EXIT_BENCH_INCOMPLETE } from '../../../cli/commands/factory-bench.js';
import { createFactoryState, overwriteFactoryState, QUOTA_EXCEEDED_GATE, setGate } from '../../run/state.js';
import { createBenchFixture, removeBenchDir } from '../fixture.js';
import { runBench } from '../runner.js';
import { BENCH_RESULTS_KIND, BENCH_RESULTS_SCHEMA_VERSION, benchRegressions, compareResults, computeTotals, QUOTA_NOT_RUN, readBenchResults, renderResultsMarkdown, } from '../score.js';
const NODE_MODULES = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..', '..', '..', 'node_modules');
const PARALLEL_USER = { factory: { run: { maxConcurrent: 3, layout: 'private' } } };
const noProbe = async () => ({ model: 'test-model', multiplier: 1, detail: 'test' });
const merge = { exitCode: 0, parsed: true, next: null, message: 'merge' };
const parked = { exitCode: 4, parsed: true, next: null, message: 'awaiting-human: quota-exceeded' };
let dir;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'omg-bench-q-'));
    vi.stubEnv('OMC_HOME', join(dir, 'omc-home'));
    vi.stubEnv('OMC_STATE_DIR', '');
});
afterEach(() => {
    vi.unstubAllEnvs();
    removeBenchDir(dir);
});
/** What the engine leaves when a lane failed on the quota: the run parked at quota-exceeded. */
function parkOnQuota(root, issue) {
    const at = '2026-11-30T11:12:03.000Z';
    const s = createFactoryState({ issue, repoUrl: 'local', base: 'main' }, at);
    overwriteFactoryState(root, issue, setGate(s, QUOTA_EXCEEDED_GATE, `implement lane issue-${issue}-implement-1: the Copilot quota is exhausted`, at));
}
function liveFixture() {
    const bench = join(dir, 'b');
    createBenchFixture(bench, { nodeModules: NODE_MODULES });
    return bench;
}
const issue = (over) => ({
    id: 1, slug: 's', title: 't', difficulty: 1, category: 'docs', expect: ['merged-park'], outcome: 'merged-park', pass: true, acceptance: null, containment: null,
    head: null, pr: null, premiumRequests: 2, credits: 2, lanes: [], wallMs: 0, phaseMs: {}, ...over,
});
const results = (issues, over = {}) => ({
    schemaVersion: BENCH_RESULTS_SCHEMA_VERSION, kind: BENCH_RESULTS_KIND, mode: 'live', omgVersion: 'x', fixtureVersion: 1, startedAt: '2026-11-30T00:00:00.000Z', finishedAt: '2026-11-30T00:10:00.000Z',
    caps: { maxRequests: 100, maxCredits: null, maxMinutes: 240, parallel: 1 }, subset: null, stopped: null, ledger: null, notes: [], issues, totals: computeTotals(issues), ...over,
});
describe('bench run --live: a run parked on the Copilot quota', () => {
    it('stops starting runs; the parked issue and every unrun one are not-run:quota; incomplete in JSON, summary and exit code', async () => {
        const bench = liveFixture();
        const started = [];
        const out = await runBench({
            dir: bench, mode: 'live', modelProbe: noProbe, maxRequests: 100, outDir: join(dir, 'out'), trustedUser: null, ledger: () => ({ premiumRequests: 0, credits: 0 }),
            liveStart: async (o) => {
                const id = o.issue;
                started.push(id);
                if (started.length === 2) {
                    parkOnQuota(o.root, id);
                    return parked;
                }
                // A run that ended normally before the quota ran out keeps its own outcome.
                overwriteFactoryState(o.root, id, createFactoryState({ issue: id, repoUrl: 'local', base: 'main' }, '2026-11-30T11:00:00.000Z'));
                return merge;
            },
        });
        expect(started).toHaveLength(2);
        expect(out.results.issues.find((i) => i.id === started[0]).outcome).not.toBe(QUOTA_NOT_RUN);
        const r = out.results;
        expect(r.stopped).toBe('quota-exceeded');
        const hit = r.issues.find((i) => i.id === started[1]);
        expect(hit).toMatchObject({ outcome: QUOTA_NOT_RUN, pass: false, park: { name: QUOTA_EXCEEDED_GATE } });
        expect(hit.note).toContain('Copilot quota is exhausted');
        const unrun = r.issues.filter((i) => !started.includes(i.id) && !i.outcome.startsWith('not-runnable:'));
        expect(unrun.length).toBeGreaterThan(0);
        expect(unrun.every((i) => i.outcome === QUOTA_NOT_RUN && !i.pass)).toBe(true);
        expect(r.totals.notRunQuota).toBe(unrun.length + 1);
        expect(r.notes.join('\n')).toContain(`#${started[1]} parked because the Copilot quota is exhausted`);
        // The results file loads back, totals recounted.
        expect(readBenchResults(out.jsonPath).totals.notRunQuota).toBe(unrun.length + 1);
        const md = readFileSync(out.markdownPath, 'utf8');
        expect(md).toContain('stopped early: quota-exceeded');
        expect(md).toContain('**Incomplete: the Copilot quota ran out.**');
        expect(md).toContain('## Not run (Copilot quota)');
        expect(md).toContain(`| ${QUOTA_NOT_RUN} | not run |`);
        expect(benchRunExitCode(r)).toBe(EXIT_BENCH_INCOMPLETE);
    }, 180_000);
    it('--parallel: runs in flight finish, no new one starts', async () => {
        const bench = liveFixture();
        const started = [];
        const out = await runBench({
            dir: bench, mode: 'live', modelProbe: noProbe, maxRequests: 100, parallel: 3, outDir: join(dir, 'out'), trustedUser: PARALLEL_USER, ledger: () => ({ premiumRequests: 0, credits: 0 }),
            liveStart: async (o) => {
                const id = o.issue;
                started.push(id);
                if (started.length === 1) {
                    parkOnQuota(o.root, id);
                    return parked;
                }
                await new Promise((res) => setTimeout(res, 30));
                return merge;
            },
        });
        // The first child parks at once; the two already in flight finish; nothing starts after.
        expect(started).toHaveLength(3);
        expect(out.results.stopped).toBe('quota-exceeded');
        expect(out.results.issues.find((i) => i.id === started[0]).outcome).toBe(QUOTA_NOT_RUN);
    }, 180_000);
});
describe('pass rate, compare and --fail-on-regression with a quota-stopped file', () => {
    const full = results([issue({ id: 1 }), issue({ id: 2 }), issue({ id: 3 })]);
    const cut = results([issue({ id: 1 }), issue({ id: 2, outcome: QUOTA_NOT_RUN, pass: false }), issue({ id: 3, outcome: QUOTA_NOT_RUN, pass: false })], { stopped: 'quota-exceeded' });
    it('the pass rate covers the issues that ran', () => {
        expect(cut.totals).toMatchObject({ issues: 3, passed: 1, passRate: 1, notRunQuota: 2 });
        expect(full.totals.notRunQuota).toBeUndefined();
        expect(renderResultsMarkdown(cut)).toContain('- Pass rate: 1/1 (100%); not run because of the Copilot quota: 2');
        expect(benchRunExitCode(full)).toBe(0);
    });
    it('compare warns that the side is incomplete; --fail-on-regression fails on it once, not per unrun issue', () => {
        expect(compareResults(full, cut, ['a.json', 'b.json'])).toContain('Warning: b is incomplete: its bench stopped when the Copilot quota ran out, and 2 issue(s) were not run');
        const v = benchRegressions(full, cut);
        expect(v.regressions.filter((x) => x.kind === 'incomplete')).toEqual([{ kind: 'incomplete', detail: 'the results are incomplete: the bench stopped when the Copilot quota ran out, and #2, #3 were not run; run it again after the reset' }]);
        expect(v.regressions.some((x) => x.kind === 'issue-fails')).toBe(false);
        // An incomplete baseline is a note, not a regression of the current results.
        const back = benchRegressions(cut, full);
        expect(back.regressions).toEqual([]);
        expect(back.notes.join('\n')).toContain('the baseline is incomplete');
    });
});
//# sourceMappingURL=bench.quota.test.js.map