/**
 * `copilot_run_*` jobs: one headless Copilot SDK session per job, started from
 * an MCP tool so Claude Code (or any MCP client) can hand a task to Copilot
 * and review the result.
 *
 * A job runs inside the MCP server process (jobs are in memory and end with
 * it). Its session reuses the SDK team worker setup: the SDK loader and
 * runtime binary of the smoke driver, a per-job COPILOT_HOME with the copied
 * login identity (copilot-session-env.ts), and the worker permission policy
 * (sdk-policy.ts) with writes confined to the job's working directory.
 *
 * Safety:
 * - `start` refuses unless OMG_COPILOT_RUN_ALLOW=1 is set in the server env,
 *   or an in-process caller passes `allowLive` (never reachable from MCP);
 *   the session never inherits the env var;
 * - the OS sandbox (sandbox.ts): applied when the host supports it; a review
 *   session without a confirmed sandbox gets no shell tool, a write session
 *   refuses (`sandbox-unavailable`) unless `writeUnsandboxed: "detect-only"`,
 *   and a shell call the runtime reports as not sandboxed, or a sandbox state
 *   change that switches a confirmed sandbox off, stops the session
 *   (`sandbox-escaped`); every sandbox bypass request is rejected;
 * - the runtime env is an allowlist with the profile variables relocated to
 *   the job's home (allowlistSessionEnv);
 * - profile `review` denies the write tool, runs only shell commands on the
 *   read-only allowlist (src/team/shell-allowlist.ts), and keeps the
 *   {@link REVIEW_SHELL_DENY_PATTERNS} denylist as an extra layer;
 * - the budget governor (src/budget) is asked first, like an `omg team`
 *   launch of one copilot worker, and the spend is recorded in the ledger
 *   (live estimate, then the `session.shutdown` totals);
 * - isolation `worktree` (default) runs Copilot in a new git worktree and
 *   branch (src/team/git-worktree.ts, team name {@link WORKTREE_TEAM}); the
 *   caller's tree is used only with isolation `none`;
 * - writes to the ship merge-rule files (PROTECTED_PATHS plus a configured
 *   ship.knownFlakyFile) are refused;
 * - a credit cap, a job timeout and cancel all abort the session; so does the
 *   server's shutdown (stopAll);
 * - at most {@link MAX_RUNNING_JOBS} jobs run at once;
 * - `cleanup` removes a job's worktree only when it is clean and holds no
 *   commit the repository HEAD lacks (removeWorkerWorktree refuses otherwise);
 *   ignored files in it (build output, .env) go with it, links (a junctioned
 *   node_modules) are unlinked first so their targets survive.
 */
import { type UsageRecord } from '../budget/ledger.js';
import { type LoadedSdk } from '../smoke/copilot-sdk-driver.js';
import { hostGitHardeningArgs } from '../team/git-worktree.js';
import { type SdkPermissionRequest } from '../team/sdk-policy.js';
import { type CopilotRunSandboxState, type SandboxScope, type SandboxSettings } from './sandbox.js';
import { type CopilotRunSessionError } from './session-error.js';
export declare const DEFAULT_TIMEOUT_MS: number;
export declare const MAX_TIMEOUT_MS: number;
export declare const DEFAULT_MAX_CREDITS = 30;
export declare const MAX_RUNNING_JOBS = 2;
export declare const MAX_PROMPT_CHARS = 100000;
/** Team name of the job worktrees: `.omg/team/copilot-run/worktrees/<jobId>`, branch `omc-team/copilot-run/<jobId>`. */
export declare const WORKTREE_TEAM = "copilot-run";
/**
 * The OMC_SKIP_HOOKS list that turns off the blocking Stop hooks in a session
 * started with `disableStopContinuations`, so no Stop block silently costs a
 * request: persistent-mode (continuations), workflow-drift-guard (blocks on
 * placeholder text, which a review verdict may quote) and code-simplifier.
 * The scripts the Copilot Stop dispatcher runs each honor their own token;
 * the other hooks (git guardrails, budget guard) keep running, which
 * DISABLE_OMC would not allow.
 */
