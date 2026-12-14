/**
 * Test doubles for `omg factory run`: a scripted LaneBackend that creates a
 * real git worktree per lane (like copilot_run) and runs a script in it, a
 * repository with a local bare remote, and a scripted `gh` behind the exec
 * seam. No Copilot session, no network, no credits.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { summarizeChanges } from '../../../copilot-run/job.js';
import type { CopilotRunSandboxState } from '../../../copilot-run/sandbox.js';
import type { CopilotRunSessionError } from '../../../copilot-run/session-error.js';

/** A write lane's record on a host that confirmed the sandbox, with the default writeNetwork. */
export const ENFORCED_SANDBOX = { mode: 'enforced', host: {}, applied: 'create', canary: 'skipped', unsandboxedCalls: 0, cliVersion: 'x', sdkVersion: 'x', writeNetwork: 'none' } as unknown as CopilotRunSandboxState;
import { gitIn } from '../../../copilot-run/__tests__/fake-sdk.js';
import { resolveShipConfig } from '../../../ship/config.js';
import { readWorktreeGitLinks, recordWorktreeGitLinks } from '../../../team/git-worktree.js';
import { defaultExec, type Exec, type ExecResult } from '../../../ship/exec.js';
import type { FactoryEngineOptions, LaneProcessOps } from '../engine.js';
import type { LaneTreeProof } from '../lane-procs.js';
import { cleanDotnetBuildOutput } from '../dotnet-clean.js';
import { defaultLocalGateRunner, type LocalGateRunner } from '../local-gate.js';
import type { GateConfigLoader } from '../prepare.js';
import type { SandboxRunner } from '../sandbox-exec.js';
import { REVIEW_FEEDBACK_QUERY } from '../../../forge/github/graphql.js';
import { LaneLostError, type LaneBackend, type LaneProcess, type LaneResult, type LaneSandboxIntent, type LaneStartInput, type LaneState } from '../lane.js';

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

const generations = new Map<string, number>();

interface FakeJob {
  ctx: LaneCtx;
  script: LaneScript;
  outcome?: LaneOutcome;
  runningPolls: number;
}

export class FakeLanes implements LaneBackend {
  readonly kind = 'local-sdk' as const;
  readonly started: LaneStartInput[] = [];
  readonly cancelled: string[] = [];
  /** Called on every wait() that still reports `running`. */
  onRunningPoll: (remoteId: string) => void = () => {};
  /** The result's lastEventAt (the session's last event); undefined = the backend cannot tell (no idle check). */
  lastEventAt: (remoteId: string) => string | null | undefined = () => undefined;
  /** LaneBackend.laneSandbox: the sandbox the engine's write prompts describe (unset: not known, no rule). */
  laneSandbox?: (root: string) => LaneSandboxIntent | null;
  private readonly jobs = new Map<string, FakeJob>();

  /** `scripts` is consumed in start order; `runningPolls[i]` makes lane i report `running` that many times first. */
  /** '' for the first backend on a repository, then `-g2`, `-g3`, ... */
  private readonly suffix: string;

  constructor(private readonly root: string, private readonly scripts: LaneScript[], private readonly runningPolls: number[] = []) {
    const n = (generations.get(root) ?? 0) + 1;
    generations.set(root, n);
    this.suffix = n === 1 ? '' : `-g${n}`;
  }

  async start(input: LaneStartInput): Promise<{ remoteId: string }> {
    const n = this.started.length;
    this.started.push(input);
    const script = this.scripts[n];
    if (!script) throw new Error(`fake lanes: no script for lane ${n + 1} (${input.laneId})`);
    // Unique across backends: a resumed run's lanes get new job ids (and lane branches), like copilot_run.
    const remoteId = `cr-fake${n + 1}${this.suffix}`;
    // The private layout: the engine made the worktree (detached, links recorded); like copilot_run, no branch then.
    const own = input.worktree;
    const branch = own ? '' : `omc-team/copilot-run/${remoteId}`;
    const worktree = own ? own.path : join(this.root, '.omg', 'team', 'copilot-run', 'worktrees', remoteId);
    let baseSha: string;
    if (own) {
      baseSha = gitIn(worktree, 'rev-parse', 'HEAD');
    } else {
      mkdirSync(join(worktree, '..'), { recursive: true });
      baseSha = gitIn(this.root, 'rev-parse', '--verify', `${input.baseRef}^{commit}`);
      gitIn(this.root, 'worktree', 'add', '-q', '-b', branch, worktree, baseSha);
      // Like copilot_run: the git links are recorded at creation.
      recordWorktreeGitLinks(worktree, readWorktreeGitLinks(worktree)!);
    }
    this.jobs.set(remoteId, { ctx: { input, worktree, branch, baseSha, root: this.root }, script, runningPolls: this.runningPolls[n] ?? 0 });
    return { remoteId };
  }

