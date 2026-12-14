/**
 * `omc setup --skip-hooks` → `install({ skipHooks: true })`.
 *
 * Calls the real `install()` against a throwaway home (Claude config dir, home,
 * Codex and OMC roots all point into a temp dir) and checks
 * that skipping hooks leaves the user's `settings.json` hooks untouched and
 * writes no standalone hook scripts, while the rest of setup still runs.
 */
export {};
//# sourceMappingURL=skip-hooks.test.d.ts.map