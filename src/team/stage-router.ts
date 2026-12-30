/**
 * Stage Router — /team per-role assignment resolver (Option E).
 *
 * Pure functions that map a canonical team role (+ user PluginConfig) to a
 * concrete RoleAssignment. `buildResolvedRoutingSnapshot` pre-resolves every
 * canonical role at team creation time so spawn / scaleUp / restart read
 * identical routing from `TeamConfig.resolved_routing` without re-resolving.
 *
 * Stickiness rule: the snapshot is IMMUTABLE for the team's lifetime.
 * Config edits mid-team-life do NOT change routing; user must create a new
 * team to pick up new routing. Enforced by runtime-v2 / scaling consumers.
 */

import type {
  CanonicalTeamRole,
  KnownAgentName,
  PluginConfig,
  RoleAssignment,
  TeamRoleAssignmentSpec,
  TeamRoleProvider,
  TeamRoleTier,
} from '../shared/types.js';
import { CANONICAL_TEAM_ROLES } from '../shared/types.js';
import { normalizeDelegationRole } from '../features/delegation-routing/types.js';
import {
  BUILTIN_EXTERNAL_MODEL_DEFAULTS,
  getDefaultTierModels,
  getEnvTierModels,
} from '../config/models.js';
import { getHostCliType } from '../utils/host-detection.js';

/** Map canonical team role → KnownAgentName key (matches PluginConfig.agents.*). */
const ROLE_TO_AGENT: Record<CanonicalTeamRole, KnownAgentName> = {
  orchestrator: 'omc',
  planner: 'planner',
  analyst: 'analyst',
  architect: 'architect',
  executor: 'executor',
  debugger: 'debugger',
  critic: 'critic',
  'code-reviewer': 'codeReviewer',
  'security-reviewer': 'securityReviewer',
  'test-engineer': 'testEngineer',
  designer: 'designer',
  writer: 'writer',
  'code-simplifier': 'codeSimplifier',
  explore: 'explore',
  'document-specialist': 'documentSpecialist',
};

/** Default model tier per canonical role (mirrors buildDefaultConfig().agents tiers). */
const ROLE_DEFAULT_TIER: Record<CanonicalTeamRole, TeamRoleTier> = {
  orchestrator: 'HIGH',
  planner: 'HIGH',
  analyst: 'HIGH',
  architect: 'HIGH',
  executor: 'MEDIUM',
  debugger: 'MEDIUM',
  critic: 'HIGH',
  'code-reviewer': 'HIGH',
  'security-reviewer': 'MEDIUM',
  'test-engineer': 'MEDIUM',
  designer: 'MEDIUM',
  writer: 'LOW',
  'code-simplifier': 'HIGH',
  explore: 'LOW',
  'document-specialist': 'MEDIUM',
};

const TIER_SET: ReadonlySet<string> = new Set<TeamRoleTier>(['HIGH', 'MEDIUM', 'LOW']);

function isTier(value: string): value is TeamRoleTier {
  return TIER_SET.has(value);
}

/**
 * Alias-aware lookup for a `/team` role-routing entry.
 *
 * `validateTeamConfig()` accepts user-friendly aliases like `reviewer`, so the
 * resolver must honor those raw keys too even when callers hand-construct a
 * PluginConfig or when the merged config preserves the user's spelling.
 */
export function getRoleRoutingSpec(
  roleRouting: Record<string, TeamRoleAssignmentSpec | undefined> | undefined,
  role: string,
): TeamRoleAssignmentSpec | undefined {
  if (!roleRouting) return undefined;

  const normalizedRole = normalizeDelegationRole(role);
  const direct = roleRouting[normalizedRole];
  if (direct) return direct;

  for (const [rawRole, spec] of Object.entries(roleRouting)) {
    if (spec && normalizeDelegationRole(rawRole) === normalizedRole) {
      return spec;
    }
  }

  return undefined;
}

/** Tier aliases of src/config/copilot-models.json. */
const COPILOT_TIER_ALIAS: Record<TeamRoleTier, string> = { HIGH: 'opus', MEDIUM: 'sonnet', LOW: 'haiku' };

/**
 * Resolve a tier name to a model using (in precedence order):
 * 1. `cfg.routing.tierModels[tier]`
 * 2. the tier's env vars
 * 3. the built-in default: a Claude model ID, or for a Copilot worker the tier
 *    alias, which resolves at launch to a model the plan offers
 */
function resolveTierToModelId(tier: TeamRoleTier, cfg: PluginConfig, provider: TeamRoleProvider): string {
  const fromCfg = cfg.routing?.tierModels?.[tier];
  if (typeof fromCfg === 'string' && fromCfg.trim().length > 0) return fromCfg.trim();
  if (provider === 'copilot') return getEnvTierModels()[tier] ?? COPILOT_TIER_ALIAS[tier];
  return getDefaultTierModels()[tier];
}

/**
 * Resolve a user-supplied `model` value for a host CLI (Claude or Copilot) worker.
 * Tier names expand to models; explicit IDs pass through;
 * undefined falls back to the role's default tier.
 */
function resolveClaudeModel(
  role: CanonicalTeamRole,
  raw: string | undefined,
  cfg: PluginConfig,
  provider: TeamRoleProvider,
): string {
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const value = raw.trim();
    return isTier(value) ? resolveTierToModelId(value, cfg, provider) : value;
  }
  return resolveTierToModelId(ROLE_DEFAULT_TIER[role], cfg, provider);
}

