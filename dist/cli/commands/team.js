/**
 * omg team CLI subcommand
 *
 * Full team lifecycle for `omg team`:
 *   omg team [N:agent-type] "task"          Start team (spawns tmux worker panes)
 *   omg team status <team-name>             Monitor team status
 *   omg team shutdown <team-name> [--force] Shutdown team
 *   omg team api <operation> --input '...'  Worker CLI API
 */
import { TEAM_API_OPERATIONS, resolveTeamApiOperation, executeTeamApiOperation, } from '../../team/api-interop.js';
import { inferDelegationPlanForTeamTask } from '../../team/delegation-evidence.js';
import { isValidTeamInstanceId } from '../../team/types.js';
import { loadConfig } from '../../config/loader.js';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmuxExec } from '../tmux-utils.js';
import { getOmcRoot } from '../../lib/worktree-paths.js';
import { getHostCliType } from '../../utils/host-detection.js';
const HELP_TOKENS = new Set(['--help', '-h', 'help']);
const RESERVED_TEAM_SUBCOMMANDS = new Set(['list', 'ls', 'resume', 'logs', 'attach']);
const MIN_WORKER_COUNT = 1;
const MAX_WORKER_COUNT = 20;
const VALID_TEAM_CLI_AGENT_TYPES = new Set(['claude', 'copilot', 'codex', 'gemini', 'grok', 'cursor', 'antigravity']);
// Resolved at use time (not module load) so tests can stub CLAUDE_CODE_ENTRYPOINT.
const defaultTeamCliAgentType = () => getHostCliType();
const PROVIDER_ERROR_HINTS = {
    grok_not_signed_in: 'The grok CLI is not signed in for the worker shell. Run `grok login` (or set XAI_API_KEY in your login shell), '
        + 'then run omc team again.',
    grok_model_unavailable: 'The grok CLI rejected the worker model. List valid ids with `grok models`, then fix the grok model '
        + '(team.roleRouting, externalModels.defaults.grokModel, OMC_EXTERNAL_MODELS_DEFAULT_GROK_MODEL, or OMC_GROK_DEFAULT_MODEL).',
};
function printProviderErrorHints(codes) {
    for (const code of new Set(codes)) {
        const hint = code ? PROVIDER_ERROR_HINTS[code] : undefined;
        if (hint)
            console.error(hint);
    }
}
const TEAM_HELP = `
Usage: omg team [N:agent-type[:role]] [--new-window] [--auto-merge] [--no-decompose] [--transport sdk|pane|auto] "<task description>"
       omg team [N:agent-type[:role]] --task "<task description>"
       omg team status <team-name>
       omg team shutdown <team-name> [--force]
       omg team api <operation> [--input <json>] [--json]
       omg team api --help

Examples:
  omg team 3:claude "fix failing tests"
  omg team --task "review auth flow"
  omg team 2:codex:architect "design auth system"
  omg team 1:gemini:executor "implement feature"
  omg team 1:codex,1:gemini "compare approaches"
  omg team 1:cursor:executor "apply the implementation"
  omg team 1:antigravity:executor "apply the implementation"
  omg team 2:codex "review auth flow" --new-window
  omg team status fix-failing-tests
  omg team shutdown fix-failing-tests
  omg team api send-message --input '{"team_name":"my-team","from_worker":"worker-1","to_worker":"leader-fixed","body":"ACK"}' --json

Without a worker spec, quote a multi-word positional task as one shell argument. Use --task for single-word tasks.

Transport:
  --transport sdk      Headless workers: one detached copilot-sdk host per worker, no multiplexer.
                       Copilot workers only; no --auto-merge; explicitly assigned reviewer-style
                       roles (critic, code-reviewer, security-reviewer, test-engineer) are rejected.
  --transport pane     Workers in tmux/psmux panes (aliases: tmux, psmux).
  --transport auto     The default. Under the Copilot CLI host (COPILOT_CLI or
                       COPILOT_AGENT_SESSION_ID set): sdk, falling back to pane (with a
                       note on stderr) for a team the sdk transport cannot run or when
                       @microsoft/copilot-sdk is not installed. Under Claude Code, or with no
                       host signal (a plain terminal): pane.
  team.transport in the project config sets the default (sdk|pane|auto); the flag wins.

Worktrees (opt-in): set team.ops.worktreeMode or OMC_TEAM_WORKTREE_MODE=detached|branch to launch workers from .omg/team/<team>/worktrees/<worker>. Status includes workspace/worktree metadata.

Auto-merge (v2-only):
  --budget-override    Deprecated no-op: omg team no longer clamps or refuses on budget (docs/MIGRATION.md).
  --no-decompose       Treat the launch text as pre-authored/fixed worker scope; do not split by commas/lists.
  --auto-merge          Enable per-commit auto-merge to leader and auto-rebase fanout.
                        Each worker runs in a dedicated git worktree on omc-team/{team}/{worker}.
                        Bursts of rapid worker commits coalesce to a single merge of HEAD.
                        Requires OMC_RUNTIME_V2=1. Leader branch must not be 'main' or 'master'.
                        Equivalent to OMC_TEAMS_AUTO_MERGE=1.

Runtime safety:
  Instance-bound team startup and shutdown require runtime v2. Setting
  OMC_RUNTIME_V2=0|false|no|off is rejected before any native effects.
  This command reports only the runtime-v2 outcome. An implicit team
  finishing does not make it succeed, and it does not finish an implicit team.
  --force skips the task-status gate and graceful waits; it does not bypass ownership or cleanup verification.
  Unverified worker/provider cleanup preserves worktrees and team state. Errors report the outcome and reason/detail; preserved outcomes name affected workers.
  A clean worker worktree holding commits the leader HEAD does not contain is kept (named-mode
  branch too) and the shutdown still succeeds: stderr names each path, branch and commit count,
  and omg team status <team> --json lists them as preserved_worktrees after the state is gone.
  Some failures also write details to stderr.
  Retained paths need later operator or janitor cleanup.

Roles (optional): architect, executor, planner, analyst, critic, debugger, verifier,
  code-reviewer, security-reviewer, test-engineer, designer, writer, scientist
`;
const TEAM_API_HELP = `
Usage: omg team api <operation> [--input <json>] [--json]
       omg team api <operation> --help

Supported operations:
  ${TEAM_API_OPERATIONS.join('\n  ')}

Examples:
  omg team api list-tasks --input '{"team_name":"my-team"}' --json
  omg team api claim-task --input '{"team_name":"my-team","task_id":"1","worker":"worker-1","expected_version":1}' --json
`;
const TEAM_API_OPERATION_REQUIRED_FIELDS = {
    'send-message': ['team_name', 'from_worker', 'to_worker', 'body'],
    'broadcast': ['team_name', 'from_worker', 'body'],
    'mailbox-list': ['team_name', 'worker'],
    'mailbox-mark-delivered': ['team_name', 'worker', 'message_id'],
    'mailbox-mark-notified': ['team_name', 'worker', 'message_id'],
    'create-task': ['team_name', 'subject', 'description'],
    'read-task': ['team_name', 'task_id'],
    'list-tasks': ['team_name'],
    'update-task': ['team_name', 'task_id'],
    'claim-task': ['team_name', 'task_id', 'worker'],
    'transition-task-status': ['team_name', 'task_id', 'from', 'to', 'claim_token'],
    'release-task-claim': ['team_name', 'task_id', 'claim_token', 'worker'],
    'renew-task-claim': ['team_name', 'task_id', 'claim_token', 'worker'],
    'read-config': ['team_name'],
    'read-manifest': ['team_name'],
    'read-worker-status': ['team_name', 'worker'],
    'read-worker-heartbeat': ['team_name', 'worker'],
    'update-worker-heartbeat': ['team_name', 'worker', 'pid', 'turn_count', 'alive'],
    'write-worker-inbox': ['team_name', 'worker', 'content'],
    'write-worker-identity': ['team_name', 'worker', 'index', 'role'],
    'append-event': ['team_name', 'type', 'worker'],
    'get-summary': ['team_name'],
    'cleanup': ['team_name'],
    'orphan-cleanup': ['team_name'],
    'write-shutdown-request': ['team_name', 'worker', 'requested_by'],
    'read-shutdown-ack': ['team_name', 'worker'],
    'read-monitor-snapshot': ['team_name'],
    'write-monitor-snapshot': ['team_name', 'snapshot'],
    'read-task-approval': ['team_name', 'task_id'],
    'write-task-approval': ['team_name', 'task_id', 'status', 'reviewer', 'decision_reason'],
    'recover-worker': ['team_name', 'worker'],
    'write-task-checkpoint': ['team_name', 'task_id', 'worker', 'claim_token', 'task_version', 'sequence', 'resume_payload'],
    'read-recovery-result': ['team_name', 'request_id'],
};
const TEAM_API_OPERATION_OPTIONAL_FIELDS = {
    'create-task': ['owner', 'blocked_by', 'requires_code_change', 'delegation'],
    'update-task': ['subject', 'description', 'blocked_by', 'requires_code_change', 'delegation'],
    'claim-task': ['expected_version'],
    'read-shutdown-ack': ['min_updated_at'],
    'write-worker-identity': [
        'assigned_tasks', 'pid', 'pane_id', 'working_dir',
        'worktree_repo_root', 'worktree_path', 'worktree_branch', 'worktree_detached', 'worktree_created', 'team_state_root',
    ],
    'append-event': ['task_id', 'message_id', 'reason'],
    'write-task-approval': ['required'],
    'recover-worker': ['request_id', 'timeout_ms'],
};
const TEAM_API_OPERATION_NOTES = {
    'update-task': 'Only non-lifecycle task metadata can be updated.',
    'release-task-claim': 'Use this only for rollback/requeue to pending (not for completion).',
    'renew-task-claim': 'Extends a live claim\'s 15-minute lease for long-running tasks. Call it again well before the lease lapses; once the lease is expired the API returns lease_expired and only dead-worker recovery may reclaim the task.',
    'transition-task-status': 'Lifecycle flow is claim-safe and typically transitions in_progress -> completed|failed.',
    'recover-worker': 'v2 live-session recovery only: it proceeds only after confirmed worker death, refuses unknown liveness, and replays idempotently by request_id. A timeout may return before the durable result is final; use read-recovery-result to look it up. In-progress tasks require a checkpoint; idle dead workers recover without one.',
    'write-task-checkpoint': 'Authenticated worker checkpoint producer. The resume_payload must be JSON and no larger than 64 KiB; repeat the same sequence and payload to replay safely.',
    'read-recovery-result': 'Looks up the durable pending, succeeded, failed, or commit_unknown recovery outcome by request_id in the canonical team workspace state.',
};
function shouldPrintTeamHelpForError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return /^Usage:\s+omg team\b/.test(message);
}
const NUMBERED_LINE_RE = /^\s*\d+[.)]\s+(.+)$/;
const BULLETED_LINE_RE = /^\s*[-*•]\s+(.+)$/;
// Conjunction split: "fix auth AND fix login AND fix logout" or "fix auth, fix login, and fix logout"
const CONJUNCTION_SPLIT_RE = /\s+(?:and|,\s*and|,)\s+/i;
/** Signals that a task is atomic (contains file refs, code symbols, or parallel keywords) */
const PARALLELIZATION_KEYWORDS_RE = /\b(?:parallel|concurrently|simultaneously|at the same time|independently)\b/i;
const FILE_REF_RE = /\b\S+\.\w{1,6}\b/g;
const CODE_SYMBOL_RE = /`[^`]+`/g;
/**
 * Count atomic parallelization signals in a task string.
 * Returns true when the task should NOT be decomposed (it's already atomic or tightly coupled).
 */
export function hasAtomicParallelizationSignals(task, _size) {
    const fileRefs = (task.match(FILE_REF_RE) || []).length;
    const codeSymbols = (task.match(CODE_SYMBOL_RE) || []).length;
    const parallelKw = PARALLELIZATION_KEYWORDS_RE.test(task);
    // Treat as atomic when many specific file/symbol refs present (tightly coupled)
    return fileRefs >= 3 || codeSymbols >= 3 || parallelKw;
}
/**
 * Resolve the effective worker count fanout limit for decomposed tasks.
 * Caps worker count to the number of discovered subtasks when decomposition produces fewer items.
 */
export function resolveTeamFanoutLimit(requestedWorkerCount, _explicitAgentType, explicitWorkerCount, plan, noDecompose = false) {
    if (explicitWorkerCount !== undefined || noDecompose)
        return requestedWorkerCount;
    if (plan.strategy === 'atomic')
        return requestedWorkerCount;
    const subtaskCount = plan.subtasks.length;
    if (subtaskCount > 0 && subtaskCount < requestedWorkerCount) {
        return subtaskCount;
    }
    return requestedWorkerCount;
}
/**
 * Decompose a task string into a structured plan.
 *
 * Detects:
 * - Numbered list: "1. fix auth\n2. fix login"
 * - Bulleted list: "- fix auth\n- fix login"
 * - Conjunction: "fix auth and fix login and fix logout"
 * - Atomic: single task, no decomposition
 */
export function splitTaskString(task) {
    const lines = task.split('\n').map(l => l.trim()).filter(Boolean);
    // Check numbered list
    if (lines.length >= 2 && lines.every(l => NUMBERED_LINE_RE.test(l))) {
        return {
            strategy: 'numbered',
            subtasks: lines.map(l => {
                const m = l.match(NUMBERED_LINE_RE);
                const subject = m[1].trim();
                return { subject: subject.slice(0, 80), description: subject };
            }),
        };
    }
    // Check bulleted list
    if (lines.length >= 2 && lines.every(l => BULLETED_LINE_RE.test(l))) {
        return {
            strategy: 'bulleted',
            subtasks: lines.map(l => {
                const m = l.match(BULLETED_LINE_RE);
                const subject = m[1].trim();
                return { subject: subject.slice(0, 80), description: subject };
            }),
        };
    }
    // Check conjunction split (single line with "and" or commas)
    if (lines.length === 1) {
        const parts = lines[0].split(CONJUNCTION_SPLIT_RE).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
            return {
                strategy: 'conjunction',
                subtasks: parts.map(p => ({ subject: p.slice(0, 80), description: p })),
            };
        }
    }
    // Atomic: no decomposition
    return {
        strategy: 'atomic',
        subtasks: [{ subject: task.slice(0, 80), description: task }],
    };
}
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function slugifyTask(task) {
    const compact = task
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    return compact.slice(0, 30).replace(/^-|-$/g, '') || 'team-task';
}
export function resolveAvailableTeamName(baseName, cwd) {
    const sanitizedBase = slugifyTask(baseName);
    const stateRoot = join(getOmcRoot(cwd), 'state', 'team');
    const teamDir = (name) => join(stateRoot, name);
    if (!existsSync(teamDir(sanitizedBase)))
        return sanitizedBase;
    for (let suffix = 2; suffix <= 99; suffix++) {
        const suffixText = `-${suffix}`;
        const candidate = `${sanitizedBase.slice(0, 30 - suffixText.length).replace(/-$/g, '')}${suffixText}`;
        if (!existsSync(teamDir(candidate)))
            return candidate;
    }
    throw new Error(`Unable to allocate a fresh team name for ${sanitizedBase}; remove stale .omg/state/team entries or choose a more specific launch task.`);
}
/**
 * A pane team is live while its multiplexer session exists. An sdk team
 * (`sdk:<team>`) names no multiplexer resource: it is live while any worker's
 * host is, per its session file (not yet closed or failed) of the worker's
 * current launch attempt, and the host's `provider-started.json` record (same
 * pid, process start identity still matching, so a reused pid is not a host).
 * A still `starting` session without that record falls back to the pid.
 */
async function isTeamStateLive(config, teamName, cwd) {
    const target = typeof config?.tmux_session === 'string' ? config.tmux_session.trim() : '';
    if (!target)
        return false;
    if (target.startsWith('sdk:')) {
        const { readSdkSession } = await import('../../team/sdk-transport.js');
        const { absPath, teamStateRoot, TeamPaths } = await import('../../team/state-paths.js');
        const { isProcessAlive, isProcessIdentityLive } = await import('../../platform/process-utils.js');
        const stateRoot = teamStateRoot(cwd, teamName);
        for (const worker of config?.workers ?? []) {
            const session = readSdkSession(stateRoot, worker.name);
            if (!session || session.state === 'closed' || session.state === 'failed' || !(session.host_pid > 0))
                continue;
            if (worker.launch_attempt_id && session.attempt_id !== worker.launch_attempt_id)
                continue;
            const started = (() => {
                try {
                    return JSON.parse(readFileSync(absPath(cwd, TeamPaths.workerLaunchStarted(teamName, worker.name, session.attempt_id)), 'utf8'));
                }
                catch {
                    return null; // not published yet
                }
            })();
            if (!started) {
                if (session.state === 'starting' && isProcessAlive(session.host_pid))
                    return true;
                continue;
            }
            if (started.pid !== session.host_pid || typeof started.process_start_identity !== 'string')
                continue;
            // `unknown` (the identity could not be read) counts as live: refusing a
            // second team is the safe side.
            const liveness = await isProcessIdentityLive(session.host_pid, started.process_start_identity);
            if (liveness === 'live' || liveness === 'unknown')
                return true;
        }
        return false;
    }
    try {
        tmuxExec(['has-session', '-t', target], { stdio: 'ignore' });
        return true;
    }
    catch {
        return false;
    }
}
function getTeamWorkerIdentityFromEnv(env = process.env) {
    const omc = typeof env.OMC_TEAM_WORKER === 'string' ? env.OMC_TEAM_WORKER.trim() : '';
    if (omc)
        return omc;
    const omx = typeof env.OMX_TEAM_WORKER === 'string' ? env.OMX_TEAM_WORKER.trim() : '';
    return omx || null;
}
export async function assertTeamSpawnAllowed(cwd, env = process.env) {
    const workerIdentity = getTeamWorkerIdentityFromEnv(env);
    const { teamReadConfig, teamReadManifest } = await import('../../team/team-ops.js');
    const { findActiveTeamsV2 } = await import('../../team/runtime-v2.js');
    const { DEFAULT_TEAM_GOVERNANCE, normalizeTeamGovernance } = await import('../../team/governance.js');
    if (workerIdentity) {
        const [parentTeamName] = workerIdentity.split('/');
        const parentManifest = parentTeamName ? await teamReadManifest(parentTeamName, cwd) : null;
        const governance = normalizeTeamGovernance(parentManifest?.governance, parentManifest?.policy);
        if (!governance.nested_teams_allowed) {
            throw new Error(`Worker context (${workerIdentity}) cannot start nested teams because nested_teams_allowed is false.`);
        }
        if (!governance.delegation_only) {
            throw new Error(`Worker context (${workerIdentity}) cannot start nested teams because delegation_only is false.`);
        }
        return;
    }
    const activeTeams = await findActiveTeamsV2(cwd);
    for (const activeTeam of activeTeams) {
        const config = await teamReadConfig(activeTeam, cwd);
        if (!await isTeamStateLive(config, activeTeam, cwd))
            continue;
        const manifest = await teamReadManifest(activeTeam, cwd);
        const governance = normalizeTeamGovernance(manifest?.governance, manifest?.policy);
        if (governance.one_team_per_leader_session ?? DEFAULT_TEAM_GOVERNANCE.one_team_per_leader_session) {
            throw new Error(`Leader session already owns active team "${activeTeam}" and one_team_per_leader_session is enabled.`);
        }
    }
}
/** Regex for a single worker spec segment: N[:type[:role]] */
const SINGLE_SPEC_RE = /^(\d+)(?::([a-z][a-z0-9-]*)(?::([a-z][a-z0-9-]*))?)?$/i;
function normalizeWorkerSpecSegment(match) {
    const count = Number.parseInt(match[1], 10);
    if (!Number.isFinite(count) || count < MIN_WORKER_COUNT || count > MAX_WORKER_COUNT) {
        throw new Error(`Invalid worker count "${match[1]}". Expected ${MIN_WORKER_COUNT}-${MAX_WORKER_COUNT}.`);
    }
    const token = match[2]?.toLowerCase();
    const explicitRole = match[3]?.toLowerCase();
    if (!token) {
        return { count, agentType: defaultTeamCliAgentType() };
    }
    if (explicitRole) {
        if (!VALID_TEAM_CLI_AGENT_TYPES.has(token)) {
            throw new Error(`Invalid agent type "${token}" in worker spec "${match[0]}". ` +
                `Expected one of: ${[...VALID_TEAM_CLI_AGENT_TYPES].join(', ')}. ` +
                `For a role-only shorthand on the default agent, use "${count}:${explicitRole}".`);
        }
        return { count, agentType: token, role: explicitRole };
    }
    if (VALID_TEAM_CLI_AGENT_TYPES.has(token)) {
        return { count, agentType: token };
    }
    return { count, agentType: defaultTeamCliAgentType(), role: token };
}
/** @internal Exported for testing */
export function parseTeamArgs(tokens, defaultAgentType = defaultTeamCliAgentType()) {
    const args = [...tokens];
    let workerCount = 3;
    let agentTypes = [];
    let workerSpecs = [];
    let json = false;
    let newWindow = false;
    let autoMerge = process.env.OMC_TEAMS_AUTO_MERGE === '1';
    let noDecompose = false;
    let transport;
    let budgetOverride = false;
    let taskFromFlag;
    const normalizedDefaultAgentType = VALID_TEAM_CLI_AGENT_TYPES.has(defaultAgentType)
        ? defaultAgentType
        : defaultTeamCliAgentType();
    // Extract supported flags before parsing positional args
    const filteredArgs = [];
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--json') {
            json = true;
        }
        else if (arg === '--new-window') {
            newWindow = true;
        }
        else if (arg === '--auto-merge') {
            autoMerge = true;
        }
        else if (arg === '--no-decompose' || arg === '--fixed-workers' || arg === '--preformed-plan') {
            noDecompose = true;
        }
        else if (arg === '--budget-override') {
            budgetOverride = true;
        }
        else if (arg === '--transport' || arg.startsWith('--transport=')) {
            const value = arg.includes('=') ? arg.slice('--transport='.length) : args[++index];
            // tmux and psmux name the multiplexer behind the pane transport.
            const normalized = value === 'tmux' || value === 'psmux' ? 'pane' : value;
            if (normalized !== 'pane' && normalized !== 'sdk' && normalized !== 'auto') {
                throw new Error('Usage: --transport sdk|pane|tmux|psmux|auto');
            }
            transport = normalized;
        }
        else if (arg === '--task') {
            if (taskFromFlag !== undefined || args[index + 1] === undefined) {
                throw new Error('Usage: omg team [N:agent-type[:role]] --task "<task description>"');
            }
            taskFromFlag = args[++index];
        }
        else {
            filteredArgs.push(arg);
        }
    }
    const first = filteredArgs[0] || '';
    // Try comma-separated multi-type spec first (e.g. "1:codex,1:gemini" or "2:claude,1:codex:architect")
    let role;
    let specMatched = false;
    let explicitWorkerSpec = false;
    if (first.includes(',')) {
        const segments = first.split(',');
        const parsedSegments = [];
        let allValid = true;
        for (const seg of segments) {
            const m = seg.match(SINGLE_SPEC_RE);
            if (!m) {
                allValid = false;
                break;
            }
            parsedSegments.push(normalizeWorkerSpecSegment(m));
        }
        if (allValid && parsedSegments.length > 0) {
            workerCount = 0;
            for (const seg of parsedSegments) {
                workerCount += seg.count;
                for (let i = 0; i < seg.count; i++) {
                    agentTypes.push(seg.agentType);
                    workerSpecs.push({ agentType: seg.agentType, ...(seg.role ? { role: seg.role } : {}) });
                }
            }
            if (workerCount > MAX_WORKER_COUNT) {
                throw new Error(`Total worker count ${workerCount} exceeds maximum ${MAX_WORKER_COUNT}.`);
            }
            // If every segment specifies the same role, use it; otherwise leave undefined
            const roles = parsedSegments.map(s => s.role);
            const uniqueRoles = [...new Set(roles)];
            if (uniqueRoles.length === 1 && uniqueRoles[0])
                role = uniqueRoles[0];
            specMatched = true;
            explicitWorkerSpec = true;
            filteredArgs.shift();
        }
    }
    // Fall back to single spec (e.g. "3:codex" or "2:codex:architect")
    if (!specMatched) {
        const match = first.match(SINGLE_SPEC_RE);
        if (match) {
            const normalized = normalizeWorkerSpecSegment(match);
            workerCount = normalized.count;
            role = normalized.role;
            agentTypes = Array.from({ length: workerCount }, () => normalized.agentType);
            workerSpecs = Array.from({ length: workerCount }, () => ({
                agentType: normalized.agentType,
                ...(role ? { role } : {}),
            }));
            explicitWorkerSpec = true;
            filteredArgs.shift();
        }
    }
    // A token that clearly looks like a worker spec ("N:<word>...") but failed to
    // fully parse must fail loudly rather than being silently swallowed into the
    // task text, which would default the team to claude workers (see #3224).
    if (!explicitWorkerSpec && /^\d+:[a-z]/i.test(first)) {
        throw new Error(`Invalid worker spec "${first}". Expected "N:agent-type[:role]" ` +
            `(e.g. "3:codex" or "2:codex:architect"), optionally comma-separated ` +
            `(e.g. "1:codex,1:gemini"). Agent type must be one of: ${[...VALID_TEAM_CLI_AGENT_TYPES].join(', ')}.`);
    }
    // Default: 3 workers with configured default agent type (falls back to the host CLI)
    if (agentTypes.length === 0) {
        agentTypes = Array.from({ length: workerCount }, () => normalizedDefaultAgentType);
        workerSpecs = Array.from({ length: workerCount }, () => ({ agentType: normalizedDefaultAgentType }));
    }
    let task;
    if (taskFromFlag !== undefined) {
        if (filteredArgs.length > 0) {
            throw new Error('Usage: omg team [N:agent-type[:role]] --task "<task description>"');
        }
        task = taskFromFlag.trim();
    }
    else {
        const positionalTask = filteredArgs[0] || '';
        if (!explicitWorkerSpec && filteredArgs.length === 1 && !/\s/.test(positionalTask)) {
            throw new Error('Usage: omg team [N:agent-type[:role]] "<task description>" (or use --task "<task description>")');
        }
        task = filteredArgs.join(' ').trim();
    }
    if (!task) {
        throw new Error('Usage: omg team [N:agent-type[:role]] "<task description>" (or use --task "<task description>")');
    }
    const teamName = slugifyTask(task);
    return { workerCount, agentTypes, workerSpecs, role, task, teamName, json, newWindow, autoMerge, explicitWorkerSpec, noDecompose, ...(transport ? { transport } : {}), ...(budgetOverride ? { budgetOverride: true } : {}) };
}
export function buildStartupTasks(parsed) {
    return Array.from({ length: parsed.workerCount }, (_, index) => {
        const workerSpec = parsed.workerSpecs[index];
        const roleLabel = workerSpec?.role ? ` (${workerSpec.role})` : '';
        const delegation = inferDelegationPlanForTeamTask(parsed.task);
        return {
            subject: parsed.workerCount === 1
                ? parsed.task.slice(0, 80)
                : `Worker ${index + 1}${roleLabel}: ${parsed.task}`.slice(0, 80),
            description: parsed.task,
            ...(workerSpec?.role ? { owner: `worker-${index + 1}` } : {}),
            ...(delegation ? { delegation } : {}),
        };
    });
}
export function buildTeamLaunchTasks(parsed, decomposition, effectiveWorkerCount) {
    const tasks = [];
    // Numbered/bulleted lists are explicit pre-authored scopes the user typed out,
    // so they must line up with an explicit worker count. A `conjunction` split is
    // only a heuristic guess at parallelism inside free-form prose (e.g.
    // "Read X and execute it then commit"), so it must never reject or reshape an
    // explicit worker spec — every worker just receives the full launch text. (#3267)
    const isPreauthoredScopeList = decomposition.strategy === 'numbered'
        || decomposition.strategy === 'bulleted';
    if (parsed.explicitWorkerSpec
        && !parsed.noDecompose
        && isPreauthoredScopeList
        && decomposition.subtasks.length > 1
        && decomposition.subtasks.length !== effectiveWorkerCount) {
        throw new Error(`Pre-authored task scope count (${decomposition.subtasks.length}) must match explicit worker count (${effectiveWorkerCount}); use --no-decompose to give every worker the full launch text.`);
    }
    const canUseDecomposition = !parsed.noDecompose
        && decomposition.strategy !== 'atomic'
        && decomposition.subtasks.length > 1
        && (!parsed.explicitWorkerSpec
            || (isPreauthoredScopeList && decomposition.subtasks.length === effectiveWorkerCount));
    for (let i = 0; i < effectiveWorkerCount; i++) {
        const workerSpec = parsed.workerSpecs[i];
        const roleLabel = workerSpec?.role ? ` (${workerSpec.role})` : '';
        const source = canUseDecomposition
            ? decomposition.subtasks[i]
            : undefined;
        const description = source?.description ?? parsed.task;
        const subject = source?.subject
            ?? (effectiveWorkerCount === 1
                ? parsed.task.slice(0, 80)
                : `Worker ${i + 1}${roleLabel}: ${parsed.task}`.slice(0, 80));
        const delegation = inferDelegationPlanForTeamTask(description);
        tasks.push({
            subject,
            description,
            owner: `worker-${i + 1}`,
            ...(workerSpec?.role ? { role: workerSpec.role } : {}),
            ...(delegation ? { delegation } : {}),
        });
    }
    return tasks;
}
function sampleValueForField(field) {
    switch (field) {
        case 'team_name': return 'my-team';
        case 'from_worker': return 'worker-1';
        case 'to_worker': return 'leader-fixed';
        case 'worker': return 'worker-1';
        case 'body': return 'ACK';
        case 'subject': return 'Demo task';
        case 'description': return 'Created through CLI interop';
        case 'task_id': return '1';
        case 'message_id': return 'msg-123';
        case 'from': return 'in_progress';
        case 'to': return 'completed';
        case 'claim_token': return 'claim-token';
        case 'expected_version': return 1;
        case 'pid': return 12345;
        case 'turn_count': return 12;
        case 'alive': return true;
        case 'content': return '# Inbox update\nProceed with task 2.';
        case 'index': return 1;
        case 'role': return 'executor';
        case 'assigned_tasks': return ['1', '2'];
        case 'type': return 'task_completed';
        case 'requested_by': return 'leader-fixed';
        case 'min_updated_at': return '2026-03-04T00:00:00.000Z';
        case 'snapshot':
            return {
                taskStatusById: { '1': 'completed' },
                workerAliveByName: { 'worker-1': true },
                workerStateByName: { 'worker-1': 'idle' },
                workerTurnCountByName: { 'worker-1': 12 },
                workerTaskIdByName: { 'worker-1': '1' },
                mailboxNotifiedByMessageId: {},
                completedEventTaskIds: { '1': true },
            };
        case 'status': return 'approved';
        case 'reviewer': return 'leader-fixed';
        case 'decision_reason': return 'approved in demo';
        case 'required': return true;
        case 'task_version': return 1;
        case 'sequence': return 1;
        case 'resume_payload': return { cursor: 'safe-boundary' };
        case 'request_id': return 'recovery-request-123';
        case 'timeout_ms': return 30000;
        default: return `<${field}>`;
    }
}
function buildOperationHelp(operation) {
    const requiredFields = TEAM_API_OPERATION_REQUIRED_FIELDS[operation] ?? [];
    const optionalFields = TEAM_API_OPERATION_OPTIONAL_FIELDS[operation] ?? [];
    const sampleInput = {};
    for (const field of requiredFields) {
        sampleInput[field] = sampleValueForField(field);
    }
    const sampleInputJson = JSON.stringify(sampleInput);
    const required = requiredFields.length > 0
        ? requiredFields.map((field) => `  - ${field}`).join('\n')
        : '  (none)';
    const optional = optionalFields.length > 0
        ? `\nOptional input fields:\n${optionalFields.map((field) => `  - ${field}`).join('\n')}\n`
        : '\n';
    const note = TEAM_API_OPERATION_NOTES[operation]
        ? `\nNote:\n  ${TEAM_API_OPERATION_NOTES[operation]}\n`
        : '';
    return `
