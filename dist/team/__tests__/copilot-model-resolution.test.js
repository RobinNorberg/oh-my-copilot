import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCopilotCatalogueSource } from '../../copilot-run/model-catalogue.js';
import { resolveSdkWorkerModel } from '../runtime-v2.js';
import { buildResolvedRoutingSnapshot, resolveRoleAssignment } from '../stage-router.js';
import { loadConfig } from '../../config/loader.js';
import copilotModels from '../../config/copilot-models.json' with { type: 'json' };
import { buildLaunchArgs, COPILOT_UNCONFIRMED_MODELS, resolveCopilotModel, warnUnavailableCopilotTier } from '../model-contract.js';
const base = { teamName: 't', workerName: 'w', cwd: '/tmp' };
const modelArg = (args) => (args.includes('--model') ? args[args.indexOf('--model') + 1] : undefined);
describe('resolveCopilotModel against the plan catalogue', () => {
    it('without a catalogue keeps the first confirmed model of the tier (unverified)', () => {
        // claude-opus-5.6 is unconfirmed, so opus names 5.5.
        expect(resolveCopilotModel('opus')).toEqual({ model: 'claude-opus-5.5', tier: 'opus', status: 'unverified' });
        // Both fable ids are unconfirmed: no model, the session default applies.
        expect(resolveCopilotModel('Fable', null)).toEqual({ model: undefined, tier: 'fable', status: 'unavailable' });
    });
    it('a catalogue that lists an unconfirmed id confirms it', () => {
        expect(resolveCopilotModel('fable', new Set(['gpt-6.2-astra']))).toEqual({ model: 'gpt-6.2-astra', tier: 'fable', status: 'available' });
    });
    it('every unconfirmed id is a known model in some tier', () => {
        const tierIds = new Set(Object.values(copilotModels.tiers).flat());
        expect(COPILOT_UNCONFIRMED_MODELS.size).toBeGreaterThan(0);
        for (const id of COPILOT_UNCONFIRMED_MODELS) {
            expect(copilotModels.knownModels).toContain(id);
            expect(tierIds.has(id)).toBe(true);
        }
    });
    it('takes the first tier model the catalogue offers', () => {
        const all = new Set(['claude-opus-5.5', 'claude-opus-5.6', 'gpt-6.1-sol', 'claude-sonnet-5.6', 'mai-code-2', 'mai-code-2-flash']);
        expect(resolveCopilotModel('opus', all)).toEqual({ model: 'claude-opus-5.6', tier: 'opus', status: 'available' });
        expect(resolveCopilotModel('sonnet', all).model).toBe('claude-sonnet-5.6');
    });
    it('opus falls back to 5.5 on a plan without 5.6', () => {
        const plan = new Set(['claude-opus-5.5', 'gpt-6.1-sol', 'claude-sonnet-5.6', 'mai-code-2']);
        expect(resolveCopilotModel('opus', plan)).toEqual({ model: 'claude-opus-5.5', tier: 'opus', status: 'available' });
    });
    it('skips tier models the plan does not offer', () => {
        const pro = new Set(['claude-sonnet-5.6', 'claude-sonnet-5.5', 'mai-code-2', 'claude-haiku-5.5', 'gpt-6-luna']);
        expect(resolveCopilotModel('opus', pro)).toEqual({ model: 'claude-sonnet-5.6', tier: 'opus', status: 'available' });
        expect(resolveCopilotModel('haiku', pro).model).toBe('gpt-6-luna');
        expect(resolveCopilotModel('haiku', new Set(['claude-haiku-5.5', 'mai-code-2-flash'])).model).toBe('mai-code-2-flash');
        expect(resolveCopilotModel('haiku', new Set(['claude-haiku-5.5'])).model).toBe('claude-haiku-5.5');
    });
    it('sonnet falls back to mai-code-2, and to gpt-6.1-terra last', () => {
        expect(resolveCopilotModel('sonnet', new Set(['gpt-6.1-terra', 'mai-code-2'])).model).toBe('mai-code-2');
        expect(resolveCopilotModel('sonnet', new Set(['gpt-6.1-terra', 'claude-sonnet-5.5'])).model).toBe('gpt-6.1-terra');
    });
    it('reports a tier with no offered model as unavailable and names no model', () => {
        expect(resolveCopilotModel('fable', new Set(['claude-sonnet-5.5']))).toEqual({ model: undefined, tier: 'fable', status: 'unavailable' });
        expect(resolveCopilotModel('opus', new Set())).toEqual({ model: undefined, tier: 'opus', status: 'unavailable' });
    });
    it('passes concrete ids through the id rewrite whatever the catalogue says', () => {
        expect(resolveCopilotModel('claude-sonnet-5-5', new Set())).toEqual({ model: 'claude-sonnet-5.5', status: 'passthrough' });
        expect(resolveCopilotModel('constructor', new Set())).toEqual({ model: 'constructor', status: 'passthrough' });
    });
});
describe('copilot worker --model with a catalogue', () => {
    it('uses the first offered tier model', () => {
        const args = buildLaunchArgs('copilot', { ...base, model: 'opus', copilotCatalogue: new Set(['gpt-6.1-sol']) });
        expect(modelArg(args)).toBe('gpt-6.1-sol');
    });
    it('keeps the first confirmed id when the catalogue is unknown', () => {
        expect(modelArg(buildLaunchArgs('copilot', { ...base, model: 'opus', copilotCatalogue: null }))).toBe('claude-opus-5.5');
    });
    it('passes no --model when the plan offers no tier model, and warns once per tier', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => { });
        try {
            const pro = new Set(['claude-sonnet-5.5']);
            const args = buildLaunchArgs('copilot', { ...base, model: 'fable', copilotCatalogue: pro });
            expect(args).not.toContain('--model');
            buildLaunchArgs('copilot', { ...base, model: 'fable', copilotCatalogue: pro });
            const fableLines = warn.mock.calls.filter(([line]) => String(line).includes('"fable"'));
            expect(fableLines).toHaveLength(1);
            expect(String(fableLines[0][0])).toMatch(/claude-fable-5\.2, gpt-6\.2-astra/);
            // Without a catalogue both fable ids are unconfirmed: no --model either (already warned).
            expect(buildLaunchArgs('copilot', { ...base, model: 'fable' })).not.toContain('--model');
            expect(buildLaunchArgs('copilot', { ...base, model: 'fable', copilotCatalogue: null })).not.toContain('--model');
        }
        finally {
            warn.mockRestore();
        }
    });
    it('warnUnavailableCopilotTier writes through the given sink once', () => {
        const lines = [];
        warnUnavailableCopilotTier('test-tier', (l) => lines.push(l));
        warnUnavailableCopilotTier('test-tier', (l) => lines.push(l));
        expect(lines).toHaveLength(1);
    });
});
describe('SDK worker model', () => {
    afterEach(() => {
        const unknown = { catalogue: null, source: 'none', detail: 'no Copilot model catalogue in tests' };
        setCopilotCatalogueSource({ load: async () => unknown, readCached: () => unknown });
    });
    it('an explicit sdk.model wins without reading the catalogue', async () => {
        const load = vi.fn(async () => ({ catalogue: new Set(['gpt-6.1-sol']), source: 'live', detail: '' }));
        setCopilotCatalogueSource({ load, readCached: () => ({ catalogue: null, source: 'none', detail: '' }) });
        expect(await resolveSdkWorkerModel('claude-sonnet-5.5', 'opus')).toBe('claude-sonnet-5.5');
        expect(load).not.toHaveBeenCalled();
        expect(await resolveSdkWorkerModel(undefined, 'opus')).toBe('gpt-6.1-sol');
        expect(load).toHaveBeenCalledTimes(1);
        expect(await resolveSdkWorkerModel(undefined, undefined)).toBeUndefined();
    });
});
describe('role-routed Copilot workers on the built-in tier default', () => {
    const TIER_ENV = ['OMC_MODEL', 'CLAUDE_CODE_BEDROCK', 'ANTHROPIC_DEFAULT'];
    const routed = (role, extra = {}, model) => resolveRoleAssignment(role, { ...extra, team: { roleRouting: { [role]: { provider: 'copilot', ...(model ? { model } : {}) } } } });
    const paneModel = (model, catalogue) => modelArg(buildLaunchArgs('copilot', { ...base, model, copilotCatalogue: catalogue }));
    const sdkModel = (model, catalogue) => {
        const result = { catalogue, source: catalogue ? 'live' : 'none', detail: 'test' };
        setCopilotCatalogueSource({ load: async () => result, readCached: () => result });
        return resolveSdkWorkerModel(undefined, model);
    };
    beforeEach(() => {
        for (const key of Object.keys(process.env))
            if (TIER_ENV.some((prefix) => key.startsWith(prefix)))
                vi.stubEnv(key, '');
        vi.spyOn(console, 'warn').mockImplementation(() => { });
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        const unknown = { catalogue: null, source: 'none', detail: 'no Copilot model catalogue in tests' };
        setCopilotCatalogueSource({ load: async () => unknown, readCached: () => unknown });
    });
    it.each([
        ['only sonnet 5.6', ['claude-sonnet-5.6'], 'claude-sonnet-5.6'],
        ['opus 5.5 but not 5.6', ['claude-opus-5.5', 'claude-sonnet-5.6'], 'claude-opus-5.5'],
        ['opus 5.6', ['claude-opus-5.6', 'claude-opus-5.5', 'claude-sonnet-5.6'], 'claude-opus-5.6'],
        ['no tier model', ['gpt-5-mini'], undefined],
        ['an unreadable catalogue', null, 'claude-opus-5.5'],
    ])('planner and critic on %s', async (_name, ids, expected) => {
        const catalogue = ids ? new Set(ids) : null;
        for (const role of ['planner', 'critic']) {
            const { model } = routed(role);
            expect(paneModel(model, catalogue)).toBe(expected);
            expect(await sdkModel(model, catalogue)).toBe(expected);
        }
    });
    it('the loaded default config and the persisted snapshot keep the alias', () => {
        vi.stubEnv('COPILOT_CLI', '1');
        vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', '');
        const cfg = loadConfig();
        cfg.team = { roleRouting: { critic: { provider: 'codex' } } };
        const snap = JSON.parse(JSON.stringify(buildResolvedRoutingSnapshot(cfg)));
        expect(snap.planner.primary).toMatchObject({ provider: 'copilot', model: 'opus' });
        expect(snap.executor.primary.model).toBe('sonnet');
        expect(snap.explore.primary.model).toBe('haiku');
        expect(snap.critic.fallback).toMatchObject({ provider: 'copilot', model: 'opus' });
    });
    it('passes an explicit model unchanged, even one equal to a built-in default', () => {
        const only = new Set(['claude-sonnet-5.6']);
        expect(paneModel(routed('planner', {}, 'claude-opus-5-6').model, only)).toBe('claude-opus-5.6');
        expect(routed('planner', { routing: { tierModels: { HIGH: 'claude-opus-5-6' } } }).model).toBe('claude-opus-5-6');
        vi.stubEnv('OMC_MODEL_HIGH', 'claude-opus-5-6');
        expect(routed('planner').model).toBe('claude-opus-5-6');
        expect(routed('planner', loadConfig()).model).toBe('claude-opus-5-6');
    });
    it('a tier name resolves like the role default', () => {
        expect(routed('executor', {}, 'HIGH').model).toBe('opus');
    });
    it('Claude workers keep the built-in Claude ids', () => {
        const claude = (role) => resolveRoleAssignment(role, { ...loadConfig(), team: { roleRouting: { [role]: { provider: 'claude' } } } }).model;
        expect([claude('planner'), claude('executor'), claude('explore')]).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-4-5']);
    });
});
//# sourceMappingURL=copilot-model-resolution.test.js.map