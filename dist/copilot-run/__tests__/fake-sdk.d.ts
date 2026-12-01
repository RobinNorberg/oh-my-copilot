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
export declare const QUOTA_SNAPSHOTS: {
    chat: {
        isUnlimitedEntitlement: boolean;
        remainingPercentage: number;
        resetDate: string;
    };
    premium_interactions: {
        isUnlimitedEntitlement: boolean;
        entitlementRequests: number;
        usedRequests: number;
        remainingPercentage: number;
        resetDate: string;
    };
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
export type FakeSandbox = 'supported' | 'unsupported' | 'blocked' | 'update-fails' | 'no-rpc' | 'ignored' | 'no-state' | 'state-throws' | 'state-hangs' | 'opted-out' | 'create-fails' | 'weakened';
/** `config` with outbound network allowed: what the `weakened` runtime reports. */
export declare function withOutbound(config: unknown): unknown;
/** The runtime's refusal of a policy that conflicts with managed policy (Copilot CLI 1.0.116). */
export declare const POLICY_CONFLICT_MESSAGE = "Sandbox configuration update violates managed policy. Contact your administrator for more information.";
export interface FakeCalls {
    connections: SpawnedStdioOptions[];
    sessions: SdkSessionConfig[];
    prompts: string[];
    /** Every session.rpc.options.update payload. */
    optionsUpdates: Array<Record<string, unknown>>;
    /** Each connection's GIT_CONFIG_GLOBAL content when it started (the job home is gone afterwards), or null. */
    globalGitConfigs: Array<string | null>;
}
export declare const newCalls: () => FakeCalls;
/** The server `rpc` of a fake client with sandbox support `sandbox` (`deniedPaths`: the host reports denied_paths). */
export declare function fakeClientRpc(sandbox: FakeSandbox, deniedPaths?: boolean): unknown;
/**
 * The session `rpc` of a fake session with sandbox support `sandbox`; `created`: the sandbox config createSession took;
 * `weaken`: how getState reports the applied config (default: as applied, `withOutbound` for `weakened`).
 */
export declare function fakeSessionRpc(sandbox: FakeSandbox, calls: {
    optionsUpdates: Array<Record<string, unknown>>;
}, created?: unknown, weaken?: (config: unknown) => unknown): never;
export declare const gitIn: (cwd: string, ...args: string[]) => string;
export declare function fakeSdk(behavior: FakeBehavior, calls: FakeCalls, sandbox?: FakeSandbox, deniedPaths?: boolean): LoadedSdk;
export declare function fakeDeps(root: string, behavior: FakeBehavior, calls: FakeCalls, env: NodeJS.ProcessEnv, sandbox?: FakeSandbox): CopilotRunDeps;
/** A temp root with a logged-in user config and a one-commit repository at `<root>/repo` (branch main). */
export declare function scratchRepo(prefix: string): {
    root: string;
    repo: string;
};
//# sourceMappingURL=fake-sdk.d.ts.map