Usage: omg team api ${operation} --input <json> [--json]

Required input fields:
${required}${optional}${note}Example:
  omg team api ${operation} --input '${sampleInputJson}' --json
`.trim();
}
function parseTeamApiArgs(args) {
    const operation = resolveTeamApiOperation(args[0] || '');
    if (!operation) {
        throw new Error(`Usage: omg team api <operation> [--input <json>] [--json]\nSupported operations: ${TEAM_API_OPERATIONS.join(', ')}`);
    }
    let input = {};
    let json = false;
    for (let i = 1; i < args.length; i += 1) {
        const token = args[i];
        if (token === '--json') {
            json = true;
            continue;
        }
        if (token === '--input') {
            const next = args[i + 1];
            if (!next)
                throw new Error('Missing value after --input');
            try {
                const parsed = JSON.parse(next);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('input must be a JSON object');
                }
                input = parsed;
            }
            catch (error) {
                throw new Error(`Invalid --input JSON: ${error instanceof Error ? error.message : String(error)}`);
            }
            i += 1;
            continue;
        }
        if (token.startsWith('--input=')) {
            const raw = token.slice('--input='.length);
            try {
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('input must be a JSON object');
                }
                input = parsed;
            }
            catch (error) {
                throw new Error(`Invalid --input JSON: ${error instanceof Error ? error.message : String(error)}`);
            }
            continue;
        }
        throw new Error(`Unknown argument for "omg team api": ${token}`);
    }
    return { operation, input, json };
}
// ---------------------------------------------------------------------------
// Team start (spawns tmux workers)
// ---------------------------------------------------------------------------
async function collectStartRolePromptOptions(parsed) {
    const rolePromptByRole = {};
    const roles = parsed.workerSpecs.flatMap((spec) => spec.role ? [spec.role] : []);
    if (roles.length === 0)
        return {};
    const { loadAgentPrompt } = await import('../../agents/utils.js');
    for (const role of roles) {
        if (Object.hasOwn(rolePromptByRole, role))
            continue;
        rolePromptByRole[role] = loadAgentPrompt(role);
    }
    return {
        ...(parsed.role ? { roleName: parsed.role, rolePrompt: rolePromptByRole[parsed.role] } : {}),
        rolePromptByRole,
    };
}
async function handleTeamStart(parsed, cwd) {
    const { isRuntimeV2Enabled, startTeamV2, monitorTeamV2 } = await import('../../team/runtime-v2.js');
    if (!isRuntimeV2Enabled()) {
        throw new Error('team_start_unsafe_runtime_v1: instance-bound provider cleanup requires runtime v2; set OMC_RUNTIME_V2=1');
    }
    await assertTeamSpawnAllowed(cwd);
    // Decompose the task string into subtasks when possible
    const decomposition = splitTaskString(parsed.task);
    const fanoutWorkerCount = resolveTeamFanoutLimit(parsed.workerCount, parsed.agentTypes[0], parsed.explicitWorkerSpec ? parsed.workerCount : undefined, decomposition, parsed.noDecompose);
    // Budgets are reported, never enforced: the flag survives only for old scripts.
    if (parsed.budgetOverride) {
        console.error('[omg team] --budget-override is deprecated and does nothing: omg team no longer clamps or refuses on budget (docs/MIGRATION.md).');
    }
    const effectiveWorkerCount = fanoutWorkerCount;
    const tasks = buildTeamLaunchTasks(parsed, decomposition, effectiveWorkerCount);
    const launchTeamName = resolveAvailableTeamName(parsed.teamName, cwd);
    const rolePromptOptions = await collectStartRolePromptOptions(parsed);
    let runtime;
    try {
        runtime = await startTeamV2({
            teamName: launchTeamName,
            workerCount: effectiveWorkerCount,
            agentTypes: parsed.agentTypes.slice(0, effectiveWorkerCount),
            tasks,
            cwd,
            newWindow: parsed.newWindow,
            workerRoles: parsed.workerSpecs.map((spec) => spec.role ?? spec.agentType),
            ...rolePromptOptions,
            ...(parsed.autoMerge ? { autoMerge: true } : {}),
            ...(parsed.transport ? { transport: parsed.transport } : {}),
            defaultTransport: 'auto',
        });
    }
    catch (error) {
        // A provider that exits before it reports started aborts the start; its error names a fixed code.
        printProviderErrorHints([/\bprovider_error=([a-z0-9_]+)/.exec(String(error?.message ?? error))?.[1]]);
        throw error;
    }
    const uniqueTypes = [...new Set(parsed.agentTypes)].join(',');
    const startupFailures = runtime.startupFailures ?? [];
    const ok = startupFailures.length === 0;
    if (!ok)
        process.exitCode = 1;
    const snapshot = await monitorTeamV2(runtime.teamName, cwd, runtime.instanceId);
    if (parsed.json) {
        console.log(JSON.stringify({
            teamName: runtime.teamName,
            sessionName: runtime.sessionName,
            instanceId: runtime.instanceId,
            workerCount: runtime.config.worker_count,
            agentType: uniqueTypes,
            tasks: snapshot ? snapshot.tasks : null,
            ok,
            startupFailures,
        }));
        return;
    }
    // An SDK team has no tmux session: its session name is only an `sdk:` marker.
    const transportLine = runtime.sessionName.startsWith('sdk:')
        ? 'transport: sdk (headless)'
        : `tmux session: ${runtime.sessionName}`;
    if (!ok) {
        console.error(`Team start incomplete: ${runtime.teamName}`);
        console.error(transportLine);
        console.error(`instance id: ${runtime.instanceId}`);
        console.error(`workers: ${runtime.config.worker_count}`);
        console.error(`agent_type: ${uniqueTypes}`);
        for (const failure of startupFailures) {
            const claimError = failure.claimError ? ` claim_error=${failure.claimError}` : '';
            const providerError = failure.providerError ? ` provider_error=${failure.providerError}` : '';
            console.error(`startup_failure worker=${failure.worker} reason=${failure.reason}${claimError}${providerError}`);
        }
        printProviderErrorHints(startupFailures.map(failure => failure.providerError));
        if (startupFailures.some(failure => /(?:claude_bypass_permissions_consent_required|claude_onboarding_required)$/.test(failure.reason))) {
            console.error('Claude Code has first-run screens that omc team does not answer for you. '
                + 'Run `claude --dangerously-skip-permissions` once in a terminal with the same COPILOT_HOME, '
                + 'finish Claude Code\'s first-run setup, choose "Yes, I accept" on the Bypass Permissions warning, '
                + 'exit Claude Code, then run omc team again.');
        }
        return;
    }
    console.log(`Team started: ${runtime.teamName}`);
    console.log(transportLine);
    console.log(`instance id: ${runtime.instanceId}`);
    console.log(`workers: ${runtime.config.worker_count}`);
    console.log(`agent_type: ${uniqueTypes}`);
    if (snapshot) {
        console.log(`tasks: total=${snapshot.tasks.total} pending=${snapshot.tasks.pending} in_progress=${snapshot.tasks.in_progress} completed=${snapshot.tasks.completed} failed=${snapshot.tasks.failed}`);
    }
}
// ---------------------------------------------------------------------------
// Fork (psmux): unverified startup cleanup guidance
// ---------------------------------------------------------------------------
/**
 * A startup whose tmux cleanup could not be verified deliberately keeps its
 * pending (`lifecycle_state: 'starting'`) config, which status/shutdown then
 * reject as `invalid_persisted_state`. Name the preserved server endpoint and
 * the manual cleanup instead of the raw error; never act on the pending config.
 */
async function startupCleanupIncompleteMessage(teamName, cwd) {
    const { readFile } = await import('node:fs/promises');
    const { absPath, TeamPaths } = await import('../../team/state-paths.js');
    const { validateTeamName } = await import('../../team/team-name.js');
    const { psmuxNamespaceOf } = await import('../../team/psmux-adapter.js');
    const readJson = async (path) => {
        try {
            const value = JSON.parse(await readFile(path, 'utf-8'));
            return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
        }
        catch {
            return null;
        }
    };
    let name;
    try {
        name = validateTeamName(teamName);
    }
    catch {
        return null;
    }
    const config = await readJson(absPath(cwd, TeamPaths.config(name)));
    if (config?.lifecycle_state !== 'starting')
        return null;
    const teamRoot = absPath(cwd, TeamPaths.root(name));
    const failure = await readJson(join(teamRoot, 'startup-failure.json'));
    const evidence = failure?.creation_evidence;
    const partial = failure?.partial_session;
    const socketPath = [evidence?.socketPath, evidence?.tmuxServerIdentity?.socket_path, partial?.tmuxServerIdentity?.socket_path]
        .find((value) => typeof value === 'string' && value.length > 0);
    const namespace = socketPath ? psmuxNamespaceOf(socketPath) : null;
    const cleanup = namespace
        ? `check \`tmux -L ${namespace} ls\` and end its private psmux namespace with \`tmux -L ${namespace} kill-server\``
        : socketPath
            ? `check \`tmux -S ${socketPath} ls\` and end its private server with \`tmux -S ${socketPath} kill-server\``
            : 'no server endpoint was recorded; check `tmux ls` for a leftover omc-team session';
    return [
        `startup_cleanup_incomplete: team "${name}" did not finish starting and its cleanup could not be verified.`,
        `The pending state is preserved at ${teamRoot}${failure ? ' (see startup-failure.json)' : ''}.`,
        `Manual cleanup: ${cleanup}.`,
    ].join('\n');
}
async function withStartupCleanupGuidance(teamName, cwd, run) {
    try {
        await run();
    }
    catch (error) {
        if (!(error instanceof Error) || error.message !== 'invalid_persisted_state')
            throw error;
        const message = await startupCleanupIncompleteMessage(teamName, cwd);
        if (!message)
            throw error;
        console.error(message);
        process.exitCode = 1;
    }
}
// ---------------------------------------------------------------------------
// Team status
// ---------------------------------------------------------------------------
/**
 * `omg team status` without an explicit name: resolve to the single active
 * team when unambiguous, so `omg team status --json` works without forcing
 * the caller to also look up the team name first. Returns undefined (and
 * the caller falls back to the usage error) when zero or multiple teams
 * are active, since there is no unambiguous default to pick.
 */