  private result(job: FakeJob, remoteId: string, state: LaneState): LaneResult {
    const terminal = state !== 'running';
    const o = job.outcome ?? {};
    const lastEventAt = this.lastEventAt(remoteId);
    return {
      ...(lastEventAt !== undefined ? { lastEventAt } : {}),
      state,
      branch: job.ctx.branch || null,
      pr: null,
      headSha: terminal ? gitIn(job.ctx.worktree, 'rev-parse', 'HEAD') : null,
      baseSha: job.ctx.baseSha,
      worktree: o.reportWorktree ?? job.ctx.worktree,
      changes: terminal && !o.noChanges ? summarizeChanges(job.ctx.worktree, job.ctx.baseSha) : null,
      finalText: o.finalText ?? null,
      logsUrl: null,
      usage: { premiumRequests: terminal ? 1 : 0, credits: terminal ? (o.credits ?? 5) : 0, source: 'measured', detail: '' },
      remoteId,
      error: o.error ?? null,
      ...(terminal && o.sessionError ? { sessionError: o.sessionError } : {}),
      ...(terminal && o.model ? { model: o.model } : {}),
      notes: [],
      process: fakeProcess(remoteId),
      ...(o.sandbox ? { sandbox: o.sandbox } : o.sandbox === undefined && job.ctx.input.profile !== 'review' ? { sandbox: ENFORCED_SANDBOX } : {}),
    };
  }

  async poll(remoteId: string): Promise<LaneResult> {
    return this.wait(remoteId, 0);
  }

  async wait(remoteId: string, _timeoutMs: number): Promise<LaneResult> {
    const job = this.jobs.get(remoteId);
    if (!job) throw new LaneLostError(remoteId, `unknown job ${remoteId}`);
    if (job.runningPolls > 0) {
      job.runningPolls -= 1;
      this.onRunningPoll(remoteId);
      return this.result(job, remoteId, 'running');
    }
    if (!job.outcome) job.outcome = (await job.script(job.ctx)) ?? {};
    if (job.outcome.lost) throw new LaneLostError(remoteId, 'job lost');
    return this.result(job, remoteId, job.outcome.state ?? 'completed');
  }

  /** cancel() throws a plain error (the backend cannot tell whether the job stopped). */
  cancelFails = false;
  /** 'completed': the job finished before cancel() reached it (its script runs; the terminal snapshot is completed). */
  cancelFinds: 'completed' | undefined = undefined;

  async cancel(remoteId: string): Promise<{ supported: boolean; result: LaneResult }> {
    this.cancelled.push(remoteId);
    if (this.cancelFails) throw new Error(`fake lanes: cancel of ${remoteId} timed out`);
    const job = this.jobs.get(remoteId);
    // Like copilot_run after a restart: a job the backend does not know (or lost) is LaneLostError.
    if (!job || job.outcome?.lost) throw new LaneLostError(remoteId, `unknown job ${remoteId}`);
    if (this.cancelFinds === 'completed') {
      if (!job.outcome) job.outcome = (await job.script(job.ctx)) ?? {};
      return { supported: true, result: this.result(job, remoteId, 'completed') };
    }
    job.outcome = { ...(job.outcome ?? {}), state: 'cancelled' };
    return { supported: true, result: this.result(job, remoteId, 'cancelled') };
  }
}

/** The fake Copilot child of a job: a pid no real process has, with a fake start identity. */
export const fakeProcess = (remoteId: string): LaneProcess => ({ pid: 4_000_000 + [...remoteId].reduce((n, c) => n + c.charCodeAt(0), 0), identity: `ticks:${remoteId}` });

