#!/usr/bin/env node
/**
 * OMC HUD - Main Entry Point
 *
 * Statusline command that visualizes oh-my-copilot state.
 * Receives stdin JSON from Claude Code and outputs formatted statusline.
 */
import { hardenWindowsExeSearch } from "../utils/windows-search.js";
import { readStdin, writeStdinCache, readStdinCache, getContextPercent, getModelId, getEffortLevel, getModelName, getRateLimitsFromStdin, stabilizeContextPercent, getAiUsed, getCopilotContextPercent, getCopilotModelName, getCopilotTokenUsage, getSessionDurationMs, } from "./stdin.js";
import { parseTranscript } from "./transcript.js";
import { readCopilotEvents, resolveCopilotEventsPath } from "./copilot-events.js";
import { hudTodos } from "../lib/task-list-read.js";
import { readHudState, readHudConfig, readHudConfigWithSettings, getRunningTasks, writeHudState, initializeHUDState, } from "./state.js";
import { readRalphStateForHud, readPrdStateForHud, readAutopilotStateForHud, readJevStateForHud, } from "./omc-state.js";
import { getUsage, getSubscriptionInfo } from "./usage-api.js";
import { executeCustomProvider } from "./custom-rate-provider.js";
import { render } from "./render.js";
import { detectApiKeySource } from "./elements/api-key-source.js";
import { detectHudHost } from "./host.js";
import { resolveCachedOmcUpdate, resolveOmcUpdateState } from "./elements/update-hint.js";
import { refreshMissionBoardState } from "./mission-board.js";
import { readTeamStateForHud } from "./elements/team.js";
import { readUltragoalStateForHud } from "./elements/ultragoal.js";
import { readFactoryStateForHud } from "./elements/factory.js";
import { sanitizeOutput } from "./sanitize.js";
import { estimatePayloadFromTranscriptPath } from "./payload-estimate.js";
import { getRuntimePackageVersion } from "../lib/version.js";
import { compareVersions, getOmcUpdateChannel } from "../features/auto-update.js";
import { OMC_HUD_UNBUILT_VERSION_ENV } from "../lib/env-vars.js";
import { resolveSessionStatePaths, resolveToWorktreeRoot, resolveTranscriptPath, withWorktreePathRenderScope, } from "../lib/worktree-paths.js";
import { writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { access, readFile } from "fs/promises";
import { join, basename, dirname } from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { getOmcRoot } from "../lib/worktree-paths.js";
import { getCopilotConfigDir, getUpdateCheckCachePath } from "../utils/config-dir.js";
hardenWindowsExeSearch();
import { skillSlash } from "../utils/skill-slash.js";
/**
 * HUD wrapper filenames this release recognises, current first.
 *
 * Only the first entry is ever written. The others are what earlier releases
 * wrote into this same config dir (4.13.x shipped omcp-hud.mjs with an
 * omcp-hud.js legacy slot) and exist for DETECTION only, so the diagnostic does
 * not report a working-but-unrefreshed install as missing.
 */
const HUD_SCRIPT_NAMES = ["omg-hud.mjs", "omcp-hud.mjs", "omcp-hud.js"];
const HUD_COMMAND_MARKERS = ["omg-hud", "omcp-hud"];
hardenWindowsExeSearch();
/**
 * Extract session ID (UUID) from a transcript path.
 */
function extractSessionIdFromPath(transcriptPath) {
    if (!transcriptPath)
        return null;
    const match = transcriptPath.match(/([0-9a-f-]{36})(?:\.jsonl)?$/i);
    return match ? match[1] : null;
}
/**
 * Checkpoint of the transcript call counts, session scoped when the session is
 * known. Without a usable path the counts are rebuilt on every render.
 */
function getCallCountStatePath(cwd, sessionId) {
    try {
        return resolveSessionStatePaths("hud-call-counts", sessionId ?? undefined, cwd, { fileName: "hud-call-counts.json" }).effectiveWrite;
    }
    catch {
        return undefined;
    }
}
// The two sources round reset times differently (e.g. 17:59:59.924Z vs 18:00:00Z).
const SAME_WINDOW_TOLERANCE_MS = 60 * 1000;
/**
 * Stdin rate limits only move when this session makes a request, so usage from
 * other sessions or background agents leaves them stale. Usage within a window
 * never decreases, so when both sources describe the same window the higher
 * percentage is the fresher one.
 */
function pickFresherPercent(stdinPercent, stdinResetsAt, apiPercent, apiResetsAt) {
    if (stdinPercent == null || apiPercent == null || !stdinResetsAt || !apiResetsAt) {
        return stdinPercent;
    }
    const isSameWindow = Math.abs(stdinResetsAt.getTime() - apiResetsAt.getTime()) <= SAME_WINDOW_TOLERANCE_MS;
    return isSameWindow ? Math.max(stdinPercent, apiPercent) : stdinPercent;
}
function mergeStdinRateLimits(stdinRateLimits, usageResult) {
    if (!stdinRateLimits) {
        return usageResult;
    }
    const apiRateLimits = usageResult?.rateLimits ?? {};
    const merged = { ...apiRateLimits, ...stdinRateLimits };
    if (stdinRateLimits.fiveHourPercent != null) {
        merged.fiveHourPercent = pickFresherPercent(stdinRateLimits.fiveHourPercent, stdinRateLimits.fiveHourResetsAt, apiRateLimits.fiveHourPercent, apiRateLimits.fiveHourResetsAt);
    }
    if (stdinRateLimits.weeklyPercent != null) {
        merged.weeklyPercent = pickFresherPercent(stdinRateLimits.weeklyPercent, stdinRateLimits.weeklyResetsAt, apiRateLimits.weeklyPercent, apiRateLimits.weeklyResetsAt);
    }
    return {
        ...(usageResult ?? {}),
        rateLimits: merged,
    };
}
/**
 * Read cached session summary from state directory.
 */
function readSessionSummary(stateDir, sessionId) {
    const statePath = join(stateDir, `session-summary-${sessionId}.json`);
    if (!existsSync(statePath))
        return null;
    try {
        return JSON.parse(readFileSync(statePath, "utf-8"));
    }
    catch {
        return null;
    }
}
/**
 * Track the timestamp of the last spawned session-summary process to prevent
 * unbounded accumulation of detached processes when summarization takes >60s.
 */
let lastSummarySpawnTimestamp = 0;
/**
 * Track the PID of the spawned session-summary child process.
 * Before spawning a new process, we check if this PID is still alive
 * using process.kill(pid, 0). This prevents process accumulation even
 * when summarization runs longer than the timestamp-based throttle window.
 */
let summaryProcessPid = null;
/** @internal Reset spawn guard — used by tests only. */
export function _resetSummarySpawnTimestamp() {
    lastSummarySpawnTimestamp = 0;
    summaryProcessPid = null;
}
/** @internal Get the tracked summary process PID — used by tests only. */
export function _getSummaryProcessPid() {
    return summaryProcessPid;
}
/**
 * Spawn the session-summary script in the background to generate/update summary.
 * Fire-and-forget: does not block HUD rendering.
 * Guards against duplicate spawns by tracking the last spawn timestamp.
 */
function spawnSessionSummaryScript(transcriptPath, stateDir, sessionId) {
    // Check if a previously spawned summary process is still alive.
    // This prevents accumulation of detached processes when summarization
    // takes longer than the timestamp-based throttle window.
    if (summaryProcessPid !== null) {
        try {
            process.kill(summaryProcessPid, 0);
            // Process is still alive — skip spawning a new one
            return;
        }
        catch {
            // Process is dead (ESRCH) — clear PID and allow respawn
            summaryProcessPid = null;
        }
    }
    // Secondary guard: prevent rapid re-spawns via timestamp (within 120s).
    const now = Date.now();
    if (now - lastSummarySpawnTimestamp < 120_000) {
        return;
    }
    lastSummarySpawnTimestamp = now;
    // Resolve the script path relative to this file's location
    // In compiled output: dist/hud/index.js -> ../../scripts/session-summary.mjs
    const thisDir = dirname(fileURLToPath(import.meta.url));
    const scriptPath = join(thisDir, "..", "..", "scripts", "session-summary.mjs");
    if (!existsSync(scriptPath)) {
        if (process.env.OMC_DEBUG) {
            console.error("[HUD] session-summary script not found:", scriptPath);
        }
        return;
    }
    try {
        const child = spawn("node", [scriptPath, transcriptPath, stateDir, sessionId], {
            stdio: "ignore",
            detached: true,
            env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: "session-summary" },
        });
        summaryProcessPid = child.pid ?? null;
        child.unref();
    }
    catch (error) {
        summaryProcessPid = null;
        if (process.env.OMC_DEBUG) {
            console.error("[HUD] Failed to spawn session-summary:", error instanceof Error ? error.message : error);
        }
    }
}
/**
 * Calculate session health from session start time and context usage.
 */
