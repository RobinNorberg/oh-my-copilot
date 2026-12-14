import type { CopilotRunSandboxState } from '../../../copilot-run/sandbox.js';
import type { CopilotRunSessionError } from '../../../copilot-run/session-error.js';
/** A write lane's record on a host that confirmed the sandbox, with the default writeNetwork. */
export declare const ENFORCED_SANDBOX: CopilotRunSandboxState;
import { gitIn } from '../../../copilot-run/__tests__/fake-sdk.js';
import { type Exec, type ExecResult } from '../../../ship/exec.js';
import type { FactoryEngineOptions, LaneProcessOps } from '../engine.js';
import type { LaneTreeProof } from '../lane-procs.js';
import { type LocalGateRunner } from '../local-gate.js';
import type { GateConfigLoader } from '../prepare.js';
import type { SandboxRunner } from '../sandbox-exec.js';
import { type LaneBackend, type LaneProcess, type LaneResult, type LaneSandboxIntent, type LaneStartInput, type LaneState } from '../lane.js';
export { gitIn };
export interface LaneCtx {
    input: LaneStartInput;
    worktree: string;
    branch: string;
    baseSha: string;
    /** Main checkout. */
    root: string;
}
export interface LaneOutcome {
    state?: LaneState;
    finalText?: string;
    credits?: number;
    error?: string;
    /** wait() throws LaneLostError (the job vanished with its process). */
    lost?: boolean;
    /** The lane's sandbox record; a write lane's default is enforced without network (a confirmed host); null = no record. */
    sandbox?: CopilotRunSandboxState | null;
    /** The worktree the result names (default: the lane's own; a backend naming another one). */
    reportWorktree?: string;
    /** The model the session reports (default: none reported). */
    model?: string;
    /** The result carries no change summary (git could not tell). */
    noChanges?: boolean;
    /** The runtime error the session ended on (copilot_run snapshot.sessionError). */
    sessionError?: CopilotRunSessionError;
}
/** A script may be async (a lane that awaits its beforeSandboxedSession). */
export type LaneScript = (ctx: LaneCtx) => LaneOutcome | void | Promise<LaneOutcome | void>;
export declare class FakeLanes implements LaneBackend {
    private readonly root;
    private readonly scripts;
    private readonly runningPolls;
    readonly kind: "local-sdk";
    readonly started: LaneStartInput[];
    readonly cancelled: string[];
    /** Called on every wait() that still reports `running`. */
    onRunningPoll: (remoteId: string) => void;
    /** The result's lastEventAt (the session's last event); undefined = the backend cannot tell (no idle check). */
    lastEventAt: (remoteId: string) => string | null | undefined;
    /** LaneBackend.laneSandbox: the sandbox the engine's write prompts describe (unset: not known, no rule). */
    laneSandbox?: (root: string) => LaneSandboxIntent | null;
    private readonly jobs;
    /** `scripts` is consumed in start order; `runningPolls[i]` makes lane i report `running` that many times first. */
    /** '' for the first backend on a repository, then `-g2`, `-g3`, ... */
    private readonly suffix;
    constructor(root: string, scripts: LaneScript[], runningPolls?: number[]);
    start(input: LaneStartInput): Promise<{
        remoteId: string;
    }>;
    private result;
    poll(remoteId: string): Promise<LaneResult>;
    wait(remoteId: string, _timeoutMs: number): Promise<LaneResult>;
    /** cancel() throws a plain error (the backend cannot tell whether the job stopped). */
    cancelFails: boolean;
    /** 'completed': the job finished before cancel() reached it (its script runs; the terminal snapshot is completed). */
    cancelFinds: 'completed' | undefined;
    cancel(remoteId: string): Promise<{
        supported: boolean;
        result: LaneResult;
    }>;
}
/** The fake Copilot child of a job: a pid no real process has, with a fake start identity. */
export declare const fakeProcess: (remoteId: string) => LaneProcess;
/**
 * A scripted process seam (FactoryEngineOptions.processes): every child is
 * dead unless listed in `live` (killed by terminate only when `killable`) or
 * `unknown`. Records the pids it checked and killed.
 */