/**
 * Resolve a user-supplied `model` value for an external provider worker.
 *
 * Tier names are Claude-centric and not meaningful for codex/gemini/grok/cursor/antigravity,
 * so tier input (or absent input) maps to the provider's builtin default. Only
 * an explicit non-tier model ID is passed through.
 */
function resolveExternalModel(
  provider: 'codex' | 'gemini' | 'grok' | 'cursor' | 'antigravity',
  raw: string | undefined,
  cfg: PluginConfig,
): string {
  if (typeof raw === 'string' && raw.trim().length > 0 && !isTier(raw.trim())) {
    return raw.trim();
  }
  const defaults = cfg.externalModels?.defaults;
  const model = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;
  if (provider === 'codex') {
    return model(defaults?.codexModel) ?? BUILTIN_EXTERNAL_MODEL_DEFAULTS.codexModel;
  }
  if (provider === 'grok') {
    return model(defaults?.grokModel) ?? '';
  }
  if (provider === 'cursor') {
    // No builtin default: cursor-agent picks its own model when `--model` is
    // omitted, and pinning one here would override that for every user. The
    // config hook still has to exist, or `externalModels.defaults.cursorModel`
    // and a tier name both resolve to nothing with no diagnostic.
    return model(defaults?.cursorModel) ?? '';
  }
  if (provider === 'antigravity') {
    return model(defaults?.antigravityModel) ?? BUILTIN_EXTERNAL_MODEL_DEFAULTS.antigravityModel;
  }
  return model(defaults?.geminiModel) ?? BUILTIN_EXTERNAL_MODEL_DEFAULTS.geminiModel;
}

/**
 * Pure resolver: (canonical role, PluginConfig) → concrete RoleAssignment.
 *
 * Resolution order:
 *   1. Normalize role via `normalizeDelegationRole` (handles aliases like
 *      "quality-reviewer" → "code-reviewer", "reviewer" → "code-reviewer").
 *   2. Read explicit spec from `cfg.team.roleRouting[role]` if present.
 *   3. Orchestrator: provider is always pinned to 'claude' (user cannot
 *      override, per Option E).
 *   4. Fill in defaults: provider='claude', model=role-default-tier,
 *      agent=canonical agent for the role.
 */
export function resolveRoleAssignment(
  role: CanonicalTeamRole,
  cfg: PluginConfig,
): RoleAssignment {
  const normalized = normalizeDelegationRole(role) as CanonicalTeamRole;
  const canonical: CanonicalTeamRole = isCanonicalRole(normalized) ? normalized : role;

  const roleRouting = cfg.team?.roleRouting as
    | Record<string, TeamRoleAssignmentSpec | undefined>
    | undefined;
  const spec = getRoleRoutingSpec(roleRouting, canonical);

  const isOrchestrator = canonical === 'orchestrator';
  const provider: TeamRoleProvider = isOrchestrator
    ? getHostCliType()
    : (spec?.provider ?? getHostCliType());
  // 'copilot' is this fork's host CLI, not an external provider, so it resolves
  // through the host model path alongside 'claude'.
  const model = provider === 'claude' || provider === 'copilot'
    ? resolveClaudeModel(canonical, spec?.model, cfg, provider)
    : resolveExternalModel(provider, spec?.model, cfg);
  const agent: KnownAgentName = spec?.agent ?? ROLE_TO_AGENT[canonical];
  const reasoningEffort = spec?.reasoningEffort;

  return { provider, model, agent, reasoningEffort };
}

function isCanonicalRole(value: string): value is CanonicalTeamRole {
  return (CANONICAL_TEAM_ROLES as readonly string[]).includes(value);
}

/**
 * Pre-resolve EVERY canonical role into a `{ primary, fallback }` pair.
 *
 * Fallback is always a host-CLI worker with the same model + agent as primary,
 * used when the primary provider's CLI binary is missing at spawn time
 * (AC-8). Persisted to `TeamConfig.resolved_routing` at team creation by
 * `startTeamV2`; read (never re-resolved) by spawn / scaleUp / restart paths.
 */
export function buildResolvedRoutingSnapshot(
  cfg: PluginConfig,
): Record<CanonicalTeamRole, { primary: RoleAssignment; fallback: RoleAssignment }> {
  const out = {} as Record<CanonicalTeamRole, { primary: RoleAssignment; fallback: RoleAssignment }>;
  const roleRouting = cfg.team?.roleRouting as
    | Record<string, TeamRoleAssignmentSpec | undefined>
    | undefined;

  for (const role of CANONICAL_TEAM_ROLES) {
    const primary = resolveRoleAssignment(role, cfg);
    // Fallback is always a host-CLI worker. Its model is the Claude-tier
    // resolution of the role's spec (so tier stickiness survives fallback),
    // NOT primary.model (which may be a codex/gemini model ID).
    // When primary is external and spec.model is an explicit non-tier id
    // (e.g., 'gpt-5.3-codex'), drop it for fallback so claude doesn't
    // receive an external model id; tier names always survive.
    const spec = getRoleRoutingSpec(roleRouting, role);
    const isExternalPrimary = primary.provider !== 'claude' && primary.provider !== 'copilot';
    const fallbackModelInput = isExternalPrimary && spec?.model && !isTier(spec.model)
      ? undefined
      : spec?.model;
    // The fallback runs on the host CLI (claude under Claude Code, else copilot).
    const fallbackProvider = getHostCliType();
    const fallback: RoleAssignment = {
      provider: fallbackProvider,
      model: resolveClaudeModel(role, fallbackModelInput, cfg, fallbackProvider),
      agent: primary.agent,
      reasoningEffort: spec?.reasoningEffort,
    };
    out[role] = { primary, fallback };
  }
  return out;
}
