/**
 * Make `agents.<name>.model` real on Copilot CLI.
 *
 * Copilot ignores the PreToolUse `updatedInput` rewrite Claude Code uses, but it
 * has a native per-agent override: `subagents.agents["<id>"].model` in
 * $COPILOT_HOME/settings.json, which beats the agent file's `model`/`models`.
 * `omg setup` therefore copies the user's explicit overrides there.
 */
import { copyFileSync, existsSync, readFileSync } from 'fs';
import { atomicWriteJsonSync } from '../lib/atomic-write.js';
import type { PluginConfig } from '../shared/types.js';
import { copilotTierModels, resolveCopilotModel } from '../team/model-contract.js';
import { AGENT_TIERS, parseModelProfile, profileAgentModels } from '../features/model-routing/profiles.js';
import copilotModels from '../config/copilot-models.json' with { type: 'json' };

/**
 * Settings key prefix for plugin agents. UNVERIFIED on a live Copilot: the other
 * candidate is the bare agent name. Check with `/subagents` or by reading
 * `subagent.started.model` in events.jsonl after setting an override.
 */
export const COPILOT_PLUGIN_AGENT_PREFIX = 'oh-my-copilot:';

const KNOWN_MODELS = new Set<string>(copilotModels.knownModels);

/**
 * Ids an earlier `omg setup` may have written for a tier alias: the tier's
 * former first ids, and for opus also its former fallback claude-sonnet-5.5
 * (what a plan without Opus got). Looked up only for agents configured on that
 * tier, since an id here can be a valid entry of another tier.
 */
