import { cpSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStandaloneHookLibPayload } from '../../installer/index.js';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const SCRIPTS_LIB_DIR = join(REPO_ROOT, 'scripts', 'lib');

/**
 * Copies the shared hook helpers from scripts/lib into `libDir`, the layout the
 * installer creates under a standalone hooks/ directory.
 */
export function copyHookLibDir(libDir: string): void {
  cpSync(SCRIPTS_LIB_DIR, libDir, { recursive: true });
  // fork: installed as the installer writes it, with bare skill slashes.
  writeFileSync(join(libDir, 'workflow-stage-prompts.mjs'), readStandaloneHookLibPayload(REPO_ROOT, 'workflow-stage-prompts.mjs'));
}