async function resolveImplicitTeamName(cwd) {
    const { findActiveTeamsV2 } = await import('../../team/runtime-v2.js');
    const activeTeams = await findActiveTeamsV2(cwd);
    return activeTeams.length === 1 ? activeTeams[0] : undefined;
}
/**
 * No team state. A shut-down team may still have left worker worktrees with
 * unmerged commits; they are listed as `preserved_worktrees`.
 */
async function printNoTeamState(teamName, cwd, json) {
    const { readPreservedWorktreesRecord } = await import('../../team/git-worktree.js');
    const kept = readPreservedWorktreesRecord(cwd, teamName);
    if (json) {
        console.log(JSON.stringify({
            ok: false,
            team: teamName,
            error: `No team state found for ${teamName}`,
            ...(kept.length > 0 ? { preserved_worktrees: kept } : {}),
        }));
        return;
    }
    console.log(`No team state found for ${teamName}`);
    for (const wt of kept) {
        console.log(`preserved_worktree=${wt.path} worker=${wt.workerName} branch=${wt.branch ?? 'detached'} unmerged_commits=${wt.commits}`);
    }
}
/**
 * Worker counts for the leader guidance. An SDK worker reports idleness
 * through its host session (`sdk.state`), not its status file, so an idle
 * session with nothing queued counts as idle; a capped session is counted
 * on its own and never as non-reporting (its task is `capped`).
 */
