#!/usr/bin/env node
'use strict';

// The lane hook set (see the header): checked before any require, so a skipped
// event costs only the node start.
const LANE_HOOK_EVENTS = new Set(['PreToolUse', 'PermissionRequest']);

function laneSkipsEvent(event, env = process.env) {
  return env.OMC_LANE_HOOKS === 'minimal' && !LANE_HOOK_EVENTS.has(event);
}

const laneSkip = require.main === module && laneSkipsEvent(process.argv[2]);
if (laneSkip && process.stdin && !process.stdin.isTTY) {
  // Read the payload to its end, so the host's write never meets a closed pipe.
  process.stdin.on('error', () => {});
  process.stdin.resume();
}

/**
 * Copilot CLI per-event hook dispatcher (fork-owned, oh-my-copilot).
 *
 * copilot/hooks.json has one entry per (event, matcher) group of
 * hooks/hooks.json, and each entry runs this file:
 *
 *   node --require <root>/scripts/lib/copilot-hook-adapter.cjs \
 *        <root>/scripts/copilot/dispatch.cjs <Event> <script> [args]... [-- <script> [args]...]...
 *   env OMC_HOOK_EVENT=<Event>
 *
 * argv: the event name, then one segment per hook, segments separated by a
 * literal `--`. A segment is the hook script path followed by its extra args
 * (`subagent-tracker.mjs start`). A hook arg can therefore never be `--`;
 * scripts/copilot/build-hooks.mjs rejects one. See encodeDispatchArgv().
 *
 * The payload is read from stdin once. Each hook then runs in order through
 * scripts/run.cjs `runResolvedHook()`, the same routing and manifest timeouts
 * as a direct `run.cjs <script>` call: a Worker for the audited hooks, and the
 * supervised child for entries whose manifest timeout is at most
 * COPILOT_WORKER_MIN_TIMEOUT_MS. The adapter `transform()` is applied to each
 * hook's own stdout and exit code, and the results are merged (mergeHookResults):
 *   - additionalContext and systemMessage: joined with "\n" in hook order
 *     (top level and hookSpecificOutput alike).
 *   - PreToolUse: any `deny` wins, and the first deny reason is kept.
 *   - PermissionRequest: any `behavior:'deny'` wins (top level, and
 *     hookSpecificOutput.decision alike); behavior/message/interrupt/decision
 *     all come from the first denying hook.
 *   - decision:'block' (Stop/SubagentStop): a block from any hook survives, and
 *     every hook still runs. Several blocks join their reasons with "\n\n" in
 *     hook order. A block beats another hook's continue:false: the merged
 *     output drops continue:false and its stopReason, with an `[omg-hook]`
 *     note. (The adapter's rule that continue:false + block in ONE hook's
 *     output allows the stop applies per hook, before this merge.)
 *   - continue:false without any block: the first one wins, with its stopReason.
 *   - suppressOutput:true only when every object output says so.
 *   - any other key: the first hook that set it wins.
 *   - non-JSON stdout next to JSON output is dropped with an `[omg-hook]` note,
 *     because the host could not parse the combined text.
 *   - exit code: 124 if any hook timed out under OMC_HOOK_FAIL_CLOSED=1, else
 *     the highest per-hook code. Without fail-closed transform() already maps
 *     every code to 0 (one `[omg-hook]` stderr line per failing hook), except
 *     PermissionRequest exit 2, which is kept.
 * A group with a single non-empty output is passed through byte for byte.
 *
 * Payload: the stdin JSON object passes through normalizeHookPayload()
 * (scripts/lib/copilot-payload.cjs) once, so every hook sees Claude field
 * names next to Copilot's (camelCase PermissionRequest/SubagentStart fields,
 * `skill` → `Skill`, `t-x` → `mcp__t__x`, tool_input argument names,
 * tool_response). Non-JSON stdin is passed on unchanged.
 *
 * systemMessage handoff: Copilot has no model channel for a Stop that does
 * not block. A merged Stop systemMessage is then stored in
 * $COPILOT_HOME/projects/.omg-pending-context/<sessionId>.json, and the next
 * UserPromptSubmit of that session prepends it to its additionalContext
 * (which Copilot injects) and deletes the file. A blocking Stop gets it
 * appended to the block reason instead. A subagent's Stop (child session id,
 * parent transcript) stores nothing: the child gets no later prompt.
 * SessionEnd deletes pending files older than 24 hours.
 *
 * Kill switch: OMC_COPILOT_HOOK_DISPATCH=0 runs each hook the old way, as its
 * own `node --require adapter run.cjs <script>` process, one after another,
 * and merges their already-adapted outputs with the same rules. No
 * regeneration is needed to compare the two paths live. Each process gets its
 * manifest timeout + 2s, capped at what is left of the group's summed
 * timeouts (the entry's timeoutSec); past that its process tree is killed.
 *
 * Isolation: a hook whose run throws or rejects counts as that hook's failure
 * (an `[omg-hook]` line; exit 1 under OMC_HOOK_FAIL_CLOSED=1, else 0), and the
 * other hooks' outputs are kept. A hook that times out contributes no stdout
 * on either runner path, even JSON it printed before it hung.
 *
 * Lane hook set: under OMC_LANE_HOOKS=minimal only LANE_HOOK_EVENTS run
 * (the PreToolUse guards and the PermissionRequest handler). Every other event
 * drains stdin and exits 0 with no output before any hook, run.cjs or payload
 * library loads. The engine sets the variable in the runtime env of factory
 * lanes (copilot_run `minimalHooks`); hook processes inherit it, and the lane's
 * shells and any nested copilot sessions inherit it too. It can only drop
 * events, never the kept guards.
 *
 * Claude Code never runs this file (hooks/hooks.json is untouched).
 */

