/**
 * CLI boot regression tests
 *
 * Ensures the CLI can load and parse without crashing.
 * Regression guard for duplicate command registration (e.g. 'team' registered twice).
 */

import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { removeTempDir } from '../../__tests__/helpers/platform.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_ENTRY = join(__dirname, '../../../bridge/cli.cjs');
const CLI_SOURCE = join(__dirname, '../index.ts');

// ---------------------------------------------------------------------------
// Static: no duplicate sibling command names in src/cli/index.ts
// ---------------------------------------------------------------------------
describe('CLI command registration — no duplicates', () => {
  it('has no duplicate sibling .command() registrations in src/cli/index.ts', () => {
    const source = readFileSync(CLI_SOURCE, 'utf-8');
    // Track the receiver so different parents may both have a `list` command.
    const commandPattern = /\b(program|[A-Za-z_$][\w$]*Cmd)\s*\.command\(\s*['"]([^'"[\s]+)/g;
    const names: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = commandPattern.exec(source)) !== null) {
      names.push(`${match[1]}.${match[2]}`);
    }

    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const name of names) {
      if (seen.has(name)) {
        duplicates.push(name);
      }
      seen.add(name);
    }

    expect(duplicates, `Duplicate sibling command registrations found: ${duplicates.join(', ')}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Runtime: CLI boots without crashing
// ---------------------------------------------------------------------------
describe('CLI runtime boot', () => {
  it('omg --help exits cleanly (no duplicate command error)', () => {
    const result = execFileSync('node', [CLI_ENTRY, '--help'], {
      timeout: 10_000,
      encoding: 'utf-8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });

    // Pin the program name commander prints, not a bare substring: this is the
    // line that regressed to `Usage: omc` when the binary was renamed.
    expect(result).toContain('Usage: omg');
  });

  it('omg --version exits cleanly', () => {
    const result = execFileSync('node', [CLI_ENTRY, '--version'], {
      timeout: 10_000,
      encoding: 'utf-8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });

    // Should output a semver-like version string
    expect(result.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('CLI command visibility', () => {
  it('omg --help omits hidden internal and unreferenced commands', async () => {
    vi.stubEnv('OMC_CLI_SKIP_PARSE', '1');
    vi.resetModules();
    const { buildProgram } = await import('../index.js');
    const help = buildProgram().helpInformation();
    vi.unstubAllEnvs();

    expect(help).toMatch(/^ {2}setup\s/m);
    expect(help).toMatch(/^ {2}interop\s/m);
    for (const name of ['info', 'test-prompt', 'update-reconcile', 'alias-retirement']) {
      expect(help).not.toMatch(new RegExp(`^  ${name}(\\s|$)`, 'm'));
    }
  });
});

describe('CLI launch flags', () => {
  it('omg --madmax does not throw duplicate command error', () => {
    // --madmax maps to --dangerously-skip-permissions for claude launch.
    // In test env, claude binary isn't available so it may fail for other reasons,
    // but it must NOT fail with "cannot add command 'X' as already have command 'X'".
    try {
      execFileSync('node', [CLI_ENTRY, '--madmax'], {
        timeout: 10_000,
        encoding: 'utf-8',
        env: { ...process.env, NODE_NO_WARNINGS: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err: unknown) {
      const error = err as { stderr?: string; stdout?: string; message?: string };
      const output = `${error.stderr ?? ''} ${error.stdout ?? ''} ${error.message ?? ''}`;
      // Must not contain the duplicate command registration error
      expect(output).not.toContain('cannot add command');
      expect(output).not.toContain('as already have command');
    }
  });
});

// ---------------------------------------------------------------------------
// fork: hook mode (`node bridge/cli.cjs --hook=<type>`) is the first argument only
// ---------------------------------------------------------------------------
describe('CLI hook mode routing', () => {
  const env = (): NodeJS.ProcessEnv => {
    const e: NodeJS.ProcessEnv = { ...process.env, NODE_NO_WARNINGS: '1' };
    delete e.OMC_CLI_SKIP_PARSE;
    return e;
  };

  it('--hook=persistent-mode as the first argument reaches the hooks bridge', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'omg-cli-hook-mode-'));
    try {
      const result = execFileSync('node', [CLI_ENTRY, '--hook=persistent-mode'], {
        cwd,
        input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'cli-boot-hook-mode', cwd }),
        timeout: 30_000,
        encoding: 'utf-8',
        env: { ...env(), OMC_STATE_DIR: '' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      expect(JSON.parse(result.trim())).toMatchObject({ continue: true });
    } finally {
      await removeTempDir(cwd);
    }
  });

  it('a later --hook= argument stays with commander', () => {
    const result = execFileSync('node', [CLI_ENTRY, '--version', '--hook=persistent-mode'], {
      input: '{}',
      timeout: 10_000,
      encoding: 'utf-8',
      env: env(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    expect(result.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
