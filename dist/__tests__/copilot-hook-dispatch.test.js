import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
/**
 * Fork (oh-my-copilot): scripts/copilot/dispatch.cjs runs every hook of one
 * (event, matcher) group of hooks/hooks.json in a single process and merges
 * the adapted outputs. These tests pin the argv encoding, the merge rules per
 * event, the exit-code precedence, the OMC_COPILOT_HOOK_DISPATCH=0 kill switch,
 * and output parity with the old one-process-per-hook path on real hooks.
 */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DISPATCH = join(REPO_ROOT, 'scripts', 'copilot', 'dispatch.cjs');
const ADAPTER = join(REPO_ROOT, 'scripts', 'lib', 'copilot-hook-adapter.cjs');
const RUN_CJS = join(REPO_ROOT, 'scripts', 'run.cjs');
const PROBE = join(REPO_ROOT, 'src', '__tests__', 'fixtures', 'copilot-hook-dispatch', 'probe.mjs');
const dispatcher = createRequire(import.meta.url)(DISPATCH);
const tempDirs = [];
afterEach(() => {
    for (const dir of tempDirs.splice(0))
        rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 25 });
});
function tempDir(prefix) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}
/** Process env without host or test switches that would change routing. */
function cleanEnv(extra) {
    const env = { ...process.env };
    for (const key of [
        'OMC_HOOK_EVENT', 'OMC_HOOK_FAIL_CLOSED', 'OMC_HOOK_STRICT', 'OMC_COPILOT_HOOK_WORKER', 'OMC_COPILOT_HOOK_DISPATCH',
        'OMC_SESSION_OWNER_PID', 'OMC_LANE_HOOKS', 'OMC_DEBUG_HOOKS', 'OMC_DEBUG', 'NODE_ENV', 'OMC_STATE_DIR', 'OMC_SESSION_END_BUDGET_MS',
    ])
        delete env[key];
    return { ...env, ...extra };
}
const json = (value) => `${JSON.stringify(value)}\n`;
const hook = (script, value, exitCode = 0) => ({
    script: `/p/scripts/${script}`,
    stdout: value === '' ? '' : typeof value === 'string' ? value : json(value),
    exitCode,
});
describe('dispatch argv encoding', () => {
    it.each([
        ['one hook', 'PreToolUse', [{ script: '/r/scripts/pre-tool-enforcer.mjs', args: [] }]],
        ['hooks with extra args', 'SubagentStop', [
                { script: '/r/scripts/subagent-tracker.mjs', args: ['stop'] },
                { script: '/r/scripts/verify-deliverables.mjs', args: [] },
            ]],
        ['paths with spaces and a dash arg', 'Stop', [
                { script: 'C:/Program Files/omg/scripts/a.mjs', args: ['-x', '--flag'] },
                { script: 'C:/Program Files/omg/scripts/b.mjs', args: [] },
                { script: '/c.mjs', args: ['start'] },
            ]],
    ])('round-trips %s', (_label, event, hooks) => {
        const argv = dispatcher.encodeDispatchArgv(event, hooks);
        expect(argv[0]).toBe(event);
        expect(argv.filter(arg => arg === dispatcher.HOOK_SEPARATOR)).toHaveLength(hooks.length - 1);
        expect(dispatcher.parseDispatchArgv(argv)).toEqual({ event, hooks });
    });
    it.each([
        [[]],
        [['stop']],
        [['Stop']],
        [['Stop', '--']],
        [['Stop', '--', '/a.mjs']],
        [['Stop', '/a.mjs', '--']],
        [['Stop', '/a.mjs', '--', '--', '/b.mjs']],
    ])('rejects malformed argv %j', (argv) => {
        expect(() => dispatcher.parseDispatchArgv(argv)).toThrow();
    });
    it('refuses to encode an argument it could not decode', () => {
        expect(() => dispatcher.encodeDispatchArgv('Stop', [{ script: '/a.mjs', args: ['--'] }])).toThrow();
        expect(() => dispatcher.encodeDispatchArgv('Stop', [{ script: '' }])).toThrow();
        expect(() => dispatcher.encodeDispatchArgv('Stop', [])).toThrow();
    });
});
describe('dispatch exit-code precedence', () => {
    it.each([
        [[], 0],
        [[0, 0, 0], 0],
        [[0, 2, 0], 2],
        [[1, 2], 2],
        [[2, 124, 1], 124],
        [[130, 124], 124],
        [[130, 1], 130],
    ])('%j -> %i', (codes, expected) => {
        expect(dispatcher.mergeExitCodes(codes)).toBe(expected);
    });
});
describe('dispatch merge rules', () => {
    it('passes a single non-empty output through byte for byte', () => {
        const raw = '{ "continue": true,  "suppressOutput": true }\n';
        const merged = dispatcher.mergeHookResults('Stop', [hook('a.mjs', ''), hook('b.mjs', raw), hook('c.mjs', '')]);
        expect(merged).toEqual({ stdout: raw, exitCode: 0, stderr: '' });
    });
    it('returns empty stdout when no hook printed anything', () => {
        expect(dispatcher.mergeHookResults('Stop', [hook('a.mjs', ''), hook('b.mjs', '')]).stdout).toBe('');
    });
    it('joins additionalContext (top level and hookSpecificOutput) in hook order', () => {
        const merged = dispatcher.mergeHookResults('SessionStart', [
            hook('a.mjs', { continue: true, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'one' }, additionalContext: 'one' }),
            hook('b.mjs', { continue: true, suppressOutput: true }),
            hook('c.mjs', { continue: true, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'two' }, additionalContext: 'two' }),
        ]);
        expect(JSON.parse(merged.stdout)).toEqual({
            continue: true,
            hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'one\ntwo' },
            additionalContext: 'one\ntwo',
        });
        expect(merged.exitCode).toBe(0);
    });
    it('joins systemMessage and keeps suppressOutput only when every output sets it', () => {
        const quiet = dispatcher.mergeHookResults('UserPromptSubmit', [
            hook('a.mjs', { continue: true, suppressOutput: true }),
            hook('b.mjs', { continue: true, suppressOutput: true }),
        ]);
        expect(quiet.stdout).toBe(json({ continue: true, suppressOutput: true }));
        const loud = dispatcher.mergeHookResults('PreCompact', [
            hook('a.mjs', { continue: true, systemMessage: 'first' }),
            hook('b.mjs', { continue: true, suppressOutput: true, systemMessage: 'second' }),
        ]);
        expect(JSON.parse(loud.stdout)).toEqual({ continue: true, systemMessage: 'first\nsecond' });
    });
    it('PreToolUse: any deny wins and keeps the first deny reason', () => {
        const deny = (reason) => ({
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason },
            permissionDecision: 'deny',
            permissionDecisionReason: reason,
        });
        const allow = {
            continue: true,
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'fine', additionalContext: 'ctx' },
            permissionDecision: 'allow',
            permissionDecisionReason: 'fine',
            additionalContext: 'ctx',
        };
        const merged = JSON.parse(dispatcher.mergeHookResults('PreToolUse', [
            hook('a.mjs', allow), hook('b.mjs', deny('first no')), hook('c.mjs', deny('second no')),
        ]).stdout);
        expect(merged.permissionDecision).toBe('deny');
        expect(merged.permissionDecisionReason).toBe('first no');
        expect(merged.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: 'first no', additionalContext: 'ctx' });
        expect(merged.additionalContext).toBe('ctx');
        const allowed = JSON.parse(dispatcher.mergeHookResults('PreToolUse', [hook('a.mjs', allow), hook('b.mjs', { continue: true })]).stdout);
        expect(allowed.permissionDecision).toBe('allow');
    });
    it('PermissionRequest: a later deny wins over an earlier allow at both shape levels', () => {
        const decision = (behavior, message, interrupt) => {
            const top = { behavior, message, ...(interrupt ? { interrupt } : {}) };
            return { ...top, hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { ...top } } };
        };
        const merged = JSON.parse(dispatcher.mergeHookResults('PermissionRequest', [
            hook('a.mjs', decision('allow', 'fine')), hook('b.mjs', decision('deny', 'first no', true)), hook('c.mjs', decision('deny', 'second no')),
        ]).stdout);
        expect(merged).toEqual(decision('deny', 'first no', true));
        const allowed = JSON.parse(dispatcher.mergeHookResults('PermissionRequest', [
            hook('a.mjs', decision('allow', 'fine')), hook('b.mjs', decision('allow', 'also fine')),
        ]).stdout);
        expect(allowed).toEqual(decision('allow', 'fine'));
    });
    describe.each(['Stop', 'SubagentStop'])('%s block merge', (event) => {
        it.each([
            {
                label: 'block + another hook\'s continue:false -> block with its reason',
                outputs: [{ decision: 'block', reason: 'ralph' }, { continue: false, stopReason: 'context full' }],
                expected: { decision: 'block', reason: 'ralph' },
                note: 'decision:block overrides continue:false of h1.mjs: context full',
            },
            {
                label: 'continue:false first, block later -> block still wins',
                outputs: [{ continue: false, stopReason: 'context full' }, { continue: true }, { decision: 'block', reason: 'ralph' }],
                expected: { continue: true, decision: 'block', reason: 'ralph' },
                note: 'decision:block overrides continue:false of h0.mjs: context full',
            },
            {
                label: 'block A + block B -> block with both reasons in hook order',
                outputs: [
                    { continue: true, suppressOutput: true },
                    { decision: 'block', reason: 'first reason' },
                    { decision: 'block', reason: 'second reason' },
                    { continue: true },
                ],
                expected: { continue: true, decision: 'block', reason: 'first reason\n\nsecond reason' },
                note: null,
            },
            {
                label: 'block without a reason next to a block with one -> the non-empty reason',
                outputs: [{ decision: 'block' }, { decision: 'block', reason: 'only reason' }],
                expected: { decision: 'block', reason: 'only reason' },
                note: null,
            },
            {
                label: 'continue:false alone -> unchanged, first stopReason',
                outputs: [{ continue: true }, { continue: false, stopReason: 'halt' }, { continue: false, stopReason: 'later' }],
                expected: { continue: false, stopReason: 'halt' },
                note: null,
            },
        ])('$label', ({ outputs, expected, note }) => {
            const merged = dispatcher.mergeHookResults(event, outputs.map((value, index) => hook(`h${index}.mjs`, value)));
            expect(JSON.parse(merged.stdout)).toEqual(expected);
            expect(merged.exitCode).toBe(0);
            if (note)
                expect(merged.stderr).toContain(`[omg-hook] ${event}: ${note}`);
            else
                expect(merged.stderr).toBe('');
        });
    });
    it('continue:false wins with its own stopReason on other events', () => {
        const merged = dispatcher.mergeHookResults('UserPromptSubmit', [
            hook('a.mjs', { continue: true, stopReason: 'unused' }),
            hook('b.mjs', { continue: false, stopReason: 'halt' }),
        ]);
        expect(JSON.parse(merged.stdout)).toEqual({ continue: false, stopReason: 'halt' });
    });
    it('PermissionRequest: exit 2 is kept', () => {
        const merged = dispatcher.mergeHookResults('PermissionRequest', [hook('a.mjs', '', 2), hook('b.mjs', { continue: true })]);
        expect(merged.exitCode).toBe(2);
        expect(merged.stdout).toBe(json({ continue: true }));
    });
    it('drops non-JSON stdout next to JSON output, and concatenates all-raw output', () => {
        const mixed = dispatcher.mergeHookResults('Stop', [
            hook('a.mjs', 'plain text'), hook('b.mjs', { continue: true }), hook('c.mjs', { continue: true }),
        ]);
        expect(mixed.stdout).toBe(json({ continue: true }));
        expect(mixed.stderr).toContain('dropped non-JSON stdout of a.mjs');
        expect(dispatcher.mergeHookResults('Stop', [hook('a.mjs', 'one'), hook('b.mjs', 'two\n')]).stdout).toBe('one\ntwo\n');
    });
    it('keeps the first value of any other key', () => {
        const merged = dispatcher.mergeHookResults('SubagentStart', [
            hook('a.mjs', { continue: true, extra: 1, hookSpecificOutput: { hookEventName: 'SubagentStart', agent_count: 1 } }),
            hook('b.mjs', { continue: true, extra: 2, hookSpecificOutput: { hookEventName: 'SubagentStart', agent_count: 9 } }),
        ]);
        expect(JSON.parse(merged.stdout)).toEqual({ continue: true, extra: 1, hookSpecificOutput: { hookEventName: 'SubagentStart', agent_count: 1 } });
    });
});
/**
 * A temp plugin: the probe under audited script names, plus a hooks/hooks.json
 * that gives each one its event and timeout. `not-audited.mjs` (1s) stays on
 * the supervised child path; the 5s audited names run in a Worker.
 */
