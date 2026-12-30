import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { getOmcRoot } from '../lib/worktree-paths.js';
import { pathToFileURL } from 'node:url';
import { IS_WIN, scaleTiming } from './helpers/platform.js';
import { clockedRunnerArgs, readRunnerClock, runnerClockEnv, runnerHangGuardMs } from './helpers/runner-clock.js';

const REPO_ROOT = process.cwd();
const RUN_CJS = join(REPO_ROOT, 'scripts', 'run.cjs');
const SESSION_END_SCRIPTS = [
  ['session-end', join(REPO_ROOT, 'scripts', 'session-end.mjs')],
] as const;
const IS_CI = process.env.CI === 'true' || process.env.CI === '1';
// Process-exit ceilings for #3477 (a SessionEnd runner that never exits).
// They are test bounds, not the shipped 300 ms foreground budget, which these
// tests widen through the test-only knob and which run-cjs-session-end-budget
// pins. POSIX developer machines keep the strict local bound. A Windows
// developer machine creates the runner and its Worker as slowly as a
// GitHub-hosted runner (busy hosts measured 0.5-2 s per process start), so
// win32 gets the hosted bound; a hang still overruns it. Measured on the
// runner's own clock (runUntilClose).
const HOSTED_BOUNDS = IS_CI || IS_WIN;
const COMMAND_CEILING_MS = scaleTiming(HOSTED_BOUNDS ? 1_500 : 500);
const SEQUENTIAL_CEILING_MS = scaleTiming(HOSTED_BOUNDS ? 3_000 : 1_000);
const HAS_GENERATED_DIST = existsSync(join(REPO_ROOT, 'dist', 'hooks', 'session-end', 'worker.js'));
const TEST_PRODUCER_GRACE_MS = '25';
// The worker's required actions have a 9s budget; allow that bounded contract
// plus process-startup/runner contention under the full suite.
const DETACHED_WORKER_CEILING_MS = IS_CI ? 25_000 : scaleTiming(5_000);
// Each manifest revision restarts this wait. A loaded local full suite slows
// the detached worker as much as a CI runner does, so both get the same window.
const WORKER_PROGRESS_WINDOW_MS = 10_000;
// Never below two progress windows, so the ceiling cannot cut a live window short.
// Also bounds the detached publisher's first manifest write, which has no progress to watch.
const WORKER_HARD_CEILING_MS = Math.max(DETACHED_WORKER_CEILING_MS, WORKER_PROGRESS_WINDOW_MS) * 2;
/** Default lock wait of withWikiLock (src/hooks/wiki/storage.ts). */
const WIKI_LOCK_WAIT_MS = 5_000;
const WIN_REAPER = [
  "const { rmSync } = require('node:fs');",
  'const deadline = Date.now() + 180_000;',
  'const attempt = () => {',
  '  try { rmSync(process.argv[1], { recursive: true, force: true }); }',
  '  catch { if (Date.now() < deadline) setTimeout(attempt, 2_000); }',
  '};',
  'attempt();',
].join('\n');

interface ExitResult {
  /** The runner's lifetime on its own clock (helpers/runner-clock.ts); -1 when it was killed. */
  elapsedMs: number;
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
}

