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

import { childEnv, hardenWindowsExeSearch } from '../utils/windows-search.js';
import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path';

import { formatAmount } from '../budget/governor.js';
import { SAFE_KEY, ledgerPath, NANO_AIU_PER_CREDIT, recordUsage, type UsageRecord } from '../budget/ledger.js';
import { LANE_PROTECTED_PATHS } from '../factory/run/lane-commit.js';
import { moduleEntries } from '../factory/run/review-guard.js';
import { openAppendExclusive } from '../lib/append-no-follow.js';
import { getOmcRoot } from '../lib/worktree-paths.js';
import { getProcessStartIdentity } from '../platform/process-utils.js';
import { configuredProtectedPaths } from '../ship/config.js';
import { PROTECTED_PATHS, protectedChanges } from '../ship/merge.js';
import { resolveCopilotBinary } from '../smoke/copilot-binary.js';
import {
  loadCopilotSdk,
  resolveShimTarget,
  rethrowSdkStartError,
  runtimePid,
  spawnedClientOptions,
  type LoadedSdk,
  type PermissionResult,
  type SdkClientLike,
  type SdkSessionLike,
} from '../smoke/copilot-sdk-driver.js';
import { RUNTIME_MIN_MAX_CREDITS, SDK_INSTALL_COMMAND, SDK_PACKAGE, usageCredits } from '../smoke/copilot-sdk-scenarios.js';
import type { CopilotEvent } from '../smoke/copilot-session-eval.js';
import { buildSessionEnv, isCredentialEnvKey, loginIdentity, resolveDefaultPluginRoot } from '../smoke/copilot-session-env.js';
import { killProcessTree } from '../smoke/process-utils.js';
import { addRecordingDenyLiterals } from '../smoke/replay/handler.js';
import {
  ensureWorkerWorktree,
  getBranchName,
  getWorktreePath,
  hostGitDriverOverrides,
  hostGitEnv,
  hostGitAttrSourceProblem,
  hostGitHardeningArgs,
  readWorktreeGitLinks,
  recordedWorktreeGitLinks,
  recordWorktreeGitLinks,
  removeWorkerWorktree,
  runHostGit,
  worktreeGitDirArgs,
  worktreeGitLinksIntact,
  type WorktreeGitLinks,
} from '../team/git-worktree.js';
import {
  buildSdkExcludedTools,
  decideSdkPermission,
  gitSubcommandDeny,
  isUnderRoot,
  normalizeShellCommand,
  type SdkPermissionRequest,
} from '../team/sdk-policy.js';
import { reviewShellAllowlist } from '../team/shell-allowlist.js';
import { getCopilotConfigDir } from '../utils/config-dir.js';
import { COPILOT_RUN_ALLOW_ENV } from './names.js';
import {
  REVIEW_READ_TOOLS,
  REVIEW_SHELL_TOOLS,
  SANDBOX_KILL_ENV,
  allowlistSessionEnv,
  copilotConfigDenies,
  isSandboxPolicyError,
  laneToolPaths,
  loadSandboxSettings,
  missingSandboxEnv,
  proxyCaEnv,
  scrubTokens,
  secretValues,
  sessionGitHubToken,
  type CopilotRunSandboxState,
  type SandboxScope,
  type SandboxSettings,
} from './sandbox.js';
import { dotnetSandboxEnv, sandboxNugetConfig } from './dotnet-sandbox.js';
import { LANE_PLUGIN_DIR, prepareLanePluginDir, removeLanePluginDir, sweepStaleLanePluginDirs } from './lane-plugin.js';
import { SessionSandboxController, sandboxBypassDenial } from './sandbox-session.js';
import { describeSessionError, quotaResetDate, sessionErrorEndsTurn, sessionErrorOf, type CopilotRunSessionError } from './session-error.js';
import { errText, TimeoutError, withTimeout } from './timeout.js';

export const DEFAULT_TIMEOUT_MS = 15 * 60_000;
export const MAX_TIMEOUT_MS = 60 * 60_000;
export const DEFAULT_MAX_CREDITS = RUNTIME_MIN_MAX_CREDITS;
export const MAX_RUNNING_JOBS = 2;
export const MAX_PROMPT_CHARS = 100_000;
/** Team name of the job worktrees: `.omg/team/copilot-run/worktrees/<jobId>`, branch `omc-team/copilot-run/<jobId>`. */
export const WORKTREE_TEAM = 'copilot-run';
const MCP_SERVER = 't';
const START_TIMEOUT_MS = 60_000;
const RPC_TIMEOUT_MS = 30_000;
const ABORT_GRACE_MS = 10_000;
const SHUTDOWN_GRACE_MS = 2_000;
const STOP_TIMEOUT_MS = 15_000;
/** stopAll's wait for the teardowns before it kills the runtimes (the server force-exits at 5 s). */
const SERVER_EXIT_GRACE_MS = 3_000;
const GIT_TIMEOUT_MS = 30_000;
const DENIED_LOG_MAX = 50;
const JOB_ID = /^cr-[0-9a-f]{12}$/;
const MAX_START_REF_CHARS = 256;
/**
 * The OMC_SKIP_HOOKS list that turns off the blocking Stop hooks in a session
 * started with `disableStopContinuations`, so no Stop block silently costs a
 * request: persistent-mode (continuations), workflow-drift-guard (blocks on
 * placeholder text, which a review verdict may quote) and code-simplifier.
 * The scripts the Copilot Stop dispatcher runs each honor their own token;
 * the other hooks (git guardrails, budget guard) keep running, which
 * DISABLE_OMC would not allow.
 */
export const STOP_CONTINUATION_SKIP_TOKEN = 'persistent-mode,workflow-drift-guard,code-simplifier';

/**
 * The OMC_SKIP_HOOKS entries that turn off the project-memory hooks in a
 * session the host commits for (omg factory lanes): they write
 * `.omg/project-memory.json`, your home path in it, into the lane's
 * worktree (first live test L5/L9). The engine's staging skips `.omg/`
 * runtime files anyway (lane-commit.ts isOmcRuntimePath).
 */
export const PROJECT_MEMORY_SKIP_TOKEN = 'project-memory-session,project-memory-posttool';

/**
 * OMC_LANE_HOOKS value that limits a session's plugin hooks to the lane hook
 * set: scripts/copilot/dispatch.cjs runs only the PreToolUse guards and the
 * PermissionRequest handler, and every other event exits before any hook
 * loads. Set by the engine in the runtime env, which the session cannot change.
 */
export const LANE_HOOKS_MINIMAL = 'minimal';

const LANE_STATE_ROOT_TIMEOUT_MS = 15_000;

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
export async function laneStateRootEnv(
  workCwd: string,
  sessionEnv: NodeJS.ProcessEnv,
  pluginRoot: string,
  timeoutMs: number = LANE_STATE_ROOT_TIMEOUT_MS,
): Promise<Record<string, string>> {
  if (sessionEnv.OMC_STATE_DIR) return {};
  try {
    const cwd = realpathSync.native(workCwd);
    const env: NodeJS.ProcessEnv = { ...sessionEnv, ...gitConfigEnv(hostGitHardeningArgs()), CLAUDE_PLUGIN_ROOT: pluginRoot };
    delete env.OMC_HOOK_EVENT;
    const stdout = await new Promise<string>((resolveOut, reject) => {
      execFile(process.execPath, [join(pluginRoot, 'scripts', 'lane-state-root.mjs'), cwd], {
        cwd, env, encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
      }, (err, out) => (err ? reject(err) : resolveOut(out)));
    });
    const root: unknown = JSON.parse(stdout).root;
    return typeof root === 'string' && isAbsolute(root) ? { OMC_LANE_CWD: cwd, OMC_LANE_STATE_ROOT: root } : {};
  } catch {
    return {};
  }
}

/** `-c key=value` pairs as GIT_CONFIG_COUNT / GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n (git 2.31+). */
function gitConfigEnv(args: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  let n = 0;
  for (let i = 0; i + 1 < args.length; i += 2) {
    if (args[i] !== '-c') continue;
    const eq = args[i + 1].indexOf('=');
    if (eq <= 0) continue;
    env[`GIT_CONFIG_KEY_${n}`] = args[i + 1].slice(0, eq);
    env[`GIT_CONFIG_VALUE_${n}`] = args[i + 1].slice(eq + 1);
    n++;
  }
  env.GIT_CONFIG_COUNT = String(n);
  return env;
}

export type CopilotRunIsolation = 'worktree' | 'none';
export type CopilotRunStatus = 'starting' | 'running' | 'completed' | 'failed' | 'timeout' | 'cancelled';
/** `write` (default): the worker policy. `review`: no write tool, and no git command that moves or rewrites the tree. */
export type CopilotRunProfile = 'write' | 'review';

export class CopilotRunError extends Error {}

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
  worktree?: { path: string; commonGitDir: string };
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
  beforeSandboxedSession?: (worktree: string, o: { copy: boolean }) => string | null | PromiseLike<string | null>;
  /**
   * A write job: the node_modules the write sandbox may grant read-only for
   * the job's worktree, asked each time the session's sandbox config is built
   * (SandboxPolicyContext.nodeModulesTarget and nestedNodeModulesTargets:
   * `<worktree>/node_modules` is then checked link by link against it, and a
   * link elsewhere refuses the session). Absent, or undefined returned:
   * nothing under node_modules is granted.
   */
  nodeModulesGrant?: (worktree: string) => { target: string; nested?: string[] } | undefined;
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