/**
 * A scripted process seam (FactoryEngineOptions.processes): every child is
 * dead unless listed in `live` (killed by terminate only when `killable`) or
 * `unknown`. Records the pids it checked and killed.
 */
export class FakeProcesses implements LaneProcessOps {
  readonly live = new Set<number>();
  readonly unknown = new Set<number>();
  killable = true;
  readonly checked: number[] = [];
  readonly killed: number[] = [];

  async state(p: LaneProcess): Promise<'live' | 'dead' | 'mismatch' | 'unknown'> {
    this.checked.push(p.pid);
    if (this.unknown.has(p.pid)) return 'unknown';
    return this.live.has(p.pid) ? 'live' : 'dead';
  }

  async terminate(p: LaneProcess): Promise<void> {
    this.killed.push(p.pid);
    if (this.killable) this.live.delete(p.pid);
  }

  /** What treeGone answers (default: the tree is gone); `trees` records each call's worktree. */
  tree: LaneTreeProof = { kind: 'gone', killed: [] };
  readonly trees: (string | null)[] = [];

  async treeGone(_p: LaneProcess | null | undefined, worktree: string | null): Promise<LaneTreeProof> {
    this.trees.push(worktree);
    return this.tree;
  }
}

/** Lane scripts. A write lane leaves its change uncommitted: the engine commits it (lane-commit.ts). */
export const commitFile = (path: string, content = 'work\n', credits = 5): LaneScript => ({ worktree }) => {
  mkdirSync(join(worktree, path, '..'), { recursive: true });
  writeFileSync(join(worktree, path), content);
  return { finalText: `Changed ${path}.`, credits };
};

export const noCommit: LaneScript = () => ({ finalText: 'Nothing to do.' });

/** A lane whose session failed on the exhausted Copilot quota (HTTP 402) before any model turn: what copilot_run reports. */
export const QUOTA_RESET = '2026-12-01T00:00:00.000Z';
export const quotaLane: LaneScript = () => ({
  state: 'failed',
  credits: 0,
  error: 'Copilot quota exhausted (HTTP 402 quota_exceeded): You have exceeded your monthly quota',
  sessionError: { kind: 'quota', errorType: 'quota', message: 'You have exceeded your monthly quota', statusCode: 402, errorCode: 'quota_exceeded', resetDate: QUOTA_RESET },
});

export function verdictBlock(verdict: 'approve' | 'request-changes', sha: string, findings: unknown[] = [], notes = ''): string {
  return `Reviewed.\n\n\`\`\`json\n${JSON.stringify({ verdict, sha, findings, notes })}\n\`\`\`\n`;
}

/** A review lane answering for the sha it was started at; `tamper` runs in the lane first. */
export const review = (verdict: 'approve' | 'request-changes', findings: unknown[] = [], tamper?: (ctx: LaneCtx) => void): LaneScript => (ctx) => {
  tamper?.(ctx);
  return { finalText: verdictBlock(verdict, ctx.baseSha, findings), credits: 3 };
};

export const ISSUE = 7;
export const REPO_URL = 'https://github.com/o/r';
export const PR = 42;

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
  raw: Array<{ cmd: string; args: string[]; env?: Readonly<Record<string, string>> }>;
  /** Called with each recorded call before it runs (tests plant late changes here). */
  onCall?: (call: string) => void;
  gh: {
    /** `author` defaults to the repository owner (`o`, a trusted body author). */
    issue: { title: string; body: string; state: string; author?: { login: string }; comments: Array<{ body: string; authorAssociation?: string; author?: { login: string } }> };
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
  checks: Array<{ name: string; state: string; link?: string }>;
  runs: Array<{ databaseId: number; status: string; conclusion?: string; workflowName?: string }>;
}

/** One required check `Test` from Actions run 100 (job 200), and that run. */
export const greenGates = (runId = 100): GatesRead => ({
  checks: [{ name: 'Test', state: 'SUCCESS', link: `${REPO_URL}/actions/runs/${runId}/job/${runId * 2}` }],
  runs: [{ databaseId: runId, status: 'completed', conclusion: 'success', workflowName: 'CI' }],
});

export const pendingGates = (runId = 100): GatesRead => ({
  checks: [{ name: 'Test', state: 'IN_PROGRESS', link: `${REPO_URL}/actions/runs/${runId}/job/${runId * 2}` }],
  runs: [{ databaseId: runId, status: 'in_progress', workflowName: 'CI' }],
});

