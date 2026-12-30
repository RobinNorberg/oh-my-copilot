import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(__dirname, '..', '..');
const runCjs = require('../../scripts/run.cjs');

// Every command of hooks/hooks.json as Claude Code launches it: run.cjs, the hook
// script, and its extra arguments (for example `start` for the subagent tracker).
const hooksJson = JSON.parse(readFileSync(join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf-8')) as {
  hooks: Record<string, Array<{ hooks: Array<{ args: string[] }> }>>;
};
const hookCommands: string[][] = Object.values(hooksJson.hooks).flatMap(groups =>
  groups.flatMap(group => group.hooks.map(hook => hook.args.map(arg => arg.replace('${CLAUDE_PLUGIN_ROOT}', REPO_ROOT)))),
);

// EXEMPT_HOOKS always run under DISABLE_OMC=1: git-guardrails has its own switch, and a budget limit stays in force (fork).
// Hooks that still run under DISABLE_OMC=1 while OMC_JEV_POOL=1, to release pool reservations.
const EXEMPT_HOOKS = new Set(['git-guardrails.mjs', 'budget-guard.mjs', 'premium-budget.mjs']);
const POOL_RELEASE_HOOKS = new Set(['subagent-tracker.mjs', 'post-tool-use-failure.mjs']);

// Same budget as run-cjs-worker-skip-guard.test.ts: a skipped hook must return quickly.
const SKIP_BUDGET_MS = 2000;

function runHookCommand(args: string[], env: Record<string, string>) {
  // No stdin payload: run.cjs stops a disabled hook before it reads stdin.
  return spawnSync(process.execPath, args, {
    encoding: 'utf-8',
    env: { ...process.env, OMC_SKIP_HOOKS: '', OMC_JEV_POOL: '', CLAUDE_PLUGIN_ROOT: REPO_ROOT, ...env },
    timeout: 30_000,
  });
}

describe('run.cjs DISABLE_OMC (plugin hooks)', () => {
  it('finds the plugin hook commands to check', () => {
    expect(hookCommands.length).toBeGreaterThan(0);
  });

  it('starts no plugin hook under DISABLE_OMC=1 except git-guardrails and the budget hooks', () => {
    for (const args of hookCommands) {
      const script = basename(args[1]);
      if (EXEMPT_HOOKS.has(script)) {
        expect(runCjs.disableOmcPreCheck(args[1], { DISABLE_OMC: '1' }), script).toBeNull();
        continue;
      }
      const started = Date.now();
      const result = runHookCommand(args, { DISABLE_OMC: '1' });
      expect(Date.now() - started, script).toBeLessThan(SKIP_BUDGET_MS);
      expect(result.status, script).toBe(0);
      expect(result.stdout, script).toBe('');
      expect(result.stderr, script).toBe('');
    }
  });

  it('still blocks a Stop over the token budget under DISABLE_OMC=1', () => {
    const root = mkdtempSync(join(tmpdir(), 'omc-disable-budget-'));
    try {
      const transcript = join(root, 'transcript.jsonl');
      writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage: { input_tokens: 5000, output_tokens: 5000 } } }) + '\n');
      const stateDir = join(root, '.omg', 'state', 'sessions', 'budget-session');
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(join(stateDir, 'ralph-state.json'), JSON.stringify({ active: true, session_id: 'budget-session' }));
      spawnSync('git', ['init', '-q'], { cwd: root });
      const args = hookCommands.find(command => basename(command[1]) === 'budget-guard.mjs')!;
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        encoding: 'utf-8',
        input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'budget-session', cwd: root, transcript_path: transcript }),
        env: {
          ...process.env, OMC_SKIP_HOOKS: '', OMC_STATE_DIR: '', OMC_TEAM_WORKER: '', CLAUDE_PLUGIN_ROOT: REPO_ROOT,
          DISABLE_OMC: '1', OMC_BUDGET_ENFORCE: 'active', OMC_RUN_BUDGET_TOKENS: '1000',
        },
        timeout: 30_000,
      });
      expect(result.status, result.stderr).toBe(2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('still runs the agent pool release hooks under DISABLE_OMC=1 when OMC_JEV_POOL=1', () => {
    const poolHooks = hookCommands.filter(args => POOL_RELEASE_HOOKS.has(basename(args[1])));
    expect(poolHooks.length).toBeGreaterThan(0);
    for (const args of poolHooks) {
      const script = basename(args[1]);
      const env = { DISABLE_OMC: '1', OMC_JEV_POOL: '1' };
      expect(runCjs.disableOmcPreCheck(args[1], env), script).toBeNull();
      // The hook answers with its own skip output, which shows that it ran.
      const result = runHookCommand(args, env);
      expect(result.status, script).toBe(0);
      expect(JSON.parse(result.stdout).continue, script).toBe(true);
    }
  });

  it('reads DISABLE_OMC only as 1 or true', () => {
    const hook = join(REPO_ROOT, 'scripts', 'project-memory-session.mjs');
    expect(runCjs.disableOmcPreCheck(hook, { DISABLE_OMC: '1' })).toBe(0);
    expect(runCjs.disableOmcPreCheck(hook, { DISABLE_OMC: 'true' })).toBe(0);
    expect(runCjs.disableOmcPreCheck(hook, { DISABLE_OMC: 'TRUE' })).toBeNull();
    expect(runCjs.disableOmcPreCheck(hook, {})).toBeNull();
  });
});
