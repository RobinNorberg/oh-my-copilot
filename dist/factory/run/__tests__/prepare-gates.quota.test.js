/**
 * The quota park for the lanes after the PR exists: a ci-fix and a
 * conflict-fix lane that failed on the exhausted Copilot quota park at
 * quota-exceeded with no fresh retry, and the rerun runs the same step
 * (the same CI-fix round, the same conflict-fix round).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { QUOTA_EXCEEDED_GATE, readFactoryState } from '../state.js';
import { commitFile, failedGates, greenGates, ISSUE, quotaLane, review } from './fake-lanes.js';
import { scaleTiming } from '../../../__tests__/helpers/platform.js';
import { h, usePrepareGatesHarness, run, moveBase, PREPARE_VIEW, before, pushes } from './prepare-gates-harness.js';
vi.setConfig({ testTimeout: scaleTiming(180_000) });
usePrepareGatesHarness();
const ids = (started) => started.map((s) => s.laneId.replace(`issue-${ISSUE}-`, ''));
describe('a ci-fix or conflict-fix lane that failed on the Copilot quota', () => {
    it('ci-fix: parks quota-exceeded with no retry; the rerun runs the same CI-fix round', async () => {
        h.gh.gates = [failedGates(100), greenGates(101)];
        h.gh.logs['200'] = 'Test\tRun tests\t2026-10-27T10:00:00.0000000Z  FAIL  src/greet.test.ts > greet > returns hi\n';
        const first = run([commitFile('src/greet.ts', 'x\n'), review('approve'), quotaLane]);
        const out = await first.done;
        expect(out.gate?.name, out.message).toBe(QUOTA_EXCEEDED_GATE);
        expect(ids(first.lanes.started)).toEqual(['implement-1', 'review-1', 'ci-fix-1']);
        const s = readFactoryState(h.root, ISSUE);
        expect(s.phase).toBe('ci-fix');
        expect(s.retries).toEqual({});
        expect(s.ciFixRounds).toBe(1);
        expect(s.gate?.reason).toMatch(/^ci-fix lane issue-\d+-ci-fix-1: the Copilot quota is exhausted/);
        const second = run([commitFile('src/greet.ts', 'hi\n'), review('approve')]);
        const resumed = await second.done;
        expect(resumed.gate?.name, resumed.message).toBe('merge');
        expect(ids(second.lanes.started)).toEqual(['ci-fix-2', 'review-2']);
        expect(readFactoryState(h.root, ISSUE).ciFixRounds).toBe(1);
    });
    it('conflict-fix: parks quota-exceeded with no retry and nothing pushed; the rerun resolves the conflict', async () => {
        before(PREPARE_VIEW, () => { moveBase('README.md', 'base side\n'); });
        const resolve = ({ worktree }) => {
            writeFileSync(join(worktree, 'README.md'), 'both sides\n');
            return { finalText: 'Merged.' };
        };
        const first = run([commitFile('README.md', 'lane side\n'), review('approve'), quotaLane]);
        const out = await first.done;
        expect(out.gate?.name, out.message).toBe(QUOTA_EXCEEDED_GATE);
        expect(ids(first.lanes.started)).toEqual(['implement-1', 'review-1', 'conflict-fix-1']);
        expect(pushes()).toHaveLength(1);
        const s = readFactoryState(h.root, ISSUE);
        expect(s.phase).toBe('conflict-fix');
        expect(s.retries).toEqual({});
        const second = run([resolve, review('approve')]);
        const resumed = await second.done;
        expect(resumed.gate?.name, resumed.message).toBe('merge');
        expect(ids(second.lanes.started)).toEqual(['conflict-fix-2', 'review-2']);
    });
});
//# sourceMappingURL=prepare-gates.quota.test.js.map