async function calculateSessionHealth(sessionStart, contextPercent, reportedDurationMs = null) {
    const durationMs = reportedDurationMs ?? (sessionStart ? Date.now() - sessionStart.getTime() : 0);
    const durationMinutes = Math.floor(durationMs / 60_000);
    let health = "healthy";
    if (durationMinutes > 120 || contextPercent > 85)
        health = "critical";
    else if (durationMinutes > 60 || contextPercent > 70)
        health = "warning";
    return { durationMinutes, messageCount: 0, health };
}
/**
 * Show installation diagnostic when called from CLI without stdin.
 * Helps users verify HUD setup after omc-setup.
 */
function showDiagnostic() {
    const version = getRuntimePackageVersion();
    const configDir = getCopilotConfigDir();
    const settingsFile = join(configDir, "settings.json");
    // Detection accepts every wrapper name we have shipped into this config dir so
    // an install that predates the omg rename still reports as installed; only
    // HUD_SCRIPT_NAMES[0] is ever written.
    const hudExists = HUD_SCRIPT_NAMES.some(name => existsSync(join(configDir, "hud", name)));
    let statusLineOk = false;
    try {
        const settings = JSON.parse(readFileSync(settingsFile, "utf-8"));
        const sl = settings.statusLine;
        const command = sl && typeof sl === "object" && typeof sl.command === "string"
            ? sl.command
            : typeof sl === "string" ? sl : null;
        statusLineOk = command !== null && HUD_COMMAND_MARKERS.some(marker => command.includes(marker));
    }
    catch {
        /* settings.json missing or invalid */
    }
    const config = readHudConfig();
    const preset = config.preset ?? "focused";
    console.log(`[OMC] HUD v${version} | preset: ${preset}`);
    console.log(`  HUD script:  ${hudExists ? "installed" : "MISSING"}`);
    console.log(`  statusLine:  ${statusLineOk ? "configured" : "NOT configured"}`);
    if (!hudExists || !statusLineOk) {
        console.log(`  Run ${skillSlash('hud')} setup to fix.`);
    }
    else {
        console.log("  HUD renders automatically inside Claude Code sessions.");
    }
}
/**
 * Main HUD entry point
 * @param watchMode - true when called from the --watch polling loop (stdin is TTY)
 */
