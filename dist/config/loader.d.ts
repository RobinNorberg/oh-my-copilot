/**
 * Configuration Loader
 *
 * Handles loading and merging configuration from multiple sources:
 * - User config: ~/.config/claude-omc/config.jsonc
 * - Project config: .copilot/omg.jsonc (falls back to legacy .copilot/omc.jsonc)
 * - Environment variables
 */
import type { PluginConfig } from "../shared/types.js";
/**
 * Default configuration.
 *
 * Model IDs are resolved from environment variables (OMC_MODEL_HIGH,
 * OMC_MODEL_MEDIUM, OMC_MODEL_LOW) with built-in fallbacks.
 * User/project config files can further override via deepMerge.
 *
 * Note: env vars for external model defaults (OMC_CODEX_DEFAULT_MODEL,
 * OMC_GEMINI_DEFAULT_MODEL) are read lazily in loadEnvConfig() to avoid
 * capturing stale values at module load time.
 */
export declare function buildDefaultConfig(): PluginConfig;
export declare const DEFAULT_CONFIG: PluginConfig;
/**
 * Configuration file locations
 */
export declare function getConfigPaths(workingDirectory?: string): {
    user: string;
    project: string;
};
/**
 * Load and parse a JSONC file
 */
export declare function loadJsoncFile(path: string): PluginConfig | null;
/**
 * Deep merge two objects
 */
export declare function deepMerge<T extends object>(target: T, source: Partial<T>): T;
/**
 * Load configuration from environment variables
 */
export declare function loadEnvConfig(): Partial<PluginConfig>;
export declare function validateTeamConfig(config: PluginConfig): void;
/**
 * Validate `permissions.workerDenyTools` / `permissions.workerDenyUrls`.
 * Each entry becomes a `--deny-tool=` / `--deny-url=` flag on Copilot team
 * workers, so reject anything that could read as a separate flag or break argv.
 */
export declare function validateWorkerPermissionsConfig(config: PluginConfig): void;
/** Validate the closed v1 workflow block without changing legacy config validation. */
export declare function validateAutopilotWorkflows(config: unknown, source: string): void;
export declare function validateAutopilotConfig(config: PluginConfig): void;
export declare function loadConfig(workingDirectory?: string): PluginConfig;
export declare function compactOmcStartupGuidance(content: string): string;
/**
 * Find and load AGENTS.md or CLAUDE.md files for context injection
 */
export declare function findContextFiles(startDir?: string): string[];
/**
 * Load context from AGENTS.md/CLAUDE.md files
 */
export declare function loadContextFromFiles(files: string[]): string;
/**
 * Generate JSON Schema for configuration (for editor autocomplete)
 */
export declare function generateConfigSchema(): object;
//# sourceMappingURL=loader.d.ts.map