export declare const STOP_CONTINUATION_SKIP_TOKEN = "persistent-mode,workflow-drift-guard,code-simplifier";
/**
 * The OMC_SKIP_HOOKS entries that turn off the project-memory hooks in a
 * session the host commits for (omg factory lanes): they write
 * `.omg/project-memory.json`, your home path in it, into the lane's
 * worktree (first live test L5/L9). The engine's staging skips `.omg/`
 * runtime files anyway (lane-commit.ts isOmcRuntimePath).
 */
export declare const PROJECT_MEMORY_SKIP_TOKEN = "project-memory-session,project-memory-posttool";
/**
 * OMC_LANE_HOOKS value that limits a session's plugin hooks to the lane hook
 * set: scripts/copilot/dispatch.cjs runs only the PreToolUse guards and the
 * PermissionRequest handler, and every other event exits before any hook
 * loads. Set by the engine in the runtime env, which the session cannot change.
 */
export declare const LANE_HOOKS_MINIMAL = "minimal";
/**
 * The lane's precomputed state root: OMC_LANE_CWD (the work dir, realpath'd)
 * and OMC_LANE_STATE_ROOT (the state root a hook resolves there). It is
 * computed once by scripts/lane-state-root.mjs in the lane's own env, with the
 * resolver pre-tool-enforcer.mjs uses, so the lane's PreToolUse hooks can skip
 * the two git spawns of that lookup on every tool call (docs/HOOKS.md "Lane
 * PreToolUse fast path"). Empty, so the hook resolves as before, when the
 * env sets OMC_STATE_DIR or the script fails or times out.
 *
 * Async, so the engine's event loop (the MCP server, other lanes) keeps
 * running while the child resolves; the engine awaits it before client.start.
 *
 * Host git: the resolver runs `git rev-parse` (--show-toplevel,
 * --git-common-dir, --show-superproject-working-tree) in the lane worktree,
 * which the lane's agent cannot have touched yet (the runtime has not
 * started). The caller runs it only while the worktree's git links are
 * intact (worktreeGitLinksIntact), and the child's git gets the host git
 * hardening (hostGitHardeningArgs) as GIT_CONFIG_* env: no hook, fsmonitor
 * or other configured program runs. rev-parse only reads.
 */