const PREVIOUS_TIER_IDS: Record<string, readonly string[]> = {
  opus: ['claude-opus-5.5', 'claude-sonnet-5.5'],
  sonnet: ['claude-sonnet-5.5', 'mai-code-2'],
  haiku: ['claude-haiku-5.5', 'mai-code-2-flash'],
  fable: ['claude-opus-5.5'],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `securityReviewer` -> `security-reviewer`. */
const toAgentName = (configKey: string): string =>
  configKey.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

/**
 * Explicit `agents.<name>.model` overrides as { agentName: copilotModelId }.
 * Values go through resolveCopilotModel (tier aliases in any case resolve to the
 * first tier model `catalogue` offers, or the tier's first id without one;
 * dashed Claude Code ids become dotted) and are kept
 * only when the result is in copilot-models.json knownModels; everything else
 * (`inherit`, unlisted ids such as claude-opus-4-8) lands in `skipped`.
 * `omc` is the orchestrator, not a delegatable agent. A `modelProfile`
 * (features/model-routing/profiles.ts) sets every agent first; explicit
 * per-agent values win over it.
 */
export function resolveAgentModelOverrides(
  agents: PluginConfig['agents'] | undefined,
  modelProfile?: unknown,
  catalogue?: ReadonlySet<string> | null,
): { overrides: Record<string, string>; skipped: string[] } {
  const { overrides, skipped } = resolveAgentModelPlan(agents, modelProfile, catalogue);
  return { overrides, skipped };
}

/**
 * Same as resolveAgentModelOverrides plus `profileEntries`: the subset of
 * `overrides` that only the profile set. An explicit per-agent value of any kind
 * (valid, `inherit`, empty, invalid) removes the profile's entry for that agent
 * before the value is validated.
 *
 * `catalogue` is the plan's Copilot model ids (copilot-run/model-catalogue.ts).
 * A tier alias none of whose models it offers writes no override (the agent
 * inherits the session model) and lands in `unavailableTiers` as
 * { tier: agent names }.
 */
export function resolveAgentModelPlan(
  agents: PluginConfig['agents'] | undefined,
  modelProfile?: unknown,
  catalogue?: ReadonlySet<string> | null,
): {
  overrides: Record<string, string>;
  skipped: string[];
  profileEntries: Record<string, string>;
  profileProblem?: string;
  unavailableTiers: Record<string, string[]>;
} {
  const overrides: Record<string, string> = {};
  const profileEntries: Record<string, string> = {};
  const skipped: string[] = [];
  const unavailableTiers: Record<string, string[]> = {};
  const noteUnavailable = (tier: string, agent: string) => { (unavailableTiers[tier] ??= []).push(agent); };
  const profile = parseModelProfile(modelProfile);
  const profileProblem = modelProfile !== undefined && !profile ? `modelProfile ${JSON.stringify(modelProfile)} is not quality-first, balanced or economy; no profile applied` : undefined;
  if (profile) {
    for (const [name, tier] of Object.entries(profileAgentModels(profile))) {
      const resolved = resolveCopilotModel(tier, catalogue);
      if (!resolved.model) { noteUnavailable(tier, name); continue; }
      overrides[name] = resolved.model;
      profileEntries[name] = overrides[name];
    }
  }
  for (const [key, value] of Object.entries(agents ?? {})) {
    if (key === 'omc' || value?.model === undefined) continue;
    delete overrides[toAgentName(key)];
    delete profileEntries[toAgentName(key)];
    for (const tier of Object.keys(unavailableTiers)) {
      unavailableTiers[tier] = unavailableTiers[tier].filter((name) => name !== toAgentName(key));
      if (unavailableTiers[tier].length === 0) delete unavailableTiers[tier];
    }
    if (typeof value.model !== 'string') {
      skipped.push(`${key}: ${JSON.stringify(value.model)}`);
      continue;
    }
    const model = value.model.trim();
    if (!model) continue;
    const resolved = resolveCopilotModel(model, catalogue);
    if (resolved.status === 'unavailable') noteUnavailable(resolved.tier!, toAgentName(key));
    else if (resolved.model && KNOWN_MODELS.has(resolved.model)) overrides[toAgentName(key)] = resolved.model;
    else skipped.push(`${key}: "${model}"`);
  }
  return { overrides, skipped, profileEntries, profileProblem, unavailableTiers };
}

/**
 * Whether the plan for these settings names any tier alias, i.e. whether
 * reading the Copilot catalogue can change what `omg setup` writes.
 */
export function usesCopilotTierAliases(agents: PluginConfig['agents'] | undefined, modelProfile?: unknown): boolean {
  const profile = parseModelProfile(modelProfile);
  if (profile && Object.keys(profileAgentModels(profile)).length > 0) return true;
  return Object.entries(agents ?? {}).some(([key, value]) =>
    key !== 'omc' && typeof value?.model === 'string' && copilotTierModels(value.model.trim()).length > 0);
}

/** Pure merge: sets `subagents.agents[prefix+name].model`, keeps every other key. */
export function mergeSubagentModels(
  settings: Record<string, unknown>,
  overrides: Record<string, string>,
): { settings: Record<string, unknown>; changed: boolean } {
  const names = Object.keys(overrides);
  if (names.length === 0) return { settings, changed: false };
  // Non-object values (`agents: []`, a string entry) are replaced, not spread into index keys.
  const subagents = isRecord(settings.subagents) ? { ...settings.subagents } : {};
  const agents = isRecord(subagents.agents) ? { ...subagents.agents } : {};
  let changed = false;
  for (const name of names) {
    const id = `${COPILOT_PLUGIN_AGENT_PREFIX}${name}`;
    const entry = isRecord(agents[id]) ? agents[id] : undefined;
    if (entry?.model === overrides[name]) continue;
    agents[id] = { ...entry, model: overrides[name] };
    changed = true;
  }
  if (!changed) return { settings, changed };
  return { settings: { ...settings, subagents: { ...subagents, agents } }, changed };
}

/** Agent -> model the profile wrote earlier; a missing or corrupt file reads as empty. */
function readProfileRecord(recordFile: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(recordFile, 'utf-8'));
    const entries = isRecord(parsed) && isRecord(parsed.entries) ? parsed.entries : {};
    return Object.fromEntries(Object.entries(entries).filter(([k, v]) => Object.hasOwn(AGENT_TIERS, k) && typeof v === 'string' && v !== '')) as Record<string, string>;
  } catch {
    return {};
  }
}

function modelOf(settings: Record<string, unknown>, name: string): unknown {
  const agents = isRecord(settings.subagents) && isRecord(settings.subagents.agents) ? settings.subagents.agents : undefined;
  const entry = agents?.[`${COPILOT_PLUGIN_AGENT_PREFIX}${name}`];
  return isRecord(entry) ? entry.model : undefined;
}

