#!/usr/bin/env node
// No hook runs this script: Claude Code discards a PreCompact systemMessage, and
// session-start.mjs adds the project memory summary again on every source, "compact" included
// (upstream #5528). It stays, as upstream keeps it, for direct callers.

/**
 * PreCompact Hook: Project Memory Preservation
 * Ensures user directives and project context survive compaction
 */

import { processPreCompact } from '../dist/hooks/project-memory/pre-compact.js';
import { readStdin } from './lib/stdin.mjs';

/**
 * Main hook execution
 */
async function main() {
  try {
    const input = await readStdin();
    const data = JSON.parse(input);

    // Process PreCompact
    const result = await processPreCompact(data);

    // Return result
    console.log(JSON.stringify(result));
  } catch (error) {
    // Always continue on error
    console.log(JSON.stringify({
      continue: true,
      suppressOutput: true,
    }));
  }
}

main();