const { spawn } = require('child_process');
const path = require('path');
const { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } = require('fs');
const { Writable } = require('stream');
const { transform, parseHookOutput, writeAllSync } = require('../lib/copilot-hook-adapter.cjs');
const { normalizeHookPayload } = require('../lib/copilot-payload.cjs');
const { getCopilotConfigDir } = require('../lib/config-dir.cjs');
const { isChildSessionPayload } = require('../lib/child-session.cjs');
const { hardenWindowsExeSearch } = require('../lib/windows-search.cjs');

hardenWindowsExeSearch();

const SCRIPTS_DIR = path.join(__dirname, '..');

// Lane plugin dir (src/copilot-run/lane-plugin.ts): the CLI set CLAUDE_PLUGIN_ROOT
// to the engine's mirror of the plugin. Node loaded this file by its real path,
// so its own plugin root is the real one: run.cjs then routes the kept guards
// as in the real plugin (worker eligibility checks the hook against that root).
if (require.main === module && process.env.OMC_LANE_PLUGIN_MIRROR === '1') {
  process.env.CLAUDE_PLUGIN_ROOT = path.resolve(SCRIPTS_DIR, '..');
}
const RUN_CJS = path.join(SCRIPTS_DIR, 'run.cjs');
const ADAPTER = path.join(SCRIPTS_DIR, 'lib', 'copilot-hook-adapter.cjs');
const HOOK_SEPARATOR = '--';
const TIMEOUT_STATUS = 124;
const STDERR_TAIL_BYTES = 4096;
const STOP_EVENTS = new Set(['Stop', 'SubagentStop']);
const EVENT_PATTERN = /^[A-Z][A-Za-z]+$/;
// Kill-switch path only: grace past a child's manifest timeout before the
// dispatcher stops waiting for a run.cjs that failed to enforce its own.
const LEGACY_OUTER_GRACE_MS = 2000;
const LEGACY_CLOSE_SETTLE_MS = 300;
const PENDING_CONTEXT_DIR = '.omg-pending-context';
// SessionEnd deletes pending files no prompt consumed within this window.
const PENDING_CONTEXT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/** argv after the script path → { event, hooks: [{ script, args }] }. Throws on a malformed list. */
function parseDispatchArgv(argv) {
  const [event, ...rest] = argv;
  if (!event || !EVENT_PATTERN.test(event)) throw new Error(`invalid event name: ${event || '(none)'}`);
  const hooks = [];
  let current = null;
  for (const arg of rest) {
    if (arg === HOOK_SEPARATOR) {
      if (!current) throw new Error('empty hook segment');
      hooks.push(current);
      current = null;
    } else if (!current) {
      current = { script: arg, args: [] };
    } else {
      current.args.push(arg);
    }
  }
  if (!current) throw new Error(hooks.length ? 'trailing hook separator' : 'no hook scripts');
  hooks.push(current);
  return { event, hooks };
}

