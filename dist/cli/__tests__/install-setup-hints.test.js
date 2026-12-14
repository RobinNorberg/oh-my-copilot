import { afterEach, describe, expect, it, vi } from 'vitest';
const success = {
    success: true,
    message: 'ok',
    installedAgents: [],
    installedCommands: [],
    installedSkills: [],
    hooksConfigured: true,
    hookConflicts: [],
    errors: [],
};
const failure = { ...success, success: false, message: 'Permission denied' };
const install = vi.fn(() => success);
const hasEnabledOmcPlugin = vi.fn(() => true);
const hasPluginProvidedSkillFiles = vi.fn(() => true);
vi.mock(import('../../installer/index.js'), async (importOriginal) => ({
    ...await importOriginal(),
    install,
    isInstalled: () => false,
    hasEnabledOmcPlugin,
    hasPluginProvidedSkillFiles,
}));
afterEach(() => {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.unstubAllEnvs();
});
async function run(...args) {
    vi.stubEnv('OMC_CLI_SKIP_PARSE', '1');
    vi.stubEnv('COPILOT_HOME', '/tmp/omc-install-test/.claude');
    // fork: the hint names the setup skill the host resolves (skillSlash); pin the Claude Code host so the
    // namespaced form below is the expected one whatever host runs the suite.
    vi.stubEnv('COPILOT_CLI', '');
    vi.stubEnv('COPILOT_AGENT_SESSION_ID', '');
    vi.stubEnv('CLAUDE_CODE_ENTRYPOINT', 'cli');
    // Each parse needs a fresh Commander instance so --quiet cannot leak.
    vi.resetModules();
    const { buildProgram } = await import('../index.js');
    const log = vi.spyOn(console, 'log').mockImplementation(() => { });
    vi.spyOn(console, 'error').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
    vi.spyOn(process, 'exit').mockImplementation((code) => {
        throw new Error(`exit ${code}`);
    });
    await buildProgram().parseAsync(args, { from: 'user' });
    return log.mock.calls.flat().join('\n');
}
describe.each([
    ['install', 'Installation Complete'],
    ['postinstall', 'installed successfully'],
])('omc %s', (command, successText) => {
    it('shows each setup skill invocation once for the enabled plugin', async () => {
        const output = await run(command);
        expect(output).toContain(successText);
        expect(output).not.toContain('/omc-default');
        expect(output.match(/\/oh-my-copilot:omc-setup --local\b/g)).toHaveLength(1);
        expect(output.match(/\/oh-my-copilot:omc-setup --global\b/g)).toHaveLength(1);
        expect(output).not.toMatch(/omc setup --(local|global)/);
    });
    it.each([[false, false], [false, true], [true, false]])('omits setup hints with plugin enabled=%s and skill files present=%s', async (enabled, provided) => {
        hasEnabledOmcPlugin.mockReturnValue(enabled);
        hasPluginProvidedSkillFiles.mockReturnValue(provided);
        const output = await run(command);
        expect(output).toContain(successText);
        expect(output).not.toMatch(/\/omc-default|omc-setup|--local|--global/);
    });
});
it('keeps a successful omc install --quiet silent', async () => {
    await run('install', '--quiet');
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ verbose: false }));
    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
});
it('reports an install failure even with --quiet and exits 1', async () => {
    install.mockReturnValueOnce(failure);
    await expect(run('install', '--quiet')).rejects.toThrow(/^exit 1$/);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Installation failed: Permission denied'));
    expect(console.log).not.toHaveBeenCalled();
});
it('warns on postinstall failure without exiting or printing success hints', async () => {
    install.mockReturnValueOnce(failure);
    await run('postinstall');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Could not complete OMC setup'), failure.message);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('oh-my-copilot install'));
    expect(console.log).not.toHaveBeenCalled();
    expect(process.exit).not.toHaveBeenCalled();
});
//# sourceMappingURL=install-setup-hints.test.js.map