# oh-my-copilot v5.34.0

A minor release: an upstream port (oh-my-claudecode dev e400eab90 through 87ceb570e) with its new opt-in features, a stricter provider Bash guard, an exhausted Copilot quota reported as such in `copilot_run`, the factory and the bench, and a tier 2 smoke that fails fast when its runtime is signed out. See CHANGELOG.md.

Install with `npm install -g oh-my-copilot@5.34.0`, or from the plugin marketplace: `copilot plugin update oh-my-copilot@omc`.

v5.33.0 moved to Copilot SDK v2 (`@microsoft/copilot-sdk` 2.x, Copilot CLI 1.0.113 or newer). If you come from an older version, follow "Upgrade: Copilot SDK v2" in the v5.33.0 release notes first.

There is no new factory bench run in this release. The committed bench baseline is unchanged.

## Fixed

- **An exhausted Copilot quota is reported as such.** A `copilot_run` job whose session ended on a failed model call (quota, rate limit, sign-in, the session's own AI-credit limit) is now `failed` with the runtime's error, not a clean finish. `omg factory run` parks a lane that failed on the quota at the new `quota-exceeded` park, with no retry; the reason gives the runtime's message, the reset date when it is known and the rerun command. A write lane's partial changes are not committed: they stay in the lane's kept worktree, which the park reason names. `omg factory run --next --parallel <n>` starts no new run after such a park, and `omg factory bench run --live` stops, reports the issues not run as `not-run:quota`, records `stopped: "quota-exceeded"` and exits 3.
- **`omg smoke copilot --tier 2` fails fast when its runtime is signed out.** When the runtime lists no models, or answers "Not authenticated" with no credential to attach, `sdk.runtime` fails naming the credential source (never a value), the scenarios are reported as not run, no credits are spent and the exit code is `1`. `--sdk-static` fails on the same answers.
- **Security: the provider Bash guard reads this package's CLI as one allowlist rule.** A provider worker could start the host CLI, Claude workers or advisor calls through CLI names, entry files, package runners, wrappers, letter case or Windows paths the guard did not recognise. A call of the CLI now passes only as `omg team api` with one of the nine worker-protocol verbs, or with nothing but `-h`, `--help`, `-V` or `--version`; everything else is refused. Quoted text is read as data only in a pure search or print command (`rg "omc|omg" docs` passes).
- From upstream: team workers that stopped after a restart get their unmerged commits merged or reported; idle worker recovery finishes; the Team MCP runtime tools run again when that server is enabled by hand (deprecated); the permission handler and the git guard use the shared shell parser, and the `/dev` write guard closes six bypasses; Stop hooks no longer send `continue: false` with a keep-working prompt; the bundled CLI's hook mode starts only for a leading `--hook=<name>`, so a prompt or option value holding `--hook=` no longer skips normal command parsing; and smaller fixes to the HUD, notepad, wiki, session search, project memory, `omg wait` and the update check (full list in CHANGELOG.md).

## Added (from upstream, all opt-in or off by default)

- `OMC_HOOK_TIMING=1` (one timing row per hook run); `omg jev status`, `omg doctor jev`, `OMC_JEV_PROFILE` and other Jev switches (docs/HOOKS.md); opt-in session guards; `omg graph status` and `omg graph gc`; the `reframe` skill.
- **Provider workers:** team workers on an alternative provider through a profile (docs/PROVIDER-WORKERS.md).

## Changed / Upgrade notes

- **No action is needed to upgrade from v5.33.x.** The provider guard applies only to provider workers, which are new in this release and opt-in.
- Hook storage of the agent-usage reminder, the README and rules injectors and the learner follows `OMC_HOME`/XDG; on hosts without them it moves from `~/.omg/<name>` to `~/.omg/state/<name>`, so those reminders and injections start fresh once.

## Caveats

- **Test evidence:** published with CI on the release commit as test evidence. There was no local full test suite and no live smoke on the release commit.
- **Windows:** many tests new from upstream are POSIX-only and fail when run locally on Windows; the Linux CI run is the gate.
- **Bench:** no new factory bench baseline; the committed baseline is unchanged.
- **Provider workers** (new from upstream, opt-in): the Bash guard is defence in depth, not a boundary, and is POSIX-only. Its documented limits: a multi-statement command that quotes the CLI names outside the pure-search shape is refused, and `node dist/cli/index.js` (and `src/cli/index.ts`) is refused in any project. docs/PROVIDER-WORKERS.md names the boundary.
- **SDK v2 sandbox lanes:** macOS, machines with an organisation-managed sandbox policy and sandbox-proxy hosts are still untested.
- Two upstream commits remain deferred for a decision (7184060c9, c5f9f6902).
- The other caveats of v5.33.0 (.NET support, private NuGet feeds, Microsoft.Testing.Platform, redaction) are unchanged.
