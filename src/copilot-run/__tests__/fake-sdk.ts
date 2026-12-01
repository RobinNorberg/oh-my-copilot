/** A fake @microsoft/copilot-sdk (v2) and a scratch git repository for copilot_run job tests (no live session). */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { CopilotRunDeps } from '../job.js';
import type { LoadedSdk, SdkSessionConfig, SpawnedStdioOptions } from '../../smoke/copilot-sdk-driver.js';

/**
 * `idle`: answers and idles, changes nothing. `commit`: commits a file in the worktree first. `hang`: never idles.
 * `sandbox-off`: reports the session's sandbox opted out (`session.sandbox_state_changed`) mid-turn, then answers and idles.
 * `sandbox-weakened`: reports the session's sandbox still enabled but with outbound network allowed mid-turn, then answers and idles.
 * `quota`: the first model call fails with HTTP 402 (the runtime's model.call_failure with quotaSnapshots, model.turn_failed,
 * session.error errorType "quota"), then idles with no usage and no message, as a session on an exhausted quota does.
 * `error-recovered`: a rate-limit session.error in turn 0, then a root turn 1 whose model call succeeds (usage, message) and idle.
 * `subagent-after-quota`: `quota`, then a sub-agent's turn and successful call (envelope agentId) before idle.
 * `log-error`: answers, then a timeline session.error (errorType mcp, no turnId, no status) before idle.
 * `error-retried`: a rate-limit session.error in turn 0, then the runtime's retry in the same turn succeeds (root usage, message, no new turn) and idle.
 * `teardown-error`: answers and idles; a quota session.error arrives while the session disconnects.
 * `quota-teardown-error`: `quota`, then another raw quota session.error arrives while the session disconnects.
 */
export type FakeBehavior = 'idle' | 'commit' | 'hang' | 'sandbox-off' | 'sandbox-weakened' | 'quota' | 'error-recovered' | 'error-retried' | 'subagent-after-quota' | 'log-error' | 'teardown-error' | 'quota-teardown-error';

/** The quota snapshots a 402 model call failure carries (the shape the runtime emitted; values are examples). */
export const QUOTA_SNAPSHOTS = {
  chat: { isUnlimitedEntitlement: true, remainingPercentage: 100, resetDate: '2026-12-01T00:00:00Z' },
  premium_interactions: { isUnlimitedEntitlement: false, entitlementRequests: 300, usedRequests: 300, remainingPercentage: 0, resetDate: '2026-12-01T00:00:00Z' },
};

/**
 * The fake runtime's sandbox: `supported` (default) confirms it; `unsupported`
 * reports no host support; `blocked` reports enforcement blocked;
 * `update-fails` rejects options.update and a createSession that carries a sandbox (a v2 policy conflict at create,
 * with Copilot CLI 1.0.116's message); `no-rpc` has no sandbox RPCs. `ignored`: a runtime that silently drops the
 * policy (create and options.update succeed, enforcement reads `{ required: false, blocked: false }`, getState shows
 * no enabled sandbox). `no-state` has no sandbox.getState RPC; `state-throws` / `state-hangs`: getState throws or
 * never answers; `opted-out`: getState reports `disabledForSession: true`. `create-fails`: every createSession
 * fails with an auth error that is not a sandbox error. `weakened`: options.update succeeds but getState reports the
 * applied config with outbound network allowed (a runtime that accepted a weaker policy than the one sent).
 */
export type FakeSandbox = 'supported' | 'unsupported' | 'blocked' | 'update-fails' | 'no-rpc'
  | 'ignored' | 'no-state' | 'state-throws' | 'state-hangs' | 'opted-out' | 'create-fails' | 'weakened';

/** `config` with outbound network allowed: what the `weakened` runtime reports. */
export function withOutbound(config: unknown): unknown {
  const c = structuredClone(config) as { userPolicy?: { network?: Record<string, unknown> } };
  c.userPolicy = { ...c.userPolicy, network: { ...c.userPolicy?.network, allowOutbound: true } };
  return c;
}

/** The runtime's refusal of a policy that conflicts with managed policy (Copilot CLI 1.0.116). */
export const POLICY_CONFLICT_MESSAGE = 'Sandbox configuration update violates managed policy. Contact your administrator for more information.';

export interface FakeCalls {
  connections: SpawnedStdioOptions[];
  sessions: SdkSessionConfig[];
  prompts: string[];
  /** Every session.rpc.options.update payload. */
  optionsUpdates: Array<Record<string, unknown>>;
  /** Each connection's GIT_CONFIG_GLOBAL content when it started (the job home is gone afterwards), or null. */
  globalGitConfigs: Array<string | null>;
}

export const newCalls = (): FakeCalls => ({ connections: [], sessions: [], prompts: [], optionsUpdates: [], globalGitConfigs: [] });

