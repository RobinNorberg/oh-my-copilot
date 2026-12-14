/**
 * Per-run homes are named `<prefix><host tag>-<pid of the vitest process>-<random>`,
 * where the host tag is hostTag(pidScope()).
 */
export declare const TEST_HOME_PREFIX = "omc-vitest-home-";
/**
 * Variables that move a storage root or a stored file. An inherited value
 * would still point at the developer's real directories. Tests that need one
 * set it themselves.
 */
export declare const LOCATION_VARS: readonly ["COPILOT_HOME", "CLAUDE_MCP_CONFIG_PATH", "OMC_STATE_DIR", "OMC_HOME", "OMC_MCP_REGISTRY_PATH", "OMC_JOBS_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "CLAUDE_ENV_FILE", "OMC_JEV_LOG_DIR", "OMC_JEV_BREAKER_DIR", "OMC_SHELL_CHECKS_LOG_DIR", "OMC_TEAM_STATE_ROOT", "OMX_TEAM_STATE_ROOT"];
/**
 * A home from another PID scope cannot be probed for liveness. It is removed
 * once its folder has not changed for this long. A running suite, including
 * an idle watch-mode run, touches its home every HOME_HEARTBEAT_MS.
 */
export declare const FOREIGN_HOME_MAX_AGE_MS: number;
export declare const HOME_HEARTBEAT_MS: number;
export declare function isInside(parent: string, child: string): boolean;
/**
 * findWorkspaceRoot() walks up from the checkout and stops at homedir(). With
 * HOME moved to a child folder, a walk that used to stop at `home` (checkout
 * at or below it) passes it and every folder above it. Returns the first
 * workspace marker the walk would newly see, or null. Checks the literal and
 * the canonical paths: with a symlinked home (mounted or NFS homes) homedir()
 * is the link while process.cwd() is the real path.
 */
export declare function findExposedWorkspaceMarker(home: string, cwd: string, env?: NodeJS.ProcessEnv): string | null;
/**
 * Identifies the PID scope in per-run home names, so cleanup only probes PIDs
 * it can see. A hash of the full input: truncating a hostname would let two
 * hosts that share a home and a long name prefix remove each other's running
 * homes.
 */
export declare function hostTag(scope: string): string;
/**
 * Where a PID is looked up. Containers can share a home and a hostname while
 * each has its own PID namespace, in which the other's PIDs look dead. On
 * Linux this adds the kernel boot id (one per machine) and the PID namespace;
 * elsewhere only the hostname is available.
 */
export declare function pidScope(host?: string, procRoot?: string): string;
/**
 * Remove homes left by runs that were killed before teardown. A home created
 * in this PID scope (see pidScope()) is removed when its process no longer
 * exists, so a concurrent run keeps its own, also when the home is shared with
 * another machine or a container. A home from another scope (another host, or
 * this host before a reboot or hostname change) is removed only after
 * FOREIGN_HOME_MAX_AGE_MS without changes.
 */
/**
 * Keep the home's mtime fresh while the run lives, so another PID scope does
 * not take it for a leftover. Returns a function that stops it.
 */
export declare function startHomeHeartbeat(path: string, intervalMs?: number): () => void;
export declare function removeStaleTestHomes(outerHome: string, ownPrefix: string, now?: number): void;
export default function setup(): () => void;
//# sourceMappingURL=home-isolation-global-setup.d.ts.map