/**
 * Merge overrides into settings.json. No write when nothing changes; otherwise a
 * `.bak` copy of the previous file, then an atomic replace. Settings that are not
 * a JSON object are left untouched and reported in `error`. Returns the agent
 * names written and removed.
 *
 * `profileEntries` (the overrides only a modelProfile set) are recorded in
 * `recordFile` (omg-owned, not settings.json). On a later sync an entry that is
 * recorded, still holds exactly the recorded model and is no longer in
 * `overrides` is removed again, so going back to `balanced` restores the agent
 * defaults. Without a record nothing is removed, and a value the user changed
 * is left alone.
 *
 * `unavailableTiers` (resolveAgentModelPlan) names agents whose tier alias
 * resolves to no model. Their entry's `model` is removed when it is one of
 * that tier's ids (or one of PREVIOUS_TIER_IDS), i.e. what an earlier
 * setup wrote for the alias, so the agent really inherits the session model;
 * any other value is left alone.
 */
export function syncCopilotAgentModels(
  settingsFile: string,
  overrides: Record<string, string>,
  profileEntries: Record<string, string> = {},
  recordFile?: string,
  unavailableTiers: Record<string, string[]> = {},
): { written: string[]; removed: string[]; error?: string } {
  const recorded = recordFile ? readProfileRecord(recordFile) : {};
  if (Object.keys(overrides).length === 0 && Object.keys(recorded).length === 0 && Object.keys(unavailableTiers).length === 0) return { written: [], removed: [] };
  let current: unknown = {};
  if (existsSync(settingsFile)) {
    try {
      current = JSON.parse(readFileSync(settingsFile, 'utf-8'));
    } catch {
      return { written: [], removed: [], error: `${settingsFile} is not valid JSON; left untouched` };
    }
    if (!isRecord(current)) return { written: [], removed: [], error: `${settingsFile} is not a JSON object; left untouched` };
  }
  const base = current as Record<string, unknown>;

  const removed = Object.keys(recorded).filter(name => !(name in overrides) && modelOf(base, name) === recorded[name]);
  for (const [tier, names] of Object.entries(unavailableTiers)) {
    const tierIds = new Set<string>([...copilotTierModels(tier), ...(PREVIOUS_TIER_IDS[tier] ?? [])]);
    for (const name of names) {
      const current = modelOf(base, name);
      if (!(name in overrides) && !removed.includes(name) && typeof current === 'string' && tierIds.has(current)) removed.push(name);
    }
  }
  let afterRemoval = base;
  if (removed.length > 0) {
    const subagents = { ...(base.subagents as Record<string, unknown>) };
    const agents = { ...(subagents.agents as Record<string, unknown>) };
    for (const name of removed) {
      const id = `${COPILOT_PLUGIN_AGENT_PREFIX}${name}`;
      const { model: _model, ...rest } = agents[id] as Record<string, unknown>;
      if (Object.keys(rest).length > 0) agents[id] = rest;
      else delete agents[id];
    }
    afterRemoval = { ...base, subagents: { ...subagents, agents } };
  }
  const { settings, changed } = mergeSubagentModels(afterRemoval, overrides);

  // What the profile owns now: entries this sync writes, or recorded and still untouched.
  // A pre-existing equal value with no record is not ours.
  const nextRecord: Record<string, string> = {};
  for (const [name, value] of Object.entries(profileEntries)) {
    const current = modelOf(base, name);
    if (current !== value || recorded[name] === value) nextRecord[name] = value;
  }
  // Settings first: if that write throws, the old record still names what settings holds.
  if (changed || removed.length > 0) {
    if (existsSync(settingsFile)) copyFileSync(settingsFile, `${settingsFile}.bak`);
    atomicWriteJsonSync(settingsFile, settings);
  }
  if (recordFile && JSON.stringify(nextRecord) !== JSON.stringify(recorded)) {
    atomicWriteJsonSync(recordFile, { entries: nextRecord });
  }
  if (!changed && removed.length === 0) return { written: [], removed };
  return { written: changed ? Object.keys(overrides) : [], removed };
}