/** Inverse of parseDispatchArgv. Throws on an arg it could not round-trip. */
function encodeDispatchArgv(event, hooks) {
  if (!EVENT_PATTERN.test(event)) throw new Error(`invalid event name: ${event}`);
  if (!Array.isArray(hooks) || hooks.length === 0) throw new Error('no hook scripts');
  const argv = [event];
  hooks.forEach(({ script, args = [] }, index) => {
    for (const value of [script, ...args]) {
      if (typeof value !== 'string' || value === '' || value === HOOK_SEPARATOR) {
        throw new Error(`hook argument cannot be encoded: ${JSON.stringify(value)}`);
      }
    }
    if (index > 0) argv.push(HOOK_SEPARATOR);
    argv.push(script, ...args);
  });
  return argv;
}

/** 124 (a fail-closed timeout) beats every other code; otherwise the highest code wins. */
function mergeExitCodes(codes) {
  if (codes.includes(TIMEOUT_STATUS)) return TIMEOUT_STATUS;
  return codes.reduce((worst, code) => (Number.isInteger(code) && code > worst ? code : worst), 0);
}

const JOINED_KEYS = new Set(['additionalContext', 'systemMessage']);
const DECISION_KEYS = new Set(['permissionDecision', 'permissionDecisionReason']);
// PermissionRequest: Copilot's top-level {behavior, message, interrupt} and the
// nested Claude-shaped hookSpecificOutput.decision.
const PERMISSION_KEYS = new Set(['behavior', 'message', 'interrupt', 'decision']);

/** The first PermissionRequest output that denies, at either shape's level. */
function firstPermissionDeny(objects) {
  return objects.find(object => object.behavior === 'deny' ||
    (isPlainObject(object.decision) && object.decision.behavior === 'deny')) || null;
}

function firstDeny(objects) {
  for (const object of objects) {
    if (object.permissionDecision === 'deny') {
      return { reason: object.permissionDecisionReason };
    }
  }
  return null;
}

/** Every non-empty block reason in hook order, or the first block's reason when none is. */
function joinBlockReasons(blocks) {
  const reasons = blocks.map(object => object.reason).filter(nonEmptyString);
  return reasons.length ? reasons.join('\n\n') : blocks[0].reason;
}

/**
 * Merge objects key by key in first-seen order (see the header for the rules).
 * `nested` is true for hookSpecificOutput, which carries no continue/block.
 */
function mergeObjects(event, objects, nested) {
  const merged = {};
  const order = [];
  for (const object of objects) {
    for (const key of Object.keys(object)) if (!order.includes(key)) order.push(key);
  }
  const deny = event === 'PreToolUse' ? firstDeny(objects) : null;
  const permissionDeny = event === 'PermissionRequest' ? firstPermissionDeny(objects) : null;
  const blocks = nested ? [] : objects.filter(object => object.decision === 'block');
  const block = blocks.length ? { reason: joinBlockReasons(blocks) } : null;
  // A Stop/SubagentStop block wins over another hook's continue:false.
  const blockWins = Boolean(block) && STOP_EVENTS.has(event);
  const stop = nested || blockWins ? null : objects.find(object => object.continue === false);
  const overridden = blockWins && objects.some(object => object.continue === false);
  for (const key of order) {
    const holders = objects.filter(object => Object.prototype.hasOwnProperty.call(object, key));
    const first = holders[0][key];
    if (JOINED_KEYS.has(key)) {
      const parts = holders.map(object => object[key]).filter(nonEmptyString);
      merged[key] = parts.length ? parts.join('\n') : first;
    } else if (key === 'hookSpecificOutput') {
      const nestedObjects = holders.map(object => object[key]).filter(isPlainObject);
      merged[key] = nestedObjects.length ? mergeObjects(event, nestedObjects, true) : first;
    } else if (PERMISSION_KEYS.has(key) && permissionDeny) {
      merged[key] = permissionDeny[key];
    } else if (DECISION_KEYS.has(key) && deny) {
      merged[key] = key === 'permissionDecision' ? 'deny' : deny.reason;
    } else if (key === 'continue' && stop) {
      merged[key] = false;
    } else if (key === 'stopReason' && stop) {
      merged[key] = stop.stopReason;
    } else if (key === 'continue' && overridden) {
      const kept = holders.find(object => object.continue !== false);
      if (kept) merged[key] = kept.continue;
    } else if (key === 'stopReason' && overridden) {
      // Dropped with the overridden continue:false.
    } else if (key === 'decision' && block) {
      merged[key] = 'block';
    } else if (key === 'reason' && block) {
      merged[key] = block.reason;
    } else if (key === 'suppressOutput' && !nested) {
      if (objects.every(object => object.suppressOutput === true)) merged[key] = true;
    } else {
      merged[key] = first;
    }
  }
  if (deny && !Object.prototype.hasOwnProperty.call(merged, 'permissionDecisionReason') && deny.reason !== undefined) {
    merged.permissionDecisionReason = deny.reason;
  }
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return merged;
}

