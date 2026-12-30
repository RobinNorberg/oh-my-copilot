/**
 * budget-guard.mjs joins the stdin session id into
 * a `state/sessions/<id>/` path. Only an id on the validateSessionId()
 * allowlist may reach that path; anything else behaves as with no session id
 * (legacy state only).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const NODE = process.execPath;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  // A git root anchors the state root at <dir>/.omg (a non-git dir resolves to ~/.omg).
  execFileSync('git', ['init', '-q'], { cwd: dir });
  tempDirs.push(dir);
  return dir;
}

function hookEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', ...extra };
  delete env.CLAUDE_PLUGIN_ROOT;
  delete env.OMC_STATE_DIR;
  return env;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('budget-guard.mjs session id allowlist', () => {
  const SCRIPT = join(process.cwd(), 'scripts', 'budget-guard.mjs');

  function runGuard(projectDir: string, sessionId: string) {
    const transcript = join(projectDir, 'transcript.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 500, output_tokens: 500 } } })}\n`);
    return spawnSync(NODE, [SCRIPT], {
      cwd: projectDir,
      encoding: 'utf-8',
      input: JSON.stringify({ hook_event_name: 'Stop', cwd: projectDir, session_id: sessionId, transcript_path: transcript }),
      env: hookEnv({ OMC_BUDGET_ENFORCE: 'active', OMC_RUN_BUDGET_TOKENS: '100' }),
      timeout: 15000,
    });
  }

  it('reads session-scoped mode state for an allowlisted id (control)', () => {
    const projectDir = makeTempDir('budget-guard-sid-');
    const sessionDir = join(projectDir, '.omg', 'state', 'sessions', 'sess-ok');
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, 'ralph-state.json'), JSON.stringify({ active: true }));

    const result = runGuard(projectDir, 'sess-ok');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Run budget exhausted');
  });

  it('never reads mode state through a traversal session id', () => {
    const projectDir = makeTempDir('budget-guard-sid-');
    // state/sessions/../../../escaped resolves to <project>/escaped
    const escaped = join(projectDir, 'escaped');
    mkdirSync(escaped, { recursive: true });
    writeFileSync(join(escaped, 'ralph-state.json'), JSON.stringify({ active: true }));
    mkdirSync(join(projectDir, '.omg', 'state'), { recursive: true });

    const result = runGuard(projectDir, '../../../escaped');
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain('Run budget exhausted');
  });
});