/** SandboxPolicyContext's node_modules fields from CopilotRunStartOptions.nodeModulesGrant's answer. */
function nodeModulesPolicy(grant: { target: string; nested?: string[] } | undefined): { nodeModulesTarget?: string; nestedNodeModulesTargets?: string[] } {
  if (!grant) return {};
  return { nodeModulesTarget: grant.target, ...(grant.nested && grant.nested.length > 0 ? { nestedNodeModulesTargets: grant.nested } : {}) };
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
export function scrubLaneCredentials(env: NodeJS.ProcessEnv, emptyDir: string): void {
  for (const key of Object.keys(env)) {
    // COPILOT_GITHUB_TOKEN is the session's own credential and stays.
    if (key.toUpperCase() === 'COPILOT_GITHUB_TOKEN') continue;
    if (isCredentialEnvKey(key)) delete env[key];
  }
  const emptyConfig = join(emptyDir, 'gitconfig');
  writeFileSync(emptyConfig, '');
  Object.assign(env, {
    GH_CONFIG_DIR: emptyDir,
    AZURE_CONFIG_DIR: emptyDir,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  });
}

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
export const REVIEW_SHELL_DENY_PATTERNS: ReadonlyArray<{ re: RegExp; reason: string }> = [
  ...gitSubcommandDeny(
    String.raw`(?:commit|reset|checkout|merge|rebase|stash|switch|restore|cherry-pick|revert|apply|am|branch|tag|update-ref|symbolic-ref|worktree|notes|replace|push|config|pull|bisect|remote|clean|sparse-checkout|submodule|read-tree|update-index|checkout-index|filter-branch|gc\s+[^;&|\n]*--prune|reflog\s+expire)(?![\w-])`,
    'review profile: git commands that change the tree, its refs or its config',
  ),
  ...gitSubcommandDeny(String.raw`(?:-c(?:\s|$)|--config-env\b)`, 'review profile: git config overrides (-c, --config-env)'),
  // A refspec argument (`src:dst`, `+refs/*:refs/*`); a URL's `://` and scp-style `user@host:` are not one.
  ...gitSubcommandDeny(String.raw`fetch\b[^;&|\n]*?\s\+?[\w./*-]*:(?!//)`, 'review profile: git fetch with a refspec'),
];

/**
 * The review profile's denylist refusal for a request the worker policy
 * approved, or null. Kept as an extra layer under the shell allowlist.
 */
export function reviewProfileDenial(req: SdkPermissionRequest): string | null {
  if (req.kind === 'write') return 'review profile: the write tool is disabled';
  if (req.kind !== 'shell') return null;
  const normalized = normalizeShellCommand(String(req.fullCommandText ?? ''));
  return REVIEW_SHELL_DENY_PATTERNS.find(({ re }) => re.test(normalized))?.reason ?? null;
}

/**
 * The commit `ref` names in `repoRoot`, as a full sha. Refuses refs that
 * git could read as an option, carry whitespace or control characters, or do
 * not resolve to a commit.
 */
export function resolveStartRef(repoRoot: string, ref: unknown): string {
  if (typeof ref !== 'string' || !ref.trim()) throw new CopilotRunError('copilot_run_start: startRef must be a non-empty string.');
  if (ref.length > MAX_START_REF_CHARS || ref.startsWith('-') || /[\s\x00-\x1f\x7f]/.test(ref)) {
    throw new CopilotRunError(`copilot_run_start: startRef ${JSON.stringify(ref)} is not a valid ref.`);
  }
  const sha = git(repoRoot, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  if (!sha || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) {
    throw new CopilotRunError(`copilot_run_start: startRef ${JSON.stringify(ref)} does not resolve to a commit in ${repoRoot}.`);
  }
  return sha;
}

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
  sandboxSettings?: (root: string, scope: SandboxScope) => { settings: SandboxSettings; warnings: string[] };
  /** Why the host git cannot read a sandboxed lane, or null (default hostGitAttrSourceProblem: git 2.41+). */
  hostGitAttrSourceProblem?: () => string | null;
  /** Why a trial sandbox launch failed on Linux, or null (default cachedBwrapTrialLaunchError). */
  sandboxTrialLaunch?: () => string | null;
}

/** How long the runtime's start identity may take to read (PowerShell on Windows). */
const IDENTITY_TIMEOUT_MS = 10_000;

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
  usage: { premiumRequests: number; credits: number; source: 'measured' | 'estimated'; summary: string };
  /** `headCommit`: the worktree's HEAD when the job ended, read through the recorded git dir (absent while running or when its links changed). */
  worktree?: WorktreeSummary & { baseCommit: string | null; removed: boolean; headCommit?: string };
  changes?: ChangeSummary;
  deniedPermissions?: Array<{ kind: string; reason: string }>;
  notes?: string[];
  eventsPath: string;
  /** When the session last emitted an event (a tool call, a message, usage); null before the first one. Factory lanes stall on it. */
  lastEventAt?: string | null;
  /**
   * The copilot runtime child once it started: its pid and start identity
   * (null when it could not be read). A caller that outlives a crash of this
   * process (omg factory run) uses it to make sure the child is gone.
   */
  runtime?: { pid: number; identity: string | null };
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

interface Job {
  id: string;
  status: CopilotRunStatus;
  prompt: string;
  cwd: string;
  workCwd: string;
  isolation: CopilotRunIsolation;
  profile: CopilotRunProfile;
  /** The caller's startRef (null: HEAD). */
  startRef: string | null;
  disableStopContinuations: boolean;
  scrubCredentials: boolean;
  minimalHooks: boolean;
  hostCommits: boolean;
  /** Budget ledger record key. */
  ledgerKey: string;
  ledgerTag: UsageRecord['tag'] | null;
  model: string | null;
  timeoutMs: number;
  maxCredits: number;
  /** Ledger and budget settings location (the caller's repository). */
  ledgerCwd: string;
  jobDir: string;
  home: string;
  eventsPath: string;
  baseCommit: string | null;
  /** The worktree's HEAD when the job ended (hardened, recorded git dir); null before or when unreadable. */
  headCommit: string | null;
  worktree: WorktreeSummary | null;
  /** The worktree's git links as git wrote them at creation; host git runs in the worktree only while they still match. */
  worktreeLinks: WorktreeGitLinks | null;
  /** The repository's common git dir (resolved from the repository root at creation). */
  commonGitDir: string | null;
  /** Paths beyond PROTECTED_PATHS: ship.knownFlakyFile, a relative core.hooksPath, and LANE_PROTECTED_PATHS for a factory lane. */
  extraProtected: string[];
  /** The common git dir's host-git-steering files before the session (sharedGitStateSnapshot); null without a worktree. */
  sharedGitState: Record<string, string> | null;
  /** `worktrees/<id>/HEAD` of this job's worktree and of the jobs live at its start: their sessions move them (a job's key goes when it ends). */
  liveWorktreeHeads: Set<string>;
  /** The commit the job left its branch at when it ended (syncJobBranch); null before, or when no branch was synced. */
  branchCommit: string | null;
  /** The caller made and owns the worktree (CopilotRunStartOptions.worktree): no branch, no sync, no cleanup. */
  external: boolean;
  /** CopilotRunStartOptions.deniedPaths / beforeHostGit. */
  deniedPaths: string[];
  beforeHostGit: (() => string | null) | null;
  /** CopilotRunStartOptions.nodeModulesGrant (write jobs only). */
  nodeModulesGrant: ((worktree: string) => { target: string; nested?: string[] } | undefined) | null;
  /** CopilotRunStartOptions.dotnet (write jobs only). */
  dotnet: boolean;
  /** CopilotRunStartOptions.dotnetNugetHierarchy (with `dotnet`). */
  dotnetNugetHierarchy: string | null;
  /** CopilotRunStartOptions.dotnetNugetNoAddSource. */
  dotnetNugetNoAddSource: boolean;
  /** Why CopilotRunStartOptions.beforeSandboxedSession could not ready the worktree (the job fails before the runtime starts). */
  unprepared: string | null;
  /** The runtime's pid once the client started (stopAll's kill fallback). */
  pid: number | undefined;
  /** The runtime's start identity once read (null: not read or unknown). */
  pidIdentity: string | null;
  startedAt: string;
  endedAt: string | null;
  /** The session's last event (snapshot lastEventAt). */
  lastEventAt: string | null;
  sessionId: string | null;
  finalText: string | null;
  error: string | null;
  /**
   * The last `session.error` that reports a failed model call (sessionErrorEndsTurn), cleared by a
   * successful root-agent model call (assistant.usage without agentId) in a root turn that started after it.
   */
  sessionError: CopilotRunSessionError | null;
  /** A root-agent turn (assistant.turn_start without agentId or parentToolCallId) started after sessionError. */
  rootTurnAfterError: boolean;
  /** The session error the job's outcome was decided on (the job ended `failed` with it); later errors (teardown) do not change it. */
  endedOnError: CopilotRunSessionError | null;
  /** The reset date the last quota-failed model call reported (model.call_failure quotaSnapshots). */
  quotaResetDate: string | undefined;
  notes: string[];
  usage: { premiumRequests: number; credits: number; measured: boolean };
  denied: Array<{ kind: string; reason: string }>;
  changes: ChangeSummary | null;
  cleanedUp: boolean;
  sandboxSettings: SandboxSettings;
  sandbox: CopilotRunSandboxState | null;
  /** The caller's token values, scrubbed from lane output (scrubTokens). */
  secrets: string[];
  stopReason: CopilotRunStopReason | null;
  requestStop: (reason: CopilotRunStopReason) => void;
  stopped: Promise<void>;
  /** Settles once beforeSandboxedSession has readied the worktree (at once when it ran synchronously or not at all). */
  prepared: Promise<void>;
  done: Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const isTerminal = (s: CopilotRunStatus) => s !== 'starting' && s !== 'running';

/** Wait for `promise` (which never rejects) or `ms`, whichever comes first; the timer is cleared either way. */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise.then(() => {}),
    new Promise<void>((r) => { timer = setTimeout(r, ms); }),
  ]).finally(() => clearTimeout(timer));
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
export function hostGit(cwd: string, args: string[]): string | null {
  try {
    return runHostGit(cwd, args, GIT_TIMEOUT_MS).trim();
  } catch {
    return null;
  }
}
const git = hostGit;

