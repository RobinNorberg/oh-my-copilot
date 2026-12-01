/**
 * `omg factory bench`: measure the factory on a fixed set of seeded issues
 * against the local forge (src/factory/bench/). `init` makes the fixture,
 * `run` drives the engine over it (--fake: scripted lanes, no cost; --live:
 * real Copilot, only with --max-requests) and scores it, `compare` diffs two
 * results files.
 */
import { Command } from 'commander';
import { type BenchResults } from '../../factory/bench/score.js';
/** `bench run` exit code when the bench stopped because the Copilot quota ran out (the results are incomplete). */
export declare const EXIT_BENCH_INCOMPLETE = 3;
/**
 * `bench run`'s exit code: 3 when the quota stopped it or left issues `not-run:quota` (incomplete, whatever passed;
 * an earlier stop reason may be the recorded one), else 0 when every issue passed, else 1.
 */
export declare const benchRunExitCode: (r: Pick<BenchResults, "stopped" | "totals">) => number;
export declare function factoryBenchCommand(deps?: {
    sandboxProblem?: () => string | null;
}): Command;
//# sourceMappingURL=factory-bench.d.ts.map