function probePlugin() {
    const root = tempDir('omg-dispatch-plugin-');
    mkdirSync(join(root, 'scripts'), { recursive: true });
    mkdirSync(join(root, 'hooks'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'run.cjs'), '// plugin-root marker');
    for (const name of ['context-guard-stop.mjs', 'budget-guard.mjs', 'persistent-mode.mjs', 'not-audited.mjs', 'subagent-tracker.mjs', 'pre-tool-enforcer.mjs', 'prompt-probe.mjs', 'permission-handler.mjs']) {
        copyFileSync(PROBE, join(root, 'scripts', name));
    }
    const command = (script) => `node "\${CLAUDE_PLUGIN_ROOT}"/scripts/run.cjs "\${CLAUDE_PLUGIN_ROOT}"/scripts/${script}`;
    writeFileSync(join(root, 'hooks', 'hooks.json'), JSON.stringify({
        hooks: {
            Stop: [{ matcher: '*', hooks: [
                        { type: 'command', command: command('context-guard-stop.mjs'), timeout: 5 },
                        { type: 'command', command: command('not-audited.mjs'), timeout: 1 },
                        { type: 'command', command: command('budget-guard.mjs'), timeout: 5 },
                        { type: 'command', command: command('persistent-mode.mjs'), timeout: 5 },
                    ] }],
            SubagentStart: [{ matcher: '*', hooks: [{ type: 'command', command: `${command('subagent-tracker.mjs')} start`, timeout: 5 }] }],
            PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: command('pre-tool-enforcer.mjs'), timeout: 5 }] }],
            UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command: command('prompt-probe.mjs'), timeout: 5 }] }],
        },
    }));
    return root;
}
function runDispatch(root, event, scripts, payload, extra = {}) {
    const trace = join(tempDir('omg-dispatch-trace-'), 'trace.jsonl');
    const hooks = scripts.map(([script, ...args]) => ({ script: join(root, 'scripts', script), args }));
    const result = spawnSync(process.execPath, ['--require', ADAPTER, DISPATCH, ...dispatcher.encodeDispatchArgv(event, hooks)], {
        encoding: 'utf8',
        env: cleanEnv({ CLAUDE_PLUGIN_ROOT: root, OMC_HOOK_EVENT: event, ...extra }),
        input: JSON.stringify({ ...payload, trace }),
        timeout: 60_000,
        windowsHide: true,
    });
    const traces = existsSync(trace)
        ? readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
        : [];
    return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', traces, pid: result.pid };
}
const STOP_SCRIPTS = [['context-guard-stop.mjs'], ['not-audited.mjs'], ['budget-guard.mjs'], ['persistent-mode.mjs']];
describe('dispatch.cjs end to end (probe plugin)', () => {
    it('runs every hook in order with the same stdin and merges the adapted outputs', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'Stop', STOP_SCRIPTS, {
            marker: 'stdin-ok',
            hooks: {
                'context-guard-stop.mjs': { stdout: { continue: true, suppressOutput: true } },
                // Claude-shaped exit 2: the adapter turns it into decision:block per hook.
                'not-audited.mjs': { exitCode: 2, stderr: 'from stderr\n' },
                'budget-guard.mjs': { stdout: { decision: 'block', reason: 'second block' } },
                'persistent-mode.mjs': { stdout: { continue: true } },
            },
        });
        expect(result.status, result.stderr).toBe(0);
        // Both blocks survive, reasons in hook order.
        expect(JSON.parse(result.stdout)).toEqual({ continue: true, decision: 'block', reason: 'from stderr\n\nsecond block' });
        expect(result.traces.map(t => t.name)).toEqual(STOP_SCRIPTS.map(([script]) => script));
        expect(result.traces.every(t => t.marker === 'stdin-ok' && t.event === 'Stop')).toBe(true);
        // Worker hooks share the dispatcher process; the <=3s hook ran as a supervised child.
        const byName = Object.fromEntries(result.traces.map(t => [t.name, t]));
        expect(byName['context-guard-stop.mjs'].isMainThread).toBe(false);
        expect(byName['budget-guard.mjs'].pid).toBe(byName['context-guard-stop.mjs'].pid);
        expect(byName['not-audited.mjs'].isMainThread).toBe(true);
        expect(byName['not-audited.mjs'].pid).not.toBe(byName['context-guard-stop.mjs'].pid);
        expect(result.stderr).toContain('from stderr');
    }, 60_000);
    it('passes extra script args into the hook argv', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'SubagentStart', [['subagent-tracker.mjs', 'start']], {
            hooks: { 'subagent-tracker.mjs': { stdout: { continue: true } } },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.traces).toHaveLength(1);
        expect(result.traces[0]).toMatchObject({ isMainThread: false, argv: ['start'] });
    });
    it('fails open by default: a non-zero hook becomes 0 with an [omg-hook] line, later hooks still run', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'Stop', STOP_SCRIPTS, {
            hooks: { 'context-guard-stop.mjs': { exitCode: 7 }, 'persistent-mode.mjs': { stdout: { continue: true } } },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain('[omg-hook] Stop internal error: context-guard-stop.mjs exited 7; failing open');
        expect(result.traces).toHaveLength(STOP_SCRIPTS.length);
        expect(result.stdout).toBe(json({ continue: true }));
    }, 60_000);
    it('under OMC_HOOK_FAIL_CLOSED=1 exits with the worst code, 124 (timeout) above all', () => {
        const root = probePlugin();
        const worst = runDispatch(root, 'Stop', STOP_SCRIPTS, {
            hooks: { 'context-guard-stop.mjs': { exitCode: 7 }, 'budget-guard.mjs': { exitCode: 3 } },
        }, { OMC_HOOK_FAIL_CLOSED: '1' });
        expect(worst.status, worst.stderr).toBe(7);
        const timedOut = runDispatch(root, 'Stop', STOP_SCRIPTS, {
            hooks: {
                'context-guard-stop.mjs': { exitCode: 7 },
                'not-audited.mjs': { hang: true },
                'persistent-mode.mjs': { stdout: { decision: 'block', reason: 'after the timeout' } },
            },
        }, { OMC_HOOK_FAIL_CLOSED: '1' });
        expect(timedOut.status, timedOut.stderr).toBe(124);
        expect(timedOut.stderr).toMatch(/\[run\.cjs\] Hook not-audited\.mjs timed out after \d+ms; exiting fail-closed \(124\)/);
        // The hook after the timeout still ran and its block still reaches the host.
        expect(JSON.parse(timedOut.stdout)).toEqual({ decision: 'block', reason: 'after the timeout' });
        const open = runDispatch(root, 'Stop', STOP_SCRIPTS, { hooks: { 'not-audited.mjs': { hang: true } } });
        expect(open.status, open.stderr).toBe(0);
        expect(open.stderr).toContain('exiting fail-open');
    }, 60_000);
    it('drops JSON a supervised-child hook printed before it hung past its timeout (Worker parity)', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'Stop', STOP_SCRIPTS, {
            hooks: {
                'not-audited.mjs': { stdout: { decision: 'block', reason: 'printed before the hang' }, hang: true },
                'persistent-mode.mjs': { stdout: { continue: true } },
            },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toMatch(/\[run\.cjs\] Hook not-audited\.mjs timed out after \d+ms; exiting fail-open/);
        expect(result.stdout).toBe(json({ continue: true }));
        expect(result.traces.map(t => t.name)).toEqual(STOP_SCRIPTS.map(([script]) => script));
    }, 60_000);
    it('PreToolUse: a deny from the adapter-shaped exit 2 reaches the host as a deny', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'PreToolUse', [['pre-tool-enforcer.mjs']], {
            hooks: { 'pre-tool-enforcer.mjs': { exitCode: 2, stderr: 'not allowed' } },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: 'not allowed' });
    });
    it('skips a directory target with the adapter note and still runs the others', () => {
        const root = probePlugin();
        mkdirSync(join(root, 'scripts', 'dir.mjs'));
        const result = runDispatch(root, 'Stop', [['dir.mjs'], ['persistent-mode.mjs']], {
            hooks: { 'persistent-mode.mjs': { stdout: { continue: true } } },
        });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stderr).toContain('[omg-hook] Stop: hook target is not a file:');
        expect(result.traces.map(t => t.name)).toEqual(['persistent-mode.mjs']);
    });
    it('a malformed argv fails open, or 1 under OMC_HOOK_FAIL_CLOSED=1', () => {
        for (const [extra, status] of [[{}, 0], [{ OMC_HOOK_FAIL_CLOSED: '1' }, 1]]) {
            const result = spawnSync(process.execPath, ['--require', ADAPTER, DISPATCH, 'Stop'], {
                encoding: 'utf8', env: cleanEnv({ OMC_HOOK_EVENT: 'Stop', ...extra }), input: '{}', timeout: 30_000, windowsHide: true,
            });
            expect(result.status, result.stderr).toBe(status);
            expect(result.stderr).toContain('[omg-hook] dispatch: no hook scripts');
            expect(result.stdout).toBe('');
        }
    });
    it('OMC_COPILOT_HOOK_DISPATCH=0 runs one process per hook and merges to the same output', () => {
        const root = probePlugin();
        const payload = {
            marker: 'stdin-ok',
            hooks: {
                'context-guard-stop.mjs': { stdout: { continue: true, hookSpecificOutput: { hookEventName: 'Stop', additionalContext: 'a' } } },
                'not-audited.mjs': { stdout: { continue: true, suppressOutput: true } },
                'budget-guard.mjs': { stdout: { decision: 'block', reason: 'first block' } },
                'persistent-mode.mjs': { exitCode: 2, stderr: 'second block' },
            },
        };
        const dispatched = runDispatch(root, 'Stop', STOP_SCRIPTS, payload);
        const perHook = runDispatch(root, 'Stop', STOP_SCRIPTS, payload, { OMC_COPILOT_HOOK_DISPATCH: '0' });
        // The session owner is the host (here: this test process), never the dispatcher.
        for (const trace of [...dispatched.traces, ...perHook.traces])
            expect(trace.owner, trace.name).toBe(String(process.pid));
        expect(perHook.status, perHook.stderr).toBe(dispatched.status);
        expect(perHook.stdout).toBe(dispatched.stdout);
        expect(JSON.parse(perHook.stdout)).toMatchObject({ decision: 'block', reason: 'first block\n\nsecond block', additionalContext: 'a' });
        expect(perHook.traces.map(t => t.name)).toEqual(STOP_SCRIPTS.map(([script]) => script));
        expect(new Set(perHook.traces.map(t => t.pid)).size).toBe(STOP_SCRIPTS.length);
        expect(perHook.traces.every(t => t.marker === 'stdin-ok')).toBe(true);
        expect(new Set(dispatched.traces.map(t => t.pid)).size).toBeLessThan(STOP_SCRIPTS.length);
    }, 60_000);
});
const LIVE = JSON.parse(readFileSync(join(REPO_ROOT, 'src', '__tests__', 'fixtures', 'copilot-live-payloads', 'cli-1.0.91.json'), 'utf8'));
describe('dispatch payload normalization (recorded Copilot CLI 1.0.91 payloads)', () => {
    it('hands every hook the Claude field names next to the Copilot ones', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'SubagentStart', [['subagent-tracker.mjs', 'start']], { ...LIVE.SubagentStart, traceInput: true });
        expect(result.status, result.stderr).toBe(0);
        const input = result.traces[0].input;
        expect(input).toMatchObject({
            sessionId: LIVE.SubagentStart.sessionId,
            session_id: LIVE.SubagentStart.sessionId,
            transcript_path: LIVE.SubagentStart.transcriptPath,
            hook_event_name: 'SubagentStart',
            agentName: 'explore',
        });
    }, 60_000);
    it('rewrites skill and plugin MCP tool names for PreToolUse hooks', () => {
        const root = probePlugin();
        const skill = runDispatch(root, 'PreToolUse', [['pre-tool-enforcer.mjs']], { ...LIVE['PreToolUse.skill'], traceInput: true });
        expect(skill.traces[0].input).toMatchObject({ tool_name: 'Skill', tool_input: { skill: 'cancel' } });
        const mcp = runDispatch(root, 'PreToolUse', [['pre-tool-enforcer.mjs']], { ...LIVE['PreToolUse.mcp'], traceInput: true });
        expect(mcp.traces[0].input).toMatchObject({ tool_name: 'mcp__t__state_read' });
    }, 60_000);
    it('passes non-JSON stdin through unchanged', () => {
        const { input, payload } = dispatcher.normalizeInput('Stop', Buffer.from('not json'));
        expect(input.toString()).toBe('not json');
        expect(payload).toBeNull();
    });
});
describe('PermissionRequest end to end (real permission-handler, recorded payloads)', () => {
    function runPermission(payload) {
        const base = tempDir('omg-dispatch-permission-');
        const cwd = join(base, 'p');
        const home = join(base, 'h');
        mkdirSync(cwd);
        mkdirSync(home);
        execFileSync('git', ['init', '-q'], { cwd, windowsHide: true });
        const argv = dispatcher.encodeDispatchArgv('PermissionRequest', [{ script: join(REPO_ROOT, 'scripts', 'permission-handler.mjs') }]);
        const result = spawnSync(process.execPath, ['--require', ADAPTER, DISPATCH, ...argv], {
            cwd,
            env: cleanEnv({ HOME: home, USERPROFILE: home, COPILOT_HOME: home, CLAUDE_CONFIG_DIR: home, CLAUDE_PLUGIN_ROOT: REPO_ROOT, OMC_HOOK_EVENT: 'PermissionRequest' }),
            input: JSON.stringify({ ...payload, cwd }),
            encoding: 'utf8',
            timeout: 60_000,
            windowsHide: true,
        });
        return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
    }
    const shell = LIVE['PermissionRequest.shell'];
    it('answers a safe powershell command with the Copilot allow shape', () => {
        const result = runPermission({ ...shell, toolInput: { command: 'git status' } });
        expect(result.status, result.stderr).toBe(0);
        // Upstream (#5163 era) dropped the reason from the allow decision, so the Copilot answer carries no message.
        expect(JSON.parse(result.stdout)).toEqual({
            behavior: 'allow',
            hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } },
        });
    }, 60_000);
    it.each([
        ['the recorded command (not auto-approved)', shell],
        ['a plugin MCP tool', LIVE['PermissionRequest.mcp']],
    ])('emits nothing for %s, so Copilot asks as usual', (_label, payload) => {
        const result = runPermission(payload);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe('');
    }, 60_000);
});
describe('dispatch systemMessage handoff (Stop -> next UserPromptSubmit)', () => {
    const sessionId = '61b74574-b97a-4c2c-82f6-4d89613496df';
    it('stores a non-blocking Stop systemMessage and injects it once into the next prompt', () => {
        const root = probePlugin();
        const stateDir = tempDir('omg-dispatch-handoff-');
        const cwd = tempDir('omg-dispatch-handoff-cwd-');
        const env = { COPILOT_HOME: stateDir };
        const pendingFile = join(stateDir, 'projects', '.omg-pending-context', `${sessionId}.json`);
        const stop = runDispatch(root, 'Stop', [['budget-guard.mjs']], {
            session_id: sessionId, cwd,
            hooks: { 'budget-guard.mjs': { stdout: { continue: true, systemMessage: '[BUDGET] ralph run at 90%' } } },
        }, env);
        expect(stop.status, stop.stderr).toBe(0);
        expect(JSON.parse(stop.stdout)).toEqual({ continue: true });
        expect(JSON.parse(readFileSync(pendingFile, 'utf8'))).toEqual({ messages: ['[BUDGET] ralph run at 90%'] });
        const prompt = { session_id: sessionId, cwd, hooks: { 'prompt-probe.mjs': { stdout: { additionalContext: 'keyword context' } } } };
        const first = runDispatch(root, 'UserPromptSubmit', [['prompt-probe.mjs']], prompt, env);
        expect(first.status, first.stderr).toBe(0);
        expect(JSON.parse(first.stdout)).toEqual({ additionalContext: '[BUDGET] ralph run at 90%\nkeyword context' });
        expect(existsSync(pendingFile)).toBe(false);
        const second = runDispatch(root, 'UserPromptSubmit', [['prompt-probe.mjs']], prompt, env);
        expect(JSON.parse(second.stdout)).toEqual({ additionalContext: 'keyword context' });
    }, 60_000);
    it('appends the systemMessage to a block reason from another hook', () => {
        const root = probePlugin();
        const result = runDispatch(root, 'Stop', [['persistent-mode.mjs'], ['budget-guard.mjs']], {
            session_id: sessionId,
            hooks: {
                'persistent-mode.mjs': { stdout: { decision: 'block', reason: 'The boulder never stops' } },
                'budget-guard.mjs': { stdout: { continue: true, systemMessage: '[BUDGET] at 90%' } },
            },
        }, { COPILOT_HOME: tempDir('omg-dispatch-handoff-') });
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({ decision: 'block', reason: 'The boulder never stops\n\n[BUDGET] at 90%', continue: true });
    }, 60_000);
    it('stores nothing for a subagent Stop (child session id, parent transcript)', () => {
        const root = probePlugin();
        const stateDir = tempDir('omg-dispatch-handoff-');
        const parentId = 'ad86cfd2-c9aa-49bd-a886-811317997b19';
        const childId = 'ece89723-4efa-45e2-8786-92dbe14ac85a';
        const stop = runDispatch(root, 'Stop', [['budget-guard.mjs']], {
            session_id: childId,
            transcript_path: join(stateDir, 'session-state', parentId, 'events.jsonl'),
            hooks: { 'budget-guard.mjs': { stdout: { continue: true, systemMessage: '[BUDGET] at 90%' } } },
        }, { COPILOT_HOME: stateDir });
        expect(stop.status, stop.stderr).toBe(0);
        expect(existsSync(join(stateDir, 'projects', '.omg-pending-context'))).toBe(false);
        // The parent's own Stop (matching transcript) still hands off.
        runDispatch(root, 'Stop', [['budget-guard.mjs']], {
            session_id: parentId,
            transcript_path: join(stateDir, 'session-state', parentId, 'events.jsonl'),
            hooks: { 'budget-guard.mjs': { stdout: { continue: true, systemMessage: '[BUDGET] at 90%' } } },
        }, { COPILOT_HOME: stateDir });
        expect(readdirSync(join(stateDir, 'projects', '.omg-pending-context'))).toEqual([`${parentId}.json`]);
    }, 60_000);
    it('SessionEnd prunes pending files older than 24 hours and keeps fresh ones', () => {
        const root = probePlugin();
        const stateDir = tempDir('omg-dispatch-handoff-');
        const dir = join(stateDir, 'projects', '.omg-pending-context');
        mkdirSync(dir, { recursive: true });
        const stale = join(dir, 'stale-session.json');
        const fresh = join(dir, 'fresh-session.json');
        writeFileSync(stale, JSON.stringify({ messages: ['old'] }));
        writeFileSync(fresh, JSON.stringify({ messages: ['new'] }));
        const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
        utimesSync(stale, twoDaysAgo, twoDaysAgo);
        const end = runDispatch(root, 'SessionEnd', [['session-end.mjs']], {
            session_id: sessionId, hooks: { 'session-end.mjs': { stdout: { continue: true } } },
        }, { COPILOT_HOME: stateDir });
        expect(end.status, end.stderr).toBe(0);
        expect(existsSync(stale)).toBe(false);
        expect(existsSync(fresh)).toBe(true);
    }, 60_000);
});
describe('lane hook set (OMC_LANE_HOOKS=minimal)', () => {
    const LANE = { OMC_LANE_HOOKS: 'minimal' };
    const block = { decision: 'block', reason: 'should not run' };
    it('keeps only the PreToolUse guards and the PermissionRequest handler', () => {
        expect([...dispatcher.LANE_HOOK_EVENTS].sort()).toEqual(['PermissionRequest', 'PreToolUse']);
        expect(dispatcher.laneSkipsEvent('Stop', LANE)).toBe(true);
        expect(dispatcher.laneSkipsEvent('PreToolUse', LANE)).toBe(false);
        // Only the exact value turns it on; outside a lane every event runs.
        expect(dispatcher.laneSkipsEvent('Stop', { OMC_LANE_HOOKS: '1' })).toBe(false);
        expect(dispatcher.laneSkipsEvent('Stop', {})).toBe(false);
    });
    it('every security hook of the generated manifest sits in a kept event', () => {
        const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'copilot', 'hooks.json'), 'utf8'));
        const kept = Object.entries(manifest.hooks)
            .filter(([event]) => dispatcher.LANE_HOOK_EVENTS.has(event))
            .flatMap(([, entries]) => entries.flatMap((entry) => entry.args.map((arg) => basename(arg))));
        expect(kept).toEqual(expect.arrayContaining(['pre-tool-enforcer.mjs', 'git-guardrails.mjs', 'permission-handler.mjs']));
    });
    it('the scripts on dropped events are exactly the audited advisory set', () => {
        const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'copilot', 'hooks.json'), 'utf8'));
        const dropped = {};
        for (const [event, entries] of Object.entries(manifest.hooks)) {
            if (dispatcher.LANE_HOOK_EVENTS.has(event))
                continue;
            dropped[event] = entries.flatMap((entry) => entry.args.filter((arg) => arg.endsWith('.mjs')).map((arg) => basename(arg)));
        }
        // Audited as advisory (context, bookkeeping, notifications), so a lane may skip them.
        // A hook added later to a dropped event fails this test until someone classifies it:
        // list it here if it is advisory, or move it to a kept event (and LANE_HOOK_EVENTS) if
        // it is a guard.
        expect(dropped).toEqual({
            UserPromptSubmit: ['keyword-detector.mjs', 'skill-injector.mjs', 'premium-budget.mjs'],
            SessionStart: ['session-start.mjs', 'project-memory-session.mjs', 'wiki-session-start.mjs', 'stale-run-reporter.mjs', 'runs-reconciler.mjs', 'premium-budget.mjs'],
            PostToolUse: ['post-tool-verifier.mjs', 'project-memory-posttool.mjs', 'post-tool-rules-injector.mjs', 'post-tool-directory-context-injector.mjs'],
            PostToolUseFailure: ['post-tool-use-failure.mjs'],
            SubagentStart: ['subagent-tracker.mjs'],
            SubagentStop: ['subagent-tracker.mjs', 'verify-deliverables.mjs'],
            PreCompact: ['pre-compact.mjs', 'project-memory-precompact.mjs', 'wiki-pre-compact.mjs'],
            Stop: ['context-guard-stop.mjs', 'workflow-drift-guard.mjs', 'persistent-mode.mjs', 'budget-guard.mjs', 'premium-budget.mjs', 'code-simplifier.mjs'],
            SessionEnd: ['session-end.mjs', 'wiki-session-end.mjs'],
            Notification: ['notification.mjs'],
        });
    });
    it.each(['Stop', 'UserPromptSubmit', 'SubagentStart'])('%s runs no hook and prints nothing', (event) => {
        const root = probePlugin();
        const scripts = event === 'Stop' ? STOP_SCRIPTS : event === 'SubagentStart' ? [['subagent-tracker.mjs', 'start']] : [['prompt-probe.mjs']];
        const hooks = Object.fromEntries(scripts.map(([script]) => [script, { stdout: block }]));
        const result = runDispatch(root, event, scripts, { hooks }, LANE);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toBe('');
        expect(result.traces).toEqual([]);
    });
    it('PreToolUse still runs its guard and its deny reaches the host', () => {
        const root = probePlugin();
        const deny = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'guarded' } };
        const result = runDispatch(root, 'PreToolUse', [['pre-tool-enforcer.mjs']], { hooks: { 'pre-tool-enforcer.mjs': { stdout: deny } } }, LANE);
        expect(result.status, result.stderr).toBe(0);
        expect(result.traces.map((t) => t.name)).toEqual(['pre-tool-enforcer.mjs']);
        expect(result.stdout).toContain('guarded');
        expect(result.stdout).toContain('deny');
    });
    it('PermissionRequest still runs its handler and its decision reaches the host', () => {
        const root = probePlugin();
        const deny = { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'guarded-permission' } } };
        const result = runDispatch(root, 'PermissionRequest', [['permission-handler.mjs']], { hooks: { 'permission-handler.mjs': { stdout: deny } } }, LANE);
        expect(result.status, result.stderr).toBe(0);
        expect(result.traces.map((t) => t.name)).toEqual(['permission-handler.mjs']);
        expect(result.stdout).toContain('guarded-permission');
        expect(result.stdout).toContain('deny');
    });
    it('OMC_LANE_PLUGIN_MIRROR=1 (the lane plugin dir) points CLAUDE_PLUGIN_ROOT back at the dispatcher\'s own plugin root; without it the host value stays', () => {
        const root = probePlugin();
        const probe = join(root, 'scripts', 'root-probe.cjs');
        const out = join(tempDir('omg-dispatch-root-'), 'root.txt');
        writeFileSync(probe, `require('fs').writeFileSync(${JSON.stringify(out)}, process.env.CLAUDE_PLUGIN_ROOT || '');`);
        const mirrored = runDispatch(root, 'PreToolUse', [['root-probe.cjs']], {}, { ...LANE, OMC_LANE_PLUGIN_MIRROR: '1' });
        expect(mirrored.status, mirrored.stderr).toBe(0);
        expect(readFileSync(out, 'utf8')).toBe(REPO_ROOT);
        const plain = runDispatch(root, 'PreToolUse', [['root-probe.cjs']], {}, LANE);
        expect(plain.status, plain.stderr).toBe(0);
        expect(readFileSync(out, 'utf8')).toBe(root);
    });
    it('without the variable (or another value) a dropped event still runs every hook', () => {
        const root = probePlugin();
        for (const extra of [{}, { OMC_LANE_HOOKS: '1' }]) {
            const result = runDispatch(root, 'Stop', STOP_SCRIPTS, { hooks: { 'budget-guard.mjs': { stdout: block } } }, extra);
            expect(result.status, result.stderr).toBe(0);
            expect(result.traces.map((t) => t.name)).toEqual(STOP_SCRIPTS.map(([script]) => script));
            expect(JSON.parse(result.stdout)).toMatchObject(block);
        }
    }, 60_000);
});
describe('dispatch per-hook isolation', () => {
    /**
     * run.cjs is the same CommonJS module instance dispatch.cjs requires, so
     * patching its exports reaches the in-process runner. b.mjs throws while its
     * target resolves (as an unreadable target would); c.mjs rejects inside the
     * runner; a.mjs and d.mjs print context.
     */
    async function dispatchWithFailures(failClosed) {
        const runCjs = createRequire(import.meta.url)(RUN_CJS);
        const dir = tempDir('omg-dispatch-isolation-');
        const hooks = ['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs'].map((name) => {
            writeFileSync(join(dir, name), '');
            return { script: join(dir, name), args: [] };
        });
        const { resolveTarget, runResolvedHook } = runCjs;
        const previous = process.env.OMC_HOOK_FAIL_CLOSED;
        runCjs.resolveTarget = (script) => {
            if (basename(script) === 'b.mjs')
                throw new Error('EACCES: unreadable target');
            return { targetPath: script };
        };
        runCjs.runResolvedHook = (resolution, _args, io) => {
            const name = basename(resolution.targetPath);
            if (name === 'c.mjs')
                return Promise.reject(new Error('runner rejected'));
            io.stdout.write(JSON.stringify({ continue: true, additionalContext: `from ${name}` }));
            return Promise.resolve(0);
        };
        if (failClosed)
            process.env.OMC_HOOK_FAIL_CLOSED = '1';
        else
            delete process.env.OMC_HOOK_FAIL_CLOSED;
        try {
            return await dispatcher.dispatch('PreCompact', hooks, Buffer.from('{}'));
        }
        finally {
            runCjs.resolveTarget = resolveTarget;
            runCjs.runResolvedHook = runResolvedHook;
            if (previous === undefined)
                delete process.env.OMC_HOOK_FAIL_CLOSED;
            else
                process.env.OMC_HOOK_FAIL_CLOSED = previous;
        }
    }
    it.each([
        [false, 0],
        [true, 1],
    ])('failClosed=%s: throwing and rejecting hooks fail alone (exit %i), the others keep their output', async (failClosed, exitCode) => {
        const merged = await dispatchWithFailures(failClosed);
        expect(JSON.parse(merged.stdout)).toEqual({ continue: true, additionalContext: 'from a.mjs\nfrom d.mjs' });
        expect(merged.exitCode).toBe(exitCode);
    });
});
describe('kill-switch outer timer cap', () => {
    it.each([
        // [manifest ms, group ms left, outer timer ms]
        [5000, null, 7000],
        [5000, 60_000, 7000],
        [5000, 5000, 5000],
        [1000, 1000, 1000],
        [60_000, 16_000, 16_000],
        [5000, 0, 1],
        [5000, -250, 1],
    ])('manifest %i ms, group left %s ms -> %i ms', (manifestMs, remainingMs, expected) => {
        expect(dispatcher.legacyOuterTimeoutMs(manifestMs, remainingMs)).toBe(expected);
    });
    it('the group budget is the sum of the manifest timeouts (the entry timeoutSec)', () => {
        const root = probePlugin();
        const hooks = STOP_SCRIPTS.map(([script]) => ({ script: join(root, 'scripts', script), args: [] }));
        expect(dispatcher.groupBudgetMs(hooks)).toBe(16_000);
        // A single-hook group: the outer timer never outlasts that hook's own timeoutSec.
        const single = dispatcher.groupBudgetMs([hooks[1]]);
        expect(single).toBe(1000);
        expect(dispatcher.legacyOuterTimeoutMs(1000, single)).toBe(1000);
        expect(dispatcher.groupBudgetMs([{ script: join(root, 'scripts', 'unknown.mjs'), args: [] }])).toBeNull();
    });
});
/**
 * Real hooks, idle project: the dispatcher's stdout must equal what the old
 * per-hook entries (`node --require adapter run.cjs <script>`) print, merged
 * with the same rules, and the kill switch must print the same again. Each
 * variant runs in its own fresh git project with an isolated home.
 */