/** The server `rpc` of a fake client with sandbox support `sandbox` (`deniedPaths`: the host reports denied_paths). */
export function fakeClientRpc(sandbox: FakeSandbox, deniedPaths = false): unknown {
  if (sandbox === 'no-rpc') return undefined;
  const supported = sandbox !== 'unsupported';
  return {
    sandbox: {
      getHostSupport: async () => ({
        supported,
        ...(supported ? {} : { reason: 'MXC is not available on this host' }),
        capabilities: [{ name: 'shell', supported }, { name: 'network', supported }, { name: 'denied_paths', supported: supported && deniedPaths }],
      }),
    },
  };
}

/**
 * The session `rpc` of a fake session with sandbox support `sandbox`; `created`: the sandbox config createSession took;
 * `weaken`: how getState reports the applied config (default: as applied, `withOutbound` for `weakened`).
 */
export function fakeSessionRpc(sandbox: FakeSandbox, calls: { optionsUpdates: Array<Record<string, unknown>> }, created?: unknown, weaken?: (config: unknown) => unknown): never {
  const report = weaken ?? (sandbox === 'weakened' ? withOutbound : (c: unknown) => c);
  if (sandbox === 'no-rpc') return {} as never;
  // The effective config, as getState reports it: what create or options.update applied, unless the runtime drops it.
  let effective: unknown = sandbox === 'ignored' ? undefined : created;
  const state = () => ({
    incarnation: 1,
    revision: 1,
    config: effective ? report(effective) : { enabled: false },
    configSource: effective ? 'session_flag' : 'never_configured',
    disabledForSession: sandbox === 'opted-out',
    autoApproveBypass: false,
    sessionOverride: null,
  });
  return {
    options: {
      update: async (params: Record<string, unknown>) => {
        calls.optionsUpdates.push(params);
        if (sandbox === 'update-fails') throw new Error(POLICY_CONFLICT_MESSAGE);
        const next = (params.permissions as { sandbox?: unknown } | undefined)?.sandbox;
        if (next !== undefined && sandbox !== 'ignored') effective = next;
        return { success: true };
      },
    },
    sandbox: {
      getEnforcementStatus: async () => ({ required: false, blocked: sandbox === 'blocked', ...(sandbox === 'blocked' ? { reason: 'managed policy' } : {}) }),
      ...(sandbox === 'no-state' ? {} : {
        getState: async () => {
          if (sandbox === 'state-throws') throw new Error('state unavailable');
          if (sandbox === 'state-hangs') return new Promise(() => {});
          return state();
        },
      }),
    },
  } as never;
}

export const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