export function classifyStatusWorkers(snapshot) {
    const alive = snapshot.workers.filter((worker) => worker.alive);
    const capped = new Set(alive.filter((worker) => worker.sdk?.state === 'capped').map((worker) => worker.name));
    const idle = alive.filter((worker) => !capped.has(worker.name) && (worker.status.state === 'idle'
        || worker.status.state === 'done'
        || (worker.sdk?.state === 'idle' && worker.sdk.queued === 0)));
    return {
        alive: alive.length - capped.size,
        idle: idle.length,
        nonReporting: snapshot.nonReportingWorkers.filter((name) => !capped.has(name)).length,
        capped: capped.size,
    };
}
async function handleTeamStatus(teamName, cwd, json) {
    const { isRuntimeV2Enabled } = await import('../../team/runtime-v2.js');
    if (isRuntimeV2Enabled()) {
        const { monitorTeamV2 } = await import('../../team/runtime-v2.js');
        const { deriveTeamLeaderGuidance } = await import('../../team/leader-nudge-guidance.js');
        const { readTeamEventsByType } = await import('../../team/events.js');
        const snapshot = await monitorTeamV2(teamName, cwd);
        if (!snapshot) {
            await printNoTeamState(teamName, cwd, json);
            return;
        }
        const workerCounts = classifyStatusWorkers(snapshot);
        const leaderGuidance = deriveTeamLeaderGuidance({
            tasks: {
                pending: snapshot.tasks.pending,
                blocked: snapshot.tasks.blocked,
                inProgress: snapshot.tasks.in_progress,
                completed: snapshot.tasks.completed,
                failed: snapshot.tasks.failed,
                capped: snapshot.tasks.capped,
            },
            workers: {
                total: snapshot.workers.length,
                alive: workerCounts.alive,
                idle: workerCounts.idle,
                nonReporting: workerCounts.nonReporting,
            },
            leaderInbox: { unread: snapshot.leaderInbox.length },
        });
        const latestLeaderNudge = (await readTeamEventsByType(teamName, 'team_leader_nudge', cwd)).at(-1);
        const { readTeamConfig } = await import('../../team/monitor.js');
        const config = await readTeamConfig(teamName, cwd);
        if (json) {
            console.log(JSON.stringify({
                ok: true,
                team: snapshot.teamName,
                instance_id: config?.instance_id ?? null,
                phase: snapshot.phase,
                transport: config?.tmux_session?.startsWith('sdk:') ? 'sdk' : 'pane',
                workspace_mode: config?.workspace_mode ?? 'single',
                worktree_mode: config?.worktree_mode ?? 'disabled',
                team_state_root: config?.team_state_root ?? null,
                workers: {
                    total: snapshot.workers.length,
                    list: (config?.workers ?? []).map((worker) => ({
                        name: worker.name,
                        working_dir: worker.working_dir ?? null,
                        worktree_repo_root: worker.worktree_repo_root ?? null,
                        worktree_path: worker.worktree_path ?? null,
                        worktree_branch: worker.worktree_branch ?? null,
                        worktree_detached: worker.worktree_detached ?? false,
                        worktree_created: worker.worktree_created ?? false,
                    })),
                    sdk: snapshot.workers.filter((worker) => worker.sdk).map((worker) => ({
                        name: worker.name,
                        provider: worker.providerLiveness,
                        state: worker.sdk.state,
                        turns: worker.sdk.turns,
                        queued: worker.sdk.queued,
                        credits: worker.sdk.credits,
                        credits_final: worker.sdk.credits_final,
                        premium_requests: worker.sdk.premium_requests,
                        premium_requests_final: worker.sdk.premium_requests_final,
                        model: worker.sdk.model ?? null,
                        host_pid: worker.sdk.host_pid,
                        runtime_pid: worker.sdk.runtime_pid ?? null,
                        session_id: worker.sdk.session_id ?? null,
                        attempt_id: worker.sdk.attempt_id,
                        updated_at: worker.sdk.updated_at,
                        task_state: worker.status.state,
                        current_task_id: worker.status.current_task_id ?? null,
                        last_event_type: worker.sdk.last_event_type ?? null,
                        last_event_at: worker.sdk.last_event_at ?? null,
                        last_error: worker.sdk.last_error ?? null,
                    })),
                },
                tasks: {
                    total: snapshot.tasks.total,
                    pending: snapshot.tasks.pending,
                    blocked: snapshot.tasks.blocked,
                    in_progress: snapshot.tasks.in_progress,
                    completed: snapshot.tasks.completed,
                    failed: snapshot.tasks.failed,
                    capped: snapshot.tasks.capped,
                },
                workers_capped: workerCounts.capped,
                leader_inbox: snapshot.leaderInbox.map((message) => ({
                    message_id: message.message_id,
                    from: message.from,
                    at: message.created_at,
                    body: message.body,
                })),
                leader_next_action: leaderGuidance.nextAction,
                leader_guidance: leaderGuidance.message,
                latest_leader_nudge: latestLeaderNudge
                    ? {
                        action: latestLeaderNudge.next_action ?? null,
                        at: latestLeaderNudge.created_at,
                        reason: latestLeaderNudge.reason ?? null,
                    }
                    : null,
            }));
            return;
        }
        console.log(`team=${snapshot.teamName} instance_id=${config?.instance_id ?? 'n/a'} phase=${snapshot.phase}`);
        console.log(`workspace_mode=${config?.workspace_mode ?? 'single'} worktree_mode=${config?.worktree_mode ?? 'disabled'} team_state_root=${config?.team_state_root ?? 'n/a'}`);
        console.log(`workers: total=${snapshot.workers.length}`);
        for (const worker of config?.workers ?? []) {
            console.log(`worker=${worker.name} working_dir=${worker.working_dir ?? 'n/a'} worktree_repo_root=${worker.worktree_repo_root ?? 'n/a'} worktree_path=${worker.worktree_path ?? 'n/a'} worktree_branch=${worker.worktree_branch ?? 'n/a'} worktree_detached=${String(worker.worktree_detached ?? false)} worktree_created=${String(worker.worktree_created ?? false)}`);
        }
        for (const worker of snapshot.workers) {
            if (!worker.sdk)
                continue;
            const sdk = worker.sdk;
            console.log(`sdk_worker=${worker.name} provider=${worker.providerLiveness} host_pid=${sdk.host_pid} session=${sdk.session_id ?? 'n/a'} state=${sdk.state} turns=${sdk.turns} queued=${sdk.queued} credits=${sdk.credits.toFixed(2)} premium_requests=${sdk.premium_requests} model=${sdk.model ?? 'auto'} last_event=${sdk.last_event_type ?? 'n/a'}@${sdk.last_event_at ?? 'n/a'}${sdk.last_error ? ` last_error=${JSON.stringify(sdk.last_error)}` : ''}`);
        }
        console.log(`tasks: total=${snapshot.tasks.total} pending=${snapshot.tasks.pending} blocked=${snapshot.tasks.blocked} in_progress=${snapshot.tasks.in_progress} completed=${snapshot.tasks.completed} failed=${snapshot.tasks.failed} capped=${snapshot.tasks.capped}`);
        for (const task of snapshot.tasks.items) {
            if (task.status === 'capped')
                console.log(`capped_task=task-${task.id} owner=${task.owner ?? 'n/a'} error=${JSON.stringify(task.error ?? '')}`);
        }
        for (const message of snapshot.leaderInbox) {
            console.log(`leader_inbox: ${message.from} ${message.created_at} ${JSON.stringify(message.body.slice(0, 200))}`);
        }
        console.log(`leader_next_action=${leaderGuidance.nextAction}`);
        console.log(`leader_guidance=${leaderGuidance.message}`);
        if (latestLeaderNudge) {
            console.log(`latest_leader_nudge action=${latestLeaderNudge.next_action ?? 'unknown'} at=${latestLeaderNudge.created_at} reason=${latestLeaderNudge.reason ?? 'n/a'}`);
        }
        return;
    }
    // Legacy status observation is read-only; startup and destruction are v2-only.
    const { monitorTeam } = await import('../../team/runtime.js');
    const snapshot = await monitorTeam(teamName, cwd, []);
    if (!snapshot) {
        await printNoTeamState(teamName, cwd, json);
        return;
    }
    if (json) {
        console.log(JSON.stringify({
            ok: true,
            team: snapshot.teamName,
            phase: snapshot.phase,
            tasks: {
                pending: snapshot.taskCounts.pending,
                in_progress: snapshot.taskCounts.inProgress,
                completed: snapshot.taskCounts.completed,
                failed: snapshot.taskCounts.failed,
            },
        }));
        return;
    }
    console.log(`team=${snapshot.teamName} phase=${snapshot.phase}`);
    console.log(`tasks: pending=${snapshot.taskCounts.pending} in_progress=${snapshot.taskCounts.inProgress} completed=${snapshot.taskCounts.completed} failed=${snapshot.taskCounts.failed}`);
}
// ---------------------------------------------------------------------------
// Team shutdown
// ---------------------------------------------------------------------------
async function handleTeamShutdown(teamName, cwd, force) {
    const { readTeamConfig } = await import('../../team/monitor.js');
    const { shutdownTeamV2, cleanupStaleReservations } = await import('../../team/runtime-v2.js');
    // Attempt to clean up any stale reservations from dead processes first
    try {
        await cleanupStaleReservations(teamName, cwd);
    }
    catch (error) {
        // Best-effort cleanup; proceed with shutdown attempt
    }
    const config = await readTeamConfig(teamName, cwd);
    // If team doesn't exist, report cleanly without error (like team status)
    if (!config) {
        console.log(`No team state found for ${teamName}`);
        return;
    }
    const instanceId = config.instance_id;
    if (!instanceId || !isValidTeamInstanceId(instanceId)) {
        // Team exists but has no valid instance ID - this shouldn't happen in normal operation
        console.log(`Team ${teamName} has no valid instance ID; no shutdown needed`);
        return;
    }
    // Failed and capped tasks no longer block a graceful shutdown: name them.
    const { teamListTasks } = await import('../../team/team-ops.js');
    const unfinished = (await teamListTasks(teamName, cwd).catch(() => []))
        .filter((task) => task.status === 'failed' || task.status === 'capped');
    const shutdown = await shutdownTeamV2(teamName, cwd, {
        instanceId,
        force,
        timeoutMs: force ? 0 : 30_000,
    });
    if (shutdown.outcome === 'preserved' && shutdown.reason === 'worktrees_preserved') {
        // Action needed, not a failure: exit 3 and keep the team state.
        for (const wt of shutdown.worktrees ?? []) {
            console.error(`preserved_worktree=${wt.path} worker=${wt.workerName} reason=${wt.reason}`);
        }
        console.error(`Team shutdown preserved: ${teamName} kept ${shutdown.worktrees?.length ?? 0} worker worktree(s) with uncommitted changes (workers: ${shutdown.workers.join(',') || 'n/a'}). Commit or discard the changes, then run omg team shutdown ${teamName}.`);
        process.exitCode = 3;
        return;
    }
    if (shutdown.outcome !== 'cleaned') {
        const detail = shutdown.outcome === 'preserved'
            ? `${shutdown.reason}:${shutdown.workers.join(',')}`
            : `${shutdown.reason}:${shutdown.detail}`;
        throw new Error(`Team shutdown ${shutdown.outcome}: ${detail}`);
    }
    const kept = shutdown.preservedWorktrees ?? [];
    for (const wt of kept) {
        process.stderr.write(`[omg team] preserved worktree ${wt.path}: ${wt.commits} worker commit(s) not merged into the leader HEAD, ${wt.branch ? `branch ${wt.branch} kept` : 'detached HEAD'}. Merge or cherry-pick them, then run git worktree remove.\n`);
    }
    if (unfinished.length > 0) {
        console.log(`shutdown with ${unfinished.length} failed or capped task(s): ${unfinished.map((task) => `task-${task.id} (${task.status})`).join(' ')}`);
    }
    console.log(kept.length > 0
        ? `Team shutdown complete: ${teamName} (preserved_worktrees=${kept.length}: worker commits retained, see stderr or omg team status ${teamName} --json)`
        : `Team shutdown complete: ${teamName}`);
}
// ---------------------------------------------------------------------------
// API subcommand handler
// ---------------------------------------------------------------------------
async function handleTeamApi(args, cwd) {
    const apiSubcommand = (args[0] || '').toLowerCase();
    // omg team api --help
    if (HELP_TOKENS.has(apiSubcommand)) {
        const operationFromHelpAlias = resolveTeamApiOperation((args[1] || '').toLowerCase());
        if (operationFromHelpAlias) {
            console.log(buildOperationHelp(operationFromHelpAlias));
            return;
        }
        console.log(TEAM_API_HELP.trim());
        return;
    }
    // omg team api <operation> --help
    const operation = resolveTeamApiOperation(apiSubcommand);
    if (operation) {
        const trailing = args.slice(1).map((token) => token.toLowerCase());
        if (trailing.some((token) => HELP_TOKENS.has(token))) {
            console.log(buildOperationHelp(operation));
            return;
        }
    }
    const wantsJson = args.includes('--json');
    const jsonBase = {
        schema_version: '1.0',
        timestamp: new Date().toISOString(),
    };
    let parsedApi;
    try {
        parsedApi = parseTeamApiArgs(args);
    }
    catch (error) {
        if (wantsJson) {
            console.log(JSON.stringify({
                ...jsonBase,
                ok: false,
                command: 'omg team api',
                operation: 'unknown',
                error: {
                    code: 'invalid_input',
                    message: error instanceof Error ? error.message : String(error),
                },
            }));
            process.exitCode = 1;
            return;
        }
        throw error;
    }
    const envelope = await executeTeamApiOperation(parsedApi.operation, parsedApi.input, cwd);
    if (parsedApi.json) {
        console.log(JSON.stringify({
            ...jsonBase,
            command: `omg team api ${parsedApi.operation}`,
            ...envelope,
        }));
        if (!envelope.ok)
            process.exitCode = 1;
        return;
    }
    if (envelope.ok) {
        console.log(`ok operation=${envelope.operation}`);
        console.log(JSON.stringify(envelope.data, null, 2));
        return;
    }
    console.error(`error operation=${envelope.operation} code=${envelope.error.code}: ${envelope.error.message}`);
    process.exitCode = 1;
}
// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
/**
 * Main team subcommand handler.
 * Routes:
 *   omg team [N:agent-type] "task"          -> Start team
 *   omg team status <team-name>             -> Monitor
 *   omg team shutdown <team-name> [--force] -> Shutdown
 *   omg team api <operation> [--input] ...  -> Worker CLI API
 */