export declare function laneStateRootEnv(workCwd: string, sessionEnv: NodeJS.ProcessEnv, pluginRoot: string, timeoutMs?: number): Promise<Record<string, string>>;
export type CopilotRunIsolation = 'worktree' | 'none';
export type CopilotRunStatus = 'starting' | 'running' | 'completed' | 'failed' | 'timeout' | 'cancelled';
/** `write` (default): the worker policy. `review`: no write tool, and no git command that moves or rewrites the tree. */
export type CopilotRunProfile = 'write' | 'review';
export declare class CopilotRunError extends Error {
}
export interface CopilotRunStartInput {
    prompt: string;
    cwd?: string;
    model?: string;
    timeoutMs?: number;
    maxCredits?: number;
    isolation?: CopilotRunIsolation;
    /** Commit-ish (sha or branch) the job worktree starts at instead of HEAD; isolation "worktree" only. */
    startRef?: string;
    profile?: CopilotRunProfile;
}
/** Options only an in-process caller can pass (the MCP tools never do). */
export interface CopilotRunStartOptions {
    /** Explicit opt-in to a live, billed session in place of OMG_COPILOT_RUN_ALLOW=1. */
    allowLive?: boolean;
    /** Skip the blocking Stop hooks ({@link STOP_CONTINUATION_SKIP_TOKEN}), so no Stop block silently costs a request. */
    disableStopContinuations?: boolean;
    /** The job's budget ledger record key (default `copilot-run:<jobId>`). */
    ledgerKey?: string;
    /** Who spent the job's credits (cost attribution in the budget ledger). */
    ledgerTag?: UsageRecord['tag'];
    /** Which sandbox config block applies: `factory` lanes read `factory.run.sandbox` over `copilotRun.sandbox` (default `copilot-run`). */
    sandboxScope?: SandboxScope;
    /** Start the session with a credential-free env ({@link scrubLaneCredentials}). */
    scrubCredentials?: boolean;
    /** Run only the lane hook set ({@link LANE_HOOKS_MINIMAL}): the PreToolUse guards and the PermissionRequest handler. */
    minimalHooks?: boolean;
    /**
     * The caller commits the session's changes after the job (omg factory run):
     * a write session's sandbox keeps the whole common git dir read-only, so it
     * cannot stage or commit, and no git identity is seeded for it.
     */
    hostCommits?: boolean;
    /**
     * A worktree the caller made and owns (omg factory run's private layout,
     * factory/run/private-run.ts): detached at the start commit, its git links
     * recorded (recordWorktreeGitLinks) in the repository whose common git dir
     * is `commonGitDir`. The job creates no worktree and no branch, moves no
     * ref, and its cleanup leaves the worktree to the caller. The caller's
     * `cwd` stays the ledger and settings location.
     */
    worktree?: {
        path: string;
        commonGitDir: string;
    };
    /** Where the job's state dir goes (default `<OMC root of the repository>/state/copilot-run`). */
    jobRoot?: string;
    /** Paths the write sandbox denies the session where the host can deny paths (another run's dirs, the private store seed). */
    deniedPaths?: string[];
    /**
     * Called right before the job's host git reads the worktree after the
     * session (the private layout's privateRepoProblem); a non-null problem
     * fails the job as sandbox-escaped and no host git runs in it.
     */
    beforeHostGit?: () => string | null;
    /**
     * A write job whose sandbox settings put it in the OS sandbox
     * ({@link CopilotRunManager.sandboxIntent}): called once inside start(),
     * with the job's worktree and whether that sandbox is the Windows one
     * (`copy`, sandboxIntent's windowsCopy), before the job's timeout is armed
     * and before the runtime starts, so the work counts against no timer. The
     * caller makes the worktree usable in that sandbox (omg factory run: on
     * Windows a real copy of your node_modules, as the sandbox cannot open a
     * package dir through a junction; elsewhere the gates' linked tree). A
     * non-null problem, or a throw, fails the job and no runtime
     * or session is started. Not called for a review job (its shell is read-only).
     * A promise keeps the event loop free while the worktree is readied: the
     * job's timeout is armed and the runtime started only once it settles, and
     * prepared(jobId) settles with it (a caller starts its idle clock after).
     */
    beforeSandboxedSession?: (worktree: string, o: {
        copy: boolean;
    }) => string | null | PromiseLike<string | null>;
    /**
     * A write job: the node_modules the write sandbox may grant read-only for
     * the job's worktree, asked each time the session's sandbox config is built
     * (SandboxPolicyContext.nodeModulesTarget and nestedNodeModulesTargets:
     * `<worktree>/node_modules` is then checked link by link against it, and a
     * link elsewhere refuses the session). Absent, or undefined returned:
     * nothing under node_modules is granted.
     */
    nodeModulesGrant?: (worktree: string) => {
        target: string;
        nested?: string[];
    } | undefined;
    /**
     * A write job in a .NET repository (the factory: engine.ts dotnetRepo, on
     * every forge): the session env and grants dotnet needs in the sandbox
     * (dotnet-sandbox.ts dotnetSandboxEnv). Absent: none.
     */
    dotnet?: boolean;
    /**
     * With `dotnet`: why NuGet reads its own config hierarchy (engine.ts dotnetNugetPolicy: the trusted base or the commit
     * the lane starts at pins a nuget.config below its root) instead of the one file dotnet-sandbox.ts dotnetNugetConfig picks.
     */
    dotnetNugetHierarchy?: string;
    /**
     * With `dotnet`: the pinned files of the trusted base or of the commit the lane starts at set restore sources
     * themselves (or import a file the engine cannot read, or the root config defines sources), so no root-config copy with
     * nuget.org is written (dotnet-sandbox.ts nugetOrgCopy). A lane that sets its own RestoreSources mid-session is honoured
     * by NuGet either way: it overrides the copy's config source.
     */
    dotnetNugetNoAddSource?: boolean;
}
/**
 * A credential-free session env, in place. Removed: GitHub tokens
 * (CREDENTIAL_ENV in copilot-session-env.ts), ssh-agent and askpass hooks, every other
 * secret-named var, and `GIT_CONFIG_*` overrides. `GH_CONFIG_DIR` and
 * `AZURE_CONFIG_DIR` point at an empty dir, so `gh` and `az` (the azure-devops
 * extension included) find no stored login; git reads no global or system
 * config (no credential helper) and never prompts.
 *
 * Copilot's own auth is kept: the stored login (OS credential store, copied
 * identity) or COPILOT_GITHUB_TOKEN, which reaches the session over RPC
 * (sandbox.ts sessionGitHubToken), not through this env. The OS credential
 * store is out of reach of any env policy; only OS confinement closes
 * that. Without a stored login the generic GitHub tokens were the only
 * credential, so a scrubbed session then needs COPILOT_GITHUB_TOKEN.
 */
