#!/usr/bin/env node
'use strict';
/**
 * OMC Cross-platform hook runner (run.cjs).
 *
 * Uses process.execPath (the Node binary already running this script) to spawn
 * ordinary hooks. The two trusted UserPromptSubmit hooks run in a Worker so the
 * runner retains ownership of their synchronous timeout boundary.
 */

const { spawn, spawnSync } = require('child_process');
const { PassThrough, Writable } = require('stream');
const { existsSync, readFileSync, realpathSync, writeSync } = require('fs');
const path = require('path');
const { join, basename, dirname } = path;
const { pathToFileURL } = require('url');
const { Worker } = require('worker_threads');
const { performance } = require('perf_hooks');
const { hardenWindowsExeSearch } = require('./lib/windows-search.cjs');

hardenWindowsExeSearch();


function isPluginRoot(pluginRoot) {
  return existsSync(join(pluginRoot, 'hooks', 'hooks.json')) &&
    existsSync(join(pluginRoot, 'scripts', 'run.cjs')) &&
    existsSync(join(pluginRoot, 'scripts'));
}

function canonicalPluginRoot(pluginRoot) {
  try {
    const canonicalRoot = path.resolve(realpathSync(pluginRoot));
    return isPluginRoot(canonicalRoot) ? canonicalRoot : null;
  } catch {
    return null;
  }
}

/**
 * Resolve the hook script target path, handling stale CLAUDE_PLUGIN_ROOT.
 *
 * A direct target remains valid for the generic child path even without a
 * trusted plugin root. Worker eligibility receives only independently proven
 * configured-root or selected-cache-version provenance.
 */
