// Re-exports from model-contract.ts for backward compatibility
// and additional CLI detection utilities
export { isCliAvailable, validateCliAvailable, getContract } from './model-contract.js';
import { assertHeadlessSupported, clearResolvedPathCache, resolveValidatedBinaryPath, } from './model-contract.js';
import { probeResolvedCli } from '../platform/executable-resolution.js';
// The executable-resolution ritual (where.exe/which, batch shims, timeouts)
// lives in src/platform so every caller shares one hardened implementation.
export { detectAllClis, detectCli, probeCli, } from '../platform/executable-resolution.js';
/** Resolve the executable for a fresh team launch, before optional diagnostics. */
export function resolvePreflightBinaryPath(agentType) {
    assertHeadlessSupported(agentType);
    clearResolvedPathCache();
    return { path: resolveValidatedBinaryPath(agentType) };
}
/** Probe a team provider the way a fresh team launch resolves it (doctor's routed-provider check). */
export function probeTeamCli(agentType) {
    let resolvedPath;
    try {
        resolvedPath = resolvePreflightBinaryPath(agentType).path;
    }
    catch (error) {
        return { found: false, error: error instanceof Error ? error.message : String(error) };
    }
    return probeResolvedCli(resolvedPath);
}
//# sourceMappingURL=cli-detection.js.map