export declare class FakeProcesses implements LaneProcessOps {
    readonly live: Set<number>;
    readonly unknown: Set<number>;
    killable: boolean;
    readonly checked: number[];
    readonly killed: number[];
    state(p: LaneProcess): Promise<'live' | 'dead' | 'mismatch' | 'unknown'>;
    terminate(p: LaneProcess): Promise<void>;
    /** What treeGone answers (default: the tree is gone); `trees` records each call's worktree. */
    tree: LaneTreeProof;
    readonly trees: (string | null)[];
    treeGone(_p: LaneProcess | null | undefined, worktree: string | null): Promise<LaneTreeProof>;
}
/** Lane scripts. A write lane leaves its change uncommitted: the engine commits it (lane-commit.ts). */
export declare const commitFile: (path: string, content?: string, credits?: number) => LaneScript;
export declare const noCommit: LaneScript;
/** A lane whose session failed on the exhausted Copilot quota (HTTP 402) before any model turn: what copilot_run reports. */
export declare const QUOTA_RESET = "2026-12-01T00:00:00.000Z";
export declare const quotaLane: LaneScript;
export declare function verdictBlock(verdict: 'approve' | 'request-changes', sha: string, findings?: unknown[], notes?: string): string;
/** A review lane answering for the sha it was started at; `tamper` runs in the lane first. */
export declare const review: (verdict: "approve" | "request-changes", findings?: unknown[], tamper?: (ctx: LaneCtx) => void) => LaneScript;
export declare const ISSUE = 7;
export declare const REPO_URL = "https://github.com/o/r";
export declare const PR = 42;
export interface Harness {
    dir: string;
    root: string;
    bare: string;
    /** Engine ledger directory, outside the repo (FactoryEngineOptions.ledgerDir). */
    ledgerDir: string;
    exec: Exec;
    /** Commands as the engine built them, with the git hardening prefix (`-c k=v` pairs) left out. */
    calls: string[];
    /** Every command as it reached the exec seam, with its env. */
    raw: Array<{
        cmd: string;
        args: string[];
        env?: Readonly<Record<string, string>>;
    }>;
    /** Called with each recorded call before it runs (tests plant late changes here). */
    onCall?: (call: string) => void;
    gh: {
        /** `author` defaults to the repository owner (`o`, a trusted body author). */
        issue: {
            title: string;
            body: string;
            state: string;
            author?: {
                login: string;
            };
            comments: Array<{
                body: string;
                authorAssociation?: string;
                author?: {
                    login: string;
                };
            }>;
        };
        prCreated: boolean;
        /** The run's branch on the bare remote that `gh pr view` reports (default `factory/issue-<ISSUE>`). */
        branch: string;
        /** Override what `gh pr view` reports as the head (default: the bare remote's factory branch). */
        headOverride?: string;
        /** The PR's recorded baseRefOid `gh pr view` reports (default: the bare remote's dev); the branch read reports the live tip. */
        baseRefOid?: string;
        /** Heads `gh pr view` reports first, one per call (GitHub still showing an older push). */
        headSequence: string[];
        /** `mergeable` answers of the mergeability read (`--json headRefOid,mergeable,...`), one per read, the last repeats (default MERGEABLE). */
        mergeable?: string[];
        openPrs: number[];
        /** `gh pr ready` ran (the PR is no longer a draft). */
        ready: boolean;
        /** The human merged the PR on GitHub. */
        merged: boolean;
        /** One entry per `gh pr checks` call (the last one repeats); `gh run list` returns the runs of the last entry read. */
        gates: GatesRead[];
        /** `gh run view --job <id> --log` output by job id. */
        logs: Record<string, string>;
        /**
         * The human review GraphQL read (`gh api graphql`): the pullRequest part
         * at the PR's current head (default: no reviews, requests or threads), or
         * a whole ExecResult.
         */
        reviews?: (head: string) => Record<string, unknown> | ExecResult;
        /** Any other `gh api --hostname <h> --method GET <path>` read by path (undefined = unscripted). */
        api?: (path: string) => ExecResult | undefined;
    };
    /** `node <script> ...` (prepare's tsc / eslint / vitest / inventory): exit 0 unless scripted. */
    node: (args: string[]) => ExecResult;
}
export interface GatesRead {
    checks: Array<{
        name: string;
        state: string;
        link?: string;
    }>;
    runs: Array<{
        databaseId: number;
        status: string;
        conclusion?: string;
        workflowName?: string;
    }>;
}
/** One required check `Test` from Actions run 100 (job 200), and that run. */
export declare const greenGates: (runId?: number) => GatesRead;
export declare const pendingGates: (runId?: number) => GatesRead;
export declare const failedGates: (runId?: number) => GatesRead;
/** Ship's gate config without a fetch: the one required check `Test`, no advisory checks, no known-flaky tests. */
export declare const testGateConfig: GateConfigLoader;
/**
 * A restore graph (dgspec) as `dotnet msbuild -t:GenerateRestoreGraphFile`
 * writes it in `root`: each project (a repository path) with `sources`
 * (absolute, or a path relative to `root` made absolute), nuget.org by default.
 */
export declare function fakeRestoreGraph(root: string, sources?: readonly string[], projects?: readonly string[]): string;
/**
 * The engine tests' OS sandbox: every command counts as run in the attested
 * sandbox. A prepare check runs through the test's exec seam (as the
 * unsandboxed engine ran it), the local gate through the test's gate runner
 * or else the engine's plain one (a runner whose executable cannot start
 * gives no verdict), and a base
 * calibration passes without running anything. Tests of the sandbox
 * decisions themselves pass their own runner.
 */
export declare function attestedSandbox(exec: () => Exec, gate?: () => LocalGateRunner | undefined): SandboxRunner;
/**
 * Engine options with the test sandbox (attestedSandbox over the options'
 * own exec and gate runner) and no user config for factory.run.sandbox.gates,
 * unless `over` sets either (a `gateSandbox: undefined` there means none).
 */
export declare function withTestSandbox(o: FactoryEngineOptions, over?: Partial<FactoryEngineOptions>): FactoryEngineOptions;
/** `<dir>/remote.git` (bare) and `<dir>/repo` on `dev` tracking it; `.omg/` ignored. */
export declare function harness(prefix?: string): Harness;
export declare function remoteHead(h: Harness): string | null;
//# sourceMappingURL=fake-lanes.d.ts.map