function resolveTarget(targetPath) {
  const configuredRoot = canonicalPluginRoot(process.env.CLAUDE_PLUGIN_ROOT);

  try {
    if (existsSync(targetPath)) {
      return {
        targetPath: path.resolve(realpathSync(targetPath)),
        trustedPluginRoot: configuredRoot,
      };
    }
  } catch {
    // Continue to stale-cache recovery.
  }

  try {
    const configuredPath = process.env.CLAUDE_PLUGIN_ROOT;
    if (!configuredPath) return null;

    const cacheBase = dirname(configuredPath);
    const scriptRelative = targetPath.slice(configuredPath.length);
    if (!scriptRelative || !existsSync(cacheBase)) return null;

    const { readdirSync } = require('fs');
    const entries = readdirSync(cacheBase).filter(version => /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(version));
    entries.sort((a, b) => {
      const pa = a.split('.').map(Number);
      const pb = b.split('.').map(Number);
      for (let index = 0; index < 3; index++) {
        if ((pa[index] || 0) !== (pb[index] || 0)) return (pb[index] || 0) - (pa[index] || 0);
      }
      return 0;
    });

    for (const version of entries) {
      const selectedRoot = join(cacheBase, version);
      const candidate = selectedRoot + scriptRelative;
      if (!existsSync(candidate)) continue;
      const trustedPluginRoot = canonicalPluginRoot(selectedRoot);
      return {
        targetPath: path.resolve(realpathSync(candidate)),
        trustedPluginRoot,
      };

    }
  } catch {
    // Any stale-cache recovery error remains fail-open.
  }

  return null;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function flattenHookEntries(rawHooks) {
  if (!rawHooks || typeof rawHooks !== 'object') return [];
  return Object.entries(rawHooks).flatMap(([event, entries]) => {
    if (!Array.isArray(entries)) return [];
    return entries.map((entry) => ({ event, entry }));
  });
}

function isDebugHooksEnabled() {
  return process.env.OMC_DEBUG_HOOKS === '1' ||
    process.env.OMC_DEBUG === '1' ||
    process.env.OMC_DEBUG === 'true';
}

const POSIX_TIMEOUT_CUSHION_MS = 500;
const WINDOWS_TIMEOUT_CUSHION_MS = 1500;
const MAX_DECLARED_GENERIC_TIMEOUT_MS = 60000;
const WINDOWS_REAP_TIMEOUT_MS = 400;
const PROTOCOL_STDIO_SETTLE_MS = 150;
// Empty source→tap→writer pipelines identify leaked descendant handles after
// the leader exits. Legitimate buffered bytes are exempt from this idle bound.
const PROTOCOL_SOURCE_IDLE_MS = 80;
const MIN_HOOK_INNER_FRACTION = 0.5;
const MIN_HOOK_INNER_MS = 400;
// Observed Windows supervisor→hook→grandchild cold start in hosted CI (361–559ms).
const WINDOWS_GENERIC_STARTUP_MS = 600;
// Must match scripts/lib/bounded-git-timeout.mjs.
const NESTED_OPERATION_TIMEOUT_MS = 2000;
const NESTED_OPERATION_MARGIN_MS = 200;
const NESTED_INNER_FLOOR_MS = NESTED_OPERATION_TIMEOUT_MS + NESTED_OPERATION_MARGIN_MS + WINDOWS_GENERIC_STARTUP_MS;
const TIMEOUT_CUSHION_MS = POSIX_TIMEOUT_CUSHION_MS;
// The hook's inner budget in ms and the epoch ms its clock started, exported
// in its env so scripts/lib/stdin.mjs can size the stdin wait to fit in what
// is left of it after start-up (hookStdinTimeoutMs).
const HOOK_INNER_BUDGET_ENV = 'OMC_HOOK_INNER_BUDGET_MS';
const HOOK_INNER_BUDGET_START_ENV = 'OMC_HOOK_INNER_BUDGET_START_MS';

function hookBudgetEnv(timeoutMs, startedAtMs) {
  return {
    [HOOK_INNER_BUDGET_ENV]: String(Math.max(1, Math.floor(timeoutMs))),
    [HOOK_INNER_BUDGET_START_ENV]: String(Math.floor(startedAtMs)),
  };
}
const DEFAULT_GENERIC_TIMEOUT_MS = MAX_DECLARED_GENERIC_TIMEOUT_MS - POSIX_TIMEOUT_CUSHION_MS;

function platformTimeoutCushionMs(platform = process.platform) {
  return platform === 'win32' ? WINDOWS_TIMEOUT_CUSHION_MS : POSIX_TIMEOUT_CUSHION_MS;
}

function desiredTimeoutCushionMs(manifestTimeoutMs, hookEvent, platform = process.platform) {
  const base = platformTimeoutCushionMs(platform);
  if (hookEvent !== 'UserPromptSubmit') return base;
  const promptCushion = Math.floor(manifestTimeoutMs * 0.2);
  return Math.min(3000, Math.max(base, 1000, promptCushion));
}

function resolveTimeoutCushionMs(manifestTimeoutMs, hookEvent, platform = process.platform) {
  const desired = desiredTimeoutCushionMs(manifestTimeoutMs, hookEvent, platform);
  if (platform === 'win32' && hookEvent !== 'UserPromptSubmit' && manifestTimeoutMs <= 3000) {
    // Preserve the historical 500ms outer allowance for short hooks. It
    // covers the 400ms Windows reap plus the 80ms protocol-idle close while
    // leaving a 3s hook its prior 2500ms inner budget for shipped 2000ms Git
    // and lock operations.
    return Math.min(500, Math.max(1, manifestTimeoutMs - 1));
  }
  const fractionalInner = Math.max(MIN_HOOK_INNER_MS, Math.floor(manifestTimeoutMs * MIN_HOOK_INNER_FRACTION));
  const canFitNestedFloor = manifestTimeoutMs - POSIX_TIMEOUT_CUSHION_MS >= NESTED_INNER_FLOOR_MS;
  const minInner = Math.min(
    Math.max(1, manifestTimeoutMs - 1),
    canFitNestedFloor ? Math.max(fractionalInner, NESTED_INNER_FLOOR_MS) : fractionalInner,
  );
  const maxCushion = Math.max(1, manifestTimeoutMs - minInner);
  return Math.min(desired, maxCushion);
}

function resolveInnerTimeoutMs(manifestHook, platform = process.platform) {
  if (!manifestHook) return null;
  return Math.max(1, manifestHook.timeoutMs - resolveTimeoutCushionMs(manifestHook.timeoutMs, manifestHook.event, platform));
}

// Call only after resolveWorkerTarget has verified an exact canonical trusted target.
const TRUSTED_WORKER_HOOKS = new Map([
  ['keyword-detector.mjs', { event: 'UserPromptSubmit', timeoutCapMs: 8000 }],
  ['skill-injector.mjs', { event: 'UserPromptSubmit', timeoutCapMs: 12000 }],
  ['git-guardrails.mjs', { event: 'PreToolUse' }],
  ['pre-tool-enforcer.mjs', { event: 'PreToolUse' }],
  ['post-tool-verifier.mjs', { event: 'PostToolUse' }],
  ['project-memory-posttool.mjs', { event: 'PostToolUse' }],
  ['post-tool-rules-injector.mjs', { event: 'PostToolUse' }],
  ['post-tool-directory-context-injector.mjs', { event: 'PostToolUse' }],
]);

function resolveTrustedWorkerTimeoutMs(targetPath, manifestHook) {
  const calculatedTimeoutMs = resolveInnerTimeoutMs(manifestHook);
  const capMs = TRUSTED_WORKER_HOOKS.get(basename(targetPath))?.timeoutCapMs;
  return capMs ? Math.min(calculatedTimeoutMs, capMs) : calculatedTimeoutMs;
}

function resolveGenericTimeoutMs(manifestHook, platform = process.platform) {
  return manifestHook
    ? resolveInnerTimeoutMs(manifestHook, platform)
    : MAX_DECLARED_GENERIC_TIMEOUT_MS - platformTimeoutCushionMs(platform);
}

function resolveHookTimeoutMsFromRoot(pluginRoot, targetPath, extraArgs) {
  const hooksJsonPath = join(pluginRoot, 'hooks', 'hooks.json');
  if (!existsSync(hooksJsonPath)) return null;

  try {
    const hooksJson = JSON.parse(readFileSync(hooksJsonPath, 'utf-8'));
    const scriptName = basename(targetPath);
    const scriptPattern = new RegExp(`[/\\\\]scripts[/\\\\]${escapeRegex(scriptName)}(?:\\s|$)`);
    const argNeedles = extraArgs.filter(arg => typeof arg === 'string' && arg.length > 0);

    for (const { event, entry } of flattenHookEntries(hooksJson?.hooks)) {
      const hooks = Array.isArray(entry?.hooks) ? entry.hooks : [];
      for (const hook of hooks) {
        const command = typeof hook?.command === 'string' ? hook.command : '';
        const hookArgs = Array.isArray(hook?.args) ? hook.args.filter(arg => typeof arg === 'string') : [];
        const invocation = [command, ...hookArgs].join(' ');
        const timeout = Number(hook?.timeout);
        if (!scriptPattern.test(invocation)) continue;
        if (!Number.isFinite(timeout) || timeout <= 0) continue;
        if (!argNeedles.every(arg => invocation.includes(` ${arg}`) || invocation.endsWith(` ${arg}`))) continue;
        return { event, timeoutMs: Math.floor(timeout * 1000) };
      }
    }
  } catch {
    return null;
  }

  return null;
}

// Fork (oh-my-copilot): hooks in scripts/copilot/ (build-hooks.mjs FORK_HOOKS)
// have no hooks/hooks.json entry. Their timeout is the generated
// copilot/hooks.json entry's timeoutSec when that entry runs this script alone
// (a group's timeoutSec is the sum of its hooks' timeouts).
function resolveForkCopilotHookTimeoutMs(targetPath, extraArgs) {
  const scriptsDir = dirname(dirname(targetPath));
  if (basename(dirname(targetPath)) !== 'copilot' || basename(scriptsDir) !== 'scripts') return null;
  const generatedPath = join(dirname(scriptsDir), 'copilot', 'hooks.json');
  if (!existsSync(generatedPath)) return null;
  try {
    const generated = JSON.parse(readFileSync(generatedPath, 'utf-8'));
    const scriptArg = `\${CLAUDE_PLUGIN_ROOT}/scripts/copilot/${basename(targetPath)}`;
    for (const { event, entry } of flattenHookEntries(generated?.hooks)) {
      const args = Array.isArray(entry?.args) ? entry.args : [];
      const at = args.indexOf(event);
      const timeout = Number(entry?.timeoutSec);
      if (at < 0 || args[at + 1] !== scriptArg || args.includes('--')) continue;
      if (args.slice(at + 2).join(' ') !== extraArgs.join(' ')) continue;
      if (!Number.isFinite(timeout) || timeout <= 0) continue;
      return { event, timeoutMs: Math.floor(timeout * 1000) };
    }
  } catch {
    return null;
  }
  return null;
}

function resolveHookTimeoutMs(targetPath, extraArgs) {
  return resolveHookTimeoutMsFromRoot(dirname(dirname(targetPath)), targetPath, extraArgs)
    ?? resolveForkCopilotHookTimeoutMs(targetPath, extraArgs);
}

function normalizedComparisonPath(value) {
  const canonical = path.resolve(realpathSync(value));
  return process.platform === 'win32'
    ? path.win32.normalize(canonical).toLowerCase()
    : path.normalize(canonical);
}

function isContainedBy(root, targetPath) {
  const pathApi = process.platform === 'win32' ? path.win32 : path;
  const relative = pathApi.relative(root, targetPath);
  return relative !== '' && !pathApi.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${pathApi.sep}`);
}

function resolveWorkerTarget(resolution, extraArgs) {
  const trustedRoot = resolution.trustedPluginRoot;
  if (!trustedRoot || extraArgs.length !== 0) return null;

  try {
    const canonicalRoot = normalizedComparisonPath(trustedRoot);
    const canonicalTarget = normalizedComparisonPath(resolution.targetPath);
    if (!isContainedBy(canonicalRoot, canonicalTarget)) return null;

    const scriptName = basename(resolution.targetPath);
    const trustedHook = TRUSTED_WORKER_HOOKS.get(scriptName);
    if (!trustedHook) return null;
    const expectedTarget = normalizedComparisonPath(join(trustedRoot, 'scripts', scriptName));
    if (canonicalTarget !== expectedTarget) return null;

    const manifestHook = resolveHookTimeoutMsFromRoot(trustedRoot, resolution.targetPath, []);
    if (manifestHook?.event !== trustedHook.event) return null;
    return manifestHook;
  } catch {
    return null;
  }
}

function resolveTrustedSessionEndTarget(resolution, extraArgs) {
  const trustedRoot = resolution.trustedPluginRoot;
  if (!trustedRoot || extraArgs.length !== 0) return null;
  try {
    const canonicalTarget = normalizedComparisonPath(resolution.targetPath);
    const canonicalRoot = normalizedComparisonPath(trustedRoot);
    if (!isContainedBy(canonicalRoot, canonicalTarget)) return null;
    const expectedTargets = ['session-end.mjs', 'wiki-session-end.mjs']
      .map(script => normalizedComparisonPath(join(trustedRoot, 'scripts', script)));
    if (!expectedTargets.includes(canonicalTarget)) return null;
    const manifestHook = resolveHookTimeoutMsFromRoot(trustedRoot, resolution.targetPath, []);
    return manifestHook?.event === 'SessionEnd' ? manifestHook : null;
  } catch {
    return null;
  }
}

// SessionEnd foreground budget (upstream #4845): half the manifest timeout,
// with a floor for Node cold start under load. Only tests may widen it, and
// only under NODE_ENV=test. The manifest-derived timeout still caps the result
// at the call site.
// Fork (oh-my-copilot): Copilot (OMC_HOOK_EVENT=SessionEnd from
// copilot/hooks.json) fires SessionEnd per turn and waits for it, so its
// budget is a flat 1500ms (~5x the idle foreground cost, chosen, not
// derived), not half the manifest: half of 30s would put up to ~14s on every
// turn. OMC_SESSION_END_BUDGET_MS overrides both hosts (integer 1..60000).
const MIN_SESSION_END_BUDGET_MS = 1000;
const COPILOT_SESSION_END_BUDGET_MS = 1500;
function resolveSessionEndBudgetMs(env = process.env, manifestTimeoutMs = 0) {
  const requestedTestTimeout = env.NODE_ENV === 'test'
    ? Number(env.OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS)
    : NaN;
  if (Number.isFinite(requestedTestTimeout) && requestedTestTimeout > 0) return requestedTestTimeout;
  const override = String(env.OMC_SESSION_END_BUDGET_MS ?? '').trim();
  if (/^\d+$/.test(override)) {
    const value = Number(override);
    if (value >= 1 && value <= MAX_DECLARED_GENERIC_TIMEOUT_MS) return value;
  }
  if (env.OMC_HOOK_EVENT === 'SessionEnd') return COPILOT_SESSION_END_BUDGET_MS;
  return Math.max(MIN_SESSION_END_BUDGET_MS, Math.floor(manifestTimeoutMs * 0.5));
}


// oh-my-copilot fail-closed contract (fork-only): with OMC_HOOK_FAIL_CLOSED=1
// a hook timeout exits 124 so the host records a failed hook. Unset keeps the
// upstream fail-open exit 0.
const HOOK_TIMEOUT_FAIL_CLOSED_STATUS = 124;
function hookTimeoutStatus() {
  return process.env.OMC_HOOK_FAIL_CLOSED === '1' ? HOOK_TIMEOUT_FAIL_CLOSED_STATUS : 0;
}

function writeTimeoutDiagnostic(targetPath, manifestHook, timeoutMs, sink) {
  const outcome = hookTimeoutStatus() === 0 ? 'fail-open' : `fail-closed (${HOOK_TIMEOUT_FAIL_CLOSED_STATUS})`;
  const message = `[run.cjs] Hook ${basename(targetPath)} timed out after ${timeoutMs}ms; exiting ${outcome}.\n`;
  if (manifestHook?.event !== 'UserPromptSubmit' || isDebugHooksEnabled()) {
    if (sink) return sink.write(process.stderr, Buffer.from(message));
    try { process.stderr.write(message); } catch { /* protocol dest may already be closed */ }
  }
  return Promise.resolve();
}

function captureProcessStartIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closeParen = stat.lastIndexOf(')');
      if (closeParen === -1) return null;
      const fields = stat.substring(closeParen + 2).split(' ');
      const startTime = parseInt(fields[19], 10);
      return isNaN(startTime) ? null : String(startTime);
    } catch {
      return null;
    }
  }
  if (process.platform === 'darwin') {
    try {
      const { status, stdout } = spawnSync('ps', ['-p', String(pid), '-o', 'lstart='],
        { env: { ...process.env, LC_ALL: 'C' }, timeout: 2000, windowsHide: true });
      if (status !== 0) return null;
      const time = new Date(stdout.trim()).getTime();
      return isNaN(time) ? null : `mac:${time}`;
    } catch {
      return null;
    }
  }
  return null;
}

function processIdentityMatches(pid, expectedIdentity) {
  if (!expectedIdentity) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return captureProcessStartIdentity(pid) === expectedIdentity;
}

function leaderPresence(pid, expectedIdentity) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return error && error.code === 'ESRCH' ? 'absent' : 'unknown';
  }
  if (!expectedIdentity) return 'alive';
  return captureProcessStartIdentity(pid) === expectedIdentity ? 'alive' : 'mismatch';
}

function reapTree(child, childIdentity) {
  // Identity-safe reap: only signal a live PID we spawned, or a confirmed-dead
  // detached leader's leftover process group. A live identity mismatch is PID
  // reuse — fail closed. Unknown (EPERM/identity-read failure) also fail closed.
  if (!Number.isInteger(child.pid) || child.pid <= 0) return;
  const presence = leaderPresence(child.pid, childIdentity);
  if (presence === 'mismatch' || presence === 'unknown') return;
  if (presence === 'absent') {
    if (process.platform === 'win32') return;
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already empty */ }
    return;
  }
  if (process.platform === 'win32') {
    // Protocol stdout/stderr are owned by run.cjs pipes, so a descendant that
    // outlives this process cannot retain Claude Code's handles (#3920).
    // Do not spawnSync here: Node waits for the killer even after its timeout,
    // which can hold the runner past the declared host fuse. Fire-and-forget
    // taskkill with stdio ignored after protocol detach is the fail-open path.
    try {
      const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
      killer.unref();
    } catch {
      // best-effort; child.unref() still guarantees the runner exits
    }
    return;
  }

  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      process.kill(child.pid, 'SIGKILL');
    } catch {
      // best-effort; child.unref() still guarantees the runner exits
    }
  }
}

const RUNNER_TERMINATION_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];
function resolveGenericChildCommand(targetPath, extraArgs, platform = process.platform) {
  return platform === 'win32'
    ? [__filename, '--generic-child-supervisor', targetPath, ...extraArgs]
    : [targetPath, ...extraArgs];
}

function resolveGenericChildStdio(platform = process.platform, stdin = 'inherit') {
  // stdin inherit: hook JSON payload from Claude Code.
  // stdout/stderr pipe: run.cjs owns the protocol handles so a descendant that
  // outlives the runner cannot keep Claude Code blocked on EOF (#3920).
  // ipc: Windows supervisor parent-death reap.
  // Fork: stdin 'pipe' when the Copilot dispatcher supplies the payload bytes.
  return platform === 'win32'
    ? [stdin, 'pipe', 'pipe', 'ipc']
    : [stdin, 'pipe', 'pipe'];
}

function isClosedDestinationError(error) {
  const code = error && error.code;
  return code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED' || code === 'ERR_STREAM_WRITE_AFTER_END';
}


let processDestGuardsInstalled = false;
function ensureProcessDestGuards() {
  if (processDestGuardsInstalled) return;
  processDestGuardsInstalled = true;
  const guard = (error) => {
    if (isClosedDestinationError(error)) return;
    try {
      writeSync(2, `[run.cjs] protocol stream error: ${error.code || error.message}\n`);
    } catch { /* both destinations dead */ }
  };
  process.stdout.on('error', guard);
  process.stderr.on('error', guard);
}

function createProtocolSink(hooks = {}) {
  const destinations = {
    stdout: hooks.stdout || process.stdout,
    stderr: hooks.stderr || process.stderr,
  };
  const discarded = { stdout: false, stderr: false };
  const closedDest = { stdout: false, stderr: false };
  const bindings = { stdout: [], stderr: [] };
  const discardedSources = { stdout: [], stderr: [] };
  let installed = false;
  let pendingWrites = 0;
  let uninstallRequested = false;
  const onStdoutError = (error) => handleDestError('stdout', destinations.stdout, error);
  const onStderrError = (error) => handleDestError('stderr', destinations.stderr, error);

  function teardownChannel(name) {
    discarded[name] = true;
    const snapshot = bindings[name];
    bindings[name] = [];
    for (const binding of snapshot) {
      try { binding.source.unpipe(binding.tap); } catch { /* already unpiped */ }
      try { binding.tap.unpipe(binding.writer); } catch { /* already unpiped */ }
      try { binding.tap.destroy(); } catch { /* already destroyed */ }
      try { binding.writer.destroy(); } catch { /* already destroyed */ }
    }
    if (typeof hooks.beforeSourceDestroy === 'function') hooks.beforeSourceDestroy();
    for (const binding of snapshot) {
      try { binding.source.destroy(); } catch { /* already destroyed */ }
    }
  }

  function discardChannel(name) {
    discarded[name] = true;
    const snapshot = bindings[name];
    bindings[name] = [];
    for (const binding of snapshot) {
      try { binding.source.unpipe(binding.tap); } catch { /* already unpiped */ }
      try { binding.tap.unpipe(binding.writer); } catch { /* already unpiped */ }
      try { binding.tap.destroy(); } catch { /* already destroyed */ }
      try { binding.writer.destroy(); } catch { /* already destroyed */ }
      discardedSources[name].push(binding.source);
      try { binding.source.resume(); } catch { /* already flowing or destroyed */ }
    }
  }

  function destroyDiscardedSources() {
    for (const name of ['stdout', 'stderr']) {
      const sources = discardedSources[name];
      discardedSources[name] = [];
      for (const source of sources) {
        try { source.destroy(); } catch { /* already destroyed */ }
      }
    }
  }

  function handleDestError(name, dest, error) {
    if (discarded[name]) return;
    if (isClosedDestinationError(error)) closedDest[name] = true;
    // Close only the failed protocol channel first. Keep its child pipe
    // draining while the sibling channel remains available; reaping here can
    // race sibling bytes that the hook has not written yet.
    discardChannel(name);
    if (typeof hooks.onDestinationClose === 'function') hooks.onDestinationClose(name);
    if (!isClosedDestinationError(error) && name === 'stdout') {
      void write(process.stderr, Buffer.from(`[run.cjs] protocol stream error: ${error.code || error.message}\n`));
    }
  }

  function install() {
    ensureProcessDestGuards();
    if (installed) return;
    installed = true;
    destinations.stdout.on('error', onStdoutError);
    destinations.stderr.on('error', onStderrError);
  }

  function flushUninstall() {
    if (!uninstallRequested || pendingWrites > 0 || !installed) return;
    installed = false;
    destinations.stdout.removeListener('error', onStdoutError);
    destinations.stderr.removeListener('error', onStderrError);
    // Process-lifetime closed-dest guards remain so a late write callback
    // EPIPE after finish() cannot crash the runner.
  }

  function uninstall() {
    uninstallRequested = true;
    flushUninstall();
  }

  function abandonOutputs() {
    teardownChannel('stdout');
    teardownChannel('stderr');
    destroyDiscardedSources();
  }

  function closeDestinations() {
    for (const dest of [destinations.stdout, destinations.stderr]) {
      try { dest.destroy(); } catch { /* already closed */ }
    }
  }

  function write(dest, data) {
    install();
    const name = dest === destinations.stderr ? 'stderr' : 'stdout';
    if (discarded[name] || !dest || dest.destroyed || !dest.writable) return Promise.resolve();
    if (dest.writableNeedDrain) {
      discarded[name] = true;
      return Promise.resolve();
    }
    pendingWrites += 1;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const completeWrite = (error) => {
        if (writeCompleted) {
          if (error) handleDestError(name, dest, error);
          return;
        }
        writeCompleted = true;
        pendingWrites = Math.max(0, pendingWrites - 1);
        if (error) handleDestError(name, dest, error);
        clearTimeout(timer);
        done();
        flushUninstall();
      };
      let writeCompleted = false;
      const timer = setTimeout(done, PROTOCOL_STDIO_SETTLE_MS);
      try {
        const ok = dest.write(data, (error) => completeWrite(error));
        if (!ok) completeWrite();
      } catch (error) {
        completeWrite(error);
      }
    });
  }

  function attachChild(child) {
    install();
    const bind = (source, dest, name) => {
      if (!source) return;
      const tap = new PassThrough();
      const binding = {
        source,
        tap,
        dest,
        writer: null,
        completed: false,
        lastProgressAt: Date.now(),
      };
      const writer = new Writable({
        write(chunk, _encoding, callback) {
          let offset = 0;
          const writeNext = () => {
            if (discarded[name] || !dest || dest.destroyed || !dest.writable) {
              callback();
              return;
            }
            if (offset >= chunk.length) {
              callback();
              return;
            }
            const end = Math.min(offset + 1024, chunk.length);
            const slice = chunk.subarray(offset, end);
            offset = end;
            try {
              dest.write(slice, (error) => {
                if (error) {
                  handleDestError(name, dest, error);
                  callback();
                  return;
                }
                binding.lastProgressAt = Date.now();
                writeNext();
              });
            } catch (error) {
              handleDestError(name, dest, error);
              callback();
            }
          };
          writeNext();
        },
      });
      binding.writer = writer;
      bindings[name].push(binding);
      source.on('data', () => { binding.lastProgressAt = Date.now(); });
      source.pipe(tap);
      tap.pipe(writer);
      tap.on('error', (error) => handleDestError(name, dest, error));
      writer.on('finish', () => { binding.completed = true; });
      writer.on('error', (error) => handleDestError(name, dest, error));
    };
    bind(child.stdout, destinations.stdout, 'stdout');
    bind(child.stderr, destinations.stderr, 'stderr');
  }

  function settleOutputs(timeoutMs, idleMs = PROTOCOL_SOURCE_IDLE_MS, reapIdleSources = true) {
    const active = [...bindings.stdout, ...bindings.stderr];
    if (active.length === 0) return Promise.resolve(true);
    const deadline = Date.now() + Math.max(1, timeoutMs);
    return new Promise(resolve => {
      let settled = false;
      const finish = (complete) => {
        if (settled) return;
        settled = true;
        clearInterval(timer);
        resolve(complete);
      };
      const inspect = () => {
        if (Date.now() >= deadline) {
          abandonOutputs();
          finish(false);
          return;
        }
        if (active.every(binding => (binding.completed && !binding.dest.writableNeedDrain) || binding.writer.destroyed)) {
          finish(true);
          return;
        }
        if (!reapIdleSources) return;
        const now = Date.now();
        for (const binding of active) {
          if (binding.completed || binding.writer.destroyed) continue;
          if (now - binding.lastProgressAt < idleMs) continue;
          const sourceEnded = binding.source.readableEnded || binding.source.destroyed;
          const bufferedBytes = binding.source.readableLength + binding.tap.readableLength +
            binding.writer.writableLength + (binding.dest.writableLength || 0);
          // An open source with an empty pipeline after the leader exited is a
          // leaked descendant handle. Buffered bytes, by contrast, are valid
          // protocol output and retain the remaining declared hook budget.
          if (!sourceEnded && bufferedBytes === 0) {
            teardownChannel(binding.dest === process.stderr ? 'stderr' : 'stdout');
          }
        }
      };
      const timer = setInterval(inspect, Math.max(5, Math.floor(idleMs / 4)));
      inspect();
    });
  }

  return {
    install,
    uninstall,
    write,
    attachChild,
    settleOutputs,
    abandonOutputs,
    closeDestinations,
    hasClosedDestination: () => closedDest.stdout || closedDest.stderr,
  };
}

function detachProtocolStdio(child) {
  if (!child) return;
  for (const [stream, dest] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
    if (!stream) continue;
    try { stream.unpipe(dest); } catch { /* already detached */ }
    try {
      if (typeof stream.pause === 'function') stream.pause();
      const destWritable = dest && !dest.destroyed && dest.writable && !dest.writableNeedDrain;
      if (typeof stream.read === 'function' && destWritable) {
        let chunk;
        while ((chunk = stream.read()) !== null) dest.write(chunk);
      }
    } catch { /* remaining buffered bytes are best-effort */ }
    try { stream.destroy(); } catch { /* already destroyed */ }
  }
}

function releaseGenericChild(child) {
  detachProtocolStdio(child);
  try {
    if (child.connected) child.disconnect();
  } catch {
    // The child may already have exited or closed its IPC channel.
  }
  try { child.unref(); } catch { /* handle already released */ }
}

function superviseGenericChild(targetPath, extraArgs) {
  let terminal = false;
  const child = spawn(process.execPath, [targetPath, ...extraArgs], {
    stdio: 'inherit',
    env: {
      ...process.env,
      OMC_SESSION_OWNER_PID: process.env.OMC_SESSION_OWNER_PID || String(process.ppid),
    },
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  const childIdentity = child.pid ? captureProcessStartIdentity(child.pid) : null;
  const finish = (status) => {
    if (terminal) return;
    terminal = true;
    process.exitCode = status;
    if (process.connected) process.disconnect();
  };

  // The supervisor is a detached Windows child of run.cjs. Its IPC channel is
  // closed by the OS even when run.cjs is externally terminated without JS
  // cleanup, so it can reap only the hook tree that it created.
  process.once('disconnect', () => {
    if (terminal) return;
    terminal = true;
    reapTree(child, childIdentity);
    try { child.unref(); } catch { /* handle already released */ }
  });
  child.once('exit', code => finish(typeof code === 'number' ? code : 0));
  child.once('error', () => finish(0));
}

function runGenericChild(targetPath, extraArgs, timeoutMs, manifestHook, options = {}) {
  let child;
  let childIdentity = null;
  let reaped = false;
  const reapOnce = () => {
    if (reaped || !child) return;
    reaped = true;
    reapTree(child, childIdentity);
  };
  let destinationClosed = false;
  let startClosedDestinationCleanup = () => {};
  const sink = createProtocolSink({
    stdout: options.stdout,
    stderr: options.stderr,
    beforeSourceDestroy: reapOnce,
    onDestinationClose: () => {
      destinationClosed = true;
      startClosedDestinationCleanup();
    },
  });
  sink.install();
  return new Promise(resolve => {
    // The host's fuse starts when it spawns the runner, so time spent before this
    // point (runner start-up, slow on a loaded Windows host) comes out of the budget.
    const startedAtMs = Number.isFinite(options.startedAtMs) ? Math.min(options.startedAtMs, Date.now()) : Date.now();
    const protocolDeadline = startedAtMs + timeoutMs;
    let terminal = false;
    let settling = false;
    let timer;
    let closeCleanupStarted = false;
    let closeCleanupTimer;
    const closeGraceMs = Math.min(timeoutMs, WINDOWS_GENERIC_STARTUP_MS + PROTOCOL_STDIO_SETTLE_MS);
    let detachHandlers = () => {};
    const finish = (status) => {
      if (closeCleanupTimer) {
        clearTimeout(closeCleanupTimer);
        closeCleanupTimer = undefined;
      }
      sink.uninstall();
      resolve(status);
    };
    const finishClosedDestination = () => {
      if (terminal) return;
      terminal = true;
      settling = false;
      if (closeCleanupTimer) {
        clearTimeout(closeCleanupTimer);
        closeCleanupTimer = undefined;
      }
      detachHandlers();
      reapOnce();
      sink.abandonOutputs();
      detachProtocolStdio(child);
      releaseGenericChild(child);
      finish(0);
    };
    startClosedDestinationCleanup = () => {
      if (closeCleanupStarted || terminal) return;
      closeCleanupStarted = true;
      closeCleanupTimer = setTimeout(finishClosedDestination, closeGraceMs);
      if (settling) return;
      settling = true;
      // Do not apply the leaked-descendant idle heuristic while the leader may
      // still be cold-starting. The close timer provides the bounded fallback;
      // normal post-exit settling retains the 80ms orphan detection.
      void sink.settleOutputs(closeGraceMs, PROTOCOL_SOURCE_IDLE_MS, false).then(() => {
        settling = false;
        finishClosedDestination();
      });
    };
    const suppliedInput = Buffer.isBuffer(options.input) ? options.input : null;
    child = spawn(process.execPath, resolveGenericChildCommand(targetPath, extraArgs), {
      stdio: resolveGenericChildStdio(process.platform, suppliedInput ? 'pipe' : 'inherit'),
      env: {
        ...process.env,
        OMC_SESSION_OWNER_PID: process.env.OMC_SESSION_OWNER_PID || String(process.ppid),
        // The protocol deadline counts runner start-up, so does the budget.
        ...hookBudgetEnv(timeoutMs, startedAtMs),
      },
      windowsHide: true,
      detached: true,
    });
    if (suppliedInput && child.stdin) {
      // Fork (dispatcher): a hook that exits without reading stdin closes the pipe.
      child.stdin.on('error', () => {});
      child.stdin.end(suppliedInput);
    }
    sink.attachChild(child);
    childIdentity = child.pid ? captureProcessStartIdentity(child.pid) : null;

    // The generic child is detached into its own process group (POSIX). If the
    // runner is terminated or cancelled BEFORE the inner timer fires (outer
    // hooks.json timeout, Ctrl-C, parent kill), reap the tree so the detached
    // hook cannot be orphaned — the exact failure class #3493 must not leave open.
    detachHandlers = () => {
      clearTimeout(timer);
      for (const signal of RUNNER_TERMINATION_SIGNALS) process.off(signal, onRunnerSignal);
      process.off('exit', onRunnerExit);
    };
    function onRunnerSignal() {
      if (terminal && !settling) return;
      terminal = true;
      settling = false;
      detachHandlers();
      reapOnce();
      sink.abandonOutputs();
      detachProtocolStdio(child);
      sink.uninstall();
      process.exit(0);
    }
    function onRunnerExit() {
      if (terminal && !settling) return;
      terminal = true;
      settling = false;
      reapOnce();
      sink.abandonOutputs();
      detachProtocolStdio(child);
    }

    timer = setTimeout(() => {
      if (terminal) return;
      terminal = true;
      detachHandlers();
      reapOnce();
      // Fork (dispatcher): stdout already streamed into a supplied sink is
      // dropped, as runWorker drops a timed-out Worker's buffered output.
      if (typeof options.onTimeout === 'function') options.onTimeout();
      void writeTimeoutDiagnostic(targetPath, manifestHook, timeoutMs, sink).finally(() => {
        sink.abandonOutputs();
        detachProtocolStdio(child);
        releaseGenericChild(child);
        if (require.main === module) {
          sink.closeDestinations();
        }
        finish(hookTimeoutStatus()); // fork: fail-closed contract, see hookTimeoutStatus
      });
    }, Math.max(1, protocolDeadline - Date.now()));

    child.once('exit', (code) => {
      if (terminal) return;
      if (destinationClosed) return;
      settling = true;
      clearTimeout(timer);
      // Drain then close even on a clean hook exit. A detached descendant that
      // inherited the child's stdout/stderr keeps the pipe readableEnded=false;
      // leaving the forwarders attached would pin process.stdout and wedge EOF
      // (#3920 success-path hang, outer harness timeout 124).
      const remainingProtocolMs = Math.max(1, protocolDeadline - Date.now());
      void sink.settleOutputs(remainingProtocolMs).then((complete) => {
        settling = false;
        if (terminal) return;
        if (destinationClosed) {
          finishClosedDestination();
          return;
        }
        detachHandlers();
        reapOnce();
        if (!complete && require.main === module) {
          sink.closeDestinations();
          releaseGenericChild(child);
          return process.exit(1);
        }
        releaseGenericChild(child);
        const childStatus = typeof code === 'number' ? code : 0;
        finish(complete ? (sink.hasClosedDestination() ? 0 : childStatus) : 1);
      });
    });
    child.once('error', () => {
      if (terminal) return;
      terminal = true;
      detachHandlers();
      detachProtocolStdio(child);
      finish(0);
    });

    for (const signal of RUNNER_TERMINATION_SIGNALS) process.on(signal, onRunnerSignal);
    process.on('exit', onRunnerExit);
  });
}

// A Worker created with `stdin: true` owns a stdio MessagePort that stays
// referenced until its stdin reaches EOF, and the parent cannot release it from
// the outside: ending or destroying `worker.stdin` leaves the worker-side
// readable open, so the worker never exits. A hook that returns before touching
// stdin — every `OMC_SKIP_HOOKS` / `DISABLE_OMC=1` early return — therefore
// idled until the manifest budget expired and was reported as a bogus timeout
// while the payload sat unread (#4086).
//
// This bootstrap runs the hook unchanged and, once its module evaluation has
// settled, resumes stdin only when the hook provably never looked at it: not
// flowing and no reader attached. Resuming drains the already-delivered payload
// to EOF, which releases the port; destroying the stream instead would break
// the EOF path and pin the worker forever. A hook that does read stdin attaches
// its listeners synchronously inside `main()` before its first await, so it is
// always observed as a consumer and keeps the untouched behaviour. Only
// 'data'/'readable' count as a reader: Node attaches its own internal 'end'
// listener to a worker stdin.
//
// `process.argv[1]` is restored to the hook path so entry guards of the form
// `import.meta.url === pathToFileURL(process.argv[1]).href` still fire.
//
// A hook that gives up on stdin under its own deadline (the readSessionEndFrame
// 25ms/100ms deadlines and the readStdin timeout destroy the stream without
// EOF) cannot release the worker stdio MessagePort: destroying the worker-side
// stream leaves the port referenced, so the thread idled until the runner
// budget expired, the hook's protocol output was discarded, and a bogus
// timeout was reported. Once the stream is destroyed the hook has provably
// given up on stdin; unreferencing the port then hands the thread's lifetime
// back to the hook itself and the worker exits naturally, with its own output
// and exit code, as soon as the hook finishes. The poll is unref'd so it
// never extends the worker's lifetime on its own.
const WORKER_STDIN_BOOTSTRAP = `
const { workerData, MessagePort } = require('node:worker_threads');
const { fileURLToPath } = require('node:url');
const targetUrl = workerData.omcWorkerTarget;
process.argv[1] = fileURLToPath(targetUrl);
function drainUnreadStdin() {
  const stdin = process.stdin;
  if (!stdin || stdin.destroyed || stdin.readableEnded) return;
  if (stdin.readableFlowing === true) return;
  if (stdin.listenerCount('data') > 0 || stdin.listenerCount('readable') > 0) return;
  try { stdin.resume(); } catch { /* already closed */ }
}
function unrefGivenUpStdinPort() {
  const stdin = process.stdin;
  if (!stdin || stdin.readableEnded) return true;
  if (!stdin.destroyed) return false;
  // Node internals, not public API: found under a symbol on process.stdin.
  // Verified on Node 20.19.2, 20.20.2 and 22.18. If a future Node moves it,
  // portSymbol is undefined and the port stays referenced: no crash, but the
  // worker waits for the runner budget to expire, as before the fix.
  const portSymbol = Object.getOwnPropertySymbols(stdin).find((s) => stdin[s] instanceof MessagePort);
  if (portSymbol) {
    try { stdin[portSymbol].unref(); } catch { /* already released */ }
  }
  return true;
}
const stdinPortPoll = setInterval(() => {
  if (unrefGivenUpStdinPort()) clearInterval(stdinPortPoll);
}, 10);
stdinPortPoll.unref();
import(targetUrl).then(
  () => { setImmediate(drainUnreadStdin); },
  (error) => {
    setImmediate(() => {
      drainUnreadStdin();
      throw error;
    });
  },
);
`;

/**
 * git-guardrails.mjs is a no-op when explicitly disabled; skip starting its
 * worker entirely. Returns 0 to exit, or null to run the worker.
 */
function gitGuardrailsPreCheck() {
  if (process.env.OMC_GIT_GUARDRAILS === '0') return 0;
  return null;
}

// Fork (oh-my-copilot): generic hooks that run in a Worker under Copilot
// (OMC_HOOK_EVENT set by copilot/hooks.json). On win32 the generic child path
// costs run.cjs -> --generic-child-supervisor -> hook = 3 Node processes
// (~170 ms for a no-op hook); a Worker costs ~25 ms. Each script was audited:
// no process.chdir, signal handlers, isMainThread gating, or children that
// inherit stdio. process.exit ends only the Worker and its code propagates.
// Add a new upstream hook only after the same audit; the routing test pins
// this set to the generic entries of copilot/hooks.json.
//
// A Worker cannot preempt a hook blocked inside a synchronous call: several
// of these scripts (context-guard-stop.mjs, workflow-drift-guard.mjs,
// code-simplifier.mjs, and the shared resolveToWorktreeRoot git probes) make
// sync spawnSync git calls with their own ~2s timeouts, and `worker.terminate()`
// only tears the Worker down once that sync call returns; it does not reap
// any async grandchildren either. The supervised child path's `taskkill /T`
// can still kill a blocked sync call and its children, so
// resolveCopilotWorkerTarget below keeps any entry whose own manifest budget
// is <= COPILOT_WORKER_MIN_TIMEOUT_MS on that child path instead of the
// Worker, trading its ~90ms Worker saving for a host timeout that cannot be
// overshot by a hung sync call. See docs/HOOKS.md "Worker routing".
const COPILOT_WORKER_MIN_TIMEOUT_MS = 3000;
const COPILOT_WORKER_HOOKS = new Set([
  'session-start.mjs',
  'project-memory-session.mjs',
  'wiki-session-start.mjs',
  'stale-run-reporter.mjs',
  'runs-reconciler.mjs',
  'permission-handler.mjs',
  'post-tool-use-failure.mjs',
  'subagent-tracker.mjs',
  'verify-deliverables.mjs',
  'pre-compact.mjs',
  'project-memory-precompact.mjs',
  'wiki-pre-compact.mjs',
  'context-guard-stop.mjs',
  'workflow-drift-guard.mjs',
  'persistent-mode.mjs',
  'budget-guard.mjs',
  'premium-budget.mjs',
  'code-simplifier.mjs',
]);

/**
 * Fork: the manifest hook when this generic hook may run in a Worker under
 * Copilot, else null (generic child path). Requires OMC_HOOK_EVENT, the
 * OMC_COPILOT_HOOK_WORKER=0 kill switch unset, an audited script at the exact
 * canonical trusted-root path, and a manifest entry (with these extra args)
 * whose event is OMC_HOOK_EVENT. Claude Code never sets OMC_HOOK_EVENT.
 */
function resolveCopilotWorkerTarget(resolution, extraArgs, env = process.env) {
  const hookEvent = env.OMC_HOOK_EVENT;
  const trustedRoot = resolution.trustedPluginRoot;
  if (!hookEvent || env.OMC_COPILOT_HOOK_WORKER === '0' || !trustedRoot) return null;
  try {
    const scriptName = basename(resolution.targetPath);
    if (!COPILOT_WORKER_HOOKS.has(scriptName)) return null;
    const canonicalTarget = normalizedComparisonPath(resolution.targetPath);
    if (!isContainedBy(normalizedComparisonPath(trustedRoot), canonicalTarget)) return null;
    if (canonicalTarget !== normalizedComparisonPath(join(trustedRoot, 'scripts', scriptName))) return null;
    const manifestHook = resolveHookTimeoutMsFromRoot(trustedRoot, resolution.targetPath, extraArgs);
    if (manifestHook?.event !== hookEvent) return null;
    // See COPILOT_WORKER_MIN_TIMEOUT_MS above: a tight manifest budget stays
    // on the supervised child path, where a blocked sync call cannot overshoot
    // the host timeout.
    if (manifestHook.timeoutMs <= COPILOT_WORKER_MIN_TIMEOUT_MS) return null;
    return manifestHook;
  } catch {
    return null;
  }
}

// options (fork): { argv, env } for the Copilot generic Worker path; the
// trusted and SessionEnd Worker callers pass none and keep upstream behaviour.
// { input, stdout, stderr } (fork, scripts/copilot/dispatch.cjs only): the
// payload bytes instead of process.stdin, and output sinks instead of the
// process streams.
async function runWorker(targetPath, manifestHook, timeoutMs, options = {}) {
  let worker;
  let terminal = false;
  let timer;
  let discardOutput = false;
  const stdout = [];
  const stderr = [];
  const stdoutDest = options.stdout || process.stdout;
  const stderrDest = options.stderr || process.stderr;
  const suppliedInput = Buffer.isBuffer(options.input) ? options.input : null;
  const sink = createProtocolSink({ stdout: options.stdout, stderr: options.stderr });
  sink.install();

  const cleanupInput = () => {
    if (!worker) return;
    if (!suppliedInput) process.stdin.unpipe(worker.stdin);
    worker.stdin.destroy();
  };
  const waitForOutputEnd = stream => stream.readableEnded
    ? Promise.resolve()
    : new Promise(resolve => stream.once('end', resolve));
  const forwardBuffers = async (workerError) => {
    if (stdout.length) await sink.write(stdoutDest, Buffer.concat(stdout));
    if (stderr.length) await sink.write(stderrDest, Buffer.concat(stderr));
    if (workerError) {
      const diagnostic = workerError.stack || workerError.message || String(workerError);
      await sink.write(stderrDest, Buffer.from(`${diagnostic}\n`));
    }
  };
  const waitForWorkerOutput = () => Promise.all([
    waitForOutputEnd(worker.stdout),
    waitForOutputEnd(worker.stderr),
  ]);

  try {
    return await new Promise((resolve) => {
      const finish = async (status, workerError) => {
        if (terminal) return;
        terminal = true;
        clearTimeout(timer);
        cleanupInput();
        if (worker) await waitForWorkerOutput();
        await forwardBuffers(workerError);
        sink.uninstall();
        resolve(status);
      };

      const budgetStartedAtMs = Date.now();
      timer = setTimeout(async () => {
        if (terminal) return;
        discardOutput = true;
        terminal = true;
        cleanupInput();
        try {
          await worker.terminate();
        } catch {
          // Termination is best-effort; the hook must still fail open.
        }
        await writeTimeoutDiagnostic(targetPath, manifestHook, timeoutMs, sink);
        sink.uninstall();
        // Also the SessionEnd foreground-budget path. Fork: fail-closed contract, see hookTimeoutStatus.
        resolve(hookTimeoutStatus());
      }, timeoutMs);

      try {
        worker = new Worker(WORKER_STDIN_BOOTSTRAP, {
          eval: true,
          stdin: true,
          stdout: true,
          stderr: true,
          env: { ...(options.env || process.env), ...hookBudgetEnv(timeoutMs, budgetStartedAtMs) },
          // Appended after [worker eval] → argv[1] is the hook path, argv[2..] the extra args.
          ...(options.argv && options.argv.length ? { argv: options.argv } : {}),
          workerData: { omcWorkerTarget: pathToFileURL(targetPath).href },
        });
        if (suppliedInput) worker.stdin.end(suppliedInput);
        else if (process.stdin.readableEnded) worker.stdin.end();
        else process.stdin.pipe(worker.stdin);
        worker.stdout.on('data', chunk => { if (!discardOutput) stdout.push(chunk); });
        worker.stderr.on('data', chunk => { if (!discardOutput) stderr.push(chunk); });
        worker.once('error', error => {
          void finish(1, error);
        });
        worker.once('exit', code => {
          void finish(code ?? 0);
        });
      } catch (error) {
        void finish(1, error);
      }
    });
  } finally {
    clearTimeout(timer);
  }
}

// Hook timing (opt-in): with OMC_HOOK_TIMING=1 (only the value 1) every hook run appends one row {ts, hook, ms} to hook-timing.jsonl
// in the Jev log directory (OMC_JEV_LOG_DIR, default ~/.omg/state/jev). The write is synchronous in the 'exit' handler, so it covers
// every way out that runs 'exit' handlers (worker, session end, generic child, timeout, process.exit, and on the generic path
// SIGTERM, SIGINT and SIGHUP, which that path handles). A process the OS kills (SIGKILL), and a SIGTERM, SIGINT or SIGHUP that reaches
// the worker or session-end path (no signal handler there), end without an 'exit' event and leave no row. ms is the uptime of the
// whole run.cjs process, node start included; hook is the script name plus its arguments (run.cjs does not read the hook event).
// A failed write is swallowed: nothing is printed and the exit code is never changed. Rotation follows OMC_JEV_LOG_MAX_MB like the
// other Jev logs (a canonical positive integer of MiB, otherwise off): a larger file is renamed to
// hook-timing-YYYYMMDD-HHmmss-<pid>.jsonl (UTC) before the append, and only the newest two renamed files are kept. Not called at all
// when the switch is off.
function startHookTiming(targetPath, args) {
  process.once('exit', () => {
    try {
      const ms = Math.round(process.uptime() * 1000);
      const hook = Array.from([basename(targetPath), ...args].join(' ').replace(/[\u0000-\u001f\u007f]/g, ' ')).slice(0, 200).join(''); // 200 code points, never a lone surrogate
      const fs = require('fs');
      const { homedir } = require('os');
      const dir = process.env.OMC_JEV_LOG_DIR || join(homedir(), '.omg', 'state', 'jev');
      fs.mkdirSync(dir, { recursive: true });
      const file = join(dir, 'hook-timing.jsonl');
      const rawMb = process.env.OMC_JEV_LOG_MAX_MB;
      const maxMb = typeof rawMb === 'string' && /^[1-9]\d*$/.test(rawMb) ? Number(rawMb) : 0;
      if (Number.isSafeInteger(maxMb) && maxMb > 0 && maxMb <= Math.floor(Number.MAX_SAFE_INTEGER / 1048576)) {
        try {
          if (fs.statSync(file).size > maxMb * 1048576) {
            const stamp = new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[-:]/g, '').replace('T', '-');
            const rotated = join(dir, `hook-timing-${stamp}-${process.pid}.jsonl`);
            if (!existsSync(rotated)) fs.renameSync(file, rotated);
            const old = fs.readdirSync(dir).filter((f) => /^hook-timing-\d{8}-\d{6}-\d+\.jsonl$/.test(f)).sort().slice(0, -2);
            for (const f of old) fs.unlinkSync(join(dir, f));
          }
        } catch { /* no file yet, a lost rename race or a failed delete: append anyway */ }
      }
      fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), hook, ms }) + '\n', 'utf8');
    } catch { /* fail-open: a timing row never changes the hook outcome */ }
  });
}

if (require.main === module) {
  const hookTiming = process.env.OMC_HOOK_TIMING === '1';
  ensureProcessDestGuards();
  const target = process.argv[2];
  if (target === '--generic-child-supervisor') {
    const supervisedTarget = process.argv[3];
    if (supervisedTarget) superviseGenericChild(supervisedTarget, process.argv.slice(4));
    else process.exitCode = 0;
  } else if (!target) {
    process.exit(0);
  } else {
    const resolution = resolveTarget(target);
    if (!resolution) {
      process.exitCode = 0;
    } else {
      const extraArgs = process.argv.slice(3);
      // Opt-in hook timing: one row per hook that starts, written at exit. A disabled
      // git guard exits before its hook starts (runResolvedHook's pre-check), so it writes no row.
      const guardOff = hookTiming && basename(resolution.targetPath) === 'git-guardrails.mjs' && resolveWorkerTarget(resolution, extraArgs) && gitGuardrailsPreCheck() === 0;
      if (hookTiming && !guardOff) startHookTiming(resolution.targetPath, extraArgs);
      runResolvedHook(resolution, extraArgs, { startedAtMs: performance.timeOrigin }).then(status => {
        process.exitCode = status;
      });
    }
  }
}

/**
 * Route one resolved hook to its runner and resolve to its exit status.
 * Fork: shared by the CLI entry above and scripts/copilot/dispatch.cjs.
 * `io` ({ input, stdout, stderr, onTimeout }) is passed only by the dispatcher;
 * the CLI entry passes only `startedAtMs` (its process start, which the
 * supervised child path counts against the inner timeout) and keeps process
 * stdin/stdout/stderr. The
 * supervised child path calls `onTimeout()` when the hook times out, so the
 * caller can drop stdout the child streamed before it hung.
 */
function runResolvedHook(resolution, extraArgs, io = {}) {
  const workerManifestHook = resolveWorkerTarget(resolution, extraArgs);
  if (workerManifestHook) {
    // Pre-check for git-guardrails: exit immediately if guard is disabled
    if (basename(resolution.targetPath) === 'git-guardrails.mjs' && gitGuardrailsPreCheck() === 0) {
      return Promise.resolve(0);
    }
    const workerTimeoutMs = resolveTrustedWorkerTimeoutMs(resolution.targetPath, workerManifestHook);
    return runWorker(resolution.targetPath, workerManifestHook, workerTimeoutMs, io);
  }
  const sessionEndManifestHook = resolveTrustedSessionEndTarget(resolution, extraArgs);
  if (sessionEndManifestHook) {
    // Half the manifest budget (floor 1000ms) on Claude Code, a flat 1500ms
    // under Copilot; see resolveSessionEndBudgetMs.
    const manifestTimeoutMs = resolveGenericTimeoutMs(sessionEndManifestHook);
    const budgetMs = resolveSessionEndBudgetMs(process.env, manifestTimeoutMs);
    const timeoutMs = Math.min(manifestTimeoutMs, budgetMs);
    return runWorker(resolution.targetPath, sessionEndManifestHook, timeoutMs, io);
  }
  const copilotWorkerHook = resolveCopilotWorkerTarget(resolution, extraArgs);
  if (copilotWorkerHook) {
    // Fork: Copilot generic hooks in a Worker, same timeout and owner-pid
    // env as runGenericChild; see COPILOT_WORKER_HOOKS.
    const timeoutMs = resolveGenericTimeoutMs(copilotWorkerHook);
    return runWorker(resolution.targetPath, copilotWorkerHook, timeoutMs, {
      ...io,
      argv: extraArgs,
      env: {
        ...process.env,
        OMC_SESSION_OWNER_PID: process.env.OMC_SESSION_OWNER_PID || String(process.ppid),
      },
    });
  }
  const manifestHook = resolveHookTimeoutMs(resolution.targetPath, extraArgs);
  const timeoutMs = resolveGenericTimeoutMs(manifestHook);
  return runGenericChild(resolution.targetPath, extraArgs, timeoutMs, manifestHook, io);
}

module.exports = {
  resolveInnerTimeoutMs,
  resolveTrustedWorkerTimeoutMs,
  resolveWorkerTarget,
  resolveHookTimeoutMs,
  resolveGenericTimeoutMs,
  resolveTimeoutCushionMs,
  desiredTimeoutCushionMs,
  platformTimeoutCushionMs,
  runGenericChild,
  resolveGenericChildCommand,
  resolveGenericChildStdio,
  releaseGenericChild,
  isClosedDestinationError,
  DEFAULT_GENERIC_TIMEOUT_MS,
  TIMEOUT_CUSHION_MS,
  HOOK_INNER_BUDGET_ENV,
  HOOK_INNER_BUDGET_START_ENV,
  hookBudgetEnv,
  WINDOWS_TIMEOUT_CUSHION_MS,
  WINDOWS_REAP_TIMEOUT_MS,
  MIN_HOOK_INNER_MS,
  MIN_HOOK_INNER_FRACTION,
  WINDOWS_GENERIC_STARTUP_MS,
  NESTED_OPERATION_TIMEOUT_MS,
  NESTED_OPERATION_MARGIN_MS,
  NESTED_INNER_FLOOR_MS,
  MAX_DECLARED_GENERIC_TIMEOUT_MS,
  resolveTrustedSessionEndTarget,
  resolveSessionEndBudgetMs,
  resolveCopilotWorkerTarget,
  COPILOT_WORKER_HOOKS,
  COPILOT_WORKER_MIN_TIMEOUT_MS,
  TRUSTED_WORKER_HOOKS,
  resolveTarget,
  runResolvedHook,
  captureProcessStartIdentity,
  reapTree,
};