async function mainImpl(watchMode = false, skipInit = false) {
    try {
        // Read stdin from Claude Code
        const previousStdinCache = readStdinCache();
        let stdin = await readStdin();
        if (stdin) {
            stdin = stabilizeContextPercent(stdin, previousStdinCache);
            // Persist for --watch mode so it can read data when stdin is a TTY
            writeStdinCache(stdin);
        }
        else if (watchMode) {
            // In watch mode stdin is always a TTY; fall back to last cached value
            stdin = previousStdinCache;
            if (!stdin) {
                // Cache not yet populated (first poll before statusline fires)
                console.log("[OMC] Starting...");
                return;
            }
        }
        else {
            // CLI invocation (TTY, no stdin) — show installation diagnostic
            showDiagnostic();
            return;
        }
        const cwd = resolveToWorktreeRoot(stdin.cwd || undefined);
        const host = detectHudHost(stdin);
        const isCopilotHost = host === "copilot";
        // Read configuration (before transcript parsing so we can use staleTaskThresholdMinutes)
        // Clone to avoid mutating shared DEFAULT_HUD_CONFIG when applying runtime width detection
        const { config: loadedConfig, settings } = readHudConfigWithSettings(host);
        const config = { ...loadedConfig };
        // Auto-detect terminal width if not explicitly configured (#1726)
        // Prefer live TTY columns (responds to resize) over static COLUMNS env var
        if (config.maxWidth === undefined) {
            const cols = process.stderr.columns ||
                process.stdout.columns ||
                parseInt(process.env.COLUMNS ?? "0", 10) ||
                0;
            if (cols > 0) {
                config.maxWidth = cols;
                if (config.wrapMode === "truncate")
                    config.wrapMode = "wrap";
            }
        }
        // Resolve worktree-mismatched transcript paths (issue #1094)
        const resolvedTranscriptPath = resolveTranscriptPath(stdin.transcript_path, cwd);
        // Copilot's transcript_path is the session-state directory, so its session
        // id comes from the payload; Claude keeps the transcript-path rule.
        const currentSessionId = isCopilotHost && stdin.session_id
            ? stdin.session_id
            : extractSessionIdFromPath(resolvedTranscriptPath ?? stdin.transcript_path ?? "");
        // Parse transcript for agents and todos. Copilot has no transcript: its
        // session-state events.jsonl feeds the same fields.
        const copilotEvents = isCopilotHost
            ? readCopilotEvents(resolveCopilotEventsPath(stdin.transcript_path, stdin.session_id), { staleTaskThresholdMinutes: config.staleTaskThresholdMinutes })
            : null;
        const transcriptData = copilotEvents ?? await parseTranscript(resolvedTranscriptPath, {
            staleTaskThresholdMinutes: config.staleTaskThresholdMinutes,
            callCountStatePath: getCallCountStatePath(cwd, currentSessionId),
        });
        const copilotTokens = isCopilotHost ? getCopilotTokenUsage(stdin) : null;
        // Todos fall back to the agent's task list when the transcript has none (opt-in: OMC_TASK_LIST=1)
        const todos = await hudTodos(transcriptData.todos, cwd, currentSessionId, settings);
        // Initialize HUD state (cleanup stale/orphaned tasks)
        // Must happen after cwd resolution so cleanup targets the correct project directory
        if (!skipInit) {
            await initializeHUDState(cwd, currentSessionId ?? undefined);
        }
        // Read OMC state files
        const ralph = readRalphStateForHud(cwd, currentSessionId ?? undefined);
        const prd = readPrdStateForHud(cwd);
        const autopilot = readAutopilotStateForHud(cwd, currentSessionId ?? undefined);
        // Read HUD state for background tasks
        const hudState = readHudState(cwd, currentSessionId ?? undefined);
        const _backgroundTasks = hudState?.backgroundTasks || [];
        // Persist session start time to survive tail-parsing resets (#528)
        // When tail parsing kicks in for large transcripts, sessionStart comes from
        // the first entry in the tail chunk rather than the actual session start.
        // We persist the real start time in HUD state on first observation.
        // Scoped per session ID so a new session in the same cwd resets the timestamp.
        let sessionStart = transcriptData.sessionStart;
        const sameSession = hudState?.sessionId === currentSessionId;
        if (sameSession && hudState?.sessionStartTimestamp) {
            // Use persisted value (the real session start) - but validate first
            const persisted = new Date(hudState.sessionStartTimestamp);
            if (!isNaN(persisted.getTime())) {
                sessionStart = persisted;
            }
            // If invalid, fall through to transcript-derived sessionStart
        }
        else if (sessionStart) {
            // First time seeing session start (or new session) - persist it
            const stateToWrite = hudState || {
                timestamp: new Date().toISOString(),
                backgroundTasks: [],
            };
            stateToWrite.sessionStartTimestamp = sessionStart.toISOString();
            stateToWrite.sessionId = currentSessionId ?? undefined;
            stateToWrite.timestamp = new Date().toISOString();
            writeHudState(stateToWrite, cwd, currentSessionId ?? undefined);
        }
        // Merge Claude Code stdin generic buckets with API/cache-specific fields.
        // Stdin owns fresher five-hour/seven-day values, while getUsage() may provide
        // Sonnet/Opus weekly, monthly, extra, stale, and error metadata.
        const stdinRateLimits = getRateLimitsFromStdin(stdin);
        // The Anthropic usage API is meaningless under Copilot (no network there).
        const usageResult = config.elements.rateLimits === false || isCopilotHost
            ? null
            : await getUsage({ clientVersion: stdin.version });
        const rateLimitsResult = config.elements.rateLimits === false || isCopilotHost
            ? null
            : mergeStdinRateLimits(stdinRateLimits, usageResult);
        // Fetch custom rate limit buckets (if configured)
        const customBuckets = config.rateLimitsProvider?.type === "custom"
            ? await executeCustomProvider(config.rateLimitsProvider)
            : null;
        // Read OMC version and update check cache
        let omcVersion = null;
        let updateAvailable = null;
        let omcUnbuiltVersion = null;
        let omcUpdateSource = null;
        // Under Copilot stdin.version is the Copilot CLI version, not Claude Code's.
        const claudeCodeVersion = isCopilotHost ? null : (stdin.version ?? null);
        let claudeCodeUpdateAvailable = null;
        try {
            omcVersion = getRuntimePackageVersion();
            if (omcVersion === "unknown")
                omcVersion = null;
        }
        catch (error) {
            // Ignore version detection errors
            if (process.env.OMC_DEBUG) {
                console.error("[HUD] Version detection error:", error instanceof Error ? error.message : error);
            }
        }
        let cachedLatestVersion = null;
        // Async file read to avoid blocking event loop (Issue #1273)
        try {
            const updateCacheFile = getUpdateCheckCachePath();
            await access(updateCacheFile);
            const content = await readFile(updateCacheFile, "utf-8");
            const cached = JSON.parse(content);
            // Fork: the cache is trusted only for this HUD's own install channel and
            // version; resolveOmcUpdateState below then weighs it against an unbuilt version.
            const cachedUpdate = resolveCachedOmcUpdate(cached, omcVersion, getOmcUpdateChannel(), compareVersions);
            if (cachedUpdate) {
                cachedLatestVersion = cachedUpdate.latestVersion;
                omcUpdateSource = cachedUpdate.source;
            }
            // claudeCodeLatestVersion is absent on caches written before the
            // Claude Code check existed; treat that as "no update known".
            if (cached?.claudeCodeLatestVersion &&
                claudeCodeVersion &&
                compareVersions(claudeCodeVersion, cached.claudeCodeLatestVersion) < 0) {
                claudeCodeUpdateAvailable = cached.claudeCodeLatestVersion;
            }
        }
        catch (error) {
            // Ignore update cache read errors - expected if file doesn't exist yet
            if (process.env.OMC_DEBUG) {
                console.error("[HUD] Update cache read error:", error instanceof Error ? error.message : error);
            }
        }
        // After the read, so an unbuilt version is still reported when the cache is unreadable.
        ({ updateAvailable, unbuiltVersion: omcUnbuiltVersion } =
            resolveOmcUpdateState(omcVersion, cachedLatestVersion, process.env[OMC_HUD_UNBUILT_VERSION_ENV]));
        // Session summary: read cached state and trigger background regeneration if needed
        let sessionSummary = null;
        // The summary spawns `claude -p`, which Copilot sessions cannot rely on.
        const sessionSummaryEnabled = !isCopilotHost && (config.elements.sessionSummary ?? false);
        if (sessionSummaryEnabled && resolvedTranscriptPath && currentSessionId) {
            const omcStateDir = join(getOmcRoot(cwd), "state");
            sessionSummary = readSessionSummary(omcStateDir, currentSessionId);
            // Debounce: only spawn script if cache is absent or older than 60 seconds.
            // This prevents spawning a child process on every HUD poll (every ~1s).
            // The child script still checks turn-count freshness internally.
            const shouldSpawn = !sessionSummary?.generatedAt ||
                Date.now() - new Date(sessionSummary.generatedAt).getTime() > 60_000;
            if (shouldSpawn) {
                spawnSessionSummaryScript(resolvedTranscriptPath, omcStateDir, currentSessionId);
            }
        }
        const missionBoardEnabled = config.missionBoard?.enabled ?? config.elements.missionBoard ?? false;
        const missionBoard = missionBoardEnabled
            ? await refreshMissionBoardState(cwd, config.missionBoard, currentSessionId ?? undefined)
            : null;
        const jevState = config.elements.jev ? readJevStateForHud(process.env, Date.now(), settings) : null;
        const contextPercent = isCopilotHost
            ? getCopilotContextPercent(stdin)
            : getContextPercent(stdin);
        // The payload estimate reads a Claude transcript; Copilot compacts itself.
        const payloadEstimate = isCopilotHost
            ? null
            : estimatePayloadFromTranscriptPath(resolvedTranscriptPath);
        // Read subscription info for enterprise detection (best-effort).
        // Rate-limit rendering must not depend on this metadata being present.
        const subscriptionInfo = (() => {
            if (isCopilotHost)
                return { subscriptionType: null, rateLimitTier: null };
            try {
                return getSubscriptionInfo() ?? { subscriptionType: null, rateLimitTier: null };
            }
            catch {
                return { subscriptionType: null, rateLimitTier: null };
            }
        })();
        // Build render context
        const context = {
            host,
            contextPercent,
            contextDisplayScope: currentSessionId ?? cwd,
            modelName: isCopilotHost ? getCopilotModelName(stdin) : getModelName(stdin),
            modelId: getModelId(stdin),
            effortLevel: copilotEvents ? copilotEvents.reasoningEffort : getEffortLevel(stdin),
            ralph,
            prd,
            autopilot,
            activeAgents: transcriptData.agents.filter((a) => a.status === "running"),
            todos,
            backgroundTasks: getRunningTasks(hudState),
            cwd,
            missionBoard,
            lastSkill: transcriptData.lastActivatedSkill || null,
            rateLimitsResult,
            customBuckets,
            pendingPermission: transcriptData.pendingPermission || null,
            thinkingState: transcriptData.thinkingState || null,
            sessionHealth: await calculateSessionHealth(sessionStart, contextPercent, isCopilotHost ? getSessionDurationMs(stdin) : null),
            lastRequestTokenUsage: copilotTokens
                ? copilotTokens.lastRequest
                : transcriptData.lastRequestTokenUsage || null,
            sessionTotalTokens: copilotTokens
                ? copilotTokens.sessionTotal
                : transcriptData.sessionTotalTokens ?? null,
            omcVersion,
            updateAvailable,
            omcUnbuiltVersion,
            omcUpdateSource,
            claudeCodeVersion,
            claudeCodeUpdateAvailable,
            toolCallCount: transcriptData.toolCallCount,
            agentCallCount: transcriptData.agentCallCount,
            skillCallCount: transcriptData.skillCallCount,
            promptTime: hudState?.lastPromptTimestamp
                ? new Date(hudState.lastPromptTimestamp)
                : null,
            apiKeySource: config.elements.apiKeySource && !isCopilotHost
                ? detectApiKeySource(cwd)
                : null,
            apiKeyMode: !isCopilotHost && detectApiKeySource(cwd) !== null,
            subscriptionType: subscriptionInfo.subscriptionType,
            rateLimitTier: subscriptionInfo.rateLimitTier,
            profileName: process.env.COPILOT_HOME
                ? basename(process.env.COPILOT_HOME).replace(/^\./, "")
                : null,
            sessionSummary,
            lastToolName: transcriptData.lastToolName,
            recentTools: transcriptData.recentTools,
            jevState,
            payloadEstimate,
            sessionId: stdin.session_id,
            ...(copilotEvents
                ? {
                    aiUsed: getAiUsed(stdin),
                    copilotMode: copilotEvents.mode,
                    compacting: copilotEvents.compacting,
                    copilotAllowAll: stdin.allow_all_enabled === true,
                }
                : {}),
            ...(config.elements.team === true ? { team: readTeamStateForHud(cwd) } : {}),
            ...(config.elements.ultragoal === true ? { ultragoal: readUltragoalStateForHud(cwd) } : {}),
            ...(config.elements.factory === true ? { factory: await readFactoryStateForHud(cwd) } : {}),
        };
        // Debug: log data if OMC_DEBUG is set
        if (process.env.OMC_DEBUG) {
            console.error("[HUD DEBUG] stdin.context_window:", JSON.stringify(stdin.context_window));
            console.error("[HUD DEBUG] sessionHealth:", JSON.stringify(context.sessionHealth));
        }
        // autoCompact: write trigger file when token context exceeds threshold.
        // Payload pressure is warning-only for now because statusline hooks can
        // estimate from local transcript artifacts but do not receive Claude Code's
        // exact serialized API request body.
        // A companion hook can read this file to inject a /compact suggestion.
        if (config.contextLimitWarning.autoCompact &&
            context.contextPercent >= config.contextLimitWarning.threshold) {
            try {
                const omcStateDir = join(getOmcRoot(cwd), "state");
                mkdirSync(omcStateDir, { recursive: true });
                const triggerFile = join(omcStateDir, "compact-requested.json");
                writeFileSync(triggerFile, JSON.stringify({
                    requestedAt: new Date().toISOString(),
                    contextPercent: context.contextPercent,
                    threshold: config.contextLimitWarning.threshold,
                }));
            }
            catch (error) {
                // Silent failure — don't break HUD rendering
                if (process.env.OMC_DEBUG) {
                    console.error("[HUD] Auto-compact trigger write error:", error instanceof Error ? error.message : error);
                }
            }
        }
        // Render and output
        let output = await render(context, config);
        // Apply safe mode sanitization if enabled (Issue #346)
        // This strips ANSI codes and uses ASCII-only output to prevent
        // terminal rendering corruption during concurrent updates.
        // On Windows, default to safe mode unless the user explicitly sets safeMode: false
        // (e.g. Windows Terminal and modern terminals support ANSI natively).
        // The win32 fallback is retained for configs that omit safeMode entirely
        // (before default merge, e.g. minimal config files or future schema changes).
        // explicit false overrides platform detection: process.platform === 'win32'
        const useSafeMode = config.elements.safeMode !== false &&
            (config.elements.safeMode || process.platform === "win32");
        if (useSafeMode) {
            output = sanitizeOutput(output);
            // In safe mode, use regular spaces (don't convert to non-breaking)
            console.log(output);
        }
        else {
            // Replace spaces with non-breaking spaces for terminal alignment
            const formattedOutput = output.replace(/ /g, "\u00A0");
            console.log(formattedOutput);
        }
    }
    catch (error) {
        // Distinguish installation errors from runtime errors
        const isInstallError = error instanceof Error &&
            (error.message.includes("ENOENT") ||
                error.message.includes("MODULE_NOT_FOUND") ||
                error.message.includes("Cannot find module"));
        if (isInstallError) {
            console.log(`[OMC] run ${skillSlash('omc-setup')} to install properly`);
        }
        else {
            // Output fallback message to stdout for status line visibility
            console.log("[OMC] HUD error - check stderr");
            // Log actual runtime errors to stderr for debugging
            console.error("[OMC HUD Error]", error instanceof Error ? error.message : error);
        }
    }
}
// Export for programmatic use (e.g., omg hud --watch loop)
function main(watchMode = false, skipInit = false) {
    return withWorktreePathRenderScope(() => mainImpl(watchMode, skipInit));
}
export { main };
// Auto-run (unconditional so dynamic import() via omg-hud.mjs wrapper works correctly)
main();
