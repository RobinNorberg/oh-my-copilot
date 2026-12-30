import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Claude Code puts the plugin's bin/ on the Bash PATH, and a plugin install has
// no node_modules, so bin/omg may only need what the plugin itself ships.
const REPO_ROOT = process.cwd();
const MISSING_MODULE = /Cannot find (module|package)|MODULE_NOT_FOUND/;

describe('bin/omg in a plugin install without node_modules', () => {
  let root: string;
  let project: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'omg-plugin-only-'));
    project = join(root, 'project');
    mkdirSync(join(root, 'plugin', 'bridge'), { recursive: true });
    mkdirSync(project);
    for (const path of ['package.json', 'bin', 'agents', 'skills', 'bridge/cli.cjs', 'dist/index.js']) {
      cpSync(join(REPO_ROOT, path), join(root, 'plugin', path), { recursive: true });
    }
    spawnSync('git', ['init', '--quiet'], { cwd: project });
  });

  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

  function omg(...args: string[]) {
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: root, USERPROFILE: root, COPILOT_HOME: join(root, '.copilot') };
    delete env.NODE_PATH;
    delete env.OMC_CLI_SKIP_PARSE;
    delete env.OMC_STATE_DIR;
    const result = spawnSync(process.execPath, [join(root, 'plugin', 'bin', 'omg'), ...args], { cwd: project, env, encoding: 'utf-8', timeout: 60_000 });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  it('prints its version and help', () => {
    const { version } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8')) as { version: string };
    expect(omg('--version')).toEqual({ status: 0, output: `${version}\n` });
    const help = omg('--help');
    expect(help.status).toBe(0);
    expect(help.output).toContain('Usage: omg');
  }, 120_000);

  it('runs ralph verify', () => {
    const { output } = omg('ralph', 'verify');
    expect(output).toContain('no feedback commands');
    expect(output).not.toMatch(MISSING_MODULE);
  }, 120_000);

  it('says that info needs the npm install', () => {
    const { status, output } = omg('info');
    expect(status).toBe(1);
    expect(output).toContain('npm install -g oh-my-copilot');
    expect(output).not.toMatch(MISSING_MODULE);
  }, 120_000);

  it('bundles every package except the ones it loads on demand', () => {
    const cli = readFileSync(join(REPO_ROOT, 'bridge', 'cli.cjs'), 'utf-8');
    const loaded = [...cli.matchAll(/(?:\brequire\d*|\bimport)\(\s*["']([^"'\n]+)["']\s*\)/g)].map((match) => match[1]);
    const external = [...new Set(loaded)].filter((name) => !name.startsWith('node:') && !builtinModules.includes(name));
    expect(external.sort()).toEqual(['../dist/index.js', '@ast-grep/napi']);
  });
});