/**
 * Merge adapted per-hook results ({ script, stdout, exitCode, stderr? }, in
 * hook order) into one host response { stdout, exitCode, stderr }.
 */
function mergeHookResults(event, results) {
  const notes = [];
  const exitCode = mergeExitCodes(results.map(result => result.exitCode));
  const finish = stdout => ({ stdout, exitCode, stderr: notes.map(line => `${line}\n`).join('') });
  const outputs = results.filter(result => String(result.stdout || '').trim() !== '');
  if (outputs.length === 0) return finish('');
  if (outputs.length === 1) return finish(outputs[0].stdout);

  const objects = [];
  const raw = [];
  for (const result of outputs) {
    const parsed = parseHookOutput(result.stdout);
    if (parsed.kind === 'object') objects.push({ result, value: parsed.value });
    else raw.push(result);
  }
  if (objects.length === 0) {
    return finish(raw.map(result => (result.stdout.endsWith('\n') ? result.stdout : `${result.stdout}\n`)).join(''));
  }
  for (const result of raw) {
    notes.push(`[omg-hook] ${event}: dropped non-JSON stdout of ${path.basename(result.script || 'hook')} while merging`);
  }
  if (objects.length === 1) return finish(objects[0].result.stdout);

  const values = objects.map(entry => entry.value);
  if (STOP_EVENTS.has(event) && values.some(value => value.decision === 'block')) {
    for (const { result, value } of objects) {
      if (value.continue !== false) continue;
      const reason = nonEmptyString(value.stopReason) ? `: ${value.stopReason}` : '';
      notes.push(`[omg-hook] ${event}: decision:block overrides continue:false of ${path.basename(result.script || 'hook')}${reason}`);
    }
  }
  return finish(`${JSON.stringify(mergeObjects(event, values, false))}\n`);
}

function failClosedEnabled(env = process.env) {
  return env.OMC_HOOK_FAIL_CLOSED === '1';
}

/** Collects every chunk written to it until discard() is called. */
function createCollector() {
  let chunks = [];
  let discarded = false;
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      if (!discarded) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      callback();
    },
  });
  stream.text = () => Buffer.concat(chunks).toString('utf8');
  stream.discard = () => {
    discarded = true;
    chunks = [];
  };
  return stream;
}

/** Forwards each chunk to fd 2 at once and keeps the tail for transform(). */
function createStderrTee() {
  let tail = Buffer.alloc(0);
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      writeAllSync(2, buffer);
      const next = Buffer.concat([tail, buffer]);
      tail = next.length > STDERR_TAIL_BYTES ? next.subarray(next.length - STDERR_TAIL_BYTES) : next;
      callback();
    },
  });
  stream.tail = () => tail.toString('utf8');
  return stream;
}

/**
 * The adapter's run.cjs target check, per hook: a note for a non-file target,
 * and a final exit code when the old path would have exited before run.cjs.
 */
function checkHookTarget(event, script, env = process.env) {
  let stat = null;
  try {
    stat = statSync(script);
  } catch {
    stat = null;
  }
  if (stat && stat.isFile()) return null;
  writeAllSync(2, `[omg-hook] ${event}: hook target is not a file: ${script}\n`);
  const strict = env.OMC_HOOK_STRICT === '1';
  if (strict || stat) return { exitCode: strict ? 1 : 0 };
  return null;
}