function runUntilClose(
  script: string,
  cwd: string,
  input: string | undefined,
  ceilingMs = COMMAND_CEILING_MS,
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<ExitResult> {
  return new Promise((resolve) => {
    const clockFile = join(cwd, `runner-clock-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    const child = spawn(process.execPath, clockedRunnerArgs(RUN_CJS, script), {
      cwd,
      env: {
        ...process.env,
        HOME: cwd,
        USERPROFILE: cwd,
        ...extraEnv,
        CLAUDE_PLUGIN_ROOT: REPO_ROOT,
        COPILOT_HOME: join(cwd, '.claude'),
        ...runnerClockEnv(clockFile),
      },
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    });
    let timedOut = false;
    // Hang guard only; expectPromptExit checks the ceiling on the runner's clock.
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, runnerHangGuardMs(ceilingMs));

    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ elapsedMs: timedOut ? -1 : readRunnerClock(clockFile).lifetimeMs, code, signal, timedOut });
    });

    if (input !== undefined) child.stdin.end(input);
  });
}

function expectPromptExit(result: ExitResult, ceilingMs = COMMAND_CEILING_MS): void {
  expect(result.timedOut).toBe(false);
  expect(result.signal).toBeNull();
  expect(result.code).toBe(0);
  expect(result.elapsedMs).toBeLessThanOrEqual(ceilingMs);
}

function validSessionEndInput(cwd: string, sessionId: string): string {
  return JSON.stringify({
    session_id: sessionId,
    transcript_path: join(cwd, 'transcript.jsonl'),
    cwd,
    permission_mode: 'default',
    hook_event_name: 'SessionEnd',
    reason: 'clear',
  });
}

function configureDeferredAdapters(cwd: string): void {
  const configDir = join(cwd, '.claude');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, '.omc-config.json'), JSON.stringify({
    notifications: { enabled: true },
    stopHookCallbacks: { file: { enabled: true, path: join(cwd, 'callback.md'), format: 'markdown' } },
  }));
}

async function waitForTerminalCallback(cwd: string, sessionId: string): Promise<void> {
  const callbackPath = join(cwd, 'callback.md');
  const manifestPath = join(getOmcRoot(cwd), 'state', 'session-end-jobs', `${sessionId}.json`);
  let deadline = Date.now() + DETACHED_WORKER_CEILING_MS;
  const hardCeiling = Date.now() + WORKER_HARD_CEILING_MS;
  let lastRevision = -1;
  let lastPhase = '';

  while (Date.now() < deadline && Date.now() < hardCeiling) {
    if (existsSync(callbackPath) && existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
          phase: string;
          revision: number;
          owner: unknown;
          actions: Record<string, { status: string }>;
        };
        if (manifest.revision !== lastRevision || manifest.phase !== lastPhase) {
          lastRevision = manifest.revision;
          lastPhase = manifest.phase;
          deadline = Math.min(hardCeiling, Math.max(deadline, Date.now() + WORKER_PROGRESS_WINDOW_MS));
        }
        if (manifest.phase === 'complete' && manifest.owner === null && manifest.actions.callback?.status === 'completed') {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));
          return;
        }
      } catch {
        // Read or parse collision during concurrent atomic write; retry on next tick
      }
    } else if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as { phase: string; revision: number };
        if (manifest.revision !== lastRevision || manifest.phase !== lastPhase) {
          lastRevision = manifest.revision;
          lastPhase = manifest.phase;
          deadline = Math.min(hardCeiling, Math.max(deadline, Date.now() + WORKER_PROGRESS_WINDOW_MS));
        }
      } catch {
        // Read or parse collision
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  let manifest: { phase?: string; owner?: unknown; recoverableFailure?: { reason?: string }; actions?: Record<string, { status?: string; error?: string }> } | null = null;
  try {
    if (existsSync(manifestPath)) {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    }
  } catch {
    manifest = null;
  }
  const callback = manifest?.actions?.callback;
  // recoverableFailure.reason is the only record of why a non-terminal release
  // happened, so a CI-only failure must print it (issue #4076).
  throw new Error(`detached SessionEnd worker did not complete its callback: phase=${manifest?.phase ?? 'missing'} owner=${manifest?.owner === null ? 'none' : typeof manifest?.owner} callback=${callback?.status ?? 'missing'} error=${callback?.error ?? 'none'} release=${manifest?.recoverableFailure?.reason ?? 'unrecorded'} file=${existsSync(callbackPath)}`);
}

describe('SessionEnd run.cjs process exit regressions (#3477)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
    // A detached worker can still touch session-end-jobs during traversal.
    // Async rm retries ENOTEMPTY by re-reading the directory.
    for (const directory of tempDirs.splice(0)) {
      try {
        rmSync(directory, { recursive: true, force: true, maxRetries: 40, retryDelay: 25 });
      } catch (error) {
        // Windows cannot delete a directory that the detached SessionEnd worker still uses as
        // its cwd (it outlives the test by its producer grace), so a detached reaper retries.
        if (!IS_WIN) throw error;
        spawn(process.execPath, ['-e', WIN_REAPER, directory], { cwd: tmpdir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
      }
    }
  });

  function createProject(): string {
    const cwd = mkdtempSync(join(homedir(), 'omc-session-end-process-exit-'));
    tempDirs.push(cwd);
    vi.stubEnv('HOME', cwd);
    vi.stubEnv('USERPROFILE', cwd);
    vi.stubEnv('OMC_STATE_DIR', '');
    // Create a workspace marker so getOmcRoot uses this directory as the root
    writeFileSync(join(cwd, '.omc-workspace'), '');
    writeFileSync(join(cwd, 'transcript.jsonl'), '');
    mkdirSync(getOmcRoot(cwd), { recursive: true });
    return cwd;
  }

  it.each(SESSION_END_SCRIPTS)('%s exits with no bytes and an open stdin pipe', async (_name, script) => {
    // Allow the foreground budget to scale with the test ceiling plus startup overhead
    const ceilingMs = IS_CI ? 2_000 : 1_000;
    const result = await runUntilClose(script, createProject(), undefined, ceilingMs, {
      NODE_ENV: 'test',
      OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(Math.max(450, ceilingMs - 100)),
    });
    expectPromptExit(result, ceilingMs);
  });

  it.skipIf(!HAS_GENERATED_DIST).each(SESSION_END_SCRIPTS)('%s terminates a live manifest-lock contender within the foreground ceiling', async (_name, script) => {
    const cwd = createProject();
    const sessionId = `live-manifest-lock-${_name}`;
    const jobsDir = join(cwd, '.omg', 'state', 'session-end-jobs');
    mkdirSync(jobsDir, { recursive: true });
    writeFileSync(join(jobsDir, `${sessionId}.json.lock`), JSON.stringify({
      pid: process.pid, processStartIdentity: null, nonce: 'live-owner', createdAt: new Date().toISOString(),
    }));
    // Allow the foreground budget to scale with the test ceiling plus startup overhead
    const ceilingMs = IS_CI ? 2_000 : 1_000;
    expectPromptExit(await runUntilClose(script, cwd, validSessionEndInput(cwd, sessionId), ceilingMs, {
      NODE_ENV: 'test',
      OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(Math.max(450, ceilingMs - 100)),
    }), ceilingMs);
  });

  it.skipIf(!HAS_GENERATED_DIST).each(SESSION_END_SCRIPTS)('%s exits after promptly closed valid SessionEnd JSON with configured adapters', async (_name, script) => {
    const cwd = createProject();
    configureDeferredAdapters(cwd);
    const sessionId = `configured-${_name}`;

    // Preserve the outer process-exit bound while avoiding a load-dependent
    // fail-open when CI startup contention exceeds run.cjs's production 300ms
    // foreground budget before the durable manifest can be published.
    const result = await runUntilClose(
      script,
      cwd,
      validSessionEndInput(cwd, sessionId),
      COMMAND_CEILING_MS,
      {
        NODE_ENV: 'test',
        OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(Math.max(450, COMMAND_CEILING_MS - 50)),
      },
    );
    expectPromptExit(result);

    if (_name === 'session-end') {
      const manifestPath = join(getOmcRoot(cwd), 'state', 'session-end-jobs', `${sessionId}.json`);
      const deadline = Date.now() + scaleTiming(HOSTED_BOUNDS ? 1_000 : 250);
      while (!existsSync(manifestPath) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as { actions: Record<string, { phase: string }> };
      expect(manifest.actions.callback.phase).toBe('deferred-best-effort');
      expect(manifest.actions.notification.phase).toBe('deferred-best-effort');
    }
  });

  it.skipIf(!HAS_GENERATED_DIST)('keeps the detached worker alive through producer grace and exits terminally without SessionStart', async () => {
    const cwd = createProject();
    const sessionId = 'detached-worker-producer-grace';
    configureDeferredAdapters(cwd);

    expectPromptExit(await runUntilClose(
      join(REPO_ROOT, 'scripts', 'session-end.mjs'),
      cwd,
      validSessionEndInput(cwd, sessionId),
      COMMAND_CEILING_MS,
      {
        NODE_ENV: 'test',
        OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(Math.max(450, COMMAND_CEILING_MS - 50)),
        OMC_SESSION_END_TEST_PRODUCER_GRACE_MS: TEST_PRODUCER_GRACE_MS,
      },
    ));

    await waitForTerminalCallback(cwd, sessionId);
  }, IS_WIN ? 60_000 : undefined);

  it.skipIf(!HAS_GENERATED_DIST)('uses the generated dist closure: the shipped worker imports and can execute', async () => {
    const distWorker = join(REPO_ROOT, 'dist', 'hooks', 'session-end', 'worker.js');
    const distManifest = join(REPO_ROOT, 'dist', 'hooks', 'session-end', 'cleanup-manifest.js');
    expect(readFileSync(distWorker, 'utf8')).toContain("getProcessStartIdentity");

    const { prepareCoreManifest, sealCoreManifest, sealWikiManifest, mutateSessionEndJob, readSessionEndJob } =
      await import(pathToFileURL(distManifest).href) as typeof import('../hooks/session-end/cleanup-manifest.js');
    const { processSessionEndWorker } = await import(pathToFileURL(distWorker).href) as typeof import('../hooks/session-end/worker.js');
    const cwd = createProject();
    const sessionId = 'dist-worker-executes';
    expect(prepareCoreManifest(cwd, sessionId, {})).not.toBeNull();
    expect(sealCoreManifest(cwd, sessionId)).not.toBeNull();
    expect(sealWikiManifest(cwd, sessionId)).not.toBeNull();
    let manifest = readSessionEndJob(cwd, sessionId)!;
    for (const name of Object.keys(manifest.actions)) {
      manifest = mutateSessionEndJob(cwd, sessionId, manifest.revision, (job) => {
        const action = job.actions[name as keyof typeof job.actions];
        action.status = 'completed';
        action.runner = { attempt: 1, runnerNonce: `${name}-terminal`, phase: 'terminal', deadlineAt: new Date().toISOString() };
      })!;
    }

    await processSessionEndWorker({ directory: cwd, sessionId });
    expect(readSessionEndJob(cwd, sessionId)).toMatchObject({ phase: 'complete', owner: null });
  });

  it.skipIf(!HAS_GENERATED_DIST)('keeps configured callbacks, proxies, and custom CA out of the foreground process', async () => {
    const cwd = createProject();
    configureDeferredAdapters(cwd);
    const caPath = join(cwd, 'test-ca.pem');
    writeFileSync(caPath, 'not a certificate');

    const result = await runUntilClose(
      join(REPO_ROOT, 'scripts', 'session-end.mjs'),
      cwd,
      validSessionEndInput(cwd, 'configured-network-routing'),
      COMMAND_CEILING_MS,
      {
        HTTPS_PROXY: 'http://127.0.0.1:9',
        HTTP_PROXY: 'http://127.0.0.1:9',
        NODE_EXTRA_CA_CERTS: caPath,
        // The 300 ms foreground budget is not under test here; on a loaded host
        // it fails open before publishing, and no manifest ever appears.
        NODE_ENV: 'test',
        OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(Math.max(450, COMMAND_CEILING_MS - 50)),
      },
    );
    expectPromptExit(result);
    const manifestPath = join(getOmcRoot(cwd), 'state', 'session-end-jobs', 'configured-network-routing.json');
    const publicationDeadline = Date.now() + WORKER_HARD_CEILING_MS;
    while (!existsSync(manifestPath) && Date.now() < publicationDeadline) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { actions: Record<string, { phase: string }> };
    expect(manifest.actions.callback.phase).toBe('deferred-best-effort');
    expect(manifest.actions.notification.phase).toBe('deferred-best-effort');
  });

  it.skipIf(!HAS_GENERATED_DIST)('session-end exits without waiting for a live wiki lock', async () => {
    const cwd = createProject();
    configureDeferredAdapters(cwd);
    const wikiDir = join(getOmcRoot(cwd), 'wiki');
    mkdirSync(wikiDir, { recursive: true });
    writeFileSync(join(getOmcRoot(cwd), '.omc-config.json'), JSON.stringify({ wiki: { autoCapture: true } }));
    writeFileSync(join(wikiDir, '.wiki-lock.lock'), JSON.stringify({ pid: process.pid, timestamp: Date.now() }));

    // The runner gets more time than the 5 s wiki lock wait, so a hook that
    // waits for the lock overruns the ceiling instead of being cut off.
    const result = await runUntilClose(
      join(REPO_ROOT, 'scripts', 'session-end.mjs'),
      cwd,
      validSessionEndInput(cwd, 'wiki-live-lock'),
      WIKI_LOCK_WAIT_MS - 500,
      { NODE_ENV: 'test', OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(WIKI_LOCK_WAIT_MS * 2) },
    );
    expectPromptExit(result, WIKI_LOCK_WAIT_MS - 500);
    const job = JSON.parse(readFileSync(join(getOmcRoot(cwd), 'state', 'session-end-jobs', 'wiki-live-lock.json'), 'utf-8')) as { producers: { wiki: { state: string } } };
    expect(job.producers.wiki.state).toBe('sealed');
  });

  it('session-end loads the lean bootstraps, not the full SessionEnd index graph', () => {
    const script = readFileSync(join(REPO_ROOT, 'scripts', 'session-end.mjs'), 'utf-8');
    // The script may only load lean modules that already ship in the committed
    // dist closure (a new dist file would need an owner-signed artifact commit).
    const distImports = [...script.matchAll(/import\('(\.\.\/dist\/[^']+)'\)/g)].map((m) => m[1]).sort();
    expect(distImports).toEqual([
      '../dist/hooks/session-end/cleanup-manifest.js',
      '../dist/hooks/session-end/foreground-bootstrap.js',
      '../dist/hooks/wiki/session-hooks.js',
      '../dist/lib/worktree-paths.js',
    ]);
    expect(script).not.toContain('session-end/index.js');
    // The wiki intent is sealed before the core bootstrap, which starts the worker.
    const sealIndex = script.indexOf('sealWikiManifest(cwd, sessionId, intent');
    expect(sealIndex).toBeGreaterThanOrEqual(0);
    expect(script.indexOf('publishSessionEndBootstrap(frame')).toBeGreaterThan(sealIndex);
    const bootstrap = readFileSync(join(REPO_ROOT, 'src', 'hooks', 'session-end', 'wiki-foreground-bootstrap.ts'), 'utf-8');
    expect(bootstrap).not.toMatch(/from '\.\/index\.js'|import\('\.\/index\.js'\)/);
  });

  it.each([
    ['success', false],
    ['wiki failure', true],
  ] as const)('runSessionEndHook prepares core and spawns one worker on %s', async (_name, wikiFails) => {
    vi.resetModules();
    const cwd = createProject();
    const sessionId = wikiFails ? 'wiki-failure' : 'wiki-success';
    const input = JSON.parse(validSessionEndInput(cwd, sessionId));
    const readSessionEndFrame = vi.fn().mockResolvedValue({ status: 'ok', value: input });
    // Keep manifest paths real without invoking git for this temporary workspace.
    vi.doMock('../lib/worktree-paths.js', async (importOriginal) => ({
      ...await importOriginal<typeof import('../lib/worktree-paths.js')>(),
      resolveToWorktreeRoot: () => cwd,
    }));
    const buildWikiSessionEndCaptureIntent = vi.fn(() => {
      if (wikiFails) throw new Error('wiki intent failed');
      return undefined;
    });
    const { readSessionEndJob } = await import('../hooks/session-end/cleanup-manifest.js');
    const spawnSessionEndWorker = vi.fn(() => {
      const job = readSessionEndJob(cwd, sessionId);
      expect(job?.producers.core.state).toBe('prepared');
      expect(job?.producers.wiki.state).toBe(wikiFails ? 'absent' : 'no-op');
      return true;
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('node:worker_threads', () => ({ isMainThread: true }));
    vi.doMock('../../scripts/lib/stdin.mjs', () => ({ readSessionEndFrame }));
    vi.doMock('../../dist/hooks/wiki/session-hooks.js', () => ({ buildWikiSessionEndCaptureIntent }));
    vi.doMock('../../dist/hooks/session-end/cleanup-manifest.js', () => import('../hooks/session-end/cleanup-manifest.js'));
    vi.doMock('../../dist/lib/worktree-paths.js', () => import('../lib/worktree-paths.js'));
    vi.doMock('../../dist/hooks/session-end/foreground-bootstrap.js', () => import('../hooks/session-end/foreground-bootstrap.js'));
    vi.doMock('../hooks/session-end/worker.js', () => ({ spawnSessionEndWorker }));
    try {
      const scriptPath = join(REPO_ROOT, 'scripts', 'session-end.mjs');
      const { runSessionEndHook } = await import(scriptPath);
      await runSessionEndHook();
      expect(readSessionEndFrame).toHaveBeenCalledTimes(1);
      expect(buildWikiSessionEndCaptureIntent).toHaveBeenCalledExactlyOnceWith({ cwd, session_id: sessionId });
      expect(spawnSessionEndWorker).toHaveBeenCalledExactlyOnceWith({ directory: cwd, sessionId });
      const job = readSessionEndJob(cwd, sessionId);
      expect(job?.producers.core.state).toBe('prepared');
      expect(job?.producers.wiki.state).toBe(wikiFails ? 'absent' : 'no-op');
      expect(log).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ continue: true }));
      if (wikiFails) {
        expect(error).toHaveBeenCalledExactlyOnceWith('[session-end] Wiki capture intent not sealed:', 'wiki intent failed');
      } else {
        expect(error).not.toHaveBeenCalled();
        expect(job?.producers.wiki.sealedBy).toBe('wiki-producer');
        expect(job?.actions['wiki-capture'].status).toBe('completed');
      }
    } finally {
      log.mockRestore();
      error.mockRestore();
      vi.doUnmock('node:worker_threads');
      vi.doUnmock('../../scripts/lib/stdin.mjs');
      vi.doUnmock('../../dist/hooks/wiki/session-hooks.js');
      vi.doUnmock('../../dist/hooks/session-end/cleanup-manifest.js');
      vi.doUnmock('../../dist/lib/worktree-paths.js');
      vi.doUnmock('../../dist/hooks/session-end/foreground-bootstrap.js');
      vi.doUnmock('../hooks/session-end/worker.js');
      vi.doUnmock('../lib/worktree-paths.js');
      vi.resetModules();
    }
  });

  // End-to-end through run.cjs and the shipped dist: the wiki hook seals its
  // capture intent and the session-log page gets written. The foreground budget
  // is widened via the test-only knob so this stays independent of host speed;
  // the 300ms behaviour itself is pinned by the lean-import guard above and by
  // the seal-before-worker-load ordering tests in wiki-foreground-bootstrap.test.ts.
  // If the hook's own worker spawn is missed, the loop drives the recovery pass.
  it.skipIf(!HAS_GENERATED_DIST)('session-end seals its wiki capture intent and the session-log page is written', async () => {
    const distWorker = pathToFileURL(join(REPO_ROOT, 'dist', 'hooks', 'session-end', 'worker.js')).href;
    const { processSessionEndWorker } = await import(distWorker) as typeof import('../hooks/session-end/worker.js');

    for (let run = 0; run < 3; run += 1) {
      const cwd = createProject();
      mkdirSync(join(getOmcRoot(cwd), 'wiki'), { recursive: true });
      writeFileSync(join(getOmcRoot(cwd), '.omc-config.json'), JSON.stringify({ wiki: { autoCapture: true } }));
      const sessionId = `wiki-budget-${run}`;

      const result = await runUntilClose(
        join(REPO_ROOT, 'scripts', 'session-end.mjs'),
        cwd,
        validSessionEndInput(cwd, sessionId),
        DETACHED_WORKER_CEILING_MS,
        {
          NODE_ENV: 'test',
          OMC_SESSION_END_TEST_FOREGROUND_TIMEOUT_MS: String(DETACHED_WORKER_CEILING_MS - 500),
          OMC_SESSION_END_TEST_PRODUCER_GRACE_MS: TEST_PRODUCER_GRACE_MS,
        },
      );
      expectPromptExit(result, DETACHED_WORKER_CEILING_MS);

      const manifestPath = join(getOmcRoot(cwd), 'state', 'session-end-jobs', `${sessionId}.json`);
      type WikiJob = { phase: string; owner: unknown; producerGraceExpiresAt: string; producers: { wiki: { state: string; sealedBy?: string } }; actions: { 'wiki-capture': { status: string; payload: { filename?: string } } } };
      const readJob = (): WikiJob => JSON.parse(readFileSync(manifestPath, 'utf-8')) as WikiJob;
      const sealed = readJob();
      expect(sealed.producers.wiki).toMatchObject({ state: 'sealed', sealedBy: 'wiki-producer' });
      const filename = sealed.actions['wiki-capture'].payload.filename;
      expect(filename).toMatch(/^session-log-.*\.md$/);

      // Same hard ceiling as waitForTerminalCallback.
      const deadline = Date.now() + WORKER_HARD_CEILING_MS;
      let job = readJob();
      while (!(job.phase === 'complete' && job.owner === null) && Date.now() < deadline) {
        if (job.owner === null && Date.now() >= Date.parse(job.producerGraceExpiresAt)) {
          await processSessionEndWorker({ directory: cwd, sessionId });
        } else {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        try { job = readJob(); } catch { /* concurrent atomic write; retry */ }
      }
      expect(job.actions['wiki-capture'], `phase=${job.phase} owner=${job.owner === null ? 'none' : 'held'}`).toMatchObject({ status: 'completed' });
      expect(existsSync(join(getOmcRoot(cwd), 'wiki', filename!))).toBe(true);
    }
  }, IS_CI ? 120_000 : 60_000);

  it.skipIf(!HAS_GENERATED_DIST)('runs the SessionEnd pair sequentially within the combined foreground budget', async () => {
    const cwd = createProject();
    configureDeferredAdapters(cwd);
    let combinedMs = 0;

    for (const [name, script] of SESSION_END_SCRIPTS) {
      const result = await runUntilClose(script, cwd, validSessionEndInput(cwd, `sequential-${name}`));
      expectPromptExit(result);
      combinedMs += result.elapsedMs;
    }

    expect(combinedMs).toBeLessThanOrEqual(SEQUENTIAL_CEILING_MS);
  });
});