export declare function scrubLaneCredentials(env: NodeJS.ProcessEnv, emptyDir: string): void;
/** Why a job stopped early: a caller's stop, the credit cap, or a shell call outside the sandbox. */
export type CopilotRunStopReason = 'timeout' | 'cancelled' | 'capped' | 'sandbox-escaped';
/**
 * Shell commands a `review` session may not run, on top of the worker policy
 * (which already denies push, aliases and GIT_CONFIG_* env overrides):
 * - git subcommands that move or rewrite the tree, its refs or its config;
 *   `merge-base` and other hyphenated read-only subcommands stay allowed;
 * - any global `-c` or `--config-env` (an alias or `core.*` override);
 * - `git fetch` with a refspec (`main:main` writes a local ref).
 * Spelled like the push rule of SDK_SHELL_DENY_PATTERNS, on
 * normalizeShellCommand's output.
 */
export declare const REVIEW_SHELL_DENY_PATTERNS: ReadonlyArray<{
    re: RegExp;
    reason: string;
}>;
/**
 * The review profile's denylist refusal for a request the worker policy
 * approved, or null. Kept as an extra layer under the shell allowlist.
 */
export declare function reviewProfileDenial(req: SdkPermissionRequest): string | null;
/**
 * The commit `ref` names in `repoRoot`, as a full sha. Refuses refs that
 * git could read as an option, carry whitespace or control characters, or do
 * not resolve to a commit.
 */
