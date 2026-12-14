// Re-exports from model-contract.ts for backward compatibility
// and additional CLI detection utilities
export { isCliAvailable, validateCliAvailable, getContract, type CliAgentType } from './model-contract.js';

import {
  assertHeadlessSupported,
  clearResolvedPathCache,
  resolveValidatedBinaryPath,
  type CliAgentType,
} from './model-contract.js';
import { probeResolvedCli, type CliProbeResult } from '../platform/executable-resolution.js';

// The executable-resolution ritual (where.exe/which, batch shims, timeouts)
// lives in src/platform so every caller shares one hardened implementation.
export {
  detectAllClis,
  detectCli,
  probeCli,
  type CliInfo,
  type CliProbeResult,
} from '../platform/executable-resolution.js';

/** Resolve the executable for a fresh team launch, before optional diagnostics. */
export function resolvePreflightBinaryPath(agentType: CliAgentType): { path: string } {
  assertHeadlessSupported(agentType);
  clearResolvedPathCache();
  return { path: resolveValidatedBinaryPath(agentType) };
}

/** Probe a team provider the way a fresh team launch resolves it (doctor's routed-provider check). */
export function probeTeamCli(agentType: CliAgentType): CliProbeResult {
  let resolvedPath: string;
  try {
    resolvedPath = resolvePreflightBinaryPath(agentType).path;
  } catch (error) {
    return { found: false, error: error instanceof Error ? error.message : String(error) };
  }
  return probeResolvedCli(resolvedPath);
}