const lines = (text: string | null) => (text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** hostGitDriverOverrides for the repository at `cwd` (or the recorded git dir `gitDirArgs` names). */
export function filterDriverOverrides(cwd: string, gitDirArgs: readonly string[] = []): string[] | null {
  return hostGitDriverOverrides(cwd, hostGitEnv(gitDirArgs), GIT_TIMEOUT_MS);
}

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
export function summarizeChanges(cwd: string, base: string | null, extraProtected: readonly string[] = [], gitDirArgs: readonly string[] = [], ignoredUnderProtected = false): ChangeSummary | null {
  if (!base) return null;
  const top = git(cwd, [...gitDirArgs, 'rev-parse', '--show-toplevel']);
  if (!top) return null;
  const stat = git(top, [...gitDirArgs, 'diff', '--no-ext-diff', '--no-textconv', '--stat', base, '--']);
  const names = git(top, [...gitDirArgs, 'diff', '--no-ext-diff', '--no-textconv', '--name-only', base, '--']);
  // In a lane worktree the diff ignores submodules, so gitlinks come from the index and trees (no git runs in them).
  const gitlinks = (out: string | null) => (out === null ? null : out.split('\0').filter((e) => e.startsWith('160000 ')).map((e) => e.slice(e.indexOf('\t') + 1)));
  const indexLinks = gitlinks(git(top, [...gitDirArgs, 'ls-files', '-z', '--stage']));
  const headLinks = gitlinks(git(top, [...gitDirArgs, 'ls-tree', '-r', '-z', '--full-tree', 'HEAD']));
  const baseLinks = gitlinks(git(top, [...gitDirArgs, 'ls-tree', '-r', '-z', '--full-tree', base]));
  if (stat === null || names === null || indexLinks === null || headLinks === null || baseLinks === null) return null;
  const newGitlinks = [...new Set([...indexLinks, ...headLinks])].filter((p) => !baseLinks.includes(p));
  const changedFiles = [...new Set([...lines(names), ...newGitlinks])];
  const untracked = git(top, [...gitDirArgs, 'ls-files', '--others', '--exclude-standard']);
  // A failed read is not "no untracked files": an untracked protected file would pass unseen.
  if (untracked === null) return null;
  const untrackedFiles = lines(untracked);
  let ignored: string[] = [];
  if (ignoredUnderProtected) {
    const specs = [...PROTECTED_PATHS, ...extraProtected].map((rule) => `:(icase,literal)${rule}`);
    const out = git(top, [...gitDirArgs, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...specs]);
    if (out === null) return null;
    ignored = out.split('\0').filter(Boolean);
  }
  return {
    diffStat: stat,
    changedFiles,
    untrackedFiles,
    protectedChanges: [...new Set([...protectedChanges([...changedFiles, ...untrackedFiles, ...ignored], extraProtected), ...newGitlinks])],
    newGitlinks,
  };
}

/**
 * Write the caller's git identity (user.name, user.email as git resolves
 * them in `repo`) into the relocated global config, so a write session can
 * still commit. Nothing else (aliases, hooks, credential helpers) is copied.
 */
function seedGitIdentity(repo: string, globalConfig: string): void {
  for (const key of ['user.name', 'user.email']) {
    const value = git(repo, ['config', '--get', key]);
    if (value) git(repo, ['config', '--file', globalConfig, key, value]);
  }
}

/**
 * The `--git-dir`/`--work-tree` args for host git in the job's worktree:
 * empty without one (isolation "none"), null when its git links no longer
 * match what git wrote at creation (then no host git may run in it).
 */
function jobGitDirArgs(job: Pick<Job, 'worktree' | 'worktreeLinks' | 'commonGitDir'>): string[] | null {
  if (!job.worktree) return [];
  const { worktreeLinks: links, commonGitDir } = job;
  if (!links || !commonGitDir || !worktreeGitLinksIntact(job.worktree.path, links, commonGitDir)) return null;
  try {
    return worktreeGitDirArgs(job.worktree.path);
  } catch {
    return null;
  }
}

/**
 * Move the job's branch to the commit its worktree's HEAD reached. The
 * session commits on a detached HEAD because the sandbox keeps every ref
 * read-only, so one job cannot rewrite another job's branch. Run from the
 * repository root, with the old value, after jobGitDirArgs confirmed the links.
 * Refuses (returns the problem) when the branch is not a plain sha ref
 * (jobRefProblem) or the worktree's HEAD is no longer detached; otherwise
 * returns the commit it moved the branch to, or null.
 */
function syncJobBranch(job: Job, gitDirArgs: readonly string[]): { problem: string } | { moved: string | null } {
  const wt = job.worktree!;
  const ref = `refs/heads/${wt.branch}`;
  const problem = jobRefProblem(job.commonGitDir, wt.repoRoot, ref);
  if (problem) return { problem };
  // An attached HEAD (`ref: refs/heads/main` from a file tool or `git checkout`) would land a later commit in the worktree on that branch.
  const attached = git(wt.path, [...gitDirArgs, 'symbolic-ref', '-q', 'HEAD']);
  if (attached) return { problem: `the worktree's HEAD is attached to ${attached}, not detached` };
  const head = git(wt.path, [...gitDirArgs, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const current = git(wt.repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!head || !current || head === current) return { moved: null };
  if (git(wt.repoRoot, ['update-ref', '--no-deref', '-m', 'copilot_run: the session\'s commits', ref, head, current]) === null) {
    job.notes.push(`could not move branch ${wt.branch} to the worktree's HEAD ${head.slice(0, 12)}; the commits are on the worktree's detached HEAD.`);
    return { moved: null };
  }
  return { moved: head };
}

/** A caller-made worktree (no job branch): only its HEAD must still be detached; nothing is moved. */
function externalHeadProblem(job: Job, gitDirArgs: readonly string[]): { problem: string } | { moved: null } {
  const attached = git(job.worktree!.path, [...gitDirArgs, 'symbolic-ref', '-q', 'HEAD']);
  return attached ? { problem: `the worktree's HEAD is attached to ${attached}, not detached` } : { moved: null };
}

/**
 * Why the job's branch `ref` is not a plain sha ref, or null. A loose ref
 * the file tools rewrote as `ref: refs/heads/main` makes rev-parse read
 * main and a dereferencing update-ref move main; a link or junction on the
 * way, or a non-regular file, points the ref elsewhere. A ref only in
 * `packed-refs` is plain (packed refs hold no symrefs).
 */
export function jobRefProblem(commonGitDir: string | null, repoRoot: string, ref: string): string | null {
  if (!commonGitDir) return `the common git dir of ${ref} is unknown`;
  let path = commonGitDir;
  for (const seg of ref.split('/')) {
    path = join(path, seg);
    let st;
    try { st = lstatSync(path); } catch { return null; }
    if (st.isSymbolicLink()) return `${ref} runs through a link (${path})`;
  }
  const kind = describeEntry(path);
  if (!kind.startsWith('file ')) return `${ref} is not a regular file (${kind})`;
  let text = '';
  try { text = readFileSync(path, 'utf8'); } catch { return `${ref} is unreadable`; }
  if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?\r?\n?$/.test(text)) return `${ref} does not hold a plain commit id (${JSON.stringify(text.trim().slice(0, 80))})`;
  if (git(repoRoot, ['symbolic-ref', '-q', ref])) return `${ref} is a symbolic ref`;
  return null;
}

/** Type and content of one path, never through a link: `absent`, `link <target>`, `dir`, `other` or `file <x|-> <sha256>`. */
function describeEntry(path: string): string {
  let st;
  try { st = lstatSync(path); } catch { return 'absent'; }
  if (st.isSymbolicLink()) {
    let target = '?';
    try { target = readlinkSync(path); } catch { /* unreadable link */ }
    return `link ${target}`;
  }
  if (st.isDirectory()) return 'dir';
  if (!st.isFile()) return 'other';
  try {
    return `file ${st.mode & 0o111 ? 'x' : '-'} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
  } catch {
    return 'file unreadable';
  }
}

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
export function sharedGitStateSnapshot(commonGitDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (rel: string, recurse: boolean) => {
    const kind = describeEntry(join(commonGitDir, rel));
    out[rel] = kind;
    if (kind !== 'dir' || !recurse) return;
    let names: string[] = [];
    try { names = readdirSync(join(commonGitDir, rel)).sort(); } catch { out[rel] = 'dir unreadable'; }
    for (const name of names) add(`${rel}/${name}`, true);
  };
  add('config', false);
  add('config.worktree', false);
  add('commondir', false);
  add('gitdir', false);
  add('HEAD', false);
  add('hooks', true);
  add('info', true);
  add('worktrees', false);
  if (out.worktrees === 'dir') {
    let ids: string[] = [];
    try { ids = readdirSync(join(commonGitDir, 'worktrees')).sort(); } catch { out.worktrees = 'dir unreadable'; }
    for (const id of ids) {
      add(`worktrees/${id}`, false);
      if (out[`worktrees/${id}`] !== 'dir') continue;
      for (const name of ['config.worktree', 'commondir', 'gitdir']) add(`worktrees/${id}/${name}`, false);
      out[`worktrees/${id}/HEAD`] = worktreeHeadEntry(join(commonGitDir, 'worktrees', id, 'HEAD'));
    }
  }
  try {
    for (const [name, kind] of Object.entries(moduleEntries(commonGitDir))) out[`modules/${name}`] = kind;
  } catch { out.modules = 'dir unreadable'; }
  Object.assign(out, branchRefs(commonGitDir));
  return out;
}

/**
 * A worktree's `HEAD` by what it points at: `head <sha>` (detached),
 * `head ref: <target>`, or describeEntry's kind for anything else (a link, a
 * non-regular file, a file with other content).
 */
function worktreeHeadEntry(path: string): string {
  const kind = describeEntry(path);
  if (!kind.startsWith('file ')) return kind;
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch { return 'file unreadable'; }
  const m = /^(?:([0-9a-f]{40}(?:[0-9a-f]{24})?)|ref: (refs\/\S+))\r?\n?$/.exec(text);
  if (!m) return kind;
  return m[1] ? `head ${m[1]}` : `head ref: ${m[2]}`;
}

/**
 * `refs/heads/*` as name -> `ref <value>`, packed
 * then loose (a loose ref wins, so packing refs changes nothing), read as
 * files without running git. A `packed-refs` or loose ref that is not a
 * regular file is kept by its type.
 */
function branchRefs(commonGitDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const packed = join(commonGitDir, 'packed-refs');
  const packedKind = describeEntry(packed);
  if (packedKind.startsWith('file ')) {
    let text = '';
    try { text = readFileSync(packed, 'utf8'); } catch { out['packed-refs'] = 'file unreadable'; }
    for (const line of text.split(/\r?\n/)) {
      const m = /^([0-9a-f]{40,64}) (refs\/heads\/\S+)$/.exec(line.trim());
      if (m) out[m[2]] =`ref ${m[1]}`;
    }
  } else if (packedKind !== 'absent') {
    out['packed-refs'] = packedKind;
  }
  const walk = (rel: string) => {
    const path = join(commonGitDir, rel);
    const kind = describeEntry(path);
    if (kind === 'dir') {
      let names: string[] = [];
      try { names = readdirSync(path).sort(); } catch { out[rel] = 'dir unreadable'; }
      for (const name of names) walk(`${rel}/${name}`);
    } else if (kind.startsWith('file ')) {
      // Only the final newline goes: content after the commit id makes the value not plain.
      try { out[rel] = `ref ${readFileSync(path, 'utf8').replace(/\r?\n$/, '')}`; } catch { out[rel] = 'file unreadable'; }
    } else if (kind !== 'absent' || rel === 'refs/heads') {
      out[rel] = kind;
    }
  };
  walk('refs/heads');
  return out;
}

/** Where every copilot_run job branch lives (worktreeBranchName of WORKTREE_TEAM). */
const JOB_REF_PREFIX = `refs/heads/omc-team/${WORKTREE_TEAM}/`;
const PLAIN_REF = /^ref [0-9a-f]{40}(?:[0-9a-f]{24})?$/;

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
export function sharedGitStateChanges(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>, ignore: ReadonlySet<string> = new Set(), owned: ReadonlySet<string> = new Set()): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().filter((key) => {
    if (ignore.has(key)) return false;
    const id = /^worktrees\/([^/]+)/.exec(key)?.[1];
    if (id !== undefined && (before[`worktrees/${id}`] === undefined || after[`worktrees/${id}`] === undefined)) return false;
    const was = before[key];
    const now = after[key];
    if (!owned.has(key)) {
      const plain = (v: string | undefined) => v === undefined || PLAIN_REF.test(v);
      if (key.startsWith(JOB_REF_PREFIX) && plain(was) && plain(now)) return false;
      if (key === `worktrees/${id}/HEAD` && now?.startsWith('head ') && !now.startsWith('head ref: ')) return false;
    }
    return (was ?? 'absent') !== (now ?? 'absent');
  });
}

/**
 * A relative `core.hooksPath` (any config level but the command line) as a
 * protected dir rule, or null, as git resolves it in `cwd` with `gitDirArgs`
 * (the job worktree, so an `includeIf "gitdir:..."` rule applies as it does
 * there). Throws when git cannot tell (an error, or a git older than 2.26
 * without `--show-scope`): the caller refuses the job rather than miss it.
 */
export function relativeHooksPathRule(cwd: string, gitDirArgs: readonly string[] = []): string | null {
  let out: string;
  try {
    out = runHostGit(cwd, [...gitDirArgs, 'config', '--show-scope', '--get-all', 'core.hooksPath'], GIT_TIMEOUT_MS);
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    // Exit 1 with no output: the key is not set at any level.
    if (e.status === 1 && !e.stdout?.trim() && !e.stderr?.trim()) return null;
    throw new Error(`cannot read core.hooksPath with git config --show-scope (git 2.26 or newer): ${e.stderr?.trim() || errText(err)}`);
  }
  const values = lines(out)
    .filter((l) => !l.startsWith('command\t')).map((l) => l.slice(l.indexOf('\t') + 1).trim());
  const value = values[values.length - 1];
  if (!value || value.startsWith('~') || isAbsolute(value) || win32.isAbsolute(value)) return null;
  const segments = value.replace(/\\/g, '/').split('/').filter((seg) => seg && seg !== '.');
  return segments.length > 0 && !segments.includes('..') ? `${segments.join('/')}/` : null;
}

/** The repository-relative path when `path` lies in `root`, else null. */
function relativeInside(path: string, root: string): string | null {
  const rel = relative(resolve(root), resolve(path));
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : null;
}

export function defaultCopilotRunDeps(env: NodeJS.ProcessEnv = process.env): CopilotRunDeps {
  // The host (the MCP server or omg) resolves bare names with its own env: no cwd search on Windows.
  hardenWindowsExeSearch();
  return {
    env,
    platform: process.platform,
    loadSdk: () => loadCopilotSdk(env, spawnSync),
    resolveBin: () => resolveCopilotBinary(undefined, env).bin,
    pluginRoot: () => resolveDefaultPluginRoot(env),
    userConfigDir: () => getCopilotConfigDir(),
    isAlive: (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; } },
    killTree: (pid) => killProcessTree(pid, spawnSync),
  };
}

export class CopilotRunManager {
  private readonly jobs = new Map<string, Job>();
  /** The job branches and worktree HEADs (sharedGitStateSnapshot keys) of the jobs this manager created. */
  private readonly owned = new Set<string>();

  constructor(private readonly deps: CopilotRunDeps) {}

  /**
   * The OS sandbox a job in `root` gets from its settings alone, before any
   * host probe: `sandboxed` when sandbox.enabled is on and OMG_SANDBOX is not
   * "off" (a host that then cannot sandbox refuses the session, or runs it
   * detect-only), with its writeNetwork; `windowsCopy` when that sandbox is
   * the Windows one (beforeSandboxedSession runs). A settings object, or the
   * repository root to load the settings of `scope` from (a malformed block
   * throws, as start() refuses it).
   */
  sandboxIntent(from: SandboxSettings | { root: string; scope: SandboxScope }): { sandboxed: boolean; writeNetwork: SandboxSettings['writeNetwork']; allowedHosts: readonly string[]; windowsCopy: boolean } {
    const settings = 'enabled' in from ? from : (this.deps.sandboxSettings ?? loadSandboxSettings)(from.root, from.scope).settings;
    const sandboxed = settings.enabled && this.deps.env[SANDBOX_KILL_ENV] !== 'off';
    return { sandboxed, writeNetwork: settings.writeNetwork, allowedHosts: [...settings.allowedHosts], windowsCopy: sandboxed && this.deps.platform === 'win32' };
  }

  /** Validate, ask the budget governor, prepare the worktree, and start the session in the background. */
  start(input: CopilotRunStartInput, options: CopilotRunStartOptions = {}): CopilotRunSnapshot {
    if (options.allowLive !== true && this.deps.env[COPILOT_RUN_ALLOW_ENV] !== '1') {
      throw new CopilotRunError(
        `copilot_run_start runs a live, billed Copilot session and is disabled. Set ${COPILOT_RUN_ALLOW_ENV}=1 in the MCP server env `
        + `(claude mcp add omg-dev -e ${COPILOT_RUN_ALLOW_ENV}=1 -- node <oh-my-copilot>/dist/mcp/standalone-server.js).`,
      );
    }
    const prompt = input.prompt;
    if (typeof prompt !== 'string' || !prompt.trim()) throw new CopilotRunError('copilot_run_start: prompt is empty.');
    if (prompt.length > MAX_PROMPT_CHARS) throw new CopilotRunError(`copilot_run_start: prompt is longer than ${MAX_PROMPT_CHARS} characters.`);
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new CopilotRunError(`copilot_run_start: timeoutMs must be positive and at most ${MAX_TIMEOUT_MS}.`);
    }
    const maxCredits = input.maxCredits ?? DEFAULT_MAX_CREDITS;
    if (!Number.isFinite(maxCredits) || maxCredits <= 0) throw new CopilotRunError('copilot_run_start: maxCredits must be a positive number.');
    const isolation = input.isolation ?? 'worktree';
    const profile = input.profile ?? 'write';
    if (profile !== 'write' && profile !== 'review') throw new CopilotRunError(`copilot_run_start: profile must be "write" or "review", not ${JSON.stringify(profile)}.`);
    const startRef = input.startRef ?? null;
    if (startRef !== null && isolation !== 'worktree') throw new CopilotRunError('copilot_run_start: startRef needs isolation "worktree".');
    if (options.ledgerKey !== undefined && !SAFE_KEY.test(options.ledgerKey)) throw new CopilotRunError(`copilot_run_start: ledgerKey ${JSON.stringify(options.ledgerKey)} must match ${SAFE_KEY}.`);

    const cwd = resolve(input.cwd ?? process.cwd());
    let isDir = false;
    try { isDir = statSync(cwd).isDirectory(); } catch { /* missing */ }
    if (!isDir) throw new CopilotRunError(`copilot_run_start: cwd ${JSON.stringify(cwd)} is not an existing directory.`);
    const repoRoot = git(cwd, ['rev-parse', '--show-toplevel']);
    if (isolation === 'worktree' && !repoRoot) {
      throw new CopilotRunError(`copilot_run_start: cwd ${JSON.stringify(cwd)} is not inside a git repository; isolation "worktree" needs one (or pass isolation: "none").`);
    }

    // Validated before the budget check and the worktree, so a bad ref creates nothing.
    // A caller's own worktree (private layout) is at a commit the caller's repository may not have: its HEAD is checked below.
    const startSha = startRef !== null && repoRoot && !options.worktree ? resolveStartRef(resolve(repoRoot), startRef) : null;
    if (options.worktree && isolation !== 'worktree') throw new CopilotRunError('copilot_run_start: a caller-made worktree needs isolation "worktree".');
    // A malformed sandbox block refuses too, before anything is created.
    let sandboxSettings: SandboxSettings;
    let sandboxWarnings: string[];
    try {
      ({ settings: sandboxSettings, warnings: sandboxWarnings } = (this.deps.sandboxSettings ?? loadSandboxSettings)(repoRoot ? resolve(repoRoot) : cwd, options.sandboxScope ?? 'copilot-run'));
    } catch (err) {
      throw new CopilotRunError(`copilot_run_start: sandbox config: ${errText(err)}`);
    }
    // Host git reads a sandboxed lane with GIT_ATTR_SOURCE (no lane attributes, so no driver): an older git fails closed.
    if (sandboxSettings.enabled && this.deps.env[SANDBOX_KILL_ENV] !== 'off') {
      const problem = (this.deps.hostGitAttrSourceProblem ?? hostGitAttrSourceProblem)();
      if (problem) throw new CopilotRunError(`copilot_run_start: ${problem}. Upgrade git, or switch the sandbox off (sandbox.enabled false).`);
      // The session env passes these through (SESSION_ENV_ALLOWLIST); without one, MXC rejects every hook and shell launch.
      const missing = missingSandboxEnv(this.deps.env, this.deps.platform);
      if (missing.length) {
        throw new CopilotRunError(`copilot_run_start: the Windows sandbox needs ${missing.join(' and ')} in the environment to launch any process, and it is unset here. Set it, or switch the sandbox off (sandbox.enabled false).`);
      }
      // isolation "none": the sandbox grants the repository top read-write, and the OMC state root (the job dir with
      // the job home and events.jsonl, the budget ledger) usually lies inside it. Fail closed rather than hand the
      // lane what the unsandboxed engine and runtime read back. detect-only promises no sandbox: it is checked again
      // (structurally) when the policy is built, and falls back to its unsandboxed run there.
      const top = repoRoot ? resolve(repoRoot) : cwd;
      if (isolation === 'none' && profile === 'write' && sandboxSettings.writeUnsandboxed !== 'detect-only') {
        const omcRoot = getOmcRoot(top);
        let inside = true;
        try { inside = isUnderRoot(omcRoot, top, this.deps.platform); } catch { /* unresolvable: refuse */ }
        if (inside) {
          throw new CopilotRunError(`copilot_run_start: a sandboxed write job with isolation "none" would let the lane write the job's state in ${omcRoot}, which lies inside ${top}. Use isolation "worktree" (the default), or the review profile.`);
        }
      }
    }

    const running = [...this.jobs.values()].filter((j) => !isTerminal(j.status)).length;
    if (running >= MAX_RUNNING_JOBS) {
      throw new CopilotRunError(`copilot_run_start: ${running} job(s) already running (limit ${MAX_RUNNING_JOBS}); wait for or cancel one first.`);
    }

    const ledgerCwd = repoRoot ? resolve(repoRoot) : cwd;
    const notes: string[] = [...sandboxWarnings];

    const id = `cr-${randomBytes(6).toString('hex')}`;
    let workCwd = cwd;
    let worktree: WorktreeSummary | null = null;
    let worktreeLinks: WorktreeGitLinks | null = null;
    let commonGitDir: string | null = null;
    let baseCommit = repoRoot ? git(cwd, ['rev-parse', 'HEAD']) : null;
    // Unhardened git in the worktree (the runtime's, a plugin hook's) runs the hooks a relative core.hooksPath names there.
    let hooksRule: string | null = null;
    const external = options.worktree !== undefined;
    if (options.worktree) {
      // The caller's worktree: its links as the caller recorded them at creation, never read from its `.git` file now.
      const path = resolve(options.worktree.path);
      commonGitDir = resolve(options.worktree.commonGitDir);
      const links = recordedWorktreeGitLinks(path);
      if (!links || !worktreeGitLinksIntact(path, links, commonGitDir)) throw new CopilotRunError(`copilot_run_start: the worktree ${path} has no intact git links recorded in ${commonGitDir}.`);
      worktreeLinks = links;
      const dirArgs = worktreeGitDirArgs(path);
      const head = git(path, [...dirArgs, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
      if (!head || git(path, [...dirArgs, 'symbolic-ref', '-q', 'HEAD']) || (startRef !== null && /^[0-9a-f]{40,64}$/.test(startRef) && head !== startRef)) {
        throw new CopilotRunError(`copilot_run_start: the worktree ${path} is not on a detached HEAD at ${startRef ?? 'its start commit'}.`);
      }
      try {
        hooksRule = relativeHooksPathRule(path, dirArgs);
      } catch (err) {
        throw new CopilotRunError(`copilot_run_start: ${errText(err)}.`);
      }
      workCwd = path;
      worktree = { path, branch: '', repoRoot: path };
      baseCommit = head;
    } else if (isolation === 'worktree') {
      let info;
      try {
        // The engine commits a hostCommits lane with no attribute applied: its checkout writes blob bytes, so an untouched file is never staged.
        info = ensureWorkerWorktree(WORKTREE_TEAM, id, ledgerCwd, { mode: 'named', requireCleanLeader: false, ...(startSha ? { baseRef: startSha } : {}), ...(options.hostCommits ? { withoutAttributes: true } : {}) });
      } catch (err) {
        // A failure after `git worktree add` leaves a worktree no job id can clean: remove it now (same safety checks), or name it.
        const path = getWorktreePath(ledgerCwd, WORKTREE_TEAM, id);
        const branch = getBranchName(WORKTREE_TEAM, id);
        let left = '';
        // A refused reuse made nothing: the existing worktree is the caller's to recreate, never removed here.
        if (existsSync(path) && (err as { code?: string } | null)?.code !== 'worktree_attributes_applied') {
          try { removeWorkerWorktree(WORKTREE_TEAM, id, ledgerCwd); } catch { /* reported below */ }
          if (existsSync(path)) left = ` The partly created worktree ${path} (branch ${branch}) is left; check it and remove it by hand (unlink any junction in it first).`;
        }
        throw new CopilotRunError(`copilot_run_start: could not create the job worktree: ${errText(err)}.${left}`);
      }
      if (!info) throw new CopilotRunError('copilot_run_start: worktree creation unexpectedly disabled.');
      // Record the git links git just wrote, then detach HEAD: the session
      // commits on it (the sandbox keeps every ref read-only) and the host
      // moves the job's branch after the session (syncJobBranch).
      const commonRaw = git(ledgerCwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
      commonGitDir = commonRaw ? resolve(commonRaw) : null;
      // With extensions.worktreeConfig git reads the admin dir's config.worktree, and the sandbox keeps only an
      // existing file read-only (buildSandboxConfig): create an empty one before the links are recorded.
      if (git(ledgerCwd, ['config', '--bool', 'extensions.worktreeConfig']) === 'true') {
        const admin = readWorktreeGitLinks(info.path)?.adminDir;
        if (admin) { try { writeFileSync(join(admin, 'config.worktree'), '', { flag: 'wx' }); } catch { /* already there */ } }
      }
      worktreeLinks = readWorktreeGitLinks(info.path);
      const head = info.baseCommit ?? null;
      const recorded = (links: WorktreeGitLinks) => {
        try { recordWorktreeGitLinks(info.path, links); return true; } catch { return false; }
      };
      const detached = worktreeLinks !== null && commonGitDir !== null && head !== null
        && worktreeGitLinksIntact(info.path, worktreeLinks, commonGitDir) && recorded(worktreeLinks)
        && git(info.path, [...worktreeGitDirArgs(info.path), 'update-ref', '--no-deref', '-m', 'copilot_run: detach for the session', 'HEAD', head]) !== null;
      if (!detached) {
        try { removeWorkerWorktree(WORKTREE_TEAM, id, ledgerCwd); } catch { /* reported below */ }
        const left = existsSync(info.path) ? ` The worktree ${info.path} (branch ${info.branch}) is left; check it and remove it by hand.` : '';
        throw new CopilotRunError(`copilot_run_start: could not record and detach the job worktree's git links.${left}`);
      }
      try {
        hooksRule = relativeHooksPathRule(info.path, worktreeGitDirArgs(info.path));
      } catch (err) {
        try { removeWorkerWorktree(WORKTREE_TEAM, id, ledgerCwd); } catch { /* reported below */ }
        const left = existsSync(info.path) ? ` The worktree ${info.path} (branch ${info.branch}) is left; check it and remove it by hand.` : '';
        throw new CopilotRunError(`copilot_run_start: ${errText(err)}.${left}`);
      }
      // The caller's subdirectory, mirrored in the worktree.
      const sub = relativeInside(cwd, ledgerCwd);
      workCwd = sub && existsSync(join(info.path, sub)) ? join(info.path, sub) : info.path;
      worktree = { path: info.path, branch: info.branch, repoRoot: ledgerCwd };
      baseCommit = info.baseCommit ?? startSha ?? baseCommit;
      if (!startSha) {
        // A failed status counts as dirty: the caller is told the worktree may lack uncommitted edits.
        const status = git(ledgerCwd, ['status', '--porcelain', '--untracked-files=no']);
        if (status === null) {
          notes.push(`git status failed in ${ledgerCwd}, so it may have uncommitted changes; the worktree starts from HEAD ${baseCommit?.slice(0, 12) ?? '?'} without them.`);
        } else if (lines(status).length > 0) {
          notes.push(`${ledgerCwd} has uncommitted changes; the worktree starts from HEAD ${baseCommit?.slice(0, 12) ?? '?'} without them.`);
        }
      }
    } else if (repoRoot) {
      notes.push('isolation "none": Copilot works in your working tree; the change summary includes edits that were already there.');
      try {
        hooksRule = relativeHooksPathRule(ledgerCwd);
      } catch (err) {
        throw new CopilotRunError(`copilot_run_start: ${errText(err)}.`);
      }
    }

    let extraProtected: string[] = [];
    try { extraProtected = configuredProtectedPaths(ledgerCwd); } catch { /* the defaults still apply */ }
    if (hooksRule) extraProtected.push(hooksRule);
    // A factory lane may not write what lane-commit refuses to commit, so its file tools cannot plant it in the live worktree.
    if (options.sandboxScope === 'factory') extraProtected.push(...LANE_PROTECTED_PATHS);
    const sharedGitState = commonGitDir ? sharedGitStateSnapshot(commonGitDir) : null;
    const liveWorktreeHeads = new Set<string>();
    for (const j of [...this.jobs.values()].filter((other) => !isTerminal(other.status))) {
      if (j.worktreeLinks) liveWorktreeHeads.add(`worktrees/${basename(j.worktreeLinks.adminDir)}/HEAD`);
    }
    if (worktree && worktreeLinks) {
      const headKey = `worktrees/${basename(worktreeLinks.adminDir)}/HEAD`;
      liveWorktreeHeads.add(headKey);
      this.owned.add(headKey);
      if (!external) {
        this.owned.add(`refs/heads/${worktree.branch}`);
        // git created the branch at the base commit; the live jobs' snapshots expect it from now on.
        this.expectJobRef(worktree.branch, baseCommit);
      }
    }

    const jobDir = join(options.jobRoot ? resolve(options.jobRoot) : join(getOmcRoot(ledgerCwd), 'state', 'copilot-run'), id);
    let requestStop: Job['requestStop'] = () => {};
    const stopped = new Promise<void>((r) => { requestStop = (reason) => { if (!job.stopReason) job.stopReason = reason; r(); }; });
    const job: Job = {
      id,
      status: 'starting',
      prompt,
      cwd,
      workCwd,
      isolation,
      profile,
      startRef,
      disableStopContinuations: options.disableStopContinuations === true,
      scrubCredentials: options.scrubCredentials === true,
      minimalHooks: options.minimalHooks === true,
      hostCommits: options.hostCommits === true,
      ledgerKey: options.ledgerKey ?? `copilot-run:${id}`,
      ledgerTag: options.ledgerTag ?? null,
      model: input.model ?? null,
      timeoutMs,
      maxCredits,
      ledgerCwd,
      jobDir,
      home: join(jobDir, 'home'),
      eventsPath: join(jobDir, 'events.jsonl'),
      baseCommit,
      headCommit: null,
      worktree,
      worktreeLinks,
      commonGitDir,
      extraProtected,
      sharedGitState,
      liveWorktreeHeads,
      branchCommit: null,
      external,
      deniedPaths: [...(options.deniedPaths ?? [])],
      beforeHostGit: options.beforeHostGit ?? null,
      nodeModulesGrant: profile !== 'review' ? options.nodeModulesGrant ?? null : null,
      dotnet: profile !== 'review' && options.dotnet === true,
      dotnetNugetHierarchy: options.dotnetNugetHierarchy ?? null,
      dotnetNugetNoAddSource: options.dotnetNugetNoAddSource === true,
      unprepared: null,
      pid: undefined,
      pidIdentity: null,
      startedAt: new Date().toISOString(),
      endedAt: null,
      lastEventAt: null,
      sessionId: null,
      finalText: null,
      error: null,
      sessionError: null,
      rootTurnAfterError: false,
      endedOnError: null,
      quotaResetDate: undefined,
      notes,
      usage: { premiumRequests: 0, credits: 0, measured: false },
      denied: [],
      changes: null,
      cleanedUp: false,
      sandboxSettings,
      sandbox: null,
      secrets: secretValues(this.deps.env, { userConfigDir: this.deps.userConfigDir(), platform: this.deps.platform }),
      stopReason: null,
      requestStop: (reason) => requestStop(reason),
      stopped,
      prepared: Promise.resolve(),
      done: Promise.resolve(),
    };
    this.jobs.set(id, job);
    // The OS sandbox (a write job): the caller readies the worktree now, before the job's timeout below is
    // armed and before the runtime starts. A synchronous hook runs before start() returns; an async one (a promise)
    // keeps the event loop free, and the job's timeout and run wait for it (job.prepared, which the caller awaits
    // before its own idle clock starts: prepared()).
    const intent = this.sandboxIntent(sandboxSettings);
    let preparing: Promise<void> | null = null;
    if (options.beforeSandboxedSession && worktree && profile !== 'review' && intent.sandboxed) {
      try {
        const ready = options.beforeSandboxedSession(worktree.path, { copy: intent.windowsCopy });
        // Any thenable (not only a native Promise) is awaited; Promise.resolve adopts it.
        if (ready != null && typeof (ready as PromiseLike<unknown>).then === 'function') preparing = Promise.resolve(ready).then((problem) => { job.unprepared = problem; }, (err: unknown) => { job.unprepared = errText(err); });
        else job.unprepared = ready as string | null;
      } catch (err) { job.unprepared = errText(err); }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (): void => {
      timer = setTimeout(() => job.requestStop('timeout'), timeoutMs);
      timer.unref?.();
    };
    if (preparing) job.prepared = preparing;
    else arm();
    // The status turns terminal only after the teardown and the change summary.
    job.done = (preparing ? preparing.then(() => { arm(); return this.run(job); }) : this.run(job))
      .catch((err): CopilotRunStatus => { job.error ??= errText(err); return 'failed'; })
      .then((outcome) => {
        clearTimeout(timer);
        const gitDirArgs = jobGitDirArgs(job);
        const gitStateChanged = job.sharedGitState && job.commonGitDir ? sharedGitStateChanges(job.sharedGitState, sharedGitStateSnapshot(job.commonGitDir), job.liveWorktreeHeads, this.owned) : [];
        let callerProblem: string | null = null;
        try { callerProblem = job.beforeHostGit?.() ?? null; } catch (err) { callerProblem = errText(err); }
        if (callerProblem !== null) {
          const why = `sandbox-escaped: ${callerProblem}; no host git ran in the worktree`;
          job.error = job.error ? `${why}; ${job.error}` : why;
          job.stopReason ??= 'sandbox-escaped';
          outcome = 'failed';
        } else if (gitDirArgs === null) {
          // A redirected .git, gitdir or commondir points host git at a git dir the session controls; a changed config.worktree plants config in it.
          const why = 'sandbox-escaped: the job worktree\'s git links (.git, gitdir, commondir or config.worktree) changed during the session; no host git ran in it';
          job.error = job.error ? `${why}; ${job.error}` : why;
          job.stopReason ??= 'sandbox-escaped';
          outcome = 'failed';
        } else if (gitStateChanged.length > 0) {
          // A file-tool write swapped into the git dir, or anything else outside the sandbox: host git would read it.
          const why = `sandbox-escaped: the common git dir ${job.commonGitDir} changed during the session (${gitStateChanged.slice(0, 5).join(', ')}); the job's branch was not moved and no host git ran in the worktree`;
          job.error = job.error ? `${why}; ${job.error}` : why;
          job.stopReason ??= 'sandbox-escaped';
          outcome = 'failed';
        } else {
          // A caller-made worktree has no job branch: its detached HEAD is the result.
          const sync = job.worktree && !job.external ? syncJobBranch(job, gitDirArgs) : job.external ? externalHeadProblem(job, gitDirArgs) : { moved: null };
          if ('problem' in sync) {
            // update-ref through a symref would move the branch it names (main) to the session's unreviewed commits.
            const why = `sandbox-escaped: the job's branch ${job.worktree!.branch} or its worktree's HEAD changed kind during the session (${sync.problem}); the branch was not moved and no host git ran in the worktree`;
            job.error = job.error ? `${why}; ${job.error}` : why;
            job.stopReason ??= 'sandbox-escaped';
            outcome = 'failed';
          } else {
            if (job.worktree) {
              if (sync.moved) this.expectJobRef(job.worktree.branch, sync.moved);
              if (!job.external) job.branchCommit = sync.moved ?? git(job.worktree.repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${job.worktree.branch}^{commit}`]);
              job.headCommit = git(job.worktree.path, [...gitDirArgs, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
            }
            job.changes = summarizeChanges(job.workCwd, job.baseCommit, job.extraProtected, gitDirArgs, job.worktree !== null);
          }
          const nested = job.changes?.newGitlinks ?? [];
          if (job.worktree && outcome !== 'failed' && !job.changes) {
            // Unchecked protected paths must not pass as none: a caller reading the summary would commit them.
            const why = 'the change summary could not be read in the job worktree (git failed), so its protected paths were not checked';
            job.error = job.error ? `${why}; ${job.error}` : why;
            outcome = 'failed';
          } else if (job.worktree && nested.length > 0) {
            const why = `sandbox-escaped: the session added nested repositories as gitlinks (${nested.slice(0, 5).join(', ')}); host git does not enter them, so their content was not inspected`;
            job.error = job.error ? `${why}; ${job.error}` : why;
            job.stopReason ??= 'sandbox-escaped';
            outcome = 'failed';
          }
        }
        job.endedAt = new Date().toISOString();
        job.status = outcome;
        this.releaseWorktreeHead(job);
      });
    return this.snapshot(job);
  }

  status(jobId: string): CopilotRunSnapshot {
    return this.snapshot(this.find(jobId));
  }

  /** Settles once the job's worktree is readied (an async beforeSandboxedSession); at once otherwise. Never rejects. */
  prepared(jobId: string): Promise<void> {
    return this.find(jobId).prepared;
  }

  /** Wait until the job ends or `timeoutMs` passes; the snapshot says which. */
  async wait(jobId: string, timeoutMs: number): Promise<CopilotRunSnapshot> {
    const job = this.find(jobId);
    await settleWithin(job.done, Math.max(0, timeoutMs));
    return this.snapshot(job);
  }

  /** Abort the session and wait (bounded) for the teardown. */
  async cancel(jobId: string): Promise<CopilotRunSnapshot> {
    const job = this.find(jobId);
    if (!isTerminal(job.status)) {
      job.requestStop('cancelled');
      await settleWithin(job.done, ABORT_GRACE_MS + STOP_TIMEOUT_MS + RPC_TIMEOUT_MS);
    }
    return this.snapshot(job);
  }

  /**
   * Server shutdown: cancel every live job, wait up to `graceMs` for the
   * teardowns, then kill the runtimes still alive. Worktrees stay for review.
   */
  async stopAll(graceMs = SERVER_EXIT_GRACE_MS): Promise<void> {
    const live = [...this.jobs.values()].filter((j) => !isTerminal(j.status));
    for (const job of live) job.requestStop('cancelled');
    await settleWithin(Promise.all(live.map((j) => j.done)), graceMs);
    for (const job of live) {
      try { if (job.pid && this.deps.isAlive(job.pid)) this.deps.killTree(job.pid); } catch { /* best effort */ }
    }
  }

  /** Remove a finished job's worktree and branch when nothing in them would be lost. */
  cleanup(jobId: string): CopilotRunSnapshot & { cleanup: string } {
    const job = this.find(jobId);
    if (!isTerminal(job.status)) throw new CopilotRunError(`copilot_run_cleanup: job ${jobId} is still ${job.status}; cancel it first.`);
    if (!job.worktree) throw new CopilotRunError(`copilot_run_cleanup: job ${jobId} ran with isolation "none"; there is no worktree to remove.`);
    if (job.external) throw new CopilotRunError(`copilot_run_cleanup: job ${jobId} ran in a worktree its caller made (${job.worktree.path}); the caller removes it.`);
    let tampered: string | null = null;
    if (!job.cleanedUp) {
      const moved = this.branchMismatch(job);
      if (moved) {
        throw new CopilotRunError(
          `copilot_run_cleanup: kept ${job.worktree.path} (branch ${job.worktree.branch}): ${moved}. `
          + 'Do not merge that branch: inspect it, delete it yourself (git branch -D), then call cleanup again.',
        );
      }
      try {
        // With the recorded links, a worktree whose links changed is removed by path and no git runs in it.
        ({ tampered } = removeWorkerWorktree(WORKTREE_TEAM, job.id, job.worktree.repoRoot, job.worktreeLinks ? { gitLinks: job.worktreeLinks } : {}));
      } catch (err) {
        throw new CopilotRunError(
          `copilot_run_cleanup: kept ${job.worktree.path} (branch ${job.worktree.branch}): ${errText(err)}. `
          + 'Merge or discard the changes yourself (commit them and merge the branch, or delete them), then call cleanup again.',
        );
      }
      job.cleanedUp = true;
      // A lane plugin dir a failed teardown left (links into the plugin) goes link-safe first; if it stays, so does the job dir.
      try {
        removeLanePluginDir(join(job.home, LANE_PLUGIN_DIR));
        rmSync(job.jobDir, { recursive: true, force: true });
      } catch { /* evidence only */ }
      // A branch still there keeps its expected value, so a change to it stays a change.
      if (job.commonGitDir && branchRefs(job.commonGitDir)[`refs/heads/${job.worktree.branch}`] === undefined) this.expectJobRef(job.worktree.branch, null);
    }
    if (tampered) return { ...this.snapshot(job), cleanup: `sandbox-escaped: ${tampered}` };
    return { ...this.snapshot(job), cleanup: `removed worktree ${job.worktree.path} and branch ${job.worktree.branch}` };
  }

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
  private branchMismatch(job: Job): string | null {
    if (!job.worktree || job.external || job.cleanedUp || !job.branchCommit) return null;
    const ref = `refs/heads/${job.worktree.branch}`;
    const problem = jobRefProblem(job.commonGitDir, job.worktree.repoRoot, ref);
    if (problem) return `sandbox-escaped: the job's branch changed after the job ended (${problem})`;
    const at = git(job.worktree.repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (at && at !== job.branchCommit) {
      return `sandbox-escaped: the job's branch was moved after the job ended, to ${at.slice(0, 12)} (the job left it at ${job.branchCommit.slice(0, 12)})`;
    }
    return null;
  }

  /**
   * A job that ended: its worktree HEAD stops moving, so the live jobs that
   * ignored it compare it from its value now on. Only a detached HEAD (what
   * the session leaves) becomes the new baseline; an attached or otherwise
   * changed one keeps the old baseline, so the live jobs' check reports it.
   */
  private releaseWorktreeHead(job: Job): void {
    if (!job.worktreeLinks || !job.commonGitDir) return;
    const key = `worktrees/${basename(job.worktreeLinks.adminDir)}/HEAD`;
    const entry = worktreeHeadEntry(join(job.commonGitDir, key));
    const detached = /^head [0-9a-f]+$/.test(entry);
    for (const other of this.jobs.values()) {
      if (other === job || isTerminal(other.status) || !other.liveWorktreeHeads.delete(key) || !other.sharedGitState) continue;
      if (detached) other.sharedGitState[key] = entry;
    }
  }

  private expectJobRef(branch: string, sha: string | null): void {
    const key = `refs/heads/${branch}`;
    for (const other of this.jobs.values()) {
      if (isTerminal(other.status) || !other.sharedGitState) continue;
      if (sha) other.sharedGitState[key] = `ref ${sha}`;
      else delete other.sharedGitState[key];
    }
  }

  private find(jobId: string): Job {
    if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) throw new CopilotRunError(`Invalid jobId ${JSON.stringify(jobId)}.`);
    const job = this.jobs.get(jobId);
    if (!job) throw new CopilotRunError(`No copilot_run job ${jobId} in this MCP server (jobs live in the server process and end with it).`);
    return job;
  }

  /** Ledger record `job.ledgerKey` (default `copilot-run:<jobId>`); fail-open. False when the lock was busy (retry later). */
  private recordBudget(job: Job, lockTimeoutMs: number): boolean {
    if (this.deps.env.OMC_BUDGET_GOVERNOR === '0') return true;
    const usage: UsageRecord = {
      premiumRequests: job.usage.premiumRequests,
      credits: job.usage.credits,
      source: job.usage.measured ? 'measured' : 'estimated',
      detail: job.usage.measured
        ? 'session.shutdown'
        : 'copilot_run sdk assistant.usage: AI credits as billed, user-initiated calls x1 each (multiplier unknown)',
      ...(job.model ? { model: job.model } : {}),
      ...(job.ledgerTag ? { tag: job.ledgerTag } : {}),
      updatedAt: new Date().toISOString(),
    };
    try {
      recordUsage(ledgerPath(job.ledgerCwd), job.ledgerKey, usage, undefined, { timeoutMs: lockTimeoutMs });
      return true;
    } catch (err) {
      return !errText(err).startsWith('Failed to acquire file lock');
    }
  }

  /** Drive the session to its end and tear it down; returns the final status. */
  private async run(job: Job): Promise<CopilotRunStatus> {
    const { deps } = this;
    mkdirSync(job.home, { recursive: true });
    if (job.unprepared) {
      job.error = `worktree-unprepared: ${job.unprepared}; no session was started`;
      return 'failed';
    }
    // Cancelled while an async beforeSandboxedSession readied the worktree: no runtime is started for it.
    const early: CopilotRunStopReason | null = job.stopReason;
    if (early === 'cancelled') return 'cancelled';
    // A cassette that cannot be applied throws (withCassette): report it, never fall back to a plain client.
    let loadError: string | undefined;
    const loaded = await deps.loadSdk().catch((err: unknown) => { loadError = `loading ${SDK_PACKAGE} failed: ${errText(err)}`; return null; });
    if (!loaded) {
      job.error = loadError ?? `${SDK_PACKAGE} is not installed (${SDK_INSTALL_COMMAND})`;
      return 'failed';
    }
    const found = deps.resolveBin();
    const bin = found && deps.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(found) ? resolveShimTarget(found) : found;
    if (!bin) {
      job.error = found ? `copilot shim ${found} names no .js/.exe target` : 'copilot CLI not found (PATH, COPILOT_CLI_PATH, WinGet)';
      return 'failed';
    }

    const pluginRoot = deps.pluginRoot();
    const ident = loginIdentity(deps.userConfigDir());
    writeFileSync(join(job.home, 'config.json'), `${JSON.stringify({ ...ident, trustedFolders: [job.workCwd] }, null, 2)}\n`);
    // An env allowlist with the profile relocated into the job's home (sandbox.ts).
    const env = childEnv(allowlistSessionEnv(buildSessionEnv(deps.env, job.home, { session: false, hasLogin: ident.loggedInUsers !== undefined }), job.home));
    const gitHubToken = sessionGitHubToken(deps.env, { userConfigDir: deps.userConfigDir(), platform: deps.platform });
    // A recording (cassette record mode) never carries the session credential, the stored login token included.
    if (gitHubToken) addRecordingDenyLiterals([gitHubToken]);
    const laneDenied = [...job.deniedPaths, ...copilotConfigDenies(deps.userConfigDir(), deps.platform)];
    mkdirSync(env.XDG_CONFIG_HOME!, { recursive: true });
    mkdirSync(dirname(env.GIT_CONFIG_GLOBAL!), { recursive: true });
    mkdirSync(env.TEMP!, { recursive: true });
    // No session needs git credentials (the host pushes). An empty helper in the read-only global config clears the
    // system one (Git for Windows: manager) for the session's plain git fetch or `git credential fill`. Residual: the
    // session controls its argv, so `git -c credential.helper=...`, `--config-env` or a direct `git credential-manager
    // get` still reach a helper; the worker deny patterns catch the direct spellings, and the Windows sandbox denies
    // GCM the credential store (docs/REFERENCE.md). Unprobed on Linux/macOS; unsandboxed sessions are fully exposed.
    writeFileSync(env.GIT_CONFIG_GLOBAL!, '[credential]\n\thelper =\n');
    // A session the host commits for never commits, so it gets no identity.
    if (!job.hostCommits) seedGitIdentity(job.ledgerCwd, env.GIT_CONFIG_GLOBAL!);
    // OMC_BUDGET_HOST_LEDGER: this job records the session's usage; its hooks must not count it again.
    Object.assign(env, { OMC_GIT_GUARDRAILS: '1', COPILOT_ALLOW_ALL: 'false', OMC_BUDGET_HOST_LEDGER: '1', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });
    const realHome = (deps.realHome ?? (() => userInfo().homedir))();
    const dotnetGrants: string[] = [];
    if (job.dotnet) {
      // One NuGet config, the worktree root's or nuget.org only (dotnet-sandbox.ts sandboxNugetConfig), unless the base or the lane's start
      // commit keeps NuGet's hierarchy (engine.ts) or the worktree holds a nuget.config below its root (the scan, kept here as the safety net).
      const d = dotnetSandboxEnv(env.USERPROFILE!, deps.env, realHome, deps.platform, undefined, sandboxNugetConfig(job.worktree?.path ?? job.workCwd, env.USERPROFILE!, deps.platform, { hierarchy: job.dotnetNugetHierarchy, noAdd: job.dotnetNugetNoAddSource }));
      Object.assign(env, d.env);
      dotnetGrants.push(...d.readonly);
      job.notes.push(...d.notes);
    }
    delete env[COPILOT_RUN_ALLOW_ENV];
    // OMC_* from the caller is stripped above, so this is the session's only skip list.
    const skipHooks = [...(job.disableStopContinuations ? [STOP_CONTINUATION_SKIP_TOKEN] : []), ...(job.hostCommits ? [PROJECT_MEMORY_SKIP_TOKEN] : [])];
    if (skipHooks.length > 0) env.OMC_SKIP_HOOKS = skipHooks.join(',');
    if (job.minimalHooks) env.OMC_LANE_HOOKS = LANE_HOOKS_MINIMAL;
    let scrubDir: string | null = null;
    if (job.scrubCredentials) {
      // COPILOT_GITHUB_TOKEN reaches the session over RPC (gitHubToken), never through the allowlisted env.
      if (ident.loggedInUsers === undefined && !gitHubToken) {
        job.error = 'a credential-free session needs a stored Copilot login (copilot login) or COPILOT_GITHUB_TOKEN; GH_TOKEN and GITHUB_TOKEN are removed from it';
        return 'failed';
      }
      scrubDir = mkdtempSync(join(tmpdir(), 'omg-lane-nocreds-'));
      // The relocated global config holds only the seeded identity (no credential helper): keep it so the lane still commits.
      const identityConfig = env.GIT_CONFIG_GLOBAL;
      scrubLaneCredentials(env, scrubDir);
      env.GIT_CONFIG_GLOBAL = identityConfig;
    }
    // The lane registers only the lane hook set (lane-plugin.ts), from a dir in the job home that is never
    // lane-writable, made before the runtime starts. Any problem: the full plugin, whose dispatcher still skips the rest.
    let sessionPluginRoot = pluginRoot;
    if (job.minimalHooks) {
      // A crashed engine's mirror, or one a finished job here failed to remove (links into the plugin), goes link-safe first.
      const swept = sweepStaleLanePluginDirs(dirname(job.jobDir), deps.isAlive, (id) => {
        const other = this.jobs.get(id);
        return other !== undefined && !isTerminal(other.status);
      });
      for (const failure of swept.failed) job.notes.push(`a stale lane plugin dir was not removed: ${failure}`);
      try {
        sessionPluginRoot = prepareLanePluginDir(pluginRoot, join(job.home, LANE_PLUGIN_DIR));
      } catch (err) {
        job.notes.push(`lane hook registration fell back to the full plugin hooks: ${errText(err)}`);
      }
    }
    // Set last, from the finished env: the lane hooks then skip the state-root lookup (laneStateRootEnv).
    // Only while the worktree's git links are intact (jobGitDirArgs null): no host git runs in a tampered tree.
    if (job.minimalHooks && jobGitDirArgs(job) !== null) Object.assign(env, await laneStateRootEnv(job.workCwd, env, pluginRoot));
    const lanePluginRoot = sessionPluginRoot === pluginRoot ? undefined : sessionPluginRoot;
    // The lane plugin dir holds links into the plugin: removed link-safe (never a recursive rm), and a failure
    // is a note, never a throw that skips the rest of the teardown. False: it is still there.
    const removeLaneDir = (): boolean => {
      if (!lanePluginRoot) return true;
      try {
        removeLanePluginDir(lanePluginRoot);
        return true;
      } catch (err) {
        job.notes.push(`the lane plugin dir ${lanePluginRoot} was not removed (the next lane removes it): ${errText(err)}`);
        return false;
      }
    };
    const releaseDirs = (): boolean => {
      if (scrubDir) {
        try { rmSync(scrubDir, { recursive: true, force: true }); } catch (err) { job.notes.push(`the credential scrub dir ${scrubDir} was not removed: ${errText(err)}`); }
      }
      return removeLaneDir();
    };

    const policy = {
      cwd: job.workCwd,
      // The job's temp dir only: the runtime's file tools run unsandboxed and must not reach events.jsonl, nor what
      // the runtime reads back from the job home (config.json, session state, policies, logs, the package cache).
      stateRoot: env.TEMP!,
      pluginRoot,
      readRoots: [job.home],
      mcpServer: MCP_SERVER,
      platform: deps.platform,
    };
    const protectedRoot = job.worktree?.path ?? job.ledgerCwd;
    const sandbox = new SessionSandboxController({
      profile: job.profile,
      settings: job.sandboxSettings,
      env: deps.env,
      platform: deps.platform,
      rpcTimeoutMs: RPC_TIMEOUT_MS,
      ...(deps.sandboxTrialLaunch ? { trialLaunch: deps.sandboxTrialLaunch } : {}),
      policyContext: () => {
        const top = job.worktree?.path ?? git(job.workCwd, ['rev-parse', '--show-toplevel']) ?? job.workCwd;
        // A job worktree's git dirs come from the links recorded at creation, never from discovery.
        const commonRaw = job.worktree ? job.commonGitDir : git(job.workCwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
        const gitDirRaw = job.worktree ? job.worktreeLinks?.adminDir ?? null : git(job.workCwd, ['rev-parse', '--path-format=absolute', '--git-dir']);
        const proxy = proxyCaEnv(deps.env, deps.platform, realHome);
        job.notes.push(...proxy.notes);
        return {
          worktree: resolve(top),
          commonGitDir: commonRaw ? resolve(commonRaw) : resolve(top, '.git'),
          ...(gitDirRaw ? { gitDir: resolve(gitDirRaw) } : {}),
          pluginRoot,
          ...(lanePluginRoot ? { lanePluginRoot } : {}),
          jobHome: job.home,
          jobDir: job.jobDir,
          realHome,
          platform: deps.platform,
          settings: job.sandboxSettings,
          hostCommits: job.hostCommits,
          // The caller-vouched node_modules (factory lanes); none, nothing under node_modules is granted.
          ...nodeModulesPolicy(job.nodeModulesGrant?.(resolve(top))),
          toolPaths: (deps.toolPaths ?? laneToolPaths)(deps.env, deps.platform),
          extraReadonly: [...proxy.caPaths, ...dotnetGrants],
          // A keyring-less host keeps the login token in plain text in the user's Copilot config.json: its config dir is
          // denied also when COPILOT_HOME moved it out of ~/.copilot (denied by default; copilotConfigDenies).
          ...(laneDenied.length > 0 ? { extraDenied: laneDenied } : {}),
          // A caller-made worktree (the private layout): its common git dir is not the checkout's, whose budget ledger stays denied.
          ...(job.external ? { mainRoot: job.ledgerCwd } : {}),
        };
      },
      note: (text) => { job.notes.push(text); },
    });
    const onPermissionRequest = (req: SdkPermissionRequest): PermissionResult => {
      let decision = sandboxBypassDenial(req) ?? decideSdkPermission(req, policy);
      if (decision.approve && req.kind === 'write') {
        const raw = [req.resolvedPath, req.path, req.fileName].find((v): v is string => typeof v === 'string' && v.trim() !== '');
        const rel = raw ? relativeInside(isAbsolute(raw) ? raw : resolve(job.workCwd, raw), protectedRoot) : null;
        if (rel && protectedChanges([rel], job.extraProtected).length > 0) decision = { approve: false, reason: `protected merge-rule path ${rel}` };
        // Defence in depth for a job dir inside cwd (isolation "none"): of the job dir only the temp dir is writable.
        if (decision.approve && raw) {
          const abs = isAbsolute(raw) ? raw : resolve(job.workCwd, raw);
          let jobState = true;
          try { jobState = isUnderRoot(abs, job.jobDir, deps.platform) && !isUnderRoot(abs, env.TEMP!, deps.platform); } catch { /* unresolvable: refuse */ }
          if (jobState) decision = { approve: false, reason: `write into the job's state dir ${job.jobDir}` };
        }
      }
      if (decision.approve && job.profile === 'review') {
        const denial = reviewProfileDenial(req);
        const mode = job.sandbox?.mode;
        if (denial) decision = { approve: false, reason: denial };
        else if (req.kind === 'shell') {
          // A review session gets a shell only in an enforced sandbox; detect-only is for write sessions.
          decision = mode === 'enforced'
            ? reviewShellAllowlist(req, { cwd: job.workCwd, platform: deps.platform })
            : { approve: false, reason: 'review profile: no shell without a confirmed sandbox' };
        }
      }
      if (decision.approve) return { kind: 'approve-once' };
      job.denied.push({ kind: String(req.kind), reason: decision.reason });
      if (job.denied.length > DENIED_LOG_MAX) job.denied.splice(0, job.denied.length - DENIED_LOG_MAX);
      return { kind: 'reject', feedback: `copilot_run policy: ${decision.reason}` };
    };

    let onIdle: () => void = () => {};
    let onShutdown: () => void = () => {};
    let sent = false;
    let idle = new Promise<void>((r) => { onIdle = r; });
    const shutdown = new Promise<void>((r) => { onShutdown = r; });
    let eventsFd: number | null = null;
    const onEvent = (event: CopilotEvent) => {
      job.lastEventAt = new Date().toISOString();
      if (eventsFd !== null) {
        try { writeSync(eventsFd, `${scrubTokens(JSON.stringify({ at: new Date().toISOString(), ...event }), job.secrets)}\n`); } catch { /* evidence only */ }
      }
      const data = (event.data ?? {}) as Record<string, unknown>;
      switch (event.type) {
        case 'tool.execution_start':
          sandbox.toolStarted(data);
          break;
        case 'session.sandbox_state_changed': {
          // Tripwire: a confirmed sandbox switched off or opted out mid-session is an escape.
          const escaped = sandbox.stateChanged(data);
          if (escaped && !job.stopReason) {
            job.error = `${escaped}; the session was stopped`;
            job.requestStop('sandbox-escaped');
          }
          break;
        }
        case 'tool.execution_complete': {
          // Attestation (sandbox-session.ts): an unsandboxed shell call stops the session unless detect-only.
          const escaped = sandbox.toolCompleted(data);
          if (escaped && !job.stopReason) {
            job.error = escaped;
            job.requestStop('sandbox-escaped');
          }
          break;
        }
        case 'session.idle':
          if (sent) onIdle();
          break;
        case 'assistant.message':
          if (typeof data.content === 'string' && data.content.trim()) job.finalText = scrubTokens(data.content, job.secrets);
          break;
        case 'assistant.usage':
          // The root agent's model call succeeded in a turn after the error: the session got past it. A sub-agent's
          // call (agentId set) or one in the failed turn itself does not clear it.
          if (event.agentId === undefined && job.rootTurnAfterError) job.sessionError = null;
          job.usage.credits += usageCredits(event);
          if (data.initiator === 'user') job.usage.premiumRequests += 1;
          if (typeof data.model === 'string' && !job.model) job.model = data.model;
          if (job.usage.credits >= job.maxCredits) job.requestStop('capped');
          this.recordBudget(job, 0);
          break;
        case 'session.shutdown':
          if (typeof data.totalPremiumRequests === 'number') {
            job.usage.premiumRequests = data.totalPremiumRequests;
            job.usage.measured = true;
          }
          if (typeof data.totalNanoAiu === 'number') job.usage.credits = data.totalNanoAiu / NANO_AIU_PER_CREDIT;
          if (typeof data.currentModel === 'string') job.model = data.currentModel;
          onShutdown();
          break;
        case 'model.call_failure': {
          const reset = quotaResetDate(data);
          if (reset) job.quotaResetDate = reset;
          break;
        }
        case 'assistant.turn_start':
          if (event.agentId === undefined && data.parentToolCallId === undefined && job.sessionError) job.rootTurnAfterError = true;
          break;
        case 'session.error': {
          // Only a failed model call ends the job failed; a timeline error (session.log at level error) stays informational.
          const e = sessionErrorOf(data, job.quotaResetDate);
          if (sessionErrorEndsTurn(data, e)) {
            job.sessionError = e;
            job.rootTurnAfterError = false;
          }
          job.error = String(data.message ?? data.error ?? data.reason ?? event.type).slice(0, 500);
          break;
        }
        case 'model.turn_failed':
          job.error = String(data.message ?? data.error ?? data.reason ?? event.type).slice(0, 500);
          break;
        default:
          break;
      }
    };

    const cap = Math.max(RUNTIME_MIN_MAX_CREDITS, Math.ceil(job.maxCredits));
    let client: SdkClientLike;
    try {
      client = new loaded.module.CopilotClient(spawnedClientOptions(loaded, {
        path: bin,
        args: ['--max-ai-credits', String(cap)],
        env,
        baseDirectory: job.home,
        workingDirectory: job.workCwd,
      }));
    } catch (err) {
      releaseDirs();
      job.error = `runtime client: ${errText(err)}`;
      return 'failed';
    }
    // events.jsonl is opened once, before the runtime starts (client.start()),
    // and written only through this fd: O_EXCL refuses a name that already
    // exists (a planted link included), and a later rename or replace of the
    // name cannot redirect the writes. Job ids are fresh, so an existing file fails the job.
    try {
      eventsFd = openAppendExclusive(job.eventsPath);
    } catch (err) {
      releaseDirs();
      job.error = `events log ${job.eventsPath}: ${errText(err)}`;
      return 'failed';
    }
    let session: SdkSessionLike | null = null;
    let pid: number | undefined;
    let outcome: CopilotRunStatus = 'failed';
    try {
      // A stop (cancel, server exit) during a slow start goes straight to the teardown.
      await withTimeout(Promise.race([client.start().catch(rethrowSdkStartError), job.stopped]), START_TIMEOUT_MS, 'client.start()');
      pid = runtimePid(client);
      job.pid = pid;
      if (pid) {
        const identify = deps.processIdentity ?? ((p: number) => getProcessStartIdentity(p, Date.now() + IDENTITY_TIMEOUT_MS));
        // A stop during the read goes straight to the teardown; a late identity is still recorded.
        const reading = identify(pid).catch(() => null).then((id) => { job.pidIdentity = id; });
        await Promise.race([reading, job.stopped]);
      }
      // The sandbox is decided before the session exists: a refused job creates none.
      const sandboxConfig = job.stopReason ? null : await sandbox.decide(client, loaded);
      job.sandbox = sandbox.state;
      const refused = () => job.sandbox?.mode === 'refused' && sandboxConfig === null;
      if (!job.stopReason && !refused()) {
        const atCreate = sandbox.atCreate(sandboxConfig);
        // Review: the shell tools only while an enforced sandbox is still possible (confirmSandbox hides them on a downgrade).
        const create = (withSandbox: boolean, shell: boolean) => withTimeout(client.createSession({
          permissions: { onRequest: onPermissionRequest, ...(withSandbox ? { sandbox: sandboxConfig } : {}) },
          events: { onEvent },
          plugins: { directories: [sessionPluginRoot] },
          workingDirectory: job.workCwd,
          mcp: { disabledServers: ['github-mcp-server'] },
          // The explicit Copilot credential over the session RPC, never in the env shell children inherit.
          ...(gitHubToken ? { github: { token: gitHubToken } } : {}),
          tools: {
            excludedTools: buildSdkExcludedTools(MCP_SERVER),
            ...(job.profile === 'review' ? { availableTools: [...REVIEW_READ_TOOLS, ...(shell ? REVIEW_SHELL_TOOLS : [])] } : {}),
          },
          ...(job.model ? { model: job.model } : {}),
        }), RPC_TIMEOUT_MS, 'createSession()');
        let created = true;
        try {
          session = await create(atCreate, sandboxConfig !== null);
        } catch (err) {
          // A timeout may still create the session: never create a second one. Only the runtime refusing the
          // policy (SDK v2 applies it at create, so a policy conflict fails here) counts as an unconfirmed sandbox;
          // a network, auth or model error is an ordinary create failure (no sandbox gate, no second session).
          if (!atCreate || err instanceof TimeoutError || !isSandboxPolicyError(err)) throw err;
          created = false;
          sandbox.createFailed(errText(err));
          job.sandbox = sandbox.state;
        }
        // Not confirmed at create: a review runs read-only without a shell and a detect-only write runs
        // unsandboxed, each in a session created without the policy; a refused write creates none.
        if (!created && job.sandbox?.mode !== 'refused' && !job.stopReason) session = await create(false, false);
        if (session) {
          job.sessionId = session.sessionId;
          if (sandboxConfig && created) await sandbox.confirm(session, sandboxConfig, atCreate);
        }
      }
      if (job.sandbox?.mode === 'refused') {
        job.error = `sandbox-unavailable: ${job.sandbox.reason ?? 'the sandbox is not confirmed'}`;
      } else if (session && !job.stopReason) {
        job.status = 'running';
        sent = true;
        await withTimeout(session.send({ prompt: job.prompt }), RPC_TIMEOUT_MS, 'send()');
        const winner = await Promise.race([idle.then(() => 'idle' as const), job.stopped.then(() => 'stop' as const)]);
        if (winner === 'stop') {
          const s = session;
          idle = new Promise<void>((r) => { onIdle = r; });
          try { await withTimeout(s.abort(), RPC_TIMEOUT_MS, 'abort()'); } catch { /* best effort */ }
          await settleWithin(idle, ABORT_GRACE_MS);
        }
      }
      outcome = job.stopReason === 'timeout'
        ? 'timeout'
        : job.stopReason === 'cancelled'
          ? 'cancelled'
          : job.stopReason === 'capped' || job.stopReason === 'sandbox-escaped' || job.sandbox?.mode === 'refused'
            ? 'failed'
            : 'completed';
      // The session ended on a runtime error (quota, rate limit, auth, ...) with no model call after it: not a clean finish.
      if (outcome === 'completed' && job.sessionError) {
        outcome = 'failed';
        job.endedOnError = job.sessionError;
        job.error = describeSessionError(job.sessionError);
      }
      if (job.stopReason === 'capped') job.error = `credit cap ${job.maxCredits} reached (${job.usage.credits.toFixed(2)} AI credits); the turn was aborted`;
      if (job.stopReason === 'timeout') job.error = `timed out after ${job.timeoutMs} ms; the turn was aborted`;
    } catch (err) {
      outcome = job.stopReason === 'cancelled' ? 'cancelled' : 'failed';
      job.error = errText(err);
    } finally {
      if (session) {
        try { await withTimeout(session.disconnect(), RPC_TIMEOUT_MS, 'disconnect()'); } catch { /* runtime gone */ }
        // session.shutdown (the billing totals) is emitted while the session closes.
        await settleWithin(shutdown, SHUTDOWN_GRACE_MS);
        try { await withTimeout(client.deleteSession(session.sessionId), RPC_TIMEOUT_MS, 'deleteSession()'); } catch { /* best effort */ }
      }
      pid ??= runtimePid(client);
      job.pid = pid;
      // A session's shell may have left children (a detached one survives a
      // clean client.stop()): kill the runtime's whole tree while it is still
      // their parent, clean end or not, before any host git reads the worktree.
      // Without a session no tool ran, so the plain stop below is enough.
      if (session && pid && deps.isAlive(pid)) {
        try { deps.killTree(pid); } catch { /* best effort; host git pins its git dir anyway */ }
      }
      let stopped = false;
      try { await withTimeout(client.stop(), STOP_TIMEOUT_MS, 'client.stop()'); stopped = true; } catch { /* escalate */ }
      if (!stopped) {
        if (pid && deps.isAlive(pid)) deps.killTree(pid);
        try { await withTimeout(client.forceStop?.() ?? Promise.resolve(), STOP_TIMEOUT_MS, 'client.forceStop()'); } catch { /* gone */ }
      }
      if (pid && deps.isAlive(pid)) deps.killTree(pid);
      // The runtime is gone: no event follows, and a late one must not reach a reused fd number.
      const fd = eventsFd;
      eventsFd = null;
      if (fd !== null) closeSync(fd);
      // Before the job home is kept or deleted: no links into the plugin are left in it.
      const laneDirGone = releaseDirs();
      // The final totals: a few retries if a hook holds the ledger lock.
      for (let i = 0; i < 10 && !this.recordBudget(job, 200); i++) await sleep(50);
      // The per-job COPILOT_HOME holds the session state and logs; kept when the job did not complete.
      if (outcome === 'completed' && laneDirGone) {
        try { rmSync(job.home, { recursive: true, force: true }); } catch { /* best effort */ }
      }
    }
    return outcome;
  }

  private snapshot(job: Job): CopilotRunSnapshot {
    const usage = {
      premiumRequests: job.usage.premiumRequests,
      credits: Number(job.usage.credits.toFixed(3)),
      source: job.usage.measured ? 'measured' as const : 'estimated' as const,
      summary: `${formatAmount(job.usage.premiumRequests, 'premiumRequests')}, ${formatAmount(Number(job.usage.credits.toFixed(3)), 'credits')}`,
    };
    const scrub = (text: string) => scrubTokens(text, job.secrets);
    const moved = this.branchMismatch(job);
    const notes = moved ? [...job.notes, `${moved}; do not merge the branch.`] : job.notes;
    return {
      jobId: job.id,
      status: job.status,
      // Set as soon as a stop is asked for: a cancel that returns while the teardown runs still shows it.
      stopRequested: job.stopReason,
      isolation: job.isolation,
      profile: job.profile,
      ...(job.startRef !== null ? { startRef: job.startRef } : {}),
      cwd: job.cwd,
      workingDirectory: job.workCwd,
      model: job.model,
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      timeoutMs: job.timeoutMs,
      maxCredits: job.maxCredits,
      sessionId: job.sessionId,
      // Lane output reaches state, PR comments and the ledger from here: no token passes.
      finalText: job.finalText === null ? null : scrub(job.finalText),
      error: job.error === null ? null : scrub(job.error),
      // Only the error the job ended failed on: one emitted later (during teardown) never rides on another outcome.
      ...(job.endedOnError && job.status === 'failed' ? { sessionError: { ...job.endedOnError, message: scrub(job.endedOnError.message) } } : {}),
      usage,
      ...(job.worktree ? { worktree: { ...job.worktree, baseCommit: job.baseCommit, removed: job.cleanedUp, ...(job.headCommit ? { headCommit: job.headCommit } : {}) } } : {}),
      ...(job.changes ? { changes: job.changes } : {}),
      ...(job.denied.length ? { deniedPermissions: job.denied.map((d) => ({ kind: d.kind, reason: scrub(d.reason) })) } : {}),
      ...(notes.length ? { notes: notes.map(scrub) } : {}),
      eventsPath: job.eventsPath,
      lastEventAt: job.lastEventAt,
      ...(job.pid ? { runtime: { pid: job.pid, identity: job.pidIdentity } } : {}),
      ...(job.sandbox ? { sandbox: { ...job.sandbox, host: { ...job.sandbox.host, capabilities: { ...job.sandbox.host.capabilities } } } } : {}),
    };
  }
}