export declare function resolveStartRef(repoRoot: string, ref: unknown): string;
export interface CopilotRunDeps {
    env: NodeJS.ProcessEnv;
    platform: NodeJS.Platform;
    loadSdk: () => Promise<LoadedSdk | null>;
    /** The copilot runtime binary (shims are resolved by the job), or null. */
    resolveBin: () => string | null;
    pluginRoot: () => string;
    userConfigDir: () => string;
    isAlive: (pid: number) => boolean;
    killTree: (pid: number) => void;
    /** The runtime's start identity (pid-reuse guard; default getProcessStartIdentity), null when unknown. */
    processIdentity?: (pid: number) => Promise<string | null>;
    /** The account's real home for the sandbox's denied paths (default os.userInfo().homedir, never HOME). */
    realHome?: () => string;
    /** The tool dirs the sandbox grants read-only (default laneToolPaths: node and git). */
    toolPaths?: (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string[];
    /** The sandbox settings for a job in `root` (default loadSandboxSettings: user config, project may only tighten). */
    sandboxSettings?: (root: string, scope: SandboxScope) => {
        settings: SandboxSettings;
        warnings: string[];
    };
    /** Why the host git cannot read a sandboxed lane, or null (default hostGitAttrSourceProblem: git 2.41+). */
    hostGitAttrSourceProblem?: () => string | null;
    /** Why a trial sandbox launch failed on Linux, or null (default cachedBwrapTrialLaunchError). */
    sandboxTrialLaunch?: () => string | null;
}
export interface WorktreeSummary {
    path: string;
    branch: string;
    repoRoot: string;
}
/** A job as start, status, wait and cancel return it (the copilot_run tools' JSON). */
export type CopilotRunSnapshot = {
    jobId: string;
    status: CopilotRunStatus;
    stopRequested: CopilotRunStopReason | null;
    isolation: CopilotRunIsolation;
    profile: CopilotRunProfile;
    startRef?: string;
    cwd: string;
    workingDirectory: string;
    model: string | null;
    startedAt: string;
    endedAt: string | null;
    timeoutMs: number;
    maxCredits: number;
    sessionId: string | null;
    finalText: string | null;
    error: string | null;
    /** The runtime `session.error` the session ended on (no model call succeeded after it); the job is then `failed`. */
    sessionError?: CopilotRunSessionError;
    usage: {
        premiumRequests: number;
        credits: number;
        source: 'measured' | 'estimated';
        summary: string;
    };
    /** `headCommit`: the worktree's HEAD when the job ended, read through the recorded git dir (absent while running or when its links changed). */
    worktree?: WorktreeSummary & {
        baseCommit: string | null;
        removed: boolean;
        headCommit?: string;
    };
    changes?: ChangeSummary;
    deniedPermissions?: Array<{
        kind: string;
        reason: string;
    }>;
    notes?: string[];
    eventsPath: string;
    /** When the session last emitted an event (a tool call, a message, usage); null before the first one. Factory lanes stall on it. */
    lastEventAt?: string | null;
    /**
     * The copilot runtime child once it started: its pid and start identity
     * (null when it could not be read). A caller that outlives a crash of this
     * process (omg factory run) uses it to make sure the child is gone.
     */
    runtime?: {
        pid: number;
        identity: string | null;
    };
    /**
     * The OS sandbox once the job decided it: `refused` ends the job with a
     * `sandbox-unavailable:` error, an unsandboxed shell call with
     * `sandbox-escaped:` (unsandboxedCalls > 0), and so does a confirmed
     * sandbox that changed mid-session (stateEscaped).
     */
    sandbox?: CopilotRunSandboxState;
};
export interface ChangeSummary {
    /** `git diff --stat <base>` at the repository toplevel (commits and uncommitted tracked changes); all paths are root-relative. */
    diffStat: string;
    changedFiles: string[];
    untrackedFiles: string[];
    /** Changed files that hit the ship merge-rule paths (writes there are refused, shell can still reach them). */
    protectedChanges: string[];
    /**
     * Gitlinks (mode 160000: a nested repository) in the index or HEAD that the
     * base does not have. Host git never enters them, so their content is not
     * inspected: a policy violation (the job fails as sandbox-escaped); they are
     * also listed in changedFiles and protectedChanges.
     */
    newGitlinks?: string[];
}
/**
 * `-c` pairs on every host-side git command (src/team/git-worktree.ts): no
 * hook, fsmonitor, pager, external diff or other program a job's agent
 * planted runs in the caller's process. Diffs also pass --no-ext-diff and
 * --no-textconv, and runHostGit adds the driver overrides on every command
 * that touches the work tree.
 */
export { hostGitHardeningArgs };
/**
 * One git command as an argv array (never a shell), run through runHostGit;
 * trimmed stdout, or null on failure. These run in the caller's process on a
 * job worktree the job's agent could configure (omg factory run reads the
 * change summary before its tamper check). The worktree's repository config
 * counts as agent-controlled: in a job worktree these commands pass the
 * recorded `--git-dir` (worktreeGitDirArgs) after worktreeGitLinksIntact,
 * which pins the git dir, work tree and common dir in the environment, and
 * they only read (diff, ls-files, rev-parse, config --get) or move the job's
 * own branch from the repository root.
 */
export declare function hostGit(cwd: string, args: string[]): string | null;
/** hostGitDriverOverrides for the repository at `cwd` (or the recorded git dir `gitDirArgs` names). */
export declare function filterDriverOverrides(cwd: string, gitDirArgs?: readonly string[]): string[] | null;
/**
 * What changed in the repository around `cwd` since `base`; null when git
 * cannot tell. Run at the toplevel (cwd may be a subdirectory), so every path
 * is root-relative and untracked files outside the subdirectory count too.
 *
 * The job's agent may have written the worktree's attributes and config, and
 * omg factory run reads this summary before its tamper check, so the diff
 * runs no external diff driver, no textconv, no fsmonitor and no filter
 * driver (runHostGit's driver overrides; a driver it cannot override fails
 * the diff, so the summary is null).
 *
 * With `ignoredUnderProtected` (a job worktree: a fresh checkout, so an
 * ignored file there came from the session), ignored files under a protected path count as protected changes too:
 * a hook the shell plants in an ignored dir (husky's `.husky/_/` ignores
 * itself) is what unhardened git in the worktree runs.
 */
export declare function summarizeChanges(cwd: string, base: string | null, extraProtected?: readonly string[], gitDirArgs?: readonly string[], ignoredUnderProtected?: boolean): ChangeSummary | null;
/**
 * Why the job's branch `ref` is not a plain sha ref, or null. A loose ref
 * the file tools rewrote as `ref: refs/heads/main` makes rev-parse read
 * main and a dereferencing update-ref move main; a link or junction on the
 * way, or a non-regular file, points the ref elsewhere. A ref only in
 * `packed-refs` is plain (packed refs hold no symrefs).
 */
export declare function jobRefProblem(commonGitDir: string | null, repoRoot: string, ref: string): string | null;
/**
 * The common git dir's files that steer host git, keyed by path relative to
 * it: `config`, `config.worktree`, `commondir` and `gitdir` (git reads
 * `commondir` in any git dir, so writing one redirects the main checkout's
 * git to a config and hooks of the writer's choosing), `HEAD`, `hooks/` and
 * `info/` (recursive), per `worktrees/<id>` its type, `config.worktree`,
 * `commondir`, `gitdir` and `HEAD` (another checkout's branch), every
 * submodule git dir under `modules/` (config, hooks, info, alternates: the
 * factory's moduleEntries), and the branches (`refs/heads/*`, loose or
 * packed), the job branches included: the manager updates every live job's
 * snapshot when it creates, moves or deletes one (expectJobRef). The sandbox
 * keeps them read-only to the shell, but the built-in file tools write
 * unsandboxed, and a path approved under the worktree can be swapped for a
 * link into the git dir between the approval and the write. Taken before the
 * session and compared after it (sharedGitStateChanges).
 *
 * Left out: `description` and `logs/` (git never acts on them), `FETCH_HEAD`
 * (rewritten by any fetch, and read only by an explicit merge of it), and
 * `objects/` with `objects/info/alternates` (concurrent jobs write objects,
 * and an object never runs anything; alternates only adds objects to look up).
 * A reftable repository keeps its refs in `reftable/`, not compared here.
 */
export declare function sharedGitStateSnapshot(commonGitDir: string): Record<string, string>;
/**
 * What changed between two sharedGitStateSnapshot results, as paths relative
 * to the common git dir. A `worktrees/<id>` entry another job added or removed
 * meanwhile is not a change; a kept entry that changed type, or whose
 * `config.worktree` appeared, changed or went, is. Keys in `ignore` (the
 * HEADs of job worktrees whose sessions run meanwhile) are no change.
 *
 * Keys in `owned` (the job branches and worktree HEADs of the caller's
 * manager, whose expected values it keeps) compare exactly. Other processes
 * run their own jobs in the same repository (a second Copilot session, `omg
 * factory run`), so outside `owned` a job branch that stays absent or a plain
 * commit id, and another worktree's HEAD that ends detached, are no change;
 * a symref, link, non-regular file or extra content in a job branch is, and
 * so is a HEAD that came to point at a different ref. Residual: a lane can
 * repoint another process's finished job branch to a different plain commit
 * undetected here; that process's manager reports it (branchMismatch).
 */
export declare function sharedGitStateChanges(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>, ignore?: ReadonlySet<string>, owned?: ReadonlySet<string>): string[];
/**
 * A relative `core.hooksPath` (any config level but the command line) as a
 * protected dir rule, or null, as git resolves it in `cwd` with `gitDirArgs`
 * (the job worktree, so an `includeIf "gitdir:..."` rule applies as it does
 * there). Throws when git cannot tell (an error, or a git older than 2.26
 * without `--show-scope`): the caller refuses the job rather than miss it.
 */
export declare function relativeHooksPathRule(cwd: string, gitDirArgs?: readonly string[]): string | null;
export declare function defaultCopilotRunDeps(env?: NodeJS.ProcessEnv): CopilotRunDeps;
export declare class CopilotRunManager {
    private readonly deps;
    private readonly jobs;
    /** The job branches and worktree HEADs (sharedGitStateSnapshot keys) of the jobs this manager created. */
    private readonly owned;
    constructor(deps: CopilotRunDeps);
    /**
     * The OS sandbox a job in `root` gets from its settings alone, before any
     * host probe: `sandboxed` when sandbox.enabled is on and OMG_SANDBOX is not
     * "off" (a host that then cannot sandbox refuses the session, or runs it
     * detect-only), with its writeNetwork; `windowsCopy` when that sandbox is
     * the Windows one (beforeSandboxedSession runs). A settings object, or the
     * repository root to load the settings of `scope` from (a malformed block
     * throws, as start() refuses it).
     */
    sandboxIntent(from: SandboxSettings | {
        root: string;
        scope: SandboxScope;
    }): {
        sandboxed: boolean;
        writeNetwork: SandboxSettings['writeNetwork'];
        allowedHosts: readonly string[];
        windowsCopy: boolean;
    };
    /** Validate, ask the budget governor, prepare the worktree, and start the session in the background. */
    start(input: CopilotRunStartInput, options?: CopilotRunStartOptions): CopilotRunSnapshot;
    status(jobId: string): CopilotRunSnapshot;
    /** Settles once the job's worktree is readied (an async beforeSandboxedSession); at once otherwise. Never rejects. */
    prepared(jobId: string): Promise<void>;
    /** Wait until the job ends or `timeoutMs` passes; the snapshot says which. */
    wait(jobId: string, timeoutMs: number): Promise<CopilotRunSnapshot>;
    /** Abort the session and wait (bounded) for the teardown. */
    cancel(jobId: string): Promise<CopilotRunSnapshot>;
    /**
     * Server shutdown: cancel every live job, wait up to `graceMs` for the
     * teardowns, then kill the runtimes still alive. Worktrees stay for review.
     */
    stopAll(graceMs?: number): Promise<void>;
    /** Remove a finished job's worktree and branch when nothing in them would be lost. */
    cleanup(jobId: string): CopilotRunSnapshot & {
        cleanup: string;
    };
    /**
     * A job branch this manager created, moved or deleted (null): the value
     * every live job's common git dir snapshot expects from now on, so the
     * manager's own ref writes are no change and any other write to a job
     * branch (a lane retargeting another job's branch) is.
     */
    /**
     * Why a finished job's branch no longer holds the commit the job left it
     * at (branchCommit), or null (also once it is gone). A lane of another
     * process can repoint it to a plain commit that lane's own check does not
     * flag (sharedGitStateChanges), so the owner checks before anyone merges it.
     */
    private branchMismatch;
    /**
     * A job that ended: its worktree HEAD stops moving, so the live jobs that
     * ignored it compare it from its value now on. Only a detached HEAD (what
     * the session leaves) becomes the new baseline; an attached or otherwise
     * changed one keeps the old baseline, so the live jobs' check reports it.
     */
    private releaseWorktreeHead;
    private expectJobRef;
    private find;
    /** Ledger record `job.ledgerKey` (default `copilot-run:<jobId>`); fail-open. False when the lock was busy (retry later). */
    private recordBudget;
    /** Drive the session to its end and tear it down; returns the final status. */
    private run;
    private snapshot;
}
//# sourceMappingURL=job.d.ts.map