export const failedGates = (runId = 100): GatesRead => ({
  checks: [{ name: 'Test', state: 'FAILURE', link: `${REPO_URL}/actions/runs/${runId}/job/${runId * 2}` }],
  runs: [{ databaseId: runId, status: 'completed', conclusion: 'failure', workflowName: 'CI' }],
});

/** Ship's gate config without a fetch: the one required check `Test`, no advisory checks, no known-flaky tests. */
export const testGateConfig: GateConfigLoader = () => ({
  config: { ...resolveShipConfig(undefined), requiredChecks: ['Test'], advisoryChecks: [] },
  known: [],
});

/**
 * A restore graph (dgspec) as `dotnet msbuild -t:GenerateRestoreGraphFile`
 * writes it in `root`: each project (a repository path) with `sources`
 * (absolute, or a path relative to `root` made absolute), nuget.org by default.
 */
export function fakeRestoreGraph(root: string, sources: readonly string[] = ['https://api.nuget.org/v3/index.json'], projects: readonly string[] = ['src/App/App.csproj']): string {
  const abs = (p: string) => (/^[a-z][a-z0-9+.-]+:\/\//i.test(p) || isAbsolute(p) ? p : join(root, ...p.split('/')));
  return JSON.stringify({ format: 1, restore: {}, projects: Object.fromEntries(projects.map((p) => [abs(p), { restore: { projectPath: abs(p), sources: Object.fromEntries(sources.map((s) => [abs(s), {}])) } }])) });
}

/**
 * The engine tests' OS sandbox: every command counts as run in the attested
 * sandbox. A prepare check runs through the test's exec seam (as the
 * unsandboxed engine ran it), the local gate through the test's gate runner
 * or else the engine's plain one (a runner whose executable cannot start
 * gives no verdict), and a base
 * calibration passes without running anything. Tests of the sandbox
 * decisions themselves pass their own runner.
 */
export function attestedSandbox(exec: () => Exec, gate: () => LocalGateRunner | undefined = () => undefined): SandboxRunner {
  return async (req) => {
    if (req.purpose === 'calibrate') return { ran: true, status: 0, output: '', timedOut: false };
    // The restore-source evaluation (engine.ts restoreSourcesPark): the same graph in every tree, so the restore runs.
    if (req.purpose === 'sources') return { ran: true, status: 0, output: '', timedOut: false, restoreGraph: fakeRestoreGraph(req.cwd) };
    // The dotnet clean step (dotnet-clean-step.js <kept...>): its logic in process, as the sandboxed node would run it.
    if (req.purpose === 'clean') {
      const r = cleanDotnetBuildOutput(req.cwd, req.args.slice(1));
      return { ran: true, status: r.errors.length > 0 ? 1 : 0, output: [`removed ${r.removed}`, ...r.errors.map((e) => `error ${e}`)].join('\n'), timedOut: false };
    }
    // No test runner: the engine's own plain runner, as the engine ran the gate before the sandbox.
    const runner = gate() ?? defaultLocalGateRunner;
    if (req.purpose === 'gate') {
      const r = await runner(req.argv, req.cwd, req.timeoutMs);
      if (r.startError !== undefined) return { ran: false, reason: r.startError };
      return { ran: true, status: r.timedOut ? 124 : r.status, output: `${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`, timedOut: r.timedOut };
    }
    const r = exec()(req.exe, [...req.args], { cwd: req.cwd });
    return { ran: true, status: r.status, output: `${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`, timedOut: false };
  };
}

/**
 * Engine options with the test sandbox (attestedSandbox over the options'
 * own exec and gate runner) and no user config for factory.run.sandbox.gates,
 * unless `over` sets either (a `gateSandbox: undefined` there means none).
 */
export function withTestSandbox(o: FactoryEngineOptions, over: Partial<FactoryEngineOptions> = {}): FactoryEngineOptions {
  return {
    ...o,
    ...('gateSandboxUserConfig' in over ? {} : { gateSandboxUserConfig: null }),
    // The developer's own factory.merge.auto never reaches the tests.
    ...('autoMergeUserConfig' in over ? {} : { autoMergeUserConfig: null }),
    // The developer's own factory.run.layout never reaches the tests.
    ...('runUserConfig' in over || 'runUserConfig' in o ? {} : { runUserConfig: null }),
    ...('gateSandbox' in over ? {} : { gateSandbox: attestedSandbox(() => o.exec, () => o.localGate) }),
  };
}

/** `<dir>/remote.git` (bare) and `<dir>/repo` on `dev` tracking it; `.omg/` ignored. */
export function harness(prefix = 'omg-factory-run-'): Harness {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const bare = join(dir, 'remote.git');
  const root = join(dir, 'repo');
  gitIn(dir, 'init', '-q', '--bare', '-b', 'dev', bare);
  mkdirSync(root);
  gitIn(root, 'init', '-q', '-b', 'dev');
  writeFileSync(join(root, 'README.md'), 'hello\n');
  // `node_modules/` (directory-only), the common spelling: on POSIX the prepare checkout's node_modules symlink is untracked for it, which discard must handle.
  writeFileSync(join(root, '.gitignore'), '.omg/\nnode_modules/\n');
  mkdirSync(join(root, 'docs'));
  writeFileSync(join(root, 'docs', 'plan.md'), '# Plan\n\nAdd greet().\n');
  // This repository's tooling, so prepare's auto-detection runs its built-in checks (the scripted `node` answers them).
  writeFileSync(join(root, 'tsconfig.json'), '{}\n');
  writeFileSync(join(root, 'eslint.config.js'), 'export default [];\n');
  mkdirSync(join(root, 'scripts'));
  writeFileSync(join(root, 'scripts', 'generate-inventory-graph.mjs'), '\n');
  for (const tool of ['typescript/bin/tsc', 'eslint/bin/eslint.js', 'vitest/vitest.mjs']) {
    mkdirSync(join(root, 'node_modules', tool, '..'), { recursive: true });
    writeFileSync(join(root, 'node_modules', tool), '\n');
  }
  gitIn(root, 'add', '.');
  gitIn(root, 'commit', '-q', '-m', 'init');
  gitIn(root, 'remote', 'add', 'origin', bare);
  gitIn(root, 'push', '-q', 'origin', 'dev');
  const h: Harness = {
    dir, root, bare, ledgerDir: join(dir, 'ledger'), calls: [], raw: [],
    gh: {
      issue: { title: 'Add greet()', body: '## Acceptance criteria\n\n- greet() returns hi\n', state: 'OPEN', author: { login: 'o' }, comments: [] },
      prCreated: false, branch: `factory/issue-${ISSUE}`, openPrs: [], headSequence: [], ready: false, merged: false, gates: [greenGates()], logs: {},
    },
    node: () => ok(''),
    exec: () => ({ status: 1, stdout: '', stderr: '' }),
  };
  const ok = (stdout = ''): ExecResult => ({ status: 0, stdout, stderr: '' });
  let gatesRead = 0;
  const currentGates = () => h.gh.gates[Math.min(Math.max(gatesRead - 1, 0), h.gh.gates.length - 1)];
  h.exec = (cmd, rawArgs, opts) => {
    h.raw.push({ cmd, args: rawArgs, ...(opts?.env ? { env: opts.env } : {}) });
    let args = rawArgs;
    while (cmd === 'git' && args[0] === '-c') args = args.slice(2);
    const isNode = cmd === process.execPath || /(^|[\\/])node(\.exe)?$/i.test(cmd);
    const key = `${isNode ? 'node' : cmd} ${args.join(' ')}`;
    h.calls.push(key);
    h.onCall?.(key);
    if (isNode) return h.node(args);
    if (cmd === 'git' && args[0] === 'remote' && args[1] === 'get-url') return ok(`${REPO_URL}.git\n`);
    if (cmd === 'git') return defaultExec(cmd, rawArgs, opts);
    if (key.startsWith(`gh pr view ${PR} --json `)) {
      const remote = bareRef(bare, `refs/heads/${h.gh.branch}`);
      const base = bareRef(bare, 'refs/heads/dev');
      if (args[4] === 'headRefOid,mergeable,mergeStateStatus') {
        const m = h.gh.mergeable ?? [];
        const mergeable = (m.length > 1 ? m.shift() : m[0]) ?? 'MERGEABLE';
        return ok(JSON.stringify({ headRefOid: h.gh.headOverride ?? remote, mergeable, mergeStateStatus: mergeable === 'CONFLICTING' ? 'DIRTY' : mergeable === 'MERGEABLE' ? 'CLEAN' : 'UNKNOWN' }));
      }
      const headRefOid = h.gh.headSequence.shift() ?? h.gh.headOverride ?? remote;
      return ok(JSON.stringify({ number: PR, headRefOid, state: h.gh.merged ? 'MERGED' : 'OPEN', isDraft: !h.gh.ready, baseRefName: 'dev', baseRefOid: h.gh.baseRefOid ?? base, headRefName: h.gh.branch, url: `${REPO_URL}/pull/${PR}` }));
    }
    if (key === `gh pr ready ${PR}`) {
      h.gh.ready = true;
      return ok('');
    }
    if (key.startsWith(`gh pr checks ${PR} --json`)) {
      gatesRead += 1;
      return ok(JSON.stringify(currentGates().checks));
    }
    if (key.startsWith('gh run list --commit ')) return ok(JSON.stringify(currentGates().runs));
    if (key.startsWith('gh run view --job ')) return ok(h.gh.logs[args[3]] ?? '');
    if (key.startsWith('gh run rerun ')) return ok('');
    if (key.startsWith(`gh issue view ${ISSUE} --json`)) return ok(JSON.stringify({ ...h.gh.issue, labels: [], url: `${REPO_URL}/issues/${ISSUE}` }));
    if (key === 'gh repo view --json url') return ok(JSON.stringify({ url: REPO_URL }));
    if (key.startsWith('gh pr list --head factory/')) return ok(JSON.stringify(h.gh.openPrs.map((number) => ({ number, state: 'OPEN' }))));
    if (key.startsWith('gh pr create ')) {
      h.gh.prCreated = true;
      h.gh.openPrs = [PR];
      return ok(`${REPO_URL}/pull/${PR}\n`);
    }
    if (key.startsWith('gh pr comment ') || key.startsWith('gh issue comment ')) return ok('');
    if (cmd === 'gh' && args[0] === 'api' && args[1] === 'graphql' && args.includes(`query=${REVIEW_FEEDBACK_QUERY}`)) {
      const head = h.gh.headOverride ?? bareRef(bare, `refs/heads/${h.gh.branch}`);
      const answer = h.gh.reviews?.(head) ?? {};
      if ('status' in answer && typeof answer.status === 'number') return answer as ExecResult;
      const done = { hasNextPage: false };
      const pull = { headRefOid: head, latestReviews: { pageInfo: done, nodes: [] }, latestOpinionatedReviews: { pageInfo: done, nodes: [] }, reviewRequests: { pageInfo: done, nodes: [] }, reviewThreads: { pageInfo: done, nodes: [] }, ...answer };
      return ok(JSON.stringify({ data: { viewer: { login: 'o' }, repository: { viewerPermission: 'ADMIN', collaborators: { pageInfo: done, edges: [{ permission: 'ADMIN', node: { login: 'o' } }, { permission: 'WRITE', node: { login: 'dana' } }] }, pullRequest: pull } } }));
    }
    const read = cmd === 'gh' && args[0] === 'api' && args[3] === '--method' && args[4] === 'GET' ? h.gh.api?.(args[5]) : undefined;
    if (read) return read;
    // The base branch's live tip (ghBranchTip): the bare remote's dev.
    if (key === 'gh api --hostname github.com --method GET repos/o/r/branches/dev') return ok(JSON.stringify({ name: 'dev', commit: { sha: bareRef(bare, 'refs/heads/dev') } }));
    return { status: 1, stdout: '', stderr: `unscripted: ${key}` };
  };
  return h;
}

/** A ref of the bare remote: its loose ref file (pushes write one), else ls-remote. */
function bareRef(bare: string, ref: string): string {
  const loose = join(bare, ...ref.split('/'));
  if (existsSync(loose)) return readFileSync(loose, 'utf8').trim();
  return defaultExec('git', ['ls-remote', bare, ref]).stdout.split(/\s+/)[0];
}

export function remoteHead(h: Harness): string | null {
  return defaultExec('git', ['ls-remote', h.bare, `refs/heads/${h.gh.branch}`]).stdout.split(/\s+/)[0] || null;
}