export async function teamCommand(args) {
    const cwd = process.cwd();
    const [subcommandRaw] = args;
    const subcommand = (subcommandRaw || '').toLowerCase();
    if (HELP_TOKENS.has(subcommand) || !subcommand) {
        console.log(TEAM_HELP.trim());
        return;
    }
    // omg team sdk-host --spec <file>: internal, the detached per-worker host of --transport sdk.
    if (subcommand === 'sdk-host') {
        const specPath = args[args.indexOf('--spec') + 1];
        if (!args.includes('--spec') || !specPath)
            throw new Error('Usage: omg team sdk-host --spec <sdk-host-spec.json>');
        const { runSdkHostMain } = await import('../../team/sdk-host.js');
        // Injected here, not imported by sdk-host.ts: the team and runtime-cli bundles
        // reach sdk-host.ts and must not pull in the whole MCP tool registry.
        await runSdkHostMain(specPath, async () => (await import('../../team/sdk-inprocess-tools.js')).buildSdkInProcessTools);
        return;
    }
    // omg team api <operation> ...
    if (subcommand === 'api') {
        await handleTeamApi(args.slice(1), cwd);
        return;
    }
    if (args.slice(1).some((arg) => arg === '--help' || arg === '-h')) {
        console.log(TEAM_HELP.trim());
        return;
    }
    if (RESERVED_TEAM_SUBCOMMANDS.has(subcommand)) {
        console.error(`Unsupported team command "${subcommand}".`);
        console.log(TEAM_HELP.trim());
        process.exitCode = 1;
        return;
    }
    // omg team status [team-name] [--json]
    if (subcommand === 'status') {
        const rest = args.slice(1);
        const json = rest.includes('--json');
        const name = rest.find((arg) => !arg.startsWith('--'));
        const resolvedName = name ?? await resolveImplicitTeamName(cwd);
        if (!resolvedName) {
            throw new Error('Usage: omg team status <team-name> [--json]');
        }
        // Fork (psmux): actionable message for an unverified startup.
        await withStartupCleanupGuidance(resolvedName, cwd, () => handleTeamStatus(resolvedName, cwd, json));
        return;
    }
    // omg team shutdown <team-name> [--force]
    if (subcommand === 'shutdown') {
        const nameOrFlag = args.filter(a => !a.startsWith('--'));
        const name = nameOrFlag[1]; // skip 'shutdown' itself
        if (!name)
            throw new Error('Usage: omg team shutdown <team-name> [--force]');
        const force = args.includes('--force');
        try {
            // Fork (psmux): actionable message for an unverified startup.
            await withStartupCleanupGuidance(name, cwd, () => handleTeamShutdown(name, cwd, force));
        }
        catch (error) {
            console.error(error instanceof Error ? error.message : String(error));
            process.exitCode = 1;
        }
        return;
    }
    // Default: omg team [N:agent-type] "task" -> Start team
    try {
        // Honor team.ops.defaultAgentType when user hasn't supplied N:agent-type.
        const cfg = loadConfig();
        const defaultAgentType = cfg.team?.ops?.defaultAgentType ?? defaultTeamCliAgentType();
        const parsed = parseTeamArgs(args, defaultAgentType);
        await handleTeamStart(parsed, cwd);
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        if (shouldPrintTeamHelpForError(error)) {
            console.log(TEAM_HELP.trim());
        }
        process.exitCode = 1;
    }
}
//# sourceMappingURL=team.js.map