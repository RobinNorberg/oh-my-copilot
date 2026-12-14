import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { provisionStandaloneStateLockBridge } from '../installer/index.js';
import { afterEach, describe, expect, it } from 'vitest';
const SCRIPT_PATH = join(process.cwd(), 'scripts', 'skill-injector.mjs');
const PACKAGE_ROOT = process.cwd();
const NODE = process.execPath;
const tempDirs = [];
function makeTempDir(prefix) {
    const directory = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(directory);
    return directory;
}
function runSkillInjector(env = {}, payload = {}) {
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : makeTempDir('skill-injector-guard-');
    const raw = execFileSync(NODE, [SCRIPT_PATH], {
        cwd,
        encoding: 'utf-8',
        input: JSON.stringify({
            hook_event_name: 'UserPromptSubmit',
            cwd,
            session_id: 'skill-injector-guard',
            prompt: 'ordinary prompt',
            ...payload,
        }),
        env: {
            ...process.env,
            NODE_ENV: 'test',
            DISABLE_OMC: '',
            OMC_SKIP_HOOKS: '',
            ...env,
        },
        timeout: 15000,
    });
    return JSON.parse(raw.trim());
}
// Makes the bridge bundle fail to load, so skill-injector.mjs runs its own fallback path. The bundle is never
// loaded, so a stale dist/hooks/skill-bridge.cjs cannot change the result.
function fallbackOnlyEnv() {
    const directory = makeTempDir('skill-injector-fallback-only-');
    const preload = join(directory, 'fallback-only.cjs');
    writeFileSync(preload, `
const Module = require('module');
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request.includes('skill-bridge.cjs')) throw new Error('bridge bundle disabled for this test');
  return originalLoad.apply(this, arguments);
};
`);
    return { NODE_OPTIONS: `--require=${preload}` };
}
afterEach(() => {
    for (const directory of tempDirs.splice(0))
        rmSync(directory, { recursive: true, force: true });
});
describe('skill-injector.mjs early disable guard', () => {
    it.each([
        ['DISABLE_OMC=1', { DISABLE_OMC: '1' }],
        ['DISABLE_OMC=true', { DISABLE_OMC: 'true' }],
        ['a trimmed skill-injector skip token', { OMC_SKIP_HOOKS: ' keyword-detector , skill-injector ' }],
    ])('does not load the bridge for %s', (_label, guardEnv) => {
        const projectDir = makeTempDir('skill-injector-guard-project-');
        const poisonDir = makeTempDir('skill-injector-poison-');
        const sentinel = join(poisonDir, 'bridge-loaded');
        const poisonPath = join(poisonDir, 'poison-bridge.cjs');
        writeFileSync(poisonPath, `
const Module = require('module');
const fs = require('fs');
const originalLoad = Module._load;
const originalReaddirSync = fs.readdirSync;
const originalMkdirSync = fs.mkdirSync;
const originalOpenSync = fs.openSync;
const projectDir = ${JSON.stringify(projectDir)}.replaceAll('\\\\', '/');
function normalizedPath(value) { return typeof value === 'string' ? value.replaceAll('\\\\', '/') : ''; }
function isSkillDiscoveryPath(value) {
  const path = normalizedPath(value);
  return path === projectDir + '/.omg/skills' || path.includes('/.omg/skills/') || path.endsWith('/skills/omc-learned');
}
function isSkillStatePath(value) {
  const path = normalizedPath(value);
  return path.startsWith(projectDir + '/.omg/state/') && /skill-sessions-fallback(?:-state)?\\.json(?:\\.lock)?$/.test(path);
}
function mark(name) { require('fs').writeFileSync(${JSON.stringify(sentinel)} + '-' + name, 'called'); }
fs.readdirSync = function(...args) { if (isSkillDiscoveryPath(args[0])) mark('discovery'); return originalReaddirSync.apply(this, args); };
fs.mkdirSync = function(...args) { if (isSkillStatePath(args[0])) mark('state'); return originalMkdirSync.apply(this, args); };
fs.openSync = function(...args) { if (isSkillStatePath(args[0])) mark('state'); return originalOpenSync.apply(this, args); };
Module._load = function(request, parent, isMain) {
  if (request.includes('skill-bridge.cjs')) mark('bridge');
  return originalLoad.apply(this, arguments);
};
`);
        const output = runSkillInjector({
            ...guardEnv,
            NODE_OPTIONS: `--require=${poisonPath}`,
        });
        expect(output).toEqual({ continue: true });
        expect(existsSync(`${sentinel}-bridge`)).toBe(false);
        expect(existsSync(`${sentinel}-discovery`)).toBe(false);
        expect(existsSync(`${sentinel}-state`)).toBe(false);
    });
    it('does not treat unrelated skip tokens or non-exact global values as disabled', () => {
        const output = runSkillInjector({
            DISABLE_OMC: 'TRUE',
            OMC_SKIP_HOOKS: 'keyword-detector',
        });
        expect(output.continue).toBe(true);
        expect(output.suppressOutput).toBe(true);
    });
});
describe('skill-injector.mjs learned skill injection', () => {
    function writeLearnedSkill(projectDir, withBom = false) {
        mkdirSync(join(projectDir, '.omg', 'skills'), { recursive: true });
        writeFileSync(join(projectDir, '.omg', 'skills', 'release-notes.md'), `${withBom ? '\uFEFF' : ''}---
name: Release Notes
triggers:
  - release notes
---
Write concise release notes.`);
    }
    it('injects a matching learned skill when invoked directly', () => {
        const projectDir = makeTempDir('skill-injector-learned-');
        writeLearnedSkill(projectDir);
        const output = runSkillInjector({}, {
            cwd: projectDir,
            session_id: 'direct-learned-skill',
            prompt: 'Please prepare release notes.',
        });
        expect(output.hookSpecificOutput?.additionalContext).toContain('### Release Notes (project)');
    });
    // On the previous code only the __proto__ case fails here; the constructor, toString and hasOwnProperty cases pass there and guard against a regression.
    it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])('keeps the injected skills of session %s as plain keys: the second run of the session does not inject them again (fallback path)', (sessionId) => {
        const projectDir = makeTempDir('skill-injector-plain-');
        writeLearnedSkill(projectDir);
        const payload = { cwd: projectDir, session_id: sessionId, prompt: 'Please prepare release notes.' };
        const env = fallbackOnlyEnv();
        const first = runSkillInjector(env, payload);
        expect(first.hookSpecificOutput?.additionalContext).toContain('### Release Notes (project)');
        // fork: an id outside the allowlist (here __proto__) never reaches a path; it takes the legacy no-session file.
        const allowlisted = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,255}$/.test(sessionId);
        expect(existsSync(allowlisted
            ? join(projectDir, '.omg', 'state', 'sessions', sessionId, 'skill-sessions-fallback-state.json')
            : join(projectDir, '.omg', 'state', 'skill-sessions-fallback.json'))).toBe(true);
        expect(existsSync(join(projectDir, '.omg', 'state', 'skill-sessions.json'))).toBe(false);
        const second = runSkillInjector(env, payload);
        expect(second.hookSpecificOutput?.additionalContext).toBeUndefined();
    });
    function runStandaloneFallback(projectDir, sessionId) {
        const pluginRoot = makeTempDir('skill-injector-worker-plugin-');
        const scriptsDir = join(pluginRoot, 'scripts');
        const libDir = join(scriptsDir, 'lib');
        mkdirSync(libDir, { recursive: true });
        mkdirSync(join(pluginRoot, 'hooks'), { recursive: true });
        provisionStandaloneStateLockBridge(PACKAGE_ROOT, join(libDir, 'state-lock.mjs'));
        for (const file of ['config-dir.mjs', 'stdin.mjs', 'atomic-write.mjs', 'utf8-bom.mjs', 'context-text-loader.mjs', 'windows-search.mjs', 'windows-search.cjs']) {
            writeFileSync(join(libDir, file), readFileSync(join(process.cwd(), 'scripts', 'lib', file)));
        }
        writeFileSync(join(scriptsDir, 'run.cjs'), readFileSync(join(process.cwd(), 'scripts', 'run.cjs')));
        writeFileSync(join(scriptsDir, 'skill-injector.mjs'), readFileSync(SCRIPT_PATH));
        writeFileSync(join(pluginRoot, 'hooks', 'hooks.json'), JSON.stringify({
            hooks: {
                UserPromptSubmit: [{ matcher: '', hooks: [{
                                type: 'command',
                                command: 'node "$CLAUDE_PLUGIN_ROOT"/scripts/run.cjs "$CLAUDE_PLUGIN_ROOT"/scripts/skill-injector.mjs',
                                timeout: 15,
                            }] }],
            },
        }));
        return spawnSync(NODE, [join(scriptsDir, 'run.cjs'), join(scriptsDir, 'skill-injector.mjs')], {
            cwd: projectDir,
            encoding: 'utf-8',
            input: JSON.stringify({
                hook_event_name: 'UserPromptSubmit',
                cwd: projectDir,
                session_id: sessionId,
                prompt: 'Please prepare release notes.',
            }),
            env: { ...process.env, CLAUDE_PLUGIN_ROOT: pluginRoot, DISABLE_OMC: '', OMC_SKIP_HOOKS: '', OMC_SESSION_ID: '', OMC_STATE_DIR: '' },
            timeout: 15000,
        });
    }
    it('injects a BOM-prefixed learned skill through the standalone fallback Worker path', () => {
        const projectDir = makeTempDir('skill-injector-worker-project-');
        writeLearnedSkill(projectDir, true);
        const result = runStandaloneFallback(projectDir, 'worker-learned-skill');
        expect(result.status).toBe(0);
        expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain('### Release Notes (project)');
        expect(existsSync(join(projectDir, '.omg', 'state', 'sessions', 'worker-learned-skill', 'skill-sessions-fallback-state.json'))).toBe(true);
    });
    it('keeps a traversal session id out of the fallback state path (legacy file instead)', () => {
        const projectDir = makeTempDir('skill-injector-traversal-project-');
        writeLearnedSkill(projectDir);
        const result = runStandaloneFallback(projectDir, '../../../escaped');
        expect(result.status).toBe(0);
        expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain('### Release Notes (project)');
        expect(existsSync(join(projectDir, 'escaped'))).toBe(false);
        expect(existsSync(join(projectDir, '.omg', 'state', 'skill-sessions-fallback.json'))).toBe(true);
    });
});
//# sourceMappingURL=skill-injector-script.test.js.map