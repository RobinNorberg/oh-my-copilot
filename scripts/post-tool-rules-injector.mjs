#!/usr/bin/env node

/**
 * PostToolUse Hook: Rules and directory context (issue #2577 bug 2, issue #4006 finding 1)
 *
 * The one PostToolUse handler for Read, Write, Edit and MultiEdit. It injects two kinds of context:
 * - rule files (.copilot/rules, .github/instructions, .cursor/rules, ~/.copilot/rules) that apply to the accessed file;
 * - the nearest README.md / AGENTS.md files between the accessed file and the working directory root
 *   (post-tool-directory-context-injector.mjs, loaded as a module).
 *
 * Uses content-hash + realpath dedup (via rules-injector storage) so the same
 * rule is never injected more than once per session regardless of how many
 * files are accessed.
 *
 * Worktree safety (bug 3): project root is derived from the ACCESSED FILE's
 * path via findProjectRoot, not from data.cwd. A .git FILE at the worktree
 * root stops the upward walk, preventing parent-repo rules from leaking in.
 *
 * Both parts together fit CONTEXT_LIMIT_CHARS. Whole entries are packed into the budget; an entry that does not fit is left
 * out and not marked as injected, and a notice names its path.
 */

import { isAbsolute, join, dirname } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { readStdin } from './lib/stdin.mjs';
// fork: Copilot apply_patch sends patch text, not a path object; extract its paths.
import { toolInputPaths } from './lib/tool-input-paths.mjs';
import { loadContextText } from './lib/context-text-loader.mjs';
import { directoryContextFor } from './post-tool-directory-context-injector.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function getRuntimeBaseDir() {
  return process.env.CLAUDE_PLUGIN_ROOT || join(__dirname, '..');
}

// Dynamic import — graceful no-op when dist/ is not built (first run / dev)
let createRulesInjectorHook = null;
try {
  const runtimeBase = getRuntimeBaseDir();
  const mod = await import(
    pathToFileURL(join(runtimeBase, 'dist', 'hooks', 'rules-injector', 'index.js')).href
  );
  createRulesInjectorHook = mod.createRulesInjectorHook;
} catch {
  // dist not available — skip rules injection silently
}

// Claude Code caps one hook's additionalContext at 10000 characters (over the cap it replaces the text with a file path).
// Measure each candidate with identifier escaping and the decode note before marking it injected.
const CONTEXT_LIMIT_CHARS = 9000;
const PART_SEPARATOR = '\n\n';

// Opt-in text cleaning (OMC_CONTEXT_TEXT_SANITIZE=1 or true): the rules file text read from disk is cleaned before it is
// injected. The header of each rule names its file and says which glob made it apply, so the paths of the rule files and
// the matching globs are identifiers: they are written exactly, and the text around them is cleaned (see
// cleanTextBlockKeeping). The module is loaded only when the switch is on; with the switch off the text is injected unchanged.
// Stage the cache update until the combined handler has finished directory I/O.
async function rulesContextFor({ toolName, filePath, sessionId, cwd }, maxChars) {
  if (!createRulesInjectorHook) return null;

  // createRulesInjectorHook uses cwd only for relative-path resolution.
  // Internally, processToolExecution calls findProjectRoot(filePath) to
  // determine the project boundary — so worktree isolation is maintained
  // even when cwd points to a parent repository.
  const hook = createRulesInjectorHook(cwd);
  const sanitize = await loadContextText();
  function ruleNames() {
    if (typeof hook.getRulesForFile !== 'function') return [];
    try {
      return hook.getRulesForFile(filePath).flatMap((rule) => [
        rule.relativePath,
        ...(rule.realPath ? [rule.realPath] : []),
        ...(String(rule.matchReason).startsWith('glob: ') ? [String(rule.matchReason).slice('glob: '.length)] : []),
      ]);
    } catch {
      // The names are not known: the text is cleaned as a whole.
      return [];
    }
  }
  // Packing measures even an empty cache hit. Only discover identifiers for nonempty output.
  // Only identifiers that change when escaped affect rendering. Filter once,
  // rather than searching every candidate prefix for every discovered path.
  let escapedNames;
  const identifiers = () => escapedNames ??= [...new Set(ruleNames())]
    .filter(name => sanitize.escapeIdentifier(name) !== name);
  const render = text => {
    if (!sanitize || !text) return text;
    return sanitize.cleanTextBlockKeeping(text, identifiers());
  };
  const measure = text => {
    if (!sanitize || !text) return text.length;
    // Plain ASCII cleaning preserves length except for structure markers.
    if (!identifiers().length && !/[<\u0080-\uFFFF]/.test(text)) return text.length;
    return render(text).length;
  };
  let commit;
  const rulesText = hook.processToolExecution(toolName, filePath, sessionId, maxChars,
    measure, save => { commit = save; });
  return rulesText ? { text: render(rulesText), commit } : null;
}

