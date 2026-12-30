#!/usr/bin/env node
import * as esbuild from 'esbuild';
import { mkdir } from 'fs/promises';
import console from 'node:console';
import process from 'node:process';

const watchMode = process.argv.includes('--watch');
const outfile = 'bridge/cli.cjs';
await mkdir('bridge', { recursive: true });

const sharedExternal = [
  'fs', 'fs/promises', 'path', 'os', 'util', 'stream', 'events',
  'buffer', 'crypto', 'http', 'https', 'url',
  'child_process', 'assert', 'module', 'net', 'tls',
  'dns', 'readline', 'tty', 'worker_threads',
  '@ast-grep/napi', 'node:sqlite',
  // Optional, undeclared package lazy-loaded by graph agent nodes; never bundle it
  '@anthropic-ai/claude-agent-sdk',
  // Avoid bundling the Agent SDK and its vulnerable fast-uri in the CLI bundle.
  '@anthropic-ai/claude-agent-sdk',
];

const cliConfig = {
  entryPoints: ['src/cli/index.ts'],
  bundle: true,
  preserveSymlinks: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
  // Keep the session factory in the published ESM library. Bundling it here
  // would turn its static SDK import into require(esm) on older Node versions.
  plugins: [{
    name: 'external-session-entry',
    setup(build) {
      build.onResolve({ filter: /^\.\.\/index\.js$/ }, ({ importer, kind }) => {
        if (kind === 'dynamic-import' && /[/\\]src[/\\]cli[/\\]index\.ts$/.test(importer)) {
          return { path: '../dist/index.js', external: true };
        }
      });
    },
  }],
  // Inject import.meta.url polyfill for CJS format
  banner: {
    js: 'const importMetaUrl = require("url").pathToFileURL(__filename);',
  },
  define: {
    'import.meta.url': 'importMetaUrl',
  },
  // Prefer ESM entry points: jsonc-parser's UMD entry hides its requires from
  // esbuild. It must be bundled, a plugin install has no node_modules.
  mainFields: ['module', 'main'],
  alias: { 'zod/v4': 'zod' },
  external: sharedExternal,
};

if (watchMode) {
  const cliCtx = await esbuild.context(cliConfig);
  await cliCtx.watch();
  console.error(`Watching ${outfile}...`);
} else {
  await esbuild.build(cliConfig);
  console.error(`Built ${outfile}`);
}