describe('stdout parity with the per-hook path (real hooks)', () => {
    const source = JSON.parse(readFileSync(join(REPO_ROOT, 'hooks', 'hooks.json'), 'utf8'));
    const scriptsOf = (event) => source.hooks[event][0].hooks.map(({ command, args }) => {
        // Exec form (`command: node` + `args: [run.cjs, script, ...extra]`).
        if (Array.isArray(args)) {
            return [join(REPO_ROOT, 'scripts', args[1].replace(/^\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\//, '')), ...args.slice(2)];
        }
        const match = /\/scripts\/run\.cjs \S+\/scripts\/(\S+)((?: \S+)*)$/.exec(command.replace(/"/g, ''));
        return [join(REPO_ROOT, 'scripts', match[1]), ...match[2].split(' ').filter(Boolean)];
    });
    function project(tag) {
        const base = tempDir(`omg-dispatch-parity-${tag}-`);
        const cwd = join(base, 'p');
        const home = join(base, 'h');
        mkdirSync(cwd);
        mkdirSync(home);
        execFileSync('git', ['init', '-q'], { cwd, windowsHide: true });
        writeFileSync(join(cwd, 'README.md'), 'x\n');
        // NODE_ENV=test keeps session-start.mjs from spawning its detached legacy
        // tool-failure stabilizer, which holds a worker lock and the SQLite lock
        // database under .omg/state for 30 s after the hook exits: its files would
        // depend on timing, and on win32 it blocks removing the temp project.
        // OMC_UPDATE_REGISTRY_BASE is a closed port so the update checks never
        // reach the real npm registry (refused instantly, deterministic).
        const env = cleanEnv({ HOME: home, USERPROFILE: home, COPILOT_HOME: home, CLAUDE_CONFIG_DIR: home, CLAUDE_PLUGIN_ROOT: REPO_ROOT, NODE_ENV: 'test', OMC_UPDATE_REGISTRY_BASE: 'http://127.0.0.1:9' });
        const normalise = (text) => text
            .split(cwd).join('<P>').split(cwd.replace(/\\/g, '\\\\')).join('<P>')
            .split(home).join('<H>').split(home.replace(/\\/g, '\\\\')).join('<H>')
            .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, '<TS>');
        // Run-specific values: timestamps, pids, and durations.
        const VOLATILE_KEY = /pid|time|date|_at$|At$|^ts$|duration|elapsed|_ms$|Ms$|started|updated|created|last/i;
        const scrub = (value, key = '') => {
            if (Array.isArray(value))
                return value.map(item => scrub(item));
            if (value && typeof value === 'object') {
                return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, k)]));
            }
            if (VOLATILE_KEY.test(key) && (typeof value === 'number' || typeof value === 'string'))
                return '<V>';
            return typeof value === 'string' ? normalise(value) : value;
        };
        const content = (path) => {
            const text = readFileSync(path, 'utf8');
            const lines = path.endsWith('.jsonl') ? text.split('\n').filter(Boolean) : [text];
            try {
                return lines.map(line => JSON.stringify(scrub(JSON.parse(line)))).join('\n');
            }
            catch {
                return normalise(text).replace(/\b\d{10,13}\b/g, '<N>');
            }
        };
        /** Sorted `path` -> scrubbed content of every file under the project and home. */
        const files = () => {
            const out = {};
            const walk = (dir) => {
                for (const entry of readdirSync(dir, { withFileTypes: true })) {
                    const path = join(dir, entry.name);
                    if (entry.isDirectory()) {
                        if (entry.name !== '.git')
                            walk(path);
                    }
                    else {
                        out[relative(base, path).replace(/\\/g, '/').replace(/\d{4}-\d\d-\d\dT[\d-]+Z/g, '<TS>')] = content(path);
                    }
                }
            };
            walk(base);
            return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
        };
        return { cwd, home, env, normalise, files };
    }
    function payload(event, cwd, home) {
        const value = {
            session_id: '11111111-2222-4333-8444-555555555555', cwd, hook_event_name: event, transcript_path: join(home, 'events.jsonl'),
        };
        if (event === 'SessionStart')
            value.source = 'startup';
        if (event === 'Stop')
            value.stop_hook_active = false;
        return JSON.stringify(value);
    }
    it.each(['Stop', 'SessionStart'])('%s', (event) => {
        const scripts = scriptsOf(event);
        const old = project('old');
        const perHook = scripts.map(([script, ...args]) => {
            const result = spawnSync(process.execPath, ['--require', ADAPTER, RUN_CJS, script, ...args], {
                cwd: old.cwd, env: { ...old.env, OMC_HOOK_EVENT: event }, input: payload(event, old.cwd, old.home),
                encoding: 'utf8', timeout: 60_000, windowsHide: true,
            });
            expect(result.status, `${basename(script)}: ${result.stderr}`).toBe(0);
            return { script, stdout: result.stdout || '', exitCode: result.status ?? 0 };
        });
        const expected = dispatcher.mergeHookResults(event, perHook);
        const runEntry = (tag, extra) => {
            const fresh = project(tag);
            const argv = dispatcher.encodeDispatchArgv(event, scripts.map(([script, ...args]) => ({ script, args })));
            const result = spawnSync(process.execPath, ['--require', ADAPTER, DISPATCH, ...argv], {
                cwd: fresh.cwd, env: { ...fresh.env, OMC_HOOK_EVENT: event, ...extra }, input: payload(event, fresh.cwd, fresh.home),
                encoding: 'utf8', timeout: 60_000, windowsHide: true,
            });
            return { status: result.status, stdout: fresh.normalise(result.stdout || ''), stderr: result.stderr || '', files: fresh.files() };
        };
        const dispatched = runEntry('dispatch', {});
        const killSwitch = runEntry('killswitch', { OMC_COPILOT_HOOK_DISPATCH: '0' });
        expect(dispatched.status, dispatched.stderr).toBe(expected.exitCode);
        expect(dispatched.stdout).toBe(old.normalise(expected.stdout));
        expect(dispatched.stdout.length).toBeGreaterThan(0);
        expect(killSwitch.status, killSwitch.stderr).toBe(expected.exitCode);
        expect(killSwitch.stdout).toBe(dispatched.stdout);
        expect(dispatched.stderr).not.toMatch(/timed out|\[omg-hook\]/);
        // The same state files, with the same contents once run-specific values are scrubbed.
        expect(Object.keys(dispatched.files).length).toBeGreaterThan(0);
        expect(dispatched.files).toEqual(killSwitch.files);
        expect(dispatched.files).toEqual(old.files());
    }, 120_000);
});
//# sourceMappingURL=copilot-hook-dispatch.test.js.map