async function main() {
  // Skip guard: honor the documented kill switches (see issues #838, #3253).
  // Both parts inject context on PostToolUse alongside post-tool-verifier.mjs, so they
  // accept the same `post-tool-use` event token.
  const _skipHooks = (process.env.OMC_SKIP_HOOKS || '').split(',').map((s) => s.trim());
  if (
    process.env.DISABLE_OMC === '1' ||
    process.env.DISABLE_OMC === 'true' ||
    _skipHooks.includes('post-tool-use')
  ) {
    console.log(JSON.stringify({ continue: true }));
    return;
  }

  try {
    const input = await readStdin();
    if (!input.trim()) {
      console.log(JSON.stringify({ continue: true }));
      return;
    }

    let data = {};
    try { data = JSON.parse(input); } catch { /* ignore parse errors */ }

    const toolName  = data.tool_name  || data.toolName  || '';
    const toolInput = data.tool_input || data.toolInput  || {};
    const sessionId = data.session_id || data.sessionId  || 'unknown';
    const cwd       = data.cwd        || process.cwd();

    // fork: Copilot apply_patch sends patch text; extract every patched path (capped).
    // One path for Read/Write/Edit/MultiEdit; every patched file for Copilot's apply_patch.
    const rawPaths = toolInputPaths(toolInput);
    if (rawPaths.length === 0) {
      console.log(JSON.stringify({ continue: true }));
      return;
    }

    // Resolve relative paths against the shell CWD
    const argsList = rawPaths.map((rawPath) => ({
      toolName, filePath: isAbsolute(rawPath) ? rawPath : join(cwd, rawPath), sessionId, cwd,
    }));
    const texts = [];
    const budget = () => CONTEXT_LIMIT_CHARS - texts.reduce((sum, text) => sum + text.length + PART_SEPARATOR.length, 0);

    // Each part fails on its own: an error in one leaves the other part in place. Rules come first; the directory
    // context gets the budget that the rules left.
    // fork: every patched path of an apply_patch shares the budget. The rules of an earlier path are committed before the
    // next path is looked up, so one rule is never injected twice; the last commit waits for the output, like upstream's.
    let commitRules = null;
    for (const args of argsList) {
      try { commitRules?.(); } catch { /* Cache writes are best effort. */ }
      commitRules = null;
      const rules = await rulesContextFor(args, budget()).catch(() => null);
      if (!rules?.text) continue;
      texts.push(rules.text);
      commitRules = rules.commit;
    }
    for (const args of argsList) {
      const directoryText = await directoryContextFor(args, budget()).catch(() => null);
      if (directoryText) texts.push(directoryText);
    }

    if (texts.length > 0) {
      console.log(JSON.stringify({
        continue: true,
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: texts.join(PART_SEPARATOR),
        },
      }));
      try { commitRules?.(); } catch { /* Cache writes are best effort. */ }
    } else {
      console.log(JSON.stringify({ continue: true }));
    }
  } catch {
    // Always continue on error — context injection is additive only
    console.log(JSON.stringify({ continue: true }));
  }
}

main();