export function fakeSdk(behavior: FakeBehavior, calls: FakeCalls, sandbox: FakeSandbox = 'supported', deniedPaths = false): LoadedSdk {
  class Session {
    sessionId = `sess-${calls.sessions.length}`;
    rpc: never;
    constructor(private readonly cfg: SdkSessionConfig) { this.rpc = fakeSessionRpc(sandbox, calls, cfg.permissions.sandbox); }
    private emit(type: string, data: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) { this.cfg.events?.onEvent?.({ type, data, ...envelope }); }
    async send({ prompt }: { prompt: string }) {
      calls.prompts.push(prompt);
      setTimeout(() => {
        if (behavior === 'hang') return;
        if (behavior === 'quota' || behavior === 'subagent-after-quota' || behavior === 'quota-teardown-error') {
          this.emit('assistant.turn_start', { turnId: '0' });
          this.emit('model.call_failure', { model: 'gpt-test', statusCode: 402, errorCode: 'quota_exceeded', errorMessage: '{"message":"You have exceeded your monthly quota","code":"quota_exceeded"}', quotaSnapshots: QUOTA_SNAPSHOTS });
          this.emit('model.turn_failed', { kind: 'turn_failed', model: 'gpt-test', error: 'You have exceeded your monthly quota' });
          this.emit('session.error', { errorType: 'quota', message: 'You have exceeded your monthly quota (Request ID: TEST:0000)', statusCode: 402, errorCode: 'quota_exceeded', turnId: '0' });
          if (behavior === 'subagent-after-quota') {
            // A sub-agent's turn and call on an unmetered model succeed; the root agent's call failed.
            this.emit('assistant.turn_start', { turnId: '0', parentToolCallId: 'call-1' }, { agentId: 'sub-1' });
            this.emit('assistant.usage', { initiator: 'sub-agent', model: 'gpt-free', copilotUsage: { totalNanoAiu: 0 } }, { agentId: 'sub-1' });
          }
          this.emit('session.idle');
          return;
        }
        if (behavior === 'error-recovered') {
          this.emit('assistant.turn_start', { turnId: '0' });
          this.emit('session.error', { errorType: 'rate_limit', message: 'Rate limited', statusCode: 429, errorCode: 'rate_limited', turnId: '0' });
          this.emit('assistant.turn_start', { turnId: '1' });
        }
        if (behavior === 'error-retried') {
          // The runtime retries the failed call inside turn 0: no new turn_start before the successful usage below.
          this.emit('assistant.turn_start', { turnId: '0' });
          this.emit('session.error', { errorType: 'rate_limit', message: 'Rate limited', statusCode: 429, errorCode: 'rate_limited', turnId: '0' });
        }
        if (behavior === 'sandbox-off') {
          this.emit('session.sandbox_state_changed', { incarnation: 1, revision: 2, config: this.cfg.permissions.sandbox ?? {}, configSource: 'session_flag', disabledForSession: true, autoApproveBypass: false, sessionOverride: false });
        }
        if (behavior === 'sandbox-weakened') {
          this.emit('session.sandbox_state_changed', { incarnation: 1, revision: 2, config: withOutbound(this.cfg.permissions.sandbox ?? {}), configSource: 'session_flag', disabledForSession: false, autoApproveBypass: false, sessionOverride: true });
        }
        if (behavior === 'commit') {
          writeFileSync(join(this.cfg.workingDirectory, 'lane.txt'), 'lane work\n');
          gitIn(this.cfg.workingDirectory, 'add', 'lane.txt');
          gitIn(this.cfg.workingDirectory, 'commit', '-q', '-m', 'lane commit');
        }
        this.emit('assistant.usage', { initiator: 'user', model: 'gpt-test', copilotUsage: { totalNanoAiu: 1e9 } });
        this.emit('assistant.message', { content: 'Done.' });
        // A timeline error (session.log at level error): no turnId, no status.
        if (behavior === 'log-error') this.emit('session.error', { errorType: 'mcp', message: 'MCP server "docs" failed to start' });
        this.emit('session.idle');
      }, 5);
    }
    async abort() { setTimeout(() => this.emit('session.idle'), 1); }
    async disconnect() {
      // A model-call error that arrives while the session closes, after the outcome was decided.
      if (behavior === 'teardown-error' || behavior === 'quota-teardown-error') {
        this.emit('session.error', { errorType: 'quota', message: 'late quota error (Request ID: TEST:0001)', statusCode: 402, errorCode: 'quota_exceeded', turnId: '1' });
      }
      this.emit('session.shutdown', { totalPremiumRequests: 1, totalNanoAiu: 2e9, currentModel: 'gpt-test' });
    }
  }
  class Client {
    cliProcess = null;
    rpc = fakeClientRpc(sandbox, deniedPaths);
    constructor(_opts: unknown) {}
    async start() {}
    async stop() { return []; }
    async getStatus() { return {}; }
    async listModels() { return []; }
    async createSession(cfg: SdkSessionConfig) {
      calls.sessions.push(cfg);
      if (sandbox === 'update-fails' && cfg.permissions.sandbox) throw new Error(POLICY_CONFLICT_MESSAGE);
      if (sandbox === 'create-fails') throw new Error('authentication failed: 401 Unauthorized');
      return new Session(cfg);
    }
    async deleteSession() {}
  }
  return {
    module: {
      CopilotClient: Client as never,
      RuntimeConnection: {
        forSpawnedStdio: (opts) => {
          calls.connections.push(opts);
          const globalConfig = opts.env?.GIT_CONFIG_GLOBAL;
          calls.globalGitConfigs.push(globalConfig && existsSync(globalConfig) ? readFileSync(globalConfig, 'utf8') : null);
          return opts;
        },
      },
    },
    version: '2.0.3',
    from: 'test',
  };
}

export function fakeDeps(root: string, behavior: FakeBehavior, calls: FakeCalls, env: NodeJS.ProcessEnv, sandbox: FakeSandbox = 'supported'): CopilotRunDeps {
  return {
    env: { PATH: process.env.PATH ?? '', ...env },
    platform: 'linux',
    loadSdk: async () => fakeSdk(behavior, calls, sandbox),
    resolveBin: () => '/usr/bin/copilot',
    pluginRoot: () => '/plugin',
    userConfigDir: () => join(root, 'user-copilot'),
    isAlive: () => false,
    killTree: () => {},
    sandboxTrialLaunch: () => null,
  };
}

/** A temp root with a logged-in user config and a one-commit repository at `<root>/repo` (branch main). */
export function scratchRepo(prefix: string): { root: string; repo: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  mkdirSync(join(root, 'user-copilot'));
  writeFileSync(join(root, 'user-copilot', 'config.json'), JSON.stringify({ loggedInUsers: [{ login: 'me' }], lastLoggedInUser: { login: 'me' } }));
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'hello\n');
  writeFileSync(join(repo, '.gitignore'), '.omg/\n');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  return { root, repo };
}
