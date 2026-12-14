export { isCliAvailable, validateCliAvailable, getContract, type CliAgentType } from './model-contract.js';
import { type CliAgentType } from './model-contract.js';
import { type CliProbeResult } from '../platform/executable-resolution.js';
export { detectAllClis, detectCli, probeCli, type CliInfo, type CliProbeResult, } from '../platform/executable-resolution.js';
/** Resolve the executable for a fresh team launch, before optional diagnostics. */
export declare function resolvePreflightBinaryPath(agentType: CliAgentType): {
    path: string;
};
/** Probe a team provider the way a fresh team launch resolves it (doctor's routed-provider check). */
export declare function probeTeamCli(agentType: CliAgentType): CliProbeResult;
//# sourceMappingURL=cli-detection.d.ts.map