/** Default path: one hook through run.cjs routing inside this process. */
async function runHookInProcess(event, hook, input) {
  const started = Date.now();
  const early = checkHookTarget(event, hook.script);
  if (early) return { script: hook.script, stdout: '', exitCode: early.exitCode, ms: Date.now() - started };
  const runCjs = require(RUN_CJS);
  // DISABLE_OMC: the check run.cjs main() does before it starts a hook.
  if (runCjs.disableOmcPreCheck(hook.script) === 0) {
    return { script: hook.script, stdout: '', exitCode: 0, ms: Date.now() - started };
  }
  const stdout = createCollector();
  const stderr = createStderrTee();
  const resolution = runCjs.resolveTarget(hook.script);
  const status = resolution
    ? await runCjs.runResolvedHook(resolution, hook.args, { input, stdout, stderr, onTimeout: stdout.discard })
    : 0;
  let adapted;
  try {
    adapted = transform(event, {
      stdout: stdout.text(),
      exitCode: status,
      stderrTail: stderr.tail(),
      failClosed: failClosedEnabled(),
      script: hook.script,
      debug: Boolean(process.env.OMC_DEBUG_HOOKS),
    });
  } catch (error) {
    adapted = {
      stdout: stdout.text(),
      exitCode: failClosedEnabled() ? status : 0,
      stderr: `[omg-hook] ${event} adapter error: ${error && error.message ? error.message : String(error)}\n`,
    };
  }
  if (adapted.stderr) writeAllSync(2, adapted.stderr);
  return { script: hook.script, stdout: adapted.stdout, exitCode: adapted.exitCode, ms: Date.now() - started };
}

/** The hook's hooks/hooks.json timeout in ms, or null when the manifest has none. */
function manifestTimeoutMsOf(hook) {
  try {
    return require(RUN_CJS).resolveHookTimeoutMs(hook.script, hook.args)?.timeoutMs || null;
  } catch {
    return null;
  }
}

/**
 * The group's host budget in ms: build-hooks.mjs sets the entry's timeoutSec
 * to the sum of its hooks' manifest timeouts. null when none declares one
 * (the entry then has no timeoutSec).
 */
function groupBudgetMs(hooks) {
  const known = hooks.map(manifestTimeoutMsOf).filter(ms => ms !== null);
  return known.length ? known.reduce((sum, ms) => sum + ms, 0) : null;
}

/**
 * Kill-switch outer timer: the manifest timeout plus a grace, capped at what
 * is left of the group budget so it never outlasts the entry's timeoutSec.
 */
function legacyOuterTimeoutMs(manifestTimeoutMs, groupRemainingMs) {
  const allowance = manifestTimeoutMs + LEGACY_OUTER_GRACE_MS;
  return groupRemainingMs === null || groupRemainingMs === undefined
    ? allowance
    : Math.max(1, Math.min(allowance, groupRemainingMs));
}

/**
 * Kill-switch path: the old per-hook process, `node --require adapter run.cjs <script> [args]`.
 * `groupDeadline` (epoch ms or null) caps the outer timer; see legacyOuterTimeoutMs.
 */
