#!/usr/bin/env node
/**
 * Build script for standalone MCP server bundle
 * Bundles the MCP server into a standalone JS file for plugin distribution
 */

import * as esbuild from 'esbuild';
import { mkdir } from 'fs/promises';

// Output to bridge/ directory (not gitignored) for plugin distribution
const outfile = 'bridge/mcp-server.cjs';

// Ensure output directory exists
await mkdir('bridge', { recursive: true });

// Preamble: resolve global npm modules so externalized native packages
// (like @ast-grep/napi) can be found when running from plugin cache
const banner = `
const importMetaUrl = require("url").pathToFileURL(__filename);

// Resolve global npm modules for native package imports
try {
  var _cp = require('child_process');
  var _Module = require('module');
  var _globalRoot = _cp.execSync('npm root -g', { encoding: 'utf8', timeout: 5000, windowsHide: true }).trim();
  if (_globalRoot) {
    var _sep = process.platform === 'win32' ? ';' : ':';
    process.env.NODE_PATH = _globalRoot + (process.env.NODE_PATH ? _sep + process.env.NODE_PATH : '');
    _Module._initPaths();
  }
} catch (_e) { /* npm not available - native modules will gracefully degrade */ }
`;

const watchMode = process.argv.includes('--watch');

const buildConfig = {
  entryPoints: ['src/mcp/standalone-server.ts'],
  bundle: true,
  preserveSymlinks: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
  banner: { js: banner },
  define: {
    'import.meta.url': 'importMetaUrl',
  },
  // Prefer ESM entry points so UMD packages (e.g. jsonc-parser) get properly bundled
  mainFields: ['module', 'main'],
  // zod 4: `zod` and `zod/v4` are the same module graph. Our code imports `zod`
  // from dynamically imported modules that esbuild wraps in lazy `__esm` init
  // functions inside this single CJS file, while the MCP SDK imports `zod/v4`
  // eagerly. Because zod's package.json has `"sideEffects": false`, esbuild drops
  // the init call through its re-export files, so the SDK ran before zod
  // initialised ("Class2 is not a constructor"). Resolving both specifiers to one
  // entry keeps a single init path. `ignoreAnnotations: true` also works but is
  // broader (disables all sideEffects pruning).
  alias: { 'zod/v4': 'zod' },
  // Externalize Node.js built-ins and native modules
  external: [
    'fs', 'path', 'os', 'util', 'stream', 'events',
    'buffer', 'crypto', 'http', 'https', 'url',
    'child_process', 'assert', 'module', 'net', 'tls',
    'dns', 'readline', 'tty', 'worker_threads',
    // Native modules that can't be bundled
    '@ast-grep/napi',
    'node:sqlite', // built-in, loaded lazily (src/lib/node-sqlite.ts)
  ],
};

if (watchMode) {
  const ctx = await esbuild.context(buildConfig);
  await ctx.watch();
  console.error(`Watching ${outfile}...`);
} else {
  await esbuild.build(buildConfig);
  console.error(`Built ${outfile}`);
}