function runHookAsProcess(event, hook, input, groupDeadline = null) {
  const started = Date.now();
  const { MAX_DECLARED_GENERIC_TIMEOUT_MS, reapTree, captureProcessStartIdentity } = require(RUN_CJS);
  const manifestTimeoutMs = manifestTimeoutMsOf(hook) || MAX_DECLARED_GENERIC_TIMEOUT_MS;
  const outerTimeoutMs = legacyOuterTimeoutMs(manifestTimeoutMs, groupDeadline === null ? null : groupDeadline - started);
  return new Promise(resolve => {
    const stdout = [];
    let settled = false;
    let exitTimer;
    let child;
    const finish = (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(outerTimer);
      clearTimeout(exitTimer);
      resolve({ script: hook.script, stdout: Buffer.concat(stdout).toString('utf8'), exitCode, ms: Date.now() - started });
    };
    let childIdentity = null;
    const outerTimer = setTimeout(() => {
      writeAllSync(2, `[omg-hook] ${event}: ${path.basename(hook.script)} exceeded ${outerTimeoutMs}ms in the per-hook process; killing its process tree\n`);
      // The same identity-safe tree kill run.cjs uses for its supervised child.
      if (child) {
        reapTree(child, childIdentity);
        for (const stream of [child.stdin, child.stdout, child.stderr]) {
          try { stream.destroy(); } catch { /* already closed */ }
        }
        try { child.unref(); } catch { /* handle already released */ }
      }
      finish(failClosedEnabled() ? TIMEOUT_STATUS : 0);
    }, outerTimeoutMs);
    try {
      child = spawn(process.execPath, ['--require', ADAPTER, RUN_CJS, hook.script, ...hook.args], {
        env: {
          ...process.env,
          OMC_HOOK_EVENT: event,
          // The per-hook process's parent is this dispatcher, not the host.
          OMC_SESSION_OWNER_PID: process.env.OMC_SESSION_OWNER_PID || String(process.ppid),
        },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        // POSIX: its own process group, so the timeout can kill the whole tree.
        detached: process.platform !== 'win32',
      });
      childIdentity = child.pid ? captureProcessStartIdentity(child.pid) : null;
    } catch (error) {
      writeAllSync(2, `[omg-hook] ${event}: cannot start ${path.basename(hook.script)}: ${error.message}\n`);
      finish(0);
      return;
    }
    child.stdout.on('data', chunk => stdout.push(chunk));
    child.stderr.on('data', chunk => writeAllSync(2, chunk));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.once('error', (error) => {
      writeAllSync(2, `[omg-hook] ${event}: cannot start ${path.basename(hook.script)}: ${error.message}\n`);
      finish(0);
    });
    child.once('exit', (code) => {
      // A leaked descendant may keep the pipes open; do not wait on it for long.
      exitTimer = setTimeout(() => finish(typeof code === 'number' ? code : 0), LEGACY_CLOSE_SETTLE_MS);
    });
    child.once('close', (code) => finish(typeof code === 'number' ? code : 0));
  });
}

function readStdin() {
  return new Promise(resolve => {
    const chunks = [];
    if (!process.stdin || process.stdin.isTTY) {
      resolve(Buffer.alloc(0));
      return;
    }
    process.stdin.on('data', chunk => chunks.push(chunk));
    process.stdin.once('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.once('error', () => resolve(Buffer.concat(chunks)));
  });
}

/** stdin bytes → { input, payload }: the normalized JSON object, or the raw bytes and null. */
function normalizeInput(event, raw) {
  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8'));
  } catch {
    return { input: raw, payload: null };
  }
  if (!isPlainObject(payload)) return { input: raw, payload: null };
  const normalized = normalizeHookPayload(event, payload);
  return { input: Buffer.from(JSON.stringify(normalized), 'utf8'), payload: normalized };
}

// Keyed by the (globally unique) session id under the per-user config dir, like
// context-guard-stop's retry guard: no git probe on every prompt (the project
// state root costs ~130 ms on Windows).
function pendingContextPath(payload) {
  const sessionId = payload && payload.session_id;
  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) return null;
  return path.join(getCopilotConfigDir(), 'projects', PENDING_CONTEXT_DIR, `${sessionId}.json`);
}

/** Delete pending-context files older than PENDING_CONTEXT_MAX_AGE_MS. Best effort. */
function prunePendingContext(now = Date.now()) {
  const dir = path.join(getCopilotConfigDir(), 'projects', PENDING_CONTEXT_DIR);
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    try {
      if (now - statSync(file).mtimeMs > PENDING_CONTEXT_MAX_AGE_MS) unlinkSync(file);
    } catch { /* raced or unreadable */ }
  }
}

function readPendingMessages(file) {
  try {
    const messages = JSON.parse(readFileSync(file, 'utf8')).messages;
    return Array.isArray(messages) ? messages.filter(nonEmptyString) : [];
  } catch {
    return [];
  }
}

const objectStdout = value => (Object.keys(value).length ? `${JSON.stringify(value)}\n` : '');

/**
 * The systemMessage handoff (see the header) applied to the merged output.
 * Any failure leaves the output as it was, with an `[omg-hook]` note.
 */
async function handOffSystemMessage(event, payload, merged) {
  if (event !== 'Stop' && event !== 'UserPromptSubmit') return merged;
  const parsed = parseHookOutput(merged.stdout);
  if (parsed.kind === 'raw') return merged;
  const value = parsed.kind === 'object' ? { ...parsed.value } : {};
  try {
    if (event === 'Stop') {
      if (!nonEmptyString(value.systemMessage)) return merged;
      const message = value.systemMessage;
      delete value.systemMessage;
      if (value.decision === 'block') {
        value.reason = nonEmptyString(value.reason) ? `${value.reason}\n\n${message}` : message;
      } else {
        if (isChildSessionPayload(payload)) return merged;
        const file = pendingContextPath(payload);
        if (!file) return merged;
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ messages: [...readPendingMessages(file), message] }), { mode: 0o600 });
      }
      return { ...merged, stdout: objectStdout(value) };
    }
    const file = pendingContextPath(payload);
    if (!file) return merged;
    const messages = readPendingMessages(file);
    try { unlinkSync(file); } catch { /* absent */ }
    if (messages.length === 0) return merged;
    const pending = messages.join('\n');
    value.additionalContext = nonEmptyString(value.additionalContext) ? `${pending}\n${value.additionalContext}` : pending;
    return { ...merged, stdout: objectStdout(value) };
  } catch (error) {
    const note = `[omg-hook] ${event}: systemMessage handoff failed: ${error && error.message ? error.message : String(error)}\n`;
    return { ...merged, stderr: `${merged.stderr || ''}${note}` };
  }
}

async function dispatch(event, hooks, rawInput) {
  const { input, payload } = normalizeInput(event, rawInput);
  const legacy = process.env.OMC_COPILOT_HOOK_DISPATCH === '0';
  const debug = Boolean(process.env.OMC_DEBUG_HOOKS);
  const results = [];
  const budgetMs = legacy ? groupBudgetMs(hooks) : null;
  const groupDeadline = budgetMs === null ? null : Date.now() + budgetMs;
  for (const hook of hooks) {
    const started = Date.now();
    let result;
    try {
      result = legacy ? await runHookAsProcess(event, hook, input, groupDeadline) : await runHookInProcess(event, hook, input);
    } catch (error) {
      // One hook's throw or rejection is that hook's failure; the others keep their output.
      const failClosed = failClosedEnabled();
      const message = error && error.message ? error.message : String(error);
      writeAllSync(2, `[omg-hook] ${event}: ${path.basename(hook.script)} failed: ${message}; failing ${failClosed ? 'closed' : 'open'}\n`);
      result = { script: hook.script, stdout: '', exitCode: failClosed ? 1 : 0, ms: Date.now() - started };
    }
    if (debug) {
      writeAllSync(2, `[omg-hook] ${event} dispatch${legacy ? ' (per-hook processes)' : ''}: ${path.basename(hook.script)} ${result.ms}ms exit ${result.exitCode}\n`);
    }
    results.push(result);
  }
  if (event === 'SessionEnd') prunePendingContext();
  return handOffSystemMessage(event, payload, mergeHookResults(event, results));
}

async function main() {
  let parsed;
  try {
    parsed = parseDispatchArgv(process.argv.slice(2));
  } catch (error) {
    writeAllSync(2, `[omg-hook] dispatch: ${error.message}\n`);
    process.exitCode = failClosedEnabled() ? 1 : 0;
    return;
  }
  // run.cjs routing (Copilot Worker path, SessionEnd budget) reads the event from the env.
  process.env.OMC_HOOK_EVENT = parsed.event;
  const input = await readStdin();
  const merged = await dispatch(parsed.event, parsed.hooks, input);
  if (merged.stdout) writeAllSync(1, merged.stdout);
  if (merged.stderr) writeAllSync(2, merged.stderr);
  process.exitCode = merged.exitCode;
}

if (require.main === module && !laneSkip) {
  main().catch((error) => {
    writeAllSync(2, `[omg-hook] dispatch error: ${error && error.stack ? error.stack : String(error)}\n`);
    process.exitCode = failClosedEnabled() ? 1 : 0;
  });
}

module.exports = {
  HOOK_SEPARATOR,
  LANE_HOOK_EVENTS,
  laneSkipsEvent,
  parseDispatchArgv,
  encodeDispatchArgv,
  mergeExitCodes,
  mergeHookResults,
  legacyOuterTimeoutMs,
  groupBudgetMs,
  normalizeInput,
  dispatch,
};
