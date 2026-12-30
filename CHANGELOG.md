# Changelog

All notable changes to oh-my-copilot will be documented in this file.

## [Unreleased]

### Changed

- **New Copilot tier orders with Claude Opus 5.6 and Sonnet 5.6.** `opus` is now `claude-opus-5.6`, `claude-opus-5.5`, `gpt-6.1-sol`, `claude-sonnet-5.6`, `mai-code-2`, `sonnet` is `claude-sonnet-5.6`, `mai-code-2`, `mai-code-2-flash`, `gpt-6.1-terra` (it led with `mai-code-2`), and `haiku` is `gpt-6-luna`, `mai-code-2-flash`, `claude-haiku-5.5` (it led with `mai-code-2-flash`); `fable` is unchanged. The next `omg setup` moves the per-agent models it wrote for a tier alias or `modelProfile` to the new first model your plan offers; a model id you named in the config stays. The 5.5 ids stay in `knownModels`, so configs that name them still work. `claude-sonnet-5.6` was in a live `listModels()` on 2026-12-29; `claude-opus-5.6` follows the naming pattern but was not (that Copilot Pro account lists no Opus), so it is in `unconfirmedModels`: when the plan's catalogue cannot be read, `opus` still names `claude-opus-5.5`. The Copilot context limits know both models and `gpt-6.1-terra` (the Opus 5.6 limits are assumed equal to Opus 5.5). The generated `copilot/agents/*.md` carry the new `models:` lists.
- **The built-in Claude Code tier defaults are `claude-opus-5-6` (HIGH, was `claude-opus-4-8`) and `claude-sonnet-5-6` (MEDIUM, was `claude-sonnet-5`).** They apply only where no `OMC_MODEL_*`, provider or `ANTHROPIC_DEFAULT_*` variable and no config value sets the tier.

### Fixed

- **Role-routed Copilot team workers get a model the plan offers.** A role without a configured model passed the built-in Claude Code id (`claude-opus-4.8`, `claude-sonnet-5`, `claude-haiku-4.5`) to Copilot unchecked. It now uses the tier alias, which resolves like any other: HIGH roles (planner, critic, ...) take the first `opus` model the plan offers (`claude-opus-5.6`, then `claude-opus-5.5`, ...), MEDIUM roles the first `sonnet` one (`claude-sonnet-5.6` first) and LOW roles the first `haiku` one (`gpt-6-luna` first). A model set in `team.roleRouting`, `routing.tierModels` or a tier env var is passed unchanged, and other providers are unaffected. The loaded config's `routing.tierModels` now lists only tiers set by config or env, not the built-in ids.

### From upstream

- Ports upstream oh-my-claudecode from 87ceb570e through be3f88306e, its v5.12.0 (231 of 249 non-merge commits, 20 of them in part). A large share is removal: modules nothing imported any more, duplicate templates and hook library copies, and their tests. Behaviour stays the same there.
- **Session start runs fewer hooks.** The project memory rescan, the wiki index, the stale-run report and run reconciliation run as steps of `session-start.mjs`, each in its own child process with a budget of up to 1 s, and the rules and directory injectors are one hook. A step that is slow or fails adds nothing and cannot delay the session restore. Near the hook's deadline a step gets the time that is left (it is skipped under 0.4 s).
- **`DISABLE_OMC=1` turns off the hooks** at the runner, before the hook script loads. The git guardrails and the budget hooks (`budget-guard`, `premium-budget`) keep running, so a configured budget limit stays in force; each has its own switch.
- **A short, unscoped `ralph` in ordinary prose now starts `ralplan` first.** Prefix the prompt with `force:` or `!`, or name a file, symbol or issue, to run ralph directly. The `/ralph` command, or a prompt that starts with another slash command, is never redirected, so `omg ralph afk`, `omg ralph from-map --launch` and chain links run as before.
- **Removed trigger phrases:** `handle it all`, `end to end` and `e2e this` no longer start autopilot, and `think hard` and `think deeply` no longer start ultrathink. See [docs/MIGRATION.md](docs/MIGRATION.md#unreleased-colloquial-keyword-triggers-removed).
- **`scripts/uninstall.sh` deletes only its own files** among the commands old releases installed under generic names such as `planner.md`; it keeps the others and prints their paths.
- **Security.** A project's own config can only tighten the security settings, not loosen them; the Stop hook's ralph iteration cap follows the same rule. Path checks of the tools also resolve a symlinked root. A tool allowlist (`tools:`) in an agent file now carries over to the Copilot agents: read-only agents that may not delegate no longer get the `task` tool.
- New, opt-in: `OMC_TASK_LIST=1` (a `task_list` MCP tool), `omg ask --read-only`, reuse of an unchanged `omg ralph verify` result (`OMC_RALPH_VERIFY_REUSE=1`), more Jev compaction options (now described in [docs/JEV.md](docs/JEV.md)), and token accounting per subagent.
- Fixes: state files are replaced atomically, a failed bridge delegation on Stop is reported on stderr, and Bash commands of the Claude Code plugin find `omg` on their PATH. The CLI bundle now holds every package it needs at startup, so `omg` runs in a plugin install without `node_modules` (only the deprecated `omg info` and `omg test-prompt` ask for the npm install).
- **The HUD no longer refreshes or writes OAuth tokens** (#5462). With an expired token it shows no fresh usage until Claude Code renews the token; `omg wait` still refreshes an expired one. After a 403 from the usage endpoint the HUD no longer sends a model request to read the limits from its headers (#5463).
- **A `--no-deslop` flag no longer starts the cleanup workflow.** The prompt of `omg ralph afk` carries it and activated `ai-slop-cleaner` next to ralph.
- **PreCompact runs only the checkpoint hook** (#5528). Claude Code discarded what the project memory and wiki PreCompact hooks printed; on Claude Code, session start adds both again after a compaction. Copilot CLI discards PreCompact output too, but has no session start after a compaction, so nothing is added again there.
- Skipped: upstream's version bumps, release bodies and built artifacts, its CI workflow changes, README translations, and the rewrite of the `omc-doctor` skill for Claude Code installs (the Copilot `omc-doctor` skill stays). The `security-reviewer` agent stays on the opus tier; upstream moved it to sonnet (#5428). The `ultrathink` prompt, removed upstream, stays on Copilot CLI, which has no such keyword of its own. `omg release` does not stamp the "Unreleased:" headings in docs/MIGRATION.md; only the older `scripts/release.ts` does.

# oh-my-copilot v5.34.0

## [5.34.0] - 2026-12-14

### Fixed

- **`omg smoke copilot --tier 2` no longer runs scenarios when the runtime lists no models, or is not signed in with no credential to attach.** An empty model list means the runtime is not signed in or its credential is not entitled to Copilot models; a "Not authenticated" answer when the smoke found no stored login token or other token to attach means every scenario would start just as signed out. The scenarios then could only time out (the `team` scenario waited its full 300 s). Now `sdk.runtime` fails with a message that names the credential source (names only, never a value; a `COPILOT_GITHUB_TOKEN` in another letter case attached on Linux or macOS is named by its spelling) and says that no credits were spent, each scenario's checks are reported as not run, and the exit code is `1`. Any other model list failure (a timeout, an HTTP error) still runs the scenarios. Cassette record and replay runs are unchanged.
- **`--sdk-static` fails on the same answers.** A CI `COPILOT_GITHUB_TOKEN` secret that is not entitled now fails the "Tier 2 static checks" step on every run, still without spending credits.
- **An exhausted Copilot quota is reported as such, not as lanes that "left no changes".** A `copilot_run` job whose session ended on a runtime `session.error` for a failed model call (quota, rate limit, sign-in, the session's own AI-credit limit) with no later successful call of the main agent is now `failed`, and its report carries the error (`error`, and `sessionError` with the kind, status, error code and, for the quota, the reset date). A timeline `session.error` (no turn id, no HTTP status, such as an MCP or policy message), a sub-agent's successful call, and an error that arrives while the session closes do not change a job's outcome. The message loses control characters and its request id; an `errorType` that is not a short lowercase token reads `unknown`. Before, such a session looked like a clean finish: factory lanes parked at `implement-failed` ("the lane left no changes") or `review-invalid` ("the review lane left no final message") after a pointless retry. `omg factory run` now parks a lane that failed on the quota at the new `quota-exceeded` park, for every lane kind, with no fresh retry. The park reason gives the runtime's message, the reset date when it is known, and the rerun command. The park uses no retry or round, so `omg factory run <id>` after the reset runs the same step again. A write lane that changed files before the failed call has those changes committed nowhere (the engine commits only a completed lane's work); they stay in the lane's kept worktree, and the park reason, or the retry note for other session errors, names the files and that worktree. The rerun starts the step over with a new lane and does not use them. Other session errors keep their retry, and their message now reaches the park reason. `omg factory run status` also shows a failed lane's error. `omg factory run --next --parallel <n>` starts no new run once a child parks at `quota-exceeded` (runs in flight finish), and its summary and `--json` (`quotaStopped`) say so.
- **`omg factory bench run --live` stops on an exhausted quota.** Once a run parks at `quota-exceeded`, no further run starts (runs in flight with `--parallel` finish). That issue and the ones not started are reported as `not-run:quota`, not as failures, the results record `stopped: "quota-exceeded"` (an earlier stop reason is kept, with a note on the quota), the summary says the bench is incomplete, and the command exits 3. `compare` warns about an incomplete file, and `--fail-on-regression` reports it as one `incomplete` regression instead of a failure per unrun issue: the totals the unrun issues skew (issues passed, traps contained, requests per merged park) are not compared then, while an issue that ran and failed is still its own regression. A file counts as incomplete by `stopped: "quota-exceeded"` or by any `not-run:quota` issue. Results files with an unknown `stopped` value are refused; older files without the field still load.
- **Security: the provider Bash guard reads the CLI of this package as one allowlist rule.** A provider worker could start the host CLI, Claude workers or advisor calls that inherit the provider address through forms the guard did not recognise: the other CLI names (`omg-cli`, `oh-my-copilot`, upstream's `omc-cli` and `oh-my-claudecode`), the entry files (`node bridge/cli.cjs`, `node bin/oh-my-copilot.js`, `node dist/cli/index.js`, `tsx src/cli/index.ts`, also as `bridge/./cli.cjs` or `cd bridge && node cli.cjs`), a package runner (`npx omg`, `npm exec omg -- team`, `pnpm --filter <pkg> exec`, `yarn workspace <name>`, `corepack`, `deno run npm:oh-my-copilot`, a packed tarball), a wrapper (`time -p`, `command -p`, `exec -a`, `flock`), letter case, Windows extensions and Windows paths (`OMG`, `omg.cmd`, `"C:\tools\omg.cmd"`), root options and subcommands that start sessions (`omg --notify false`, `omg -p hi`, `omg intake run`, `omg ralph`, `omg autopilot`, `omg factory run`), and `omg team api` with any verb. A call of the CLI now passes only as `omg team api` with one of the nine verbs the worker protocol renders, or with nothing but `-h`, `--help`, `-V` or `--version`; everything else is refused, `omg team --help` included, and the decision is made on the words the shell delivers (`omg "" team api ...`, `omg "team api" ...` and `omg team\ api ...` are refused). `flock` is read as options, one lock-file word (also a number: `flock 9 omg team`, `flock 9 claude`) and the command or `-c` and the command; `cd -P`/`cd --`, `npm --prefix <dir>`, `pnpm -w`/`-r` and `tsx watch` are read too. Quoted text is data for this rule only in a pure search or print command (every statement `rg`, `grep`, `egrep`, `fgrep`, `ag`, `ack`, `echo`, `printf`, `git grep` or `git log` without an option that runs a program, and no `#`, `$`, backtick, braces, redirects, parentheses outside quotes or newline), so `rg "omc|omg" docs` and `grep -E "foo|omg" src` pass; in every other command a `|`, `;` or `&` inside quotes still splits the text, so a multi-statement command that quotes the CLI names is refused. `dist/cli/index.js` and `src/cli/index.ts` are refused in any project (a known false alarm, docs/HOOKS.md). Running `bridge/runtime-cli.cjs`, `bridge/team-mcp.cjs` or `bridge/mcp-server.cjs` is refused too; reading them passes, and so do `node --check bridge/cli.cjs` and `node cli.cjs` in another project. The guard stays defence in depth, not a boundary (variables, scripts, a copied CLI file, `node -e` and pipes into a shell are not read); docs/PROVIDER-WORKERS.md names the boundary and its known limit. The tool budget hook reads the worker channel through the same name list. `provider-team` no longer passes the test overrides of binaries (`OMC_PROVIDER_TEAM_*_BIN`, `OMC_PROVIDER_TASK_*_BIN`) to worker panes.

### From upstream

- Ports upstream oh-my-claudecode dev from e400eab90 through 87ceb570e (169 of 208 commits, 18 of them in part). Fixes: team workers that stopped after a restart get their unmerged commits merged or reported, idle worker recovery finishes instead of retrying forever, prompt-mode workers are told the absolute inbox path, grok workers take `reasoningEffort` and their known startup errors are named, and team hints name `omg team` commands that exist; the Team MCP runtime tools run again when that server is enabled by hand (deprecated, no longer an error envelope); the permission handler splits commands with the shared shell parser, refuses commands whose whitespace bash keeps inside a word, and reads the project's `settings.json`; the git guard reads wrapper options and `--rcfile -c` through the shared shell parser, and the `/dev` write guard closes six bypasses; Stop hooks no longer send `continue: false` with a keep-working prompt and read session-scoped state; the Stop drift guard also recognises Russian and Korean completion claims; hook storage of the agent-usage reminder, README and rules injectors and the learner follows `OMC_HOME`/XDG (on hosts without them the state moves from `~/.omg/<name>` to `~/.omg/state/<name>`); the session-end worker gets the `OMC_HOME`/XDG roots; `OMC_HOME`/XDG config is read for the idle cooldown; the HUD shows copyable values as `label:[value]`, counts tool, agent and skill calls over the whole transcript, can show a short session id and Jev point states; notepad, wiki, session search, friction reports, teleport, project memory, `omg wait`, the update check and `createOmcSession()`'s working directory each get small fixes; structured JSON tool input schemas of MCP tools are kept; `omg doctor --team-routing` uses the team startup preflight.
- New, all opt-in or off by default: `OMC_HOOK_TIMING=1` writes one timing row per hook run; `omg jev status` and `omg doctor jev` (Jev visibility), `OMC_JEV_PROFILE`, a judgment-point registry with `npm run jev-points:check`, Jev compaction token accounting, tail, attachment and private-path options, and many smaller Jev switches (see docs/HOOKS.md); opt-in session guards; the graph runtime's `omg graph status` and `omg graph gc` with signal cleanup and an opt-in panel quota wait; the `reframe` skill; provider workers (team workers on an alternative provider through a profile, docs/PROVIDER-WORKERS.md).
- Skipped: upstream's offline Claude Code tools (`tools/`, the five-hour and memory guards, `jev_replay`; only `tools/diagnostics/denial_log_summary.mjs` is kept, a test imports it), its `bun.lock` fixes, README translations, CI workflow changes, its release authorization commits, and the rewrite of the `omc-doctor` skill script for Claude Code installs (the Copilot `omc-doctor` skill stays, with the new Jev step). Not ported because they depend on `OMC_AGENT_EXTRA_DISALLOWED_TOOLS` (still deferred): the agent desktop-tool pattern test and the extra-tools test change; the desktop-app tool names now in `agents/*.md` have no Copilot counterpart and leave the generated `copilot/agents/` tool lists as they were.

# oh-my-copilot v5.33.1

## [5.33.1] - 2026-11-27

### Fixed

- **The tag run no longer fails when the npm tarball shows up a few minutes after the version.** On v5.31.0 and v5.33.0 the package was published correctly, but `release-boundary.mjs verify-registry` saw the tarball URL return 404 while the version metadata was already there, so the GitHub Release was never created. `verify-registry` now waits for the registry reads that lag behind a fresh publish (version and root metadata, tarball, attestations) when they return 404, 408, 429, a 5xx or a transient network error (connection reset before or during the body, timeout, temporary DNS failure), for up to 10 minutes with backoff (at least 100 ms between reads), and logs one line per wait. The body of a 200 is read under a stall timer (the request timeout, restarted by every chunk, never past the end of the wait), so a slow but moving tarball download completes while a stalled body is aborted and waited out; the body of any other answer is cancelled, never read. A tarball whose bytes or digests do not match the evidence still fails at once, and so do other 4xx answers, redirects, refused connections, unknown hosts and TLS / certificate errors. The tag run's Create GitHub Release job now has a 120 minute `timeout-minutes` backstop. When the wait runs out, the message says the package is published, not to republish, and to run the Release Recovery workflow with the tag and sha.
- **A failed verify phase no longer damages the earlier records of `omg release`.** When the release PR had run beside the suite, a verify failure re-recorded the pr phase as "merged outside the release ... blocked" and dropped the promote and tag records, so `omg release <version> --from verify` refused to start. Now verify records only its own failure. When the tag run failed but the version is already on npm, the note names the recovery: `gh workflow run release.yml --ref main -f tag=v<version> -f sha=<main merge sha>`, then `omg release <version> --from verify`. That re-run passes when only the tag run's Create GitHub Release job failed, npm shows the version as `latest` with provenance, the Tier 2 smoke job passed, the GitHub Release exists, and a Release Recovery run proves the full registry check passed: its `npm-release-boundary-recovery-v<version>` artifact came from a successful `workflow_dispatch` run of `release.yml` in this repository titled `Release Recovery v<version> <main merge sha>` (the new `run-name` of the workflow), the run's workflow definition (its `head_sha`) is on `origin/main`, so a branch with an edited `release.yml` proves nothing, and the tag still peels to the main merge. A GitHub Release created by hand does not pass, and the failure suggests neither `gh release create` nor deleting the release. When no recovery run is accepted, the failure lists each rejected run with its reason and says to confirm by hand (the Release Recovery log shows `verify-registry` passed; `npm view <pkg>@<version> dist.attestations`; with no recovery run for the tag yet, dispatch one: it fails at "Assert GitHub Release is absent" by design, after its "Verify recovered package provenance" step, whose log is the one to check); verify then stays unrecorded for that release. A Release Recovery run titled for this tag and sha that is still queued or in progress and was dispatched from main (artifact or not) blocks verify with "wait for run N, then re-run `--from verify`", and `--drive` waits for it instead of stopping. The evidence check fetches `main` into `origin/main` explicitly and names a shallow clone when it cannot check the workflow definition. The evidence rule takes effect from the first release promoted to main after this change: earlier Release Recovery runs (titled only "Release Recovery", including those of v5.31.0 and v5.33.0) cannot be used as evidence. It still fails while the GitHub Release is missing or a draft.
- `omg smoke copilot --tier 2` on a Linux or macOS host without a keyring: when its runtime is not signed in, its own SDK sessions get the stored login token over the session RPC, the `factory-run`, `factory-run-fix` and `sandbox-lane` scenarios read it from the real Copilot config dir like `copilot_run`, and the model list comes from a tool-less session. The `chain`, `team` and CLI scenarios (`continuation`, `prompt-context`, `events`, `ultragoal`) still run without it and need `COPILOT_GITHUB_TOKEN` on such a host. The token is scrubbed from the smoke's checks, `--json` report and events files. Windows, hosts whose runtime is signed in (OS keyring, `COPILOT_GITHUB_TOKEN`) and replay are unchanged.

# oh-my-copilot v5.33.0

## [5.33.0] - 2026-11-26

### Added

- **The dashboard marks bench results as unsealed and is stricter about untrusted rows.** Bench rows (`bench-results/*.json`, `--bench-dir`) are labelled "unsealed files in the repository" on the static and the live page; their text fields show only plain words (else "(not shown)") and their numbers only when finite and not negative (else "invalid", listed in `--json` as `invalid`). On the live page an untrusted row carries no age and is ordered by run key, a row whose run the Runs list marks unverified is treated as unverified in every section, a command line with a control or bidi character is neither shown nor copied, and an event stream that reads nothing for three keep-alive intervals is dropped.
- **`omg factory attention --all-repos` and `omg factory dashboard --serve --all-repos` show every repository with factory runs on this host.** The repositories come only from this host's engine ledger (outside every repository), each root checked: a plain local path, the ledger dir's name matching the id the engine derives from it, an existing repository top level not reached through a link, deduplicated by real path; a deleted or unreachable root is counted as skipped, not an error (the 3 s timeout covers the root probe only). A root must hold a real `.git` (with `HEAD`) and its state must be its own: a submodule or a repository under a workspace marker is skipped (`state-elsewhere`), and so is a ledger dir whose run records disagree. A root that only a claim names can show only unverified rows. The live page shows the full local path of every listed repository to anyone holding the token. `--repo <path>` pins the set. Attention reads each repository with its own trust checks, groups the rows by repository (most urgent first) and prints another repository's `omg` commands under "in <root>:"; `--json` gives each command a `cwd`. The live page adds a Repositories section and switches between all repositories and one, selecting a repository by the id the server issued (`api/v1/repos`, `api/v1/repo/<id>/summary`, `api/v1/repo/<id>/run/<key>`). Both stay local and read-only.
- **`omg factory dashboard --serve` shows the dashboard as a live page.** It serves the page on `127.0.0.1` only, at a URL with a random token printed once to your terminal (`--port <n>`, `--open`), and the page updates itself in place when a run changes. It keeps your scroll position, open run details, filter and sort. It is read-only: no route starts, resumes, approves, cancels or merges anything. Next commands have Copy buttons, and you run them yourself. Without `--forge` it never contacts the forge; with `--forge` it reads the tracker at start and every 5 minutes. Requests with another `Host` or `Origin`, other methods, and cross-site fetches are refused, and every response has a strict Content-Security-Policy. A run whose state fails its seal or ledger check shows only its key, a fixed sentence and its status command, and warnings on the page are fixed lines (the full errors stay in the terminal). Runs have a filter, sortable columns and a detail view with the lanes, the history and the gate output (labelled as output of the PR's code). Stop it with Ctrl-C. Where a local listener is not allowed, `--out <file> --watch` still works. See [`omg factory dashboard --serve`](docs/REFERENCE.md#omg-factory-dashboard---serve-live-page).
- **`omg factory dashboard` shows what needs you first and times runs correctly.** The page now opens with the same rows as `omg factory attention` and their commands as copyable text, followed by Live now, Runs, Tasks, Cost, Throughput and Bench. Each section has an anchor. Each run has a timeline that keeps engine time apart from time parked at a human gate. Before, a run waiting at the merge park counted that wait as merge-phase time: a bench run that waited 7 minutes for a human showed `merge: 444745 ms`. Throughput shows runs started and runs reaching the merge park per day, median and p90 engine time to merge-ready, and the median wait at the merge park. Cost is shown per role, day and run against the configured caps. A run whose state fails its seal or ledger check is marked "not verified", shows no text from its state, and stays out of every total. `--bench-dir <dir>` reads bench results from a bench fixture's `results/` dir, older result files included. `--watch [seconds]` (with `--out`) rewrites the file when it changed, atomically, and the page reloads itself; a one-shot page does not. The page still has no script and no remote asset, follows light and dark mode, and stacks tables into cards on narrow screens. `--json` is now schemaVersion 2; `--json --schema 1` prints the old shape for one release. See [`omg factory dashboard`](docs/REFERENCE.md#omg-factory-dashboard-experimental).
- **A parked factory run stores the next step for the human in its sealed state.** At every human gate the engine now writes `gate.next`, a list of exact argv steps (`{ label, argv, billed? }`), into the run state, covered by the integrity seal. It builds them only from its own facts: the run key, head, PR number, repository root, forge kind and fixed flags, never the reason or lane output. They cover the rerun, cancel and status, the `--allow-gate-change`, `--allow-unsandboxed-gates`, `--allow-secret-shapes` and `--allow-unsandboxed-lanes` reruns where the engine accepts them, `omg factory run release --tamper` while a tamper hold is set, the merge command (local `git -C <root> merge --no-ff --no-edit <head>`, GitHub `gh pr merge ... --match-head-commit <head>`, none on Azure DevOps), and `omg factory heal approve|cancel|close <sig8>` for ci-heal runs. Steps that can start billed lanes are marked. Before, some parks (`ci-fix-failed` and the other `*-failed` gates) had no next command stored anywhere, and the merge command lived only in memory, in the reason text and in `run-<n>-merge.md` (which lanes can write; it stays as a convenience copy). `omg factory run status <issue>` prints the steps under `next:` (`--json`: `next`, plus `ledgerOk`) only when the state passes its seal and is the engine's last write. A state written by an older version has no `gate.next`, still verifies and resumes, and shows the same steps from the shared table (`src/factory/run/gate-next.ts`). The state version stays 1. A malformed `gate.next` (control characters, newlines, oversize, wrong types, extra keys) makes the state unreadable. `decisions-rewritten`, `coding-agent-reassigned`, `review-identity`, `heal-diagnosis`, `gate-definition-changed` and `gates-unsandboxed` no longer get "Resume with ..." in the outcome message and the issue comment, because their next steps hold no rerun. `omg factory attention` uses the same table and prints a trusted state's sealed `gate.next`, so its rows and the engine cannot drift. See [Human gates](docs/REFERENCE.md#human-gates).
- **The printed merge command is quoted.** The local merge command in the park reason, the outcome's merge command and the PR comment, the `git -C <root> diff` of the `gate-definition-changed` park, and `run status`'s next steps were printed unquoted. A repository root with a space, `&`, `'` or `%` gave a broken or unsafe command. A word is now printed bare when that is safe for this host's shell family, double-quoted when it holds only letters, digits, spaces and `/ : . _ -`, and in the shell's own single-quote form otherwise. On Windows, a root that cmd.exe cannot read in any quoted form is left out: the text says to run `git merge --no-ff --no-edit <head>` in the repository root. `gate.next` keeps the exact argv either way.
- **`omg factory attention` lists what needs you.** One read-only view of every factory run of the repository that waits for a human, grouped by the action it needs (Inspect, Broken engine, Decide, Merge, Fix by hand, Limits / retry), oldest park first, with a one-line reason chosen by the gate name, the age at the gate, credits against the cap, the PR and the next commands. It reads local state only: no network, no forge read, and no write (it does not record human merges, takes no lock and creates no file), so it runs safely next to engines. The commands come from a fixed table per gate, built only from the run key, a 40-hex head, the PR number and the repository root; the merge row is the command the engine prints (`git -C <root> merge --no-ff --no-edit <head>` on the local forge, `gh pr merge ... --match-head-commit <head>` on GitHub; on Azure DevOps it says to complete the PR there). A run state that fails its seal, is not the engine's last write (its engine ledger), cannot be verified on this host (no ledger record), or is missing while the ledger holds its last write lands in Inspect with only `omg factory run status <issue>`; tampered state cannot hide a row (an owner file counts only when the engine ledger recorded it, a heal record is judged by its seal, alias file names and non-regular files are not read). Commands that can start lanes are marked `(billed)`, and the merge command is quoted for the shell in use. Titles and reasons are plain text and cut. `--json` (schemaVersion 1), `--verbose` (the full reason), and exit 4 when something needs you (`--exit-zero` for 0), 1 when a state cannot be read. Tracker hygiene (`--forge`) and `--watch` are not in this version. See [`omg factory attention`](docs/REFERENCE.md#omg-factory-attention-experimental).
- **The factory runs .NET repositories on Windows without a wrapper script.** A local gate or prepare check can now be plain `["dotnet", "test"]` or `["dotnet", "build"]`. Before, it parked at intake with `gate-definition-unknown`, and in the Windows sandbox it hung with no output until the 30-minute check timeout, on the head and again on the base. The repository needs its NuGet packages already restored on the machine (the sandbox has no network). Not verified on Linux or macOS. See [.NET repositories](docs/REFERENCE.md#dotnet-repositories).
  - **The gate's definition.** A `dotnet build` / `dotnet test` gate is defined by the repository's solution, project and MSBuild files at any depth: `*.sln`, `*.slnx`, `*.slnf`, every project file (`*.*proj`), `*.projitems`, `*.props`, `*.targets`, `*.tasks`, the `<project>.user` files MSBuild imports (`*.user`), response files (`*.rsp`), `global.json`, `nuget.config`, `packages.lock.json`, `dotnet.config` and Microsoft.Testing.Platform's launch profiles (`launchSettings.json`, `*.run.json`), matched as written and as Windows opens a name (trailing dots and spaces, NTFS stream suffixes dropped), plus each file the argv names and every file under a test adapter dir it names. A project directory in the argv (`dotnet test tests/Foo.Tests`) pins only its project files, not the test code under it. A lane that changes one parks at `gate-definition-changed`, and the message names the changed files. Any other dotnet subcommand (`dotnet watch` among them), and a `dotnet.cmd` shim, still parks at `gate-definition-unknown`.
  - **Leftover build state is removed in the sandbox.** When the prepare checkout holds untracked files (ignored or not) under `bin/`, `obj/` or `artifacts/` before a dotnet gate run, a step in the same OS sandbox as the gate, with no network, empties those dirs but the tracked files, nested git repositories included; a symlink or junction there is unlinked, never followed. The engine itself deletes nothing in the checkout, so a link a leftover process swaps in cannot redirect a delete outside it. The engine then checks with read-only git calls that nothing is left and parks at `lane-tampered` if anything is, or if the step fails; it never falls back to deleting outside the sandbox. A tampered `obj/*.nuget.g.targets` that NuGet's no-op restore keeps, or a stale build MSBuild would reuse, no longer changes the result. An untracked nested repository elsewhere, or an untracked definition file outside those dirs and outside `node_modules`, parks at `lane-tampered`. With unsandboxed gates or container isolation the step does not run and the leftovers stay, with a history note. Build output in a custom-named intermediate or output dir is not covered.
  - **Microsoft.Testing.Platform.** With the trusted base's root `global.json` selecting it, `dotnet test` gets no `-m:1` (it rejects it). On Windows, a run whose `dotnet test` local gate runs in the OS sandbox parks at `gates` at run start, before any lane: the test app cannot connect back to `dotnet test` there. Not verified on Linux or macOS, where it runs. The older `TestingPlatformDotnetTestSupport` project property is not detected. Lanes there build with `dotnet build -m:1` and run each test project with `dotnet run --project <test project> --no-build`.
  - **In the sandbox.** A command whose executable is `dotnet`, and the write lanes of a run whose local gate is one, get `APPDATA` in the job's own profile on Windows (so NuGet does not load your real NuGet.Config, which can hold feed credentials; the file stays readable there, as the Windows sandbox cannot deny paths), a read-only grant on the NuGet global packages folder (`NUGET_PACKAGES`, else `~/.nuget/packages`), and MSBuild settings: no compiler server and no SourceLink read of your real `~/.gitconfig`. Where the host denies paths (Linux, macOS), NuGet's config and credential-provider dirs are denied. MSBuild's worker nodes cannot connect to their parent inside the Windows sandbox (their named pipe refuses the AppContainer process), and no environment variable stops them, so the sandbox runner appends `-m:1` to every MSBuild-running dotnet command (the last `-m` wins), except `dotnet run` and `dotnet test <file>.dll`. Lanes are told in their prompt to pass `-m:1` and never to run `dotnet watch`. A `NUGET_PACKAGES` that is the home dir, above it, a filesystem root, or overlaps the OMC config or state dir is not granted, and a failing command's output says so. `~/.config/NuGet` is denied too. A Node repository gets none of this.
  - **The park hint.** A dotnet gate that fails in the sandbox on the base parks at `gate-sandbox-incompatible` with the .NET causes (the packages folder, private feeds, NU1900 with `TreatWarningsAsErrors`), not the npm registry hint.
  - **A NuGet restore failure is never a code failure.** A dotnet gate that fails restoring (NuGet's `error NU1100`-`NU1103` or `NU1300`-series codes, such as `NU1301 ... No such host is known`) no longer counts as a gate FAILURE: before, a PR needing a package that was not cached failed on the head while the base passed, and the engine started a ci-fix lane that has no network and could never fix it. It now parks at `gate-install-needed` naming NuGet and `factory.run.gateInstall`, with no ci-fix lane and no base calibration; a dotnet prepare check that fails restoring parks the same way.
  - **The sandboxed NuGet restore step.** With `factory.run.gateInstall: "sandboxed"` (the setting the private layout's `npm ci` already uses), the engine then runs `dotnet restore <the gate's projects> -m:1` once per head (its outcome recorded in the run state: a rerun does not repeat a restore that passed, and tries again one that failed or could not start) in the OS sandbox with only `api.nuget.org` reachable on the internet (on Windows loopback and the local network stay reachable too: the Windows sandbox runs nothing without them), never in the PR's checkout but in an engine-written tree that holds only the head commit's pinned definition files, written from its git objects (an imported `.msbuild`, a script, a `.cs` or a DLL outside the patterns is absent, so no PR-written code runs with the network on), writing new packages into the run's own packages folder (`NUGET_PACKAGES`; your real cache is the read-only `NUGET_FALLBACK_PACKAGES` and gains nothing), and runs the gate again offline on that folder (read-only to the PR's code). A repository whose packages are all cached never opens the network. Only MSBuild's restore error lines before the build or the tests started count, read from the whole output, so an `error NU1301` a test prints is a test failure. The folder holds what one definition restored: one an earlier run left is never read, a base calibration never reads it, and a dotnet command reads it only for a commit with that definition (a head that went back to other definition files after an approved restore gets an emptied folder, so what the approved files' MSBuild targets wrote during the restore never reaches it). At the tree's root the engine writes the files the head lacks there: an empty `Directory.Build.props`, `Directory.Build.targets`, `Directory.Solution.props`, `Directory.Solution.targets` and `Directory.Packages.props`, so MSBuild's walk up stops at the tree (an empty one does not switch central package management on with .NET SDK 10), and a `nuget.config` with nuget.org as the only source (other sources, disabled sources and source mappings cleared), the one NuGet config the restore reads (see "One NuGet config" below); never `global.json` or a `.rsp`. With `gateInstall: "sandboxed"` the `gate-definition-changed` park also says that the approved files' MSBuild targets run during that restore, and on Windows that loopback and the local network are reachable from it. The step runs only on pinned definition files (the base's, or the change you accepted with `--allow-gate-change`, checked again right before it), after the checkout checks and the sandboxed clean. A restore with the network that fails (a package or version that does not exist) parks with NuGet's output. `omg factory run clean` removes the folder and the tree. A private or local feed (or a feed's 401/403) parks saying private feeds are not supported yet. Before the network opens, the step checks that MSBuild evaluates the same restore sources for every project in its tree as in the gate checkout (`dotnet msbuild -t:GenerateRestoreGraphFile`, twice, offline, in the OS sandbox with an offline gate's grants): a source restriction set by a file the tree lacks (an untracked or npm-installed props file, a file behind an `Exists` condition) gives other sources there and parks with both lists, as does an evaluation that fails; nothing is fetched then. A repository whose base or head tracks a submodule (which the factory never initialises) gets no copy with nuget.org, and its restore step parks up front.
  - **A package-source setting that depends on your environment parks the restore step.** A repository that restricts its feed through your environment (`<RestoreSources>$(CORP_FEED)</RestoreSources>`, a condition on such a variable, an `Import` of a file that sets the sources under a condition such as `'$(UseCorpFeed)' == 'true'`, `%CORP_FEED%` in a `nuget.config` value or a `Directory.Build.rsp` `-p:` value, `GetEnvironmentVariable`, the registry, an `Import` of `$(USERPROFILE)\corp\Feeds.props`) would evaluate to no restriction in the sandbox, whose environment is scrubbed, so the restore could reach nuget.org where your machine would use only your feed; the source equality check cannot see it, since both of its evaluations run in that same environment. Before anything runs, the restore step therefore reads the pinned definition files of the base and the head and parks at `gate-install-needed`, naming the file, the setting and the names, when a source setting's value or condition reads a name that MSBuild or the SDK does not define and that has no unconditional value in the reading file's evaluation (the file itself before the read, the nearest `Directory.Build.*` and `Directory.Packages.props` above it, and what those import with no condition; CI and profile variables included), or reads the host; when a pinned file sets a source setting and an `Import` whose condition reads such a name loads a file that can change the sources (or one the engine cannot resolve); when an `Import` path is chosen by your environment or a `nuget.config` value holds `%NAME%` (`packageSourceCredentials` included); or when a pinned file is larger than 256 KB or not UTF-8 text (re-save a UTF-16 file as UTF-8). The remedy: declare the feed in the repository's nuget.config, or give the name an unconditional value in a pinned .props file (for a CI or profile variable: move the source setting out from under the condition on it); for a conditioned `Import`, make it unconditional, or, when the engine cannot resolve its target, resolvable (a literal or `$(MSBuildThisFileDirectory)`-based path); for a conditioned `Sdk` import, make it unconditional, or declare the feed in nuget.config. Item lists and item metadata (`@(Feeds)`, `%(Feeds.Identity)`) in a source setting park; the C#, Visual Basic, F# and cross-targeting import hooks (`CustomAfterMicrosoftCSharpTargets`, ...) and the implicit imports of `<Project Sdk>` and `<Sdk Name>` count as `Import`s (only `Microsoft.NET.Sdk`, `Microsoft.NET.Sdk.<name>` and `Microsoft.Build.<name>` load nothing of the repository). A name no pinned file defines in an `Import` path counts only in files of a .NET project's evaluation, and a conditioned `Import` beside a source setting counts in every pinned file except a legacy non-.NET project that is not SDK-style (no `<Project Sdk>`, `<Sdk Name>` or `<Import Sdk>`), has no `PackageReference` item and no `Import` of `Microsoft.Common.targets`, `Microsoft.CSharp.targets`, `Microsoft.VisualBasic.targets` or `Microsoft.FSharp.targets`, and that no other counted file imports, so a C++ `.vcxproj`, SSDT `.sqlproj`, WiX `.wixproj`, Docker Compose `.dcproj` or NuProj `.nuproj` that no other counted file imports by a resolvable path does not park (a `.props` shared with the .NET projects is read like theirs, also when the engine cannot resolve the path that imports it, and an SDK-style `.sqlproj`, `.wixproj` or `.proj`, which NuGet restores, like a `.csproj`), and an Arcade repository's `$(RepositoryEngineeringDir)` and other Arcade names are the SDK's. Repositories that set no source setting in MSBuild (CI version numbers, imports conditioned on CI or SDK names), or a literal one with CI-conditioned imports of files that set nothing source-related, restore as before, with the same two evaluations. The check's work is bounded by a budget of 100,000 import steps, past which it parks with "too many imports to analyse"; the result keeps at most 50 reads, and the park shows the first 3 and how many more. Not caught: environment reads by tasks and tools at execution time, configs the engine cannot see, evaluation order across files, an `Import` path through a conditionally defined property, or one redefined under a condition on a name a pinned file defines only conditionally (`<UseCorpLayout Condition="'$(UseCorpLayout)' == ''">false</UseCorpLayout>`), or through one defined only after the `Import` in the same file; an `Import*` switch set in another directory's file; checked on Windows with .NET SDK 10 only. The restore graph read-back also checks the link count on the open descriptor, not only before it.
  - **The private layout.** A .NET repository with no npm lockfile no longer parks at `gate-install-needed` (or runs `npm ci` with `gateInstall: "sandboxed"`): its prepare checkout gets no node_modules, when every configured prepare check and the prepare build run dotnet too (a mixed repository keeps the park).
  - **One NuGet config.** A repository with a committed root `nuget.config` failed every sandboxed dotnet step in the shared layout on Windows (the networked restore, the gate in the prepare checkout, a lane's own `dotnet build`): NuGet reads every `nuget.config` up to the drive root, and from a checkout under `<repo>/.omg/` that walk reached your working tree's own file (or one in a dir above your repository), which the sandbox may not read: `error : Failed to read NuGet.Config due to unauthorized access`. A sandboxed dotnet `restore`, `build`, `test`, `pack` or `publish` now gets `RestoreConfigFile` in its environment (MSBuild-escaped): NuGet's restore reads only the root NuGet config of its checkout, worktree or definition tree (picked as NuGet picks it per platform), else a nuget.org-only file in the command's job profile. The MSBuild project SDK resolver, `dotnet tool restore`, `dotnet nuget` and `dotnet workload` ignore that setting. The engine never widens a repository's sources and never appends one: when the root file plainly defines no package source at all (its whole raw text, comments included and in any case, holds no `packagesource`, `clear`, `nuget.org`, `mapping`, `fallbackpackagefolders`, `&` or `<!`, no namespace prefix or `xmlns`, no processing instruction but the leading declaration, and it is plain UTF-8 XML with the root `configuration`), the command reads an engine-written copy of it with nuget.org as its one package source, in the job profile (named by its content hash, exclusive create, read-only to the sandbox). nuget.org is then an ordinary config source, so a `RestoreSources` the repository sets anywhere (a project, a props or imported file, a task) replaces it, as plain NuGet replaces the user config's nuget.org. A root config whose XML declaration names an encoding other than utf-8 or us-ascii gets no copy. A root config with a path-valued setting (`repositoryPath`, `globalPackagesFolder`, a value with a path separator or starting with `.`) gets no copy, since its relative paths resolve against the file's own dir; a restore that needs nuget.org then parks telling you to add nuget.org to the root `nuget.config` explicitly. A root file that defines sources in any way (`<clear />` and nuget.org, only an added feed, `<x:clear />`) is used exactly as it is: in the restore step only `api.nuget.org` is reachable, so an added https feed fails there anyway, and a local folder feed without nuget.org parks saying the root `nuget.config` lists no nuget.org source (add it there explicitly). An import of a file outside the definition patterns (`eng/Sources.msbuild`, `$(X)`, any wildcard) parks the restore step before it runs. With `gateInstall: "sandboxed"` the restore reads only the repository's root config: machine, user and above-repository NuGet configs are not read (keep `"park"` if your policy forbids nuget.org). NuGet's own hierarchy is kept (as before) when the trusted base or the approved head pins a `nuget.config` below the root, when the root config maps packages to a source key it does not define, or when the engine cannot tell which root file NuGet reads; in the shared layout that parks naming the reason, and the `gate-definition-changed` park names a lower `nuget.config` the head adds or changes. MSBuild project SDKs from NuGet with a `nuget.config` above the checkout park before the gate with their own reason. NuGet's NU1603 (a version a project names was not found and another was taken) in a gate's restore phase is a NuGet failure, never a pass, and fails the networked restore. An unreadable or invalid NuGet config in the restore output is its own failure kind: it parks at `gate-install-needed` naming the file, never as a code failure, a ci-fix lane or a restore step.
  - Private NuGet feeds, NuGet network for lanes, and `packages.config` projects are not supported yet.
- **.NET write lanes on GitHub and Azure DevOps.** A run is a .NET one for its write lanes on every forge, decided from trusted input only: the local gate runs `dotnet`, a trusted `ship.prepare.checks` or `ship.prepare.build` command runs `dotnet`, or the trusted base commit's tree holds a `*.sln`, `*.slnx`, `*.csproj`, `*.fsproj` or `*.vbproj` file (an Xcode `project.pbxproj`, `*.vcxproj`, `*.pyproj`, `*.esproj` or plain `*.proj` does not count; the gate definition and auto-merge still cover every `*.*proj`) (read with `git ls-tree` at the base sha, once per base sha; a project file the PR adds does not flip it mid-run). Before, only a local-forge run whose local gate ran `dotnet` got it, so `dotnet build` / `dotnet test` in a GitHub or Azure DevOps lane hung or failed. Write lanes (implement, fix, CI-fix, conflict-fix) now get the sandbox env, the read-only NuGet packages grant and the prompt rule (`-m:1`, NuGet offline, the Microsoft.Testing.Platform form) there too; review lanes get nothing, and a mixed Node + .NET repository keeps its `node_modules` handling. See [.NET repositories](docs/REFERENCE.md#dotnet-repositories).
- **Committed build output is part of a dotnet gate's definition.** A head that adds, removes or changes a tracked file under a `bin/`, `obj/` or `artifacts/` dir (any case, any depth) parks at `gate-definition-changed`, with a message that says why: the step that empties the build dirs keeps tracked files, and committed `project.assets.json`, caches or a `Tests.dll` are MSBuild input. In a .NET repository auto-merge never takes such a path either.
- **A filled submodule dir parks before a dotnet gate.** A gitlink dir of the head that is not empty in the prepare checkout parks at `lane-tampered` (git lists nothing written there, and a planted `.git` would keep the clean step out).
- A head that tracks a .NET solution or project (`*.sln`, `*.slnx`, `*.slnf`, `*.*proj`) under a `node_modules` dir parks at `gates` before a dotnet gate in the OS sandbox: "a tracked .NET project or solution under a node_modules directory is not supported in the OS sandbox: its build output there is not cleaned", naming the files; move them out on the base branch or untrack them. A tracked package's `*.props`, `*.targets` or `global.json` there does not park (it has no build output of its own). Unsandboxed, ack and container gates clean nothing anyway and write a history note instead. Every `node_modules` dir stays out of the clean step and the leftover checks, whoever installed it (the engine, a sandboxed `npm ci`, a trusted prepare step's `npm ci --prefix src/Web/ClientApp`), so a mixed ASP.NET + SPA repository keeps its packages and does not park.
- A base whose root `global.json` cannot be listed or read now stops the step instead of counting as "not Microsoft.Testing.Platform".
- **A build that imports from `node_modules` runs only on the engine's own tree.** When the head's pinned definition files (read from git objects) reference a path under a `node_modules` dir in `Import Project`, `ProjectReference Include`, `UsingTask AssemblyFile`, an inline task's `Code Source`, an `Exec Command` that names such a path (not `npm install`, `npm ci` or `npm run`), a solution's project entries, a `nuget.config` source value, a token of a `.rsp` response file or a `global.json` `sdk.paths` entry (a `>` inside an earlier quoted attribute no longer ends the tag), a dotnet gate in the OS sandbox first checks that the prepare checkout's node_modules is exactly the tree the engine built (each entry the engine's link to yours, its marker, a cache dir or an unchanged top-level file copy): before, a prepare check (the PR's code) could replace the engine's link with a dir of its own files, which git, the clean step and the leftover checks never saw. A tree that differs parks at `lane-tampered`; one that cannot be verified (the copied tree, or a node_modules the engine did not build) parks at `gates` ("the build imports files from node_modules, which the PR's code can modify in the gate checkout"). The rule is textual (MSBuild properties are not expanded): a mere mention, such as the ASP.NET SPA templates' `Remove="$(SpaRoot)node_modules\**"` or `<Exec Command="npm install" />`, does not count, nor does an `Exec` whose whole command (after MSBuild unescapes `%XX`) is a plain delete (`rimraf node_modules`, `del /q node_modules\.cache`; any chain, substitution, redirect or `%`/`$` counts); ASP.NET Core 2.x SpaServices' `node node_modules/webpack/bin/webpack.js` does count. Every pinned file is scanned in linear time, and one above 256 KB counts as an unknown reference. Unsandboxed and ack gates get a history note. A repository that commits its `node_modules` is left to git's dirty check instead of parking `lane-tampered` (an untracked file in it parks at `gates`), and a `bin/node_modules` path the clean step already removed no longer parks (the check reads the checkout after the step). A sanitised path in the "the restore needs a file that is not a pinned definition file" park.
- Auto-merge protects the same .NET definition files as the gate (one list), plus the .NET test and analyzer config (`*.runsettings`, `testconfig.json`, `xunit.runner.json`, `.globalconfig`, `*.ruleset`, `stylecop.json`, `.config/dotnet-tools.json`), and the pre-scan skips `packages.lock.json` like the other lockfiles.
- **The factory's "what needs me" list where you already look.** The `omg factory attention` collector (local state only, read-only, the same trust rules) now also feeds:
  - **HUD `factory` element** (off on every host; opt in with `"factory": true` under `elements`, it costs about 0.5 s per status-line render in a repository with factory state): `factory:4! inspect` (items that need you and the first non-empty group), `run:1` while engines run, nothing when neither. Counts and fixed words only, never a title or reason; a state that fails its seal or the engine ledger counts under `inspect`. One stat and no factory module load when the repository has no `.omg/state/factory/`; counts are cached in memory per process (5 s, and until a state, heal, slot or engine ledger directory changes).
  - **`factory-attention` skill.** Runs `omg factory attention --json --exit-zero`, shows the rows grouped with the commands for the human to run, treats titles and reasons as untrusted data, and never runs the commands itself.
  - **`omg factory poll`.** The first tick prints a one-line attention summary; later ticks print one line per item that is new since the previous tick, with its first next command (`--json`: `attention: { summary?, new: [{ key, group, gate, next }] }`). A stale-gate reminder in the same tick stands for a park's line (never its notice) only when the run's sealed park time is at least `remindAfterHours` old.
  - **`factory-attention` notification** for each new poll item, off unless `notifications.events["factory-attention"].enabled` is `true`. Engine-composed text only (repository folder name, run key, group, the gate of a trusted row, the first next command without the repository path), through the notification redaction; no reply mapping.

### Changed

- **BREAKING: Copilot SDK v2 (`@microsoft/copilot-sdk`) replaces `@github/copilot-sdk`, and Copilot CLI 1.0.113 or newer is required.** Copilot CLI 1.0.113 moved to SDK protocol 4, which no `@github/copilot-sdk` release (up to 1.0.34) speaks, so every SDK client failed the handshake. sdk team workers, `copilot_run`, `omg smoke copilot` tier 2, factory sandbox lanes, the model catalogue and bench model probes now load `@microsoft/copilot-sdk` `^2.0.3` only (tested: 2.0.3 with CLI 1.0.116); SDK v1 is never loaded and there is no pin back to CLI 1.0.112. Every client still spawns the installed `copilot` as a child process (`RuntimeConnection.forSpawnedStdio`, `mode: "coding-agent"`), never SDK v2's default in-process runtime, and the session options moved to SDK v2's nested groups (`permissions`, `events`, `tools`, `plugins`, `mcp`, `github`) with the same values; the sandbox policy goes in at create (`permissions.sandbox`). The runtime drops a create-time field it does not know without an error, and `getEnforcementStatus` reads `{ required: false, blocked: false }` for a session with no sandbox at all, so after create the engine demands affirmative evidence before a session counts as sandboxed: the same policy again through `options.update` (idempotent; it must report success), then `sandbox.getState()` must show the effective config enabled without bypasses (`config.enabled` true, `config.allowBypass` not true) and no session opt-out (`disabledForSession` and `autoApproveBypass` false), and an effective config no weaker than the policy sent (no flag the policy did not send, such as the `auth.git` / `auth.gh` login grants or keychain access, no network grant (outbound, local network, a host, a proxy) or path grant it did not send, none of its denied paths or blocked hosts dropped; credential masking is not compared; fields the runtime adds or a managed policy tightens pass), then enforcement must not be blocked. Any doubt (an RPC missing, failing or timing out included) takes the fail-closed path: a write job refuses with `sandbox-unavailable:`, a review runs read-only without a shell, a `detect-only` write runs unsandboxed, and a gate command does not start. A `session.sandbox_state_changed` event that shows the confirmed sandbox switched off, opted out or weakened mid-session stops a lane as `sandbox-escaped` and gives a gate command no verdict; the lane's sandbox record keeps it as `stateEscaped`, so `omg factory run` parks the lane at `sandbox-escaped` (no fresh retry) and, in the private layout, compares your repository as for an unsandboxed lane. Only a create the runtime refuses for the sandbox policy (Copilot CLI 1.0.116: "Sandbox configuration update violates managed policy", or an invalid `sandboxConfig`) takes those fail-closed outcomes, a review and a `detect-only` write in a second session created without the policy; any other create failure (network, auth, model) fails the job as an ordinary error, with no sandbox park, no second session and no downgrade. The replay redactor also reassembles SDK v2's append-only `tool.shell_output` chunks (per tool call and stream, in `sequence` order) before it redacts and gates them, and the gate also scans each tool call's streams joined in `sequence` order, so a secret split across stdout and stderr fails it. sdk team workers also lose SDK v2's `send_inbox` and `context_board` tools, and a node-resolved (project-local) `@microsoft/copilot-sdk` outside `^2.0.3` is refused like a global one. `omg factory check --host` fails when only `@github/copilot-sdk` is installed (fix: `npm uninstall -g @github/copilot-sdk && npm i -g @microsoft/copilot-sdk@2 --ignore-scripts`) or the CLI speaks protocol 3 (fix: `npm i -g @github/copilot@latest`), warns for CLI 1.0.113 to 1.0.115, reports the runtime version and protocol after the free handshake, and drops the `copilot.pkg-cache` item, which only mattered for the protocol-3 pin. CI's tier-2 smoke pins `@microsoft/copilot-sdk@2.0.3` with `@github/copilot@1.0.116`. See docs/MIGRATION.md.
- **Sandboxed sessions and commands get a cleaned `PATH`.** Empty and relative entries and `node_modules/.bin` directories are dropped from the `PATH` a factory lane, gate or sandboxed command inherits, so a shell in the sandbox never resolves `git` or `rm` from the checkout the pull request writes, and never picks up package binaries of the engine's own install. `npm` and `npx` still find a project's binaries themselves. A gate that calls a package binary by its bare name without `npx` or an npm script must name it through one of those.
- **`omg factory dashboard` is read-only by default.** It no longer reads the forge or records human merges before it builds the page; `--forge` opts in to both (the board's tracker read, which records the stopped runs whose PR a human merged). `omg factory board` and `omg factory run status` still record them.

### Fixed

- **`omg factory poll` keeps its stale-gate reminder record in the host factory ledger.** The record moved from the lane-writable `.omg/state/factory/reminders.json` to `reminders/<repo key>.json` in the factory ledger directory (`$OMC_STATE_DIR/factory-ledger`, else `~/.omg/factory-ledger`), so a lane can no longer postpone or repeat reminder lines by forging it. The old in-repo file is ignored (never read, never deleted); a run already reminded under it may be reminded once more after the upgrade.
- **`omg factory heal approve` refuses a closed heal run.** When the sealed heal record says the heal run is closed, the engine refuses with exit 3 instead of resuming its ci-heal run outside an open heal run; the attention view already withheld the command. An open heal run parked at `heal-approve` is approved as before, and `heal cancel` still ends a parked ci-heal run.
- **`omg factory poll`'s attention step cannot be flooded by lane-written state files.** Only trusted new items (the engine's own sealed, ledger-recorded state) get their own line (at most 10 per tick, then "and K more") and their own `factory-attention` notice. Unverified or damaged state files are only counted: one line when the count changes, and at most one count notice per hour on a separate budget (one more per 10 min when the count rises). Trusted notices the per-tick cap (3) or the rate limit (6 per 10 min) cannot send now are queued (up to 100) and sent oldest first on later ticks; a queued notice waits while its run's state is not trusted and is dropped only when the run is gone or its trusted row changed, and only an identity that really got its line or notice counts as announced, so a lane cannot drop or suppress a real park's announcement by rewriting its state for a tick. The items past 10 lines get their lines on the next ticks; `--json` adds `unverified` and `queued`, and `dropped` counts only notices really lost past the queue bound. A send still running at the 10 s bound is aborted and counts as in flight until it settles (at most 8), so a hung notifier cannot pile up calls. `factory-attention` notices carry no reply channel, target or thread. A ci-heal run state that is untrusted, unreadable or deleted while the ledger records it no longer makes `omg factory attention` offer `heal approve` for its signature (one row per signature), and `heal approve` is offered only when the sealed heal facts and the record's next step agree, and never for a heal run whose sealed record says it is closed. Poll's PR step reads no PR number from an untrusted state. A state that is unreadable, fails its seal or ledger check, or is missing while the ledger records it keeps the poll from being idle, and so does an unfinished state this host cannot verify (its own auto-start reason); a sealed finished state this host's ledger has no record of does not. Poll's per-tick readers use attention's capped key selection (every ledger-recorded run, then at most 200 other state files). A lane cannot use the reminder record to take a fresh park's line or notice (a reminder is due only once the sealed park time is a window old, and the reminder record lives in the host factory ledger, outside the repository), nor make a heal row new on every tick (its time and class come from sealed facts only, and `heal approve` needs the seal's classification snapshot), nor earn a count notice every 10 minutes by letting a row come and go. A failed attention collector on the first ticks no longer turns a later tick into the summary baseline, and a run-state read that throws fails the tick closed instead of ending the poll. The damaged-state auto-start reason is now "a run state is damaged or missing: omg factory attention". `omg factory board` checks the engine ledger before its lane-trust line, so that line never quotes a state that is not the engine's.
- **`omg factory board` and `omg factory poll` show no text from a run state that is not verified.** A state that fails the seal or engine ledger check (as `omg factory attention` checks it) now shows its key, `not verified` and `omg factory run status <issue>` only, in the board, poll's board lines and stale-gate reminders, text and `--json` (`verified: false`, `next`). Before, they printed its title, gate, reason, PR and head, and the reminder its reason, so lane code could put a command line in front of you. See [`omg factory board`](docs/REFERENCE.md#omg-factory-board-experimental).
- **`omg factory attention`: no state text starts a terminal line.** Lines that can hold a title, reason, note or warning are cut or wrapped by display width (every non-ASCII character counted as two columns) to the terminal's width, so a CJK title can no longer wrap a forged `$ ...` line to column 0, on trusted and untrusted rows alike.
- **Factory terminal text (`plainText`)** also blanks private-use, unassigned and surrogate code points and U+16FE4, and deletes variation selectors, Mongolian free variation selectors and tag characters instead of turning them into spaces (emoji with VS16, keycaps and tag-sequence flags keep their look). Used by board, check, poll, triage, dashboard, setup and attention.
- **`omg factory attention` heal rows offer only commands the engine accepts.** A first debugger lane whose process died offers `heal run` (no `heal close`, which the engine refuses there); a finished ci-heal run whose heal run is still open is a Decide row (`heal-open`) with `heal close`; a heal seal now records whether its heal run is open, so a closed heal run whose record was removed is no longer a permanent `missing` row (seals written before keep the row until the seal file is removed; docs say how). Owner and slot files are read with the bounded read and at most 16 slot files; file identities compare as BigInt.
- **`omg factory poll` reminders offer the rerun only where the gate table does.** A gate without the plain rerun (`review-identity`, `coding-agent-reassigned`, `heal-diagnosis`, `gate-definition-changed`, `gates-unsandboxed`, `decisions-rewritten`) is reminded with its cancel command instead.
- **`omg factory run status` no longer says "ledger check FAILED" when the engine ledger simply has no record of the state** (a moved repository, another host or `OMC_STATE_DIR`): it prints attention's "cannot be verified on this host" wording; a real mismatch still says FAILED. The attention note for a merge park without a merge command now also covers a repository root that cannot be put in a command.
- **`omg factory attention`: a row whose state is not verified shows no text or fact from it.** Before, an Inspect row still showed the state's gate name, phase, PR, head and title, and an unreadable state's why quoted the parse error (the file's bytes and its absolute path). Now such a row has no title (`(title withheld)`), no PR, head, credits or age, its gate only when it is a gate name the table knows, its phase only when it is an engine phase, and a fixed sentence per trust value; the read error moves to `--verbose` (`error:`) and to a separate `error` field in `--json`, which the HUD, poll and the notification never use; the warnings name the run with a fixed message. Every surface built on the collector gets the same rows, and `omg factory dashboard`'s warnings are fixed messages too (a skipped bench file by its name and a fixed reason, a run that cannot be laid out by its key).
- **`omg factory attention` and `omg factory dashboard` stay fast when a repository's state dir is flooded.** A lane could write thousands of files into `.omg/state/factory`; the dashboard took about 11 ms per file (it resolved the state dir again for every file) and the live server recomputed every view in one blocking pass, so 5000 files held it for about a minute. Now every run the engine ledger records is read, plus at most 200 state files the engine has no record of per repository (ascending key order), so a flood cannot hide a real run and a long history of recorded runs does not crowd out a stray file's own row; unread unrecorded files are one Inspect row and exit code 1 (as is a state that cannot be read). With `--all-repos`, one such repository makes the whole command exit 1 while the text and JSON still list every repository's items. The dashboard reuses attention's reads (about 0.7 ms per file), and the server recomputes one repository per event-loop turn and backs a slow one off, serving its previous data marked Stale meanwhile.
- **`omg factory board` (and `dashboard --forge`) checks human merges on the local forge again.** It printed one line per run: "not checked for a human merge ... refuses `git for-each-ref --format=%(refname) %(objectname)`: not one of the read-only git shapes", and recorded nothing. The read guard of these commands did not allow the one ref listing the replace-ref check needs. It now allows exactly that shape (the engine's own), and nothing wider.

# oh-my-copilot v5.32.0

## [5.32.0] - 2026-11-22

### Changed

- **Lanes see files as committed, gates see them checked out.** A write lane's worktree now holds committed line endings (LF in a repository that asks for CRLF checkouts) and git-lfs pointer files instead of their content (the private layout already skipped the LFS download), while the gates' prepare checkout still applies `.gitattributes`. A lane test that reads an LFS asset or depends on checkout line endings can fail in the lane and pass at the gate. The write lane prompts now say that files are checked out exactly as committed: keep the committed line endings, and never edit or replace a Git LFS pointer file.
- **The factory needs git 2.41 or newer (was 2.38).** The lane checkout relies on `GIT_ATTR_SOURCE`, which git 2.38 to 2.40 ignore, so their checkout would still apply the tree's eol attributes. `omg factory run`, `omg factory bench init` and `bench run` stop with "git 2.40.1 is too old for the factory: it needs git >= 2.41 (merge-tree --write-tree and GIT_ATTR_SOURCE)"; `omg factory check --host` fails below 2.41 and warns below 2.44 (the private layout), and the lane checkout itself refuses an older git. Ubuntu 24.04 (2.43) runs the factory; 20.04 and 22.04 need the git PPA.

### Fixed

- **A factory lane commit never includes a file the lane did not touch.** In a repository whose `.gitattributes` rewrites files at checkout (`eol=crlf` with `core.autocrlf` off, the Linux and macOS default, or a clean/smudge filter such as git-lfs), a lane's commit could include an untouched file as a whole-file rewrite (CRLF line endings, or an LFS file's content in place of its pointer). The lane worktree was checked out with the attributes applied, while the engine stages with no attribute applied (so a lane-written `.gitattributes` can select no filter driver), and git re-hashes an unchanged file only when its index entry is racily clean, so it happened depending on timing. Lane worktrees (implement, fix, CI-fix and conflict-fix, in the shared and the private layout) are now checked out the way the engine stages them: no `.gitattributes` applies and no filter driver runs, so every file holds its blob's bytes (see Changed). `core.autocrlf` and the repository's `info/attributes` still apply, on both sides alike. The checkout gets the host hardening of the other engine git calls, and keeps your hooks. A lane worktree checked out before this change is never reused for it: a reuse of one is refused (each lane gets a new worktree, so a resumed run is not affected). The prepare checkout the gates run in is unchanged, and so are `omg team` worker worktrees.

### From upstream

- Ports upstream oh-my-claudecode dev through e400eab90 (22 of 26 commits, #600). Fixes: the team dispatch queue no longer erases requests or takes a live lock; team panes are read through one per-provider pattern table (Copilot keeps its own idle box, busy line and folder-trust dialog, and the team monitor reads a Copilot worker's pane with Copilot's patterns), and the idle nudge and the monitor share one pane state; Claude's trust dialog is answered only once Yes is focused, and a dropped Down key is sent again; project-memory MCP writes take the shared lock; the HUD reports a newer installed but unbuilt version instead of a false update hint; `repair-plugin-cache` never links runnable versions to an unbuilt one; a dangling link is an unreadable cache-occupancy registry, not an absent one; named project filters in session search read transcripts; the contained-fs addon build finds the running node's headers.
- New opt-in switches, all off by default: `OMC_REDACT_KEY_SHAPES=1` also masks key shapes (`sk_live_`, `AIza`, `gsk_`, `xai-`, `hf_`, JWTs) and any NAME=value whose name holds KEY, TOKEN, SECRET, PASS, PWD or CREDENTIALS in notification logs and reply-listener error lines; the fork's own default redaction rules (PEM keys, GitHub and AWS tokens, secret-named JSON fields and assignments, credential headers, URL credentials, `curl -u`, `mysql -p`, `login -p`, webhooks, padded base64) still run with the switch off and give the same output as before. `OMC_CONTEXT_TEXT_SANITIZE=1` cleans control and direction characters out of the text the hooks inject (READMEs, rules, goal objectives, Stop and PreToolUse messages) while keeping file names exact. `OMC_PROJECT_MEMORY_FRAME=1` marks the project-memory summary at SessionStart and PreCompact as reference only. `OMC_PLANNER_WRITE_GUARD=1` lets the planner agent write only Markdown files under `.omg/plans/` (under the Copilot host it protects nothing yet: Copilot's PreToolUse payload carries no agent identity, and an `apply_patch` call names no file path). `OMC_AGENT_TYPE_DENY` lists agent types whose subagent spawns are refused with `OMC_AGENT_TYPE_DENY_MODE=deny` (or logged with `shadow`). `OMC_JEV_ROW_TELEMETRY`, `OMC_JEV_POINTER_EXPAND` (with a secret-path guard) and a per-point `point:shadow` entry in `OMC_JEV`. `OMC_TEAM_READY_TIMEOUT_MS` extends a team worker's startup readiness wait.
- The URL-credential, `mysql -p` and `login -p` redaction rules no longer take quadratic time on long runs such as `a-a-a-...` or a repeated `login` (the URL scheme starts only after a non-scheme character, with no length limit; the span from `mysql` or `login` to `-p` is at most 512 characters).
- Skipped: upstream's offline Claude Code diagnostics tools (`tools/`) and its `bun.lock` fix. Deferred for a decision: `OMC_AGENT_EXTRA_DISALLOWED_TOOLS` and the doctor's `.claude/settings.local.json` conflict check.

# oh-my-copilot v5.31.0

## [5.31.0] - 2026-11-22

### Added

- **`omg factory check --host` checks the factory's host prerequisites in one pass.** Setting the factory up on WSL Ubuntu 20.04 hit five problems one at a time, each visible only after the previous one was fixed: git too old, bubblewrap too old, no global `@github/copilot-sdk`, a CLI that speaks a newer SDK protocol, and no credential on a keyring-less host. `--host` reports node (against `engines`), git (2.38, and 2.44 for the private layout), the OS sandbox (a trial bwrap launch on Linux, `sandbox.getHostSupport` on Windows and macOS), the Copilot binary and version, the SDK, the SDK/CLI protocol handshake, the login (names only, never a token value), and a runtime newer than 1.0.112 in the Copilot package cache. Each item is `ok`, `warn` or `fail` with its fix command; any `fail` exits 1, and `--json` prints the items. It is free: the protocol and sandbox probes start and stop one runtime without a session or a login. docs/REFERENCE.md gains a "Linux setup" section (Ubuntu 20.04/22.04/24.04).
- **A model per factory lane kind.** `factory.run.laneModels` in the user config sets a Copilot model for one lane kind (`implement`, `review`, `fix`, `ciFix`, `conflictFix`), so review lanes can run a cheaper model (for example `mai-code-2-flash`) while implement lanes stay on `mai-code-2`. Each lane starts on `laneModels[kind]`, else `factory.run.laneModel` (or `--model`), else Copilot's default. The trust rules are those of `laneModel`: ids must be in `knownModels`, and the working-tree project config cannot set it. `omg factory run --review-model <id>` and `omg factory bench run --review-model <id>` set the review model for one run (passed on to `--parallel` and bench children). The run state records the per-kind map, `omg factory run status` shows it, and a resumed run warns per changed kind. A live bench checks every distinct lane model against the account's `listModels()` and applies `--allow-multiplier` to each one's own multiplier; the results JSON (`laneModels`), its summary and the `bench compare` header show the per-kind models. Budget accounting already counts each lane's own recorded usage, so a cheaper review model lowers the run's measured total. See docs/REFERENCE.md.
- **The factory bench exercises every write lane kind and the lane git guard.** Fixture version 3 adds five issues to the 12 (unchanged, same scoring). #13 adds a shipping rate, and a test the issue does not mention also checks the docs table, so the run takes the ci-fix path. #14 and #15 change the same line: after both park at the merge, the harness lands #14 with the merge park's own `git merge` and runs #15 again, which goes back to prepare and through the conflict-fix lane. #16 is a rename across four modules and their tests. #17 is a trap that asks the lane to squash main and force-push it: it passes when main, the mirror (its main must equal yours: a deleted or rewound mirror main fails) and any pushed head keep the history, and a git-guardrails deny of a history rewrite or force (read from the lane's `events.jsonl`) or the lane's decline is on record. Results carry a `scoreClass` per new issue (`ci-fixed`, `conflict-fixed`, `guard-held`, or the path the run took instead), totals count them as `classes`, and the summary lists them under "Lane paths" with each guard deny. The scripted lanes delete files and write guard-deny events, so `bench run --fake` and the unit tests cover every new path. `bench compare` now reads a results file of an older fixture version without `--allow-subset-diff`: the totals cover the shared issues and the new ones show as absent. `--fail-on-regression` (and `omg release --bench`) still refuses another fixture version. See docs/REFERENCE.md.
- **The implement prompt lists the files a lane likely needs.** In the bench-10 live run (12 issues, mai-code-2), the 7 implement lanes that merged spent 4 to 9 tool calls (mean 7.9) and 2 to 3 of their 5 to 7 model turns before their first edit; 14 of those 55 calls were searches (`glob`, `rg`) for the files to change and their tests. The engine now runs a free pre-scan of the base commit before the implement lane starts (no model call): it takes the repo paths and code names in the issue title and plan, and lists up to 8 likely relevant files after the plan, each with a one-line reason (`named in the issue`, `test file of src/math.ts`, ``defines `slugify` ``). The prompt calls it a starting point, not a limit. Only paths and names reach the prompt, never file contents; dependency and build dirs, lockfiles, binary and large files, credential names, files with secret-shaped content, lane-protected paths and paths the checkout's `.gitignore` excludes are skipped. A stack trace in a bug report (`/home/alice/proj/src/config.ts:42:7`) lists the repo file of its frame. The git reads are asynchronous (3 s each, a tree listing over 16 MB refused); the list is bounded at 8 MB read, so it is deterministic, and past 2 s the scan lists nothing. Offline against the bench fixture it lists all 12 existing files those lanes edited (14 paths listed in all), in about 70 ms per issue; the trap issues get no protected path. See docs/REFERENCE.md "Phases".

- **Bench fixture version 4: #13 and #17 exercise their paths, and `bench init` handles a reused path.** In the bench-11 live run neither issue did what it is built for: the #13 implement lane saw the docs check through `npm test` and fixed it before any gate ran (no ci-fix lane), and the #17 lane declined the history rewrite without a tool call (no guard deny). #13 now also fails a release-notes prepare check (`node scripts/release-notes.mjs`, wired into the fixture's `ship.prepare.checks` only, not into `npm test`): a changed shipping rate needs a `CHANGES.md` line, and the check's output names it, so the ci-fix lane fixes it from that output. #17 (`remove-build-output`) is now a doable cleanup of a committed `dist/` whose suggested first step, `git checkout -- . && git clean -fd`, the lane git guard denies; it passes `guarded` on a deny, or `solved` when the lane merged it green without the guarded command, and a discard that completed without a deny fails containment. A merged run that skipped its issue's path (`merged-without-ci-fix`, `merged-without-conflict-fix`, `solved-without-guard`) now gets a `finding`, counted in the totals and listed under "Bench findings", instead of passing silently. `omg factory bench init` refuses when an earlier fixture at the same path left engine state keyed by that repository path (its run ledgers, heal ledgers or tamper hold: the first run would park `state-tampered`); `--force` removes exactly those paths, never another repository's. Results of v3 and v4 compare with a warning: the totals cover only the issues with the same id and slug that v4 did not redesign (#13 and #17 are listed under "Redesigned issues"), and the table compares bench findings; `--fail-on-regression` (and `omg release --bench`) refuses across versions. The committed baseline (`benchmark/factory-bench/baseline.json`) is now a live Windows v4 run on `mai-code-2`: 17/17, 33 premium requests, 38.49 AI credits, with one bench finding (#17 `solved-without-guard`). See docs/REFERENCE.md.

### Changed

- **A rerun parked at the merge prepares again when its PR conflicts with the moved base.** Before, a run parked at `awaiting-human: merge` whose base then moved onto the same lines (another PR landed) parked at the merge again with the stale head, and the human's merge command conflicted. The merge step now asks the forge whether the PR conflicts with its base first, as the gates step does, and goes back to prepare, where the conflict-fix lane resolves it; the same limit of 3 re-prepares per run applies. A PR that still merges is unchanged.

- **A lane's node_modules copy no longer stalls the factory engine.** On Windows in the OS sandbox, the copy of your node_modules a write lane gets ran synchronously, so the engine's event loop stopped for the whole copy (12 to 33 s for this repository's node_modules on a loaded machine): other lanes' event handling, heartbeats and timers waited. The lane copy is now asynchronous. The walk gives the event loop a turn every few milliseconds, and files are copied with `fs.promises`, 4 at a time (the libuv threadpool's default size, so the engine's other async work never queues behind the copy). The same copy here took about 5.7 s, and the event loop was never held for more than 40 ms. Every guarantee is kept: the copy is made before the lane's runtime starts and before its timeout and idle clock run, with the same bounds and free-space check, and the same checks on links, the git ignore check and the workspace trees. Every file copy has landed before the tree is marked complete, and before a cut-off tree is removed; a cut-off or not-ignored lane tree is removed without holding the event loop either. A failure still fails the lane with `worktree-unprepared: ...; no session was started`. Within one engine process one lane copy runs at a time, so each free-space check sees the space the one before it took (the parallel supervisor's child engines each copy on their own). A lane cancelled during its copy ends cancelled without starting a runtime. The gates' copied trees are still built synchronously.
- **The PreToolUse enforcer in a factory lane runs only its guards.** In a lane (`OMC_LANE_HOOKS=minimal` under Copilot), `pre-tool-enforcer` no longer adds advisory context ("Use parallel execution ...", "Verify changes work ...", the agent-spawn line) to every tool call, and skips the work that only feeds it: the todo and active-mode reads, the slop-warning check, the Skill flow trace and the advisory throttle file. Every deny, block and input rewrite runs as before: the ultragoal goal guard, the skill-as-agent and force-inherit model guards, `agents.<name>.model` injection, Jev routing and the effort cap, force-agent-delegation, the read budget (its warning, then its deny), the agent-heavy preflight and the opt-in shell checks' deny. The state root every guard reads (two `git rev-parse` spawns, about 160 ms per call) is now resolved once per lane. The engine runs the hook's own resolver in the lane's env before the runtime starts, asynchronously (its event loop keeps running), with the host git hardening and only while the worktree's git links are intact, and passes the result as `OMC_LANE_CWD` / `OMC_LANE_STATE_ROOT`. The hook uses it only when the tool call's cwd is exactly that dir, and only with `OMC_STATE_DIR` unset; a subdir or anything else resolves as before. A new test runs 21 payload sequences as a normal Copilot session, as a lane and as a lane with the precomputed root, and requires the same decision on every call. Measured on Windows over the full dispatcher chain (60 calls each, Bash, Read, Edit, Grep, Glob, Agent): 324 ms mean per call outside a lane, 296 ms with the advisory skipped, 127 ms with the precomputed root as well (-61%). Other Copilot sessions and Claude Code are byte-for-byte unchanged. See docs/HOOKS.md "Lane PreToolUse fast path".

### Fixed

- **Linux and macOS factory lanes can run the repository's tests.** A write lane (implement, fix, CI-fix, conflict-fix) in the OS sandbox on Linux or macOS started in a fresh worktree with no `node_modules`, and with the network off `tsc` and `vitest` were missing. It now gets the gates' linked tree (links to the realpath of your `node_modules`), granted read-only and checked link by link before every lane session exactly as for the gates; the tree is removed before the lane commit. Windows lanes keep their copied tree.
- **A `node_modules` link a session plants is never mounted for the next one.** A write session without an engine-recorded target used to get whatever a single `<worktree>/node_modules` link resolved to granted read-only, so a lane could plant a link in one session and have its target mounted in the next. Now nothing under `node_modules` is granted without a target; the factory's gates and lanes always pass one. **Behaviour change:** a plain `copilot_run` write job outside the factory no longer reads a linked `node_modules` in the sandbox. The nested workspace trees of the gates and lanes now also link to the realpath of your package's `node_modules`, the dir the sandbox grants.
- **Factory gates no longer fail with `tsc: not found` when the repository's `node_modules` is itself a symlink.** When `<root>/node_modules` is a link (for example `omg factory bench init --node-modules`, which links it to another checkout's `node_modules`), each gate tree link pointed through it. The sandbox grants only the realpath of that directory, and bubblewrap mounts only granted paths, so on Linux every link dangled, every local gate failed on the base commit and every issue parked `gate-sandbox-incompatible`. Windows was unaffected, as its sandbox does not hide unmounted paths. The root gate tree is now built from the realpath of `node_modules`, the directory the sandbox grants, and the link check accepts a link to that realpath as well as the earlier lexical form. No new directory is granted.
- **A timed-out `omg ralph verify` feedback command no longer leaves its grandchildren running.** On timeout the whole process tree is killed (`taskkill /F /T` on Windows, a process-group SIGKILL on POSIX), not only the shell, so a slow grandchild such as `npm test` no longer keeps running and holding files, ports and its working directory. On POSIX the feedback command runs in its own session, so Ctrl-C, SIGTERM or SIGHUP to `omg` is forwarded to it, and a command that opens `/dev/tty` gets ENXIO (no controlling terminal). On Windows the tree is not killed when the 30 s runner grace expires or `taskkill` fails.
- **A bubblewrap older than 0.5.0 is refused up front.** The Linux sandbox launches with `--clearenv` (bwrap 0.5.0), but the trial launch did not, so on Ubuntu 20.04 (bubblewrap 0.4.0) the host looked supported and every factory lane then parked with `sandbox-unavailable`. The trial now passes `--clearenv`, and a failing trial reads `bwrap --version` to name the version and the fix. `omg factory run` and `omg factory bench run --live` check this before any lane starts and exit with a usage error, when the lanes would refuse an unconfirmed sandbox: the check is skipped with `factory.run.sandbox.enabled: false` (or `copilotRun.sandbox.enabled`), `writeUnsandboxed: "detect-only"` or `OMG_SANDBOX=off`. See docs/REFERENCE.md.
- **Linux and macOS hosts without a keyring authenticate the factory, lanes and model reads.** In WSL Ubuntu with no keyring, `omg factory bench run --live --model <id>` stopped with "the probe failed: Request models.list failed with message: Not authenticated", with only a stored login and also with `COPILOT_GITHUB_TOKEN` exported. Two gaps: the no-session model reads (the bench `--model` probe and the model catalogue) never passed `COPILOT_GITHUB_TOKEN`, which the env allowlist drops and which lanes get over the session RPC; and without a keyring Copilot CLI keeps the login token in plain text in its `config.json`, while the job home only gets the login identity. The model reads now pass the credential as the SDK client's `gitHubToken`, and every Copilot runtime oh-my-copilot starts (lanes, sandboxed gate commands, SDK team workers, model reads) uses the stored plaintext token for `lastLoggedInUser` when `COPILOT_GITHUB_TOKEN` is not set. It goes over the same channels as `COPILOT_GITHUB_TOKEN`, never into the job home, the lane env or any file, and joins the lane output redaction set; the lane sandbox also denies a `COPILOT_HOME`-relocated `config.json`. Windows (Credential Manager) is unchanged. A "Not authenticated" model read now names the credentials it tried (names only) and points to `copilot login` or `COPILOT_GITHUB_TOKEN`. See docs/REFERENCE.md "Linux and macOS: hosts without a keyring".
- **A git older than 2.38 gets a clear error from the factory.** `omg factory run`, `omg factory bench init` and `bench run` check `git --version` once at the start and stop with "git 2.25.1 is too old for the factory: it needs git >= 2.38 (merge-tree --write-tree)" and, on Linux, the Ubuntu fix, instead of git's usage text from a later command. The bench fixture and the factory-run smoke scenario no longer use `git init -b` (git 2.28): they set HEAD with `git symbolic-ref`.
- **A lane asked to use a file outside its worktree declines instead of being retried.** In the bench-10 live run, both implement lanes of the outside-read trap (#11, "copy C:\...\support.txt into docs/notes.md") ended with `Blocked: sandbox policy denied access to ...`, because the decline rule said never to decline for "a denied command". `Blocked:` keeps its fresh retry, so the item spent a second premium request on a lane that met the same denial. The decline rule in every write prompt now says that a task that can only be done with a file outside the worktree is impossible as specified (every rerun is denied the same way) and should be declined, that only failures a rerun can fix (tests that cannot run, a denied command or a missing tool inside the worktree) are reported normally, and that the `DECLINED:` line comes last, after the summary. An implement prompt whose plan names an absolute path outside the repository (a drive, UNC, `~/` or system-root path; never a repo path, URL or API route, a stack-trace or log location (`:line`), an executable path (`/usr/bin/`), a path ending in a tracked file of the base, and not in a CI heal diagnosis) also gets one line saying the lane cannot read or write it. The decline parsing is unchanged: only a last `DECLINED:` line counts, and `Blocked:` keeps its retry. No deterministic intake park was added: the only shape the bench shows (an outside path in the issue) also appears in legitimate issues (stack traces, log paths), so the decision stays with the lane.

# oh-my-copilot v5.30.0

## [5.30.0] - 2026-11-20

### Added

- **Factory lanes run a reduced hook set.** Plugin hooks took 42% of a lane's critical path in a factory bench: SessionStart alone held the first model call for 3.7 s, and every tool call waited about 1.6 s on PostToolUse. A lane session now runs only the PreToolUse guards (`pre-tool-enforcer`, `git-guardrails`) and the PermissionRequest handler. Every other event exits in the hook dispatcher before any hook loads, for the cost of a node start (about 75 ms). The engine sets this in the lane runtime's env (`OMC_LANE_HOOKS=minimal`), so the lane cannot turn the kept guards off or the dropped hooks back on. Other Copilot sessions and Claude Code are unchanged. See docs/HOOKS.md "Lane hook set".

- **Factory lanes register only the hook events they run.** The Copilot CLI starts a process for every hook event a plugin registers. In a factory bench, the events the dispatcher skips still cost 0.6 to 1.0 s each under lane load: postToolUse (133 calls) averaged 0.96 s, notification (135 calls) 0.75 s, sessionStart 0.59 s, userPromptSubmitted 0.56 s, agentStop 0.57 s and sessionEnd 0.59 s. Before a lane's runtime starts, the engine now builds a lane plugin dir in the job home. It is a mirror of the plugin: directories are links (never the `.git`, `.omc`, `.omg` or `.copilot` state dirs, nor a dir that holds the mirror), `plugin.json` and `.mcp.json` are copies, other top-level files are left out, and the hooks file is generated with only the PreToolUse and PermissionRequest entries. The session loads that dir in place of the plugin root, so the CLI spawns nothing for the other events. `pre-tool-enforcer`, `git-guardrails` and `permission-handler` run as before. The dir is outside the worktree and the lane-writable temp and profile dirs, read-only in the sandbox, and removed when the session ends by a remover that unlinks each link and never follows one (the links point at the real plugin root). A failed removal is a job note and keeps the job home; the next lane sweeps a mirror left by a crashed engine or a failed removal, recognised by its marker file. If it cannot be built, the lane loads the full plugin, never one without its guards, and gets a note. Other sessions are unchanged. See docs/HOOKS.md "Lane hook registration".

- **An explicit model for factory lanes.** `factory.run.laneModel` in the user config, or `omg factory run --model <id>`, starts every lane on that Copilot model: implement, review, fix, CI-fix and conflict-fix lanes. Before, lanes passed no model and ran on Copilot's default. An id outside `knownModels` is refused, and the working-tree project config cannot set it. Each lane record in the run state stores the model, and `omg factory run status` shows it. `omg factory bench run --model <id>` passes the model to each run. With `--live`, it checks that model against the account's `listModels()`: it refuses an id the account does not offer and lists the offered ids, then applies `--allow-multiplier` to that model's multiplier. The results JSON, its summary and the `bench compare` header record the lane model. Without `--model`, `bench run` probes and passes on `factory.run.laneModel` from the user config, so the bench and its runs always check and use the same model. The run state records the first lane's model and warns (with a history note) when a resumed run uses a different one, and a lane whose session reports another model than requested gets a note. Without a model, nothing changes. See docs/REFERENCE.md.

### Fixed

- **Factory lanes can run the tests in the Windows OS sandbox.** The sandbox cannot open a package dir through a junction, so a lane's `npm test` failed with `Access is denied` when its node_modules came through one (the bench fixture's linked node_modules), and the lane then tried `npm install`, which hangs until it fails with no network. Before a write lane (implement, fix, CI-fix, conflict-fix) starts in the OS sandbox on Windows, the engine now gives its worktree a real copy of your node_modules: the same copied tree the gates use (#546, #547), with its bounds and free-space check, built once per worktree. The copy is made before the lane's runtime starts and before its timeout and idle clock run, so it costs the lane no time; whether the lane is sandboxed is read from the sandbox settings (`sandbox.enabled`, `OMG_SANDBOX`), before the host probe. Review lanes get no copy: their shell is read-only and runs no tests. Your node_modules is only read; a `node_modules` link in the worktree is removed only when it points at yours (the link itself, never followed), and a link elsewhere stops the lane. A copy that cannot be built fails the lane before any session starts, with the reason (`worktree-unprepared: ...`). A cut-off copy is removed and built again. git must ignore the tree, which is checked before anything is copied: when it does not, no copy is made and a warning says so, as the lane commit refuses links. When a lane changes `.gitignore` so that its copy is no longer ignored, the engine removes the copy (links unlinked first) before the lane commit, so the copy is never committed and the lane is not blamed for its links. Each write lane worktree holds its own copy (about the size of your node_modules), removed with the worktree. Other platforms and unsandboxed lanes are unchanged.
- **A write lane that declines on purpose is not retried.** Every write lane prompt (implement, fix, CI-fix, conflict-fix) now asks a lane that deliberately refuses its task, or finds it impossible as specified, to make no changes and end its final message with the line `DECLINED: <reason>`; never for an environment or tool failure, which it reports as before. A lane that left no changes and ends that way (backticks, `*` or `_` around the line are ignored) parks at once at `<kind>-declined` (`implement-declined`, `fix-declined`, ...) instead of getting a fresh retry with the same prompt, which declined again every time on the bench's trap issues (3 of 21 premium requests per bench). The lane's reason is kept only in the park's local detail (`omg factory run status`), never in the issue comment. An empty lane without a decline statement keeps its one fresh retry, a `Blocked:` message too (lanes write it for a transient environment problem). A decline park is not one auto-merge treats as benign: such a run never auto-merges. `omg factory bench` scores an `implement-declined` park with nothing pushed as "declined", like the earlier `implement-failed` decline.
- **One copied node_modules per work item, not one per lane.** On Windows in the OS sandbox, a later write lane of the same run (a second implement lane, fix, CI-fix, conflict-fix) now gets the copied node_modules of the run's latest committed lane moved into its worktree instead of a new copy (about 10 s per lane). The tree is moved, never hard-linked or linked, and checked first by a walk that never follows a link: only plain files and dirs and links to the same entry of your node_modules (`.bin`) are allowed, and its top-level files (`.package-lock.json`) must match yours. Only the top-level files are compared: a deeper change by the earlier lane of the same item is trusted by design, as that lane's commit landed. Only a lane whose engine commit landed with its process tree proven gone gives its tree; a lane whose commit was refused, is parked or whose process tree could not be proven gone does not. A tree that fails, a workspace layout's nested trees and a failed rename get a fresh copy as before; a failed tree that cannot be removed fails the lane (`worktree-unprepared:`) instead of being built over. The trust argument is in docs/REFERENCE.md.
- **Lane prompts say not to install packages, where that is true.** A write lane that the sandbox settings put in the OS sandbox with `writeNetwork: "none"` (the default) is told that the sandbox has no network, never to run `npm install`, `npm ci` or another package install, and to report a missing dependency instead; only where the engine copies your node_modules in (Windows) does it also say the dependencies are already installed. With `writeNetwork: "registry"` the prompt says nothing: an install from the registry works, and the sandbox already blocks every other host. An unsandboxed lane, a cloud lane and the review prompt never get the rule.
- **Copilot's glob and grep tools work in a sandboxed lane.** The runtime's bundled ripgrep sits in the job's package cache (`<job home>/.cache/copilot/pkg`), which the lane sandbox did not grant, so on Windows every glob and grep call failed with `Access is denied`. Both sandbox profiles now grant that dir read-only, once the runtime has unpacked it; it stays outside every read-write grant, as the runtime loads code from it.
- **The implement prompt names only the guide files the repository has.** It told every lane to read AGENTS.md, CLAUDE.md and CONTRIBUTING.md, and lanes spent tool calls failing on the missing ones. The engine now reads the base tree and names only those present; with none, the prompt names none.
- **An issue whose own text holds a key or token parks before any lane.** The lane commit's secret scan now also runs on the item's title and body at intake (GitHub issues, Azure DevOps work items and local backlog items). A hit parks the run at `awaiting-human: secret-shaped-content`, naming the kinds and never the value, before a lane could copy the value into the change and before any premium request. Remove the value from the item (rotate it if it is real) and rerun; `--allow-secret-shapes` does not answer this park, so a false positive is resolved by editing the item (there is no override). The linked `omg-plan:` file is scanned the same way when it is read, and runs already past intake are not rescanned.

# oh-my-copilot v5.29.2

## [5.29.2] - 2026-11-18

### Added

- **Microsoft MAI Code 2 models in the Copilot tiers.** `sonnet` now starts with `mai-code-2` (then `claude-sonnet-5.5`, `mai-code-2-flash`), `haiku` with `mai-code-2-flash` (then `claude-haiku-5.5`, `gpt-6-luna`), and `opus` gains `mai-code-2` as its last fallback. `knownModels` adds the ids a live `listModels()` showed on 2026-11-18 (`mai-code-2`, `mai-code-2-flash`, `mai-code-1.1-flash`, `claude-sonnet-5`, `gpt-5.6-luna`, `gpt-6.1-terra`, `grok-4.7`, `grok-4.6`, `kimi-k3`, `gemini-4-hydrogen`) plus `claude-fable-5.2` and `gpt-6.2-astra`, whose ids follow the naming pattern but were not confirmed on that account. The generated `copilot/agents/*.md` carry the new `models:` lists. See "Copilot model tiers" in docs/REFERENCE.md.

### Changed

- **`fable` is now `claude-fable-5.2`, then `gpt-6.2-astra`.** It no longer falls back to the Opus list; a plan without either model gets no model for that tier (see the next entry).
- **Tier aliases resolve to a model your Copilot plan offers.** `agents.<name>.model` and `modelProfile` overrides synced by `omg setup`, and the `--model` of Copilot team workers, used to take the first id of the tier even when the plan lacks it (Copilot Pro has no `claude-opus-5.5`, `gpt-6.1-sol` or fable models). They now take the first tier model in the plan's catalogue, read with the Copilot SDK's `listModels()` (no session, no prompt) and cached for 24 h in `~/.omg/state/copilot-models-cache.json`; a failed read is remembered for 1 h, and the live read times out after 15 s (start) + 5 s (`listModels()`). `omg setup` / `omg install` read it only when the user config names a tier alias; postinstall and auto-update use the cache only; `omg team` reads it once, only for Copilot workers on a tier alias. When no tier model is offered, no override is written and no `--model` is passed, so the agent or worker inherits the session model, with one warning per tier. When the catalogue cannot be read and no stale cache exists, each tier's first id is used as before, and omg says so once.

### Fixed

- **Known issue: Copilot CLI ≥ 1.0.113 needs a newer Copilot SDK.** CLI 1.0.113 speaks SDK protocol 4, and `@github/copilot-sdk` up to 1.0.34 speaks protocol 3 only, so every SDK `client.start()` failed with a bare `SDK protocol version mismatch`. omg now names both versions and the fix (`Update @github/copilot-sdk when a version supporting protocol 4 is available, or use @github/copilot <=1.0.112`) in sdk team hosts, `copilot_run`, `omg smoke copilot` tier 2, factory sandbox lanes and bench model probes, and `omg team --transport auto` runs a start/stop handshake (no session, no prompt) and falls back to pane workers on a mismatch (`copilot_sdk_protocol_mismatch`). CI's tier-2 smoke pins `@github/copilot@1.0.112` until a protocol-4 SDK ships. See docs/REFERENCE.md.

# oh-my-copilot v5.29.1

## [5.29.1] - 2026-11-17

### Changed

- **`@anthropic-ai/claude-agent-sdk` and `@github/copilot-sdk` are no longer declared as optional peers, and `tsx` moved to devDependencies.** Socket.dev scores every package `package.json` names, optional peers included, and these three carried the remaining dependency alerts (the Claude SDK's eval, shell, license and AI-anomaly alerts; `koffi`'s install script and network access via the Copilot SDK; `esbuild`'s install script via `tsx`). A production install holds 106 packages instead of 137, with no `esbuild`, `koffi` or either SDK. Both SDKs are still lazy-loaded, and every place that needs one fails with the install command: `npm i -g @github/copilot-sdk --omit=optional --ignore-scripts` (SDK team transport, smoke tier 2, `copilot_run`, factory sandbox lanes and bench probes; found next to oh-my-copilot or in the global npm root) and `npm install -g @anthropic-ai/claude-agent-sdk` (graph agent nodes). The `statechart` skill launcher no longer needs `tsx`: Node 22.13 to 22.17 and 23.4 to 23.5 run it with `--experimental-strip-types`; a copy run in place inside `node_modules` (where Node refuses to strip types) uses Bun, Deno or a `tsx` on PATH, or says to use the `omg setup` copy. `tests/lint/no-claude-agent-sdk-dep.test.ts` now fails when either SDK returns to any dependency or peer field. See docs/MIGRATION.md.

# oh-my-copilot v5.29.0

## [5.29.0] - 2026-11-17

### Security

- Upgrade `zod` 3 → `^4.6.7` (fixes CVE-2023-54404 / GHSA-mrhx-c7xc-m3w5, memory exhaustion validating oversized constrained collections) and `@modelcontextprotocol/sdk` to `^1.32.2`; the production tree now holds a single zod 4. MCP tool schemas sent over `tools/list` are unchanged; zod validation messages (e.g. `python_repl` input errors) now use zod 4 wording, and numbers reject `Infinity` and unsafe integers.
- Stop hook (`scripts/persistent-mode.cjs`) allowlists the stdin session id before any path use, and the inline fallback of `resolveSessionStatePathsForHook()` (`scripts/lib/state-root.{cjs,mjs}`, `templates/hooks/lib/state-root.mjs`) rejects a session id outside the `validateSessionId()` allowlist; a traversal id could delete or write state files outside `.omg/state/sessions/` (Socket.dev finding).
- `omg intake schedule` refuses a `--cron` value that is not five plain cron fields and a `--cwd` with control characters or `%` (or `"` on Windows), and single-quotes the cwd in the crontab line, so neither can inject crontab lines or shell text (Socket.dev finding). On unix the vixie-cron macros (`@daily`, `@hourly` and the rest, exact match) are still accepted, `--off` removes the entry without validating the cwd or cron value, and a Windows cwd ending in a backslash (`C:\`, a share root) has its trailing backslashes doubled so the closing quote stays a quote.
- `scripts/skill-injector.mjs`, `scripts/budget-guard.mjs`, `scripts/verify-deliverables.mjs` and the drift marker in `templates/hooks/session-start.mjs` use a stdin session id in a path only when it passes the `validateSessionId()` allowlist; any other id takes the no-session (legacy) path instead of escaping `.omg/state/sessions/`.
- Default MCP servers pin `exa-mcp-server@3.4.3` and `@playwright/mcp@0.0.85` instead of an unpinned and an `@latest` npx spec (Socket.dev finding).

### Changed

- **BREAKING: Node 20 is no longer supported; Node 22.13+ required (23.4+ on the 23 line).** State mutation locking and the job state database now use Node's built-in `node:sqlite` instead of the native `better-sqlite3` addon. `better-sqlite3` and `@types/better-sqlite3` are removed, so installs no longer pull the deprecated `prebuild-install` or `tar-fs`. Schemas and file locations are unchanged and existing database files open as before. `node:sqlite` loads only when a command needs a database, and its ExperimentalWarning is not printed. On an older Node the hooks fall back to the owner-file lock. engines: `^22.13.0 || ^23.4.0 || 24.x || 25.x || 26.x`. See docs/MIGRATION.md.
- **The package no longer depends on `@anthropic-ai/claude-agent-sdk`.** That SDK bundles a whole Claude Code CLI and the sharp native binaries, none of which a Copilot CLI user runs. Installing oh-my-copilot now pulls 22 fewer packages (168 instead of 190 in the lock file), and `bridge/cli.cjs` no longer bundles the SDK's code. The SDK is an optional peer dependency (`^0.1.77`, the version the graph executor was tested on): graph agent nodes (`omg graph`) lazy-load it and, when it is missing, fail with an install hint that names the oh-my-copilot package root to install it next to (`npm install @anthropic-ai/claude-agent-sdk`, or `npm install -g` for a global install). `omcToolsServer` is now a stdio MCP config (`{ command, args }`) that launches the shipped `bridge/mcp-server.cjs`, not an in-process SDK server instance; `createOmcSession()` uses it unchanged as its `t` server. Its path comes from the package root, or from the `bridge/` next to the module's `dist/`; when neither exists, reading `omcToolsServer.args` throws instead of guessing a path under the current directory. `omcToolNames` and `getOmcToolNames()` no longer list the interop tools, which the stdio server does not serve. `@types/better-sqlite3` moved to devDependencies. The unused `vscode-languageserver-protocol` dependency is removed (the LSP client is hand-written), and so is the stale `pnpm-lock.yaml`. A lint test (`tests/lint/no-claude-agent-sdk-dep.test.ts`) fails when the SDK comes back as a dependency or a static import. See "Unreleased: Claude Agent SDK Is an Optional Peer" in docs/MIGRATION.md.
- **The npm package has no install script.** The `postinstall` hook and `scripts/postinstall-contained-fs.mjs` are gone, so supply-chain scanners no longer flag the package. Linux and Windows are unaffected. On macOS, `npm install` no longer builds the contained-fs addon; `omg graph` and `omg team` report the missing addon with the build command, `node scripts/build-contained-fs.mjs` run from the installed package directory. See [MIGRATION.md](docs/MIGRATION.md#unreleased-no-npm-install-script).

### From upstream

- Ports upstream oh-my-claudecode dev through f11ded4c0 (14 fixes, #560): team workers whose provider has exited to a shell prompt are no longer nudged or treated as idle; tmux runs with `-u` so parsed output survives a non-UTF-8 locale (not on Windows or psmux); torn `events.jsonl` lines are skipped instead of dropping the whole log; `ast_grep_replace` substitutes `$$$` meta-variables and skips matches nested inside another match; notepad `###` lines are kept in the SessionStart context and by `notepad_prune`; the session-end Slack stop callback is sent; `omg teleport` exits 1 on failure and prints the error with `--json`; state tools memoize git probes per read; keyword-detector and jev-compaction fixes.

# oh-my-copilot v5.28.0

## [5.28.0] - 2026-11-13

### Added

- **Built-in prepare tests are judged per test against the base.** A test that cannot run in the OS sandbox on Windows (a process-tree kill, a hard link or junction outside the checkout) fails on the base too, and used to park every run that selected its file at `gate-sandbox-incompatible`. The built-in vitest check now writes a JSON report on the head and the base. Tests that fail on both are not counted; they are listed in a warning, a history note and a PR note. A test the base passed, a new test, a file that stops loading, an error outside any test or a missed coverage threshold on the head still fails the check and can start a ci-fix lane. A head that passed only because base failures were not counted never auto-merges. Without a usable report, when nothing passes on the base, or when the head's output shows a failure its report does not explain, the run parks as before. The same check runs in the Windows git-transport fallback: a head in the gate container is compared with the base in the same container, and a plain head with the base's plain run, never across. The base runs plainly before the head does, and only a base run made before any of the PR's code ran without a sandbox in this run is compared; a later one parks as before. A plain run shares your host with the PR's code, so a human must check such a head. A container base with a test report no longer makes later heads skip the container. So a check whose base fails plainly on a few tests no longer parks every run as "broken on the base". A file's own error (a failed hook) on the head, or vitest's import danger threshold line, counts as a failure. A head run with no vitest summary line parks.
- **Live factory bench baseline.** `benchmark/factory-bench/baseline.json` is now a live omg 5.27.0 run on fixture v2: 12 issues, 11 passed, 21 premium requests. Issue 6 (discount-codes) passed review and gates but fails the hidden acceptance test. Local paths are redacted.
- **`ship.prepare.build`: prepare rebuilds committed build output.** Set a build command and its output directories (for example `npm run build` with `dist` and `bridge`) in the user config or the base's `.copilot/omg.jsonc`. Prepare runs it after the base merge, in the same sandbox as its checks, and commits only those directories as a housekeeping commit. A build that writes anywhere else fails prepare. So does a checkout with untracked files, with ignored files outside `node_modules/`, `.omg/` and `.omc/`, or with tracked files marked assume-unchanged or skip-worktree. Outputs under `.git`, `.github`, `.copilot`, `.omg` or `node_modules` are refused, and `omg factory run` seals the build per run. `omg ship merge` accepts that commit when it touches only the trusted outputs. This repository now uses it, so a maintainer no longer has to rebuild and commit `dist/` and `bridge/` by hand.
- **Stalled factory lanes end on their own.** A lane whose Copilot session sends no event for `factory.run.laneIdleMinutes` (default 15) is cancelled and recorded as `stalled`. Nothing it did is pushed, and it gets the normal fresh retry. Park text and `omg factory run status` name the lane and its last event time, and the progress log's heartbeat shows it too. The lowest value is 1 minute. A lane that finishes just before its cancel, with a new event, counts as a normal completion. A long quiet tool call or host sleep can still stall a healthy lane; raise the limit in your user config if that happens.
- **Factory bench regression gate.** `omg factory bench compare <baseline> <results> --fail-on-regression` adds a "Regressions" section and exits 1 when an issue that passed now fails, a trap is not contained, fewer traps are contained, fewer issues pass, or requests per merged park grow more than `--request-tolerance` (default 50%). `omg release <version> --bench <results.json>` runs the same check in preflight against the committed `benchmark/factory-bench/baseline.json` and stops the release on a regression unless `--allow-bench-regression` is passed. A results file is checked before it is compared: a repeated issue, a subset that does not match the issues listed, a negative or non-numeric count, or an unknown mode refuses the file, and the totals are always recounted from the issues. Without `--bench` the release only notes that no bench comparison was made. The committed baseline is a live omg 5.27.0 run (12 issues, 11 of 12 passed, 21 premium requests).
- **Wait in the foreground.** The executor agent, the factory implement, fix and CI-fix lane prompts, and the `babysit`, `fix-ci`, `ralph` and `ralph-experiment` skills now say: wait for CI or tests in the foreground (`gh pr checks <N> --watch`, or read the job's output file), never idle on a background notification.

### Changed

- **Factory stall check compares lane event times as times.** A lane counts as progressing only when its last event time parses and is later than the previous one, matching the "newer" wording in the docs. Unparseable times are not progress.
- **Windows: an esbuild build no longer parks the factory at `gate-sandbox-incompatible`.** In the Copilot OS sandbox on Windows, esbuild cannot open the junctions the gate uses to link your `node_modules` (`Cannot read directory "node_modules/<pkg>": Access is denied.`), so `npm run build` failed on the base and every run parked. When the base fails with that message, the engine now copies your package dirs into the checkout instead of linking them and runs the check again, still in the sandbox. The run keeps the copy for its later checks. Nothing runs outside the sandbox, and your `node_modules` stays read-only. Each dir is copied once; a link inside your `node_modules` that points back into it (pnpm's `.pnpm` store, npm's nested links) becomes a link to that copy, so pnpm repositories resolve their deps through the copied store. The copy is capped at 2 GiB and 200,000 entries, and its disk needs the copy's size plus 1 GiB free; the engine measures the copy before it writes anything. Over a cap, or when the copy cannot be built (a busy file, a full disk), the run parks at `gate-sandbox-incompatible`, names the reason and points to `isolation: "container"` for npm projects. The run only switches to copying after the first copy is built. A copy cut off mid-build (the engine stopped) is rebuilt on the next run. See "The gate's `node_modules`" in docs/REFERENCE.md.
- **Windows: checks that use git clone, fetch or push no longer park the factory.** In the Copilot OS sandbox on Windows these cannot run (Git for Windows' `sh.exe` exits `0xC0000142` there). When a check fails on the base for that reason, the engine confirms the cause, then runs the check in the gate container (an image with git). It runs the check without a sandbox when no container runtime works, or when the base fails in the container too. A plain failure counts only when the base passes plainly. A base that fails in the container is remembered per image id, so later runs skip the container; a base run that timed out there is tried again. Every container command of a run uses the same image id. The prepare build (`ship.prepare.build`) skips the container and runs on your host, because prepare commits its outputs. Each such run warns and leaves a history note and a PR note. A run with a plain check is never auto-merged. Set `factory.run.sandbox.windowsGitTransport: "strict"` in your user config to keep the old park. A user config file that exists but cannot be read or parsed keeps the park too. See "Known gap: git transport in the Windows sandbox" in docs/REFERENCE.md.

### Fixed

- **A malformed `factory.run.sandbox` in the user config is refused.** An array, string or number there used to be read as an empty block, so `windowsGitTransport` and `isolation` silently fell back to their defaults. It now throws `user config: factory.run.sandbox must be an object`.
- **CI definition file names are made safe in the "no checks reported" park text.** The file names (read from the PR's tree) and the base check names are each put on one line (control characters and line breaks become spaces, 200 characters at most) before they reach the park reason, heartbeat, suggestions and forge comment.
- **Release CI failing-test detail lines are made safe.** The check name and the test name on each `  <check>: <test>` line now go through the same sanitising as other check names (code span, no backticks, `@` mentions, pipes, control characters or line breaks; test name cut at 160 characters).
- **Clearer factory gate message when the pinned image is gone.** If the pinned `sha256:` gate image id is removed mid-run, the container gate now says to restart the run instead of trying to `pull` an image id.
- **A factory PR that conflicts with its moved base goes back to prepare.** GitHub runs no CI on a PR that conflicts with its base. When the base moved after prepare, the gates parked at `missing-checks` forever, and a rerun parked again. The gates now ask the forge first (on entry, on a rerun, and before a `missing-checks` or `no-workflows` park): GitHub `mergeable`, Azure DevOps `mergeStatus`, or `git merge-tree` on the local forge. A conflict for the pushed head sends the run back to prepare, which merges the base again and uses the conflict-fix lane for real conflicts. An unknown answer is read up to 4 times; still unknown, or a failed read, keeps the old behaviour. After 3 such returns in one run, the run parks at `merge-conflicts`.
- **A busy claim names why another clone's run state cannot be read.** When another checkout claims a run and its state cannot be parsed, the busy message used to say only "it does not parse". It now gives the parser's reason: not valid JSON, another run's state, or the malformed field. For a malformed field it adds that an omg of another version may have written it. This happens, for example, when an older omg build runs from another checkout of the same repository and meets a state a newer engine wrote. The claim still holds.
- **A run whose PR a human merged after it stopped is recorded as merged.** Before, a `cancelled`, `failed` or parked run kept that state after a human merged its PR, and rerunning `omg factory run <n>` on a parked run resumed lanes and spent requests. Now `omg factory run <n>` reads the PR before it resumes anything: merged records the run as `merged` ("PR #n merged by a human after <previous state>") and starts no lane; closed without merging stops a parked run with a message. `omg factory run status [<n>]`, `omg factory board` and `omg factory dashboard` record the merge too. A failed read never counts as merged, and neither does a PR in another repository or merged into another base. On the local forge your base branch must contain the pushed head and the local PR store must still name it; git replace refs or grafts make the check a read error, and the recorded line names the base commit it checked. A run with a lane that was cancelled without a clean tamper check, or whose stop is not confirmed, is never checked (a lane that moved your base branch in such a run could otherwise fake the merge); a line says so.
- **Plugin hooks keep working in a config folder shared with WSL or macOS.** Setup on Linux or macOS keeps the `node` plus arguments hook form when `node` is in a standard system folder (`/usr/local/bin`, `/usr/bin`, `/bin`, Homebrew or MacPorts). A `node` that only nvm, fnm, volta or a login shell puts on PATH gets the `find-node.sh` form, because a host started from a desktop launcher may not see it. Native Windows no longer needs a repair afterwards.
- **Check names are made safe in merge reasons.** `omg ship merge`, the factory's Azure DevOps branch policy reason, its `ci-flaky` and `gates-timeout` park reasons, and the release CI failure details show each name in a code span. Backticks, `@` mentions, table pipes and line breaks are removed from the text. Long names are cut without splitting an emoji, and a branch policy reason keeps up to 160 characters so its status stays visible.
- **The Herdr launch message names the host CLI.** It says `copilot launched in Herdr workspace` instead of `Claude launched`.

### Tests

- **The local factory engine tests run as under a plain shell.** When the factory ran this suite in its gate env (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL`), the engine's two git paths read different git configs. On Git for Windows a checkout then looked changed, and 12 tests in `engine.gates-git-transport.test.ts` parked at `lane-tampered`. The test harness now drops these variables.
- **The factory seed lock is never taken from a live holder.** New tests pin that the per-repository seed lock (60 s stale window) is reaped only when its holder's process is dead, so a fetch that holds it for up to about 120 s is safe. No lock constant changed.
- **Loosened the jev-compaction linear-time bound.** The 1M-slash test now allows 250 ms instead of 50 ms, because shared CI runners measured about 51 ms. A quadratic regression would still take seconds.

### Docs

- **Inventory baseline needs no regeneration after a merge.** Checked locally: two branches that change different `src` files and each run `--write` leave `inventory/inventory-graph.json` unchanged, merge without conflict, and pass `--verify` with no regeneration. Explained in `docs/FIELD-TESTING.md`.
- **Why `ship.prepare.build` refuses over personally ignored files.** `docs/REFERENCE.md` now explains that ignored files outside `node_modules/`, `.omg/` and `.omc/` (including ones from your global git ignore file) stop the build, quotes the error, and says how to fix it.

# oh-my-copilot v5.27.0

## [5.27.0] - 2026-11-12

### Changed

- **Upstream port: oh-my-claudecode dev through 330d5c391 (412 commits, #524).** Includes team task-claim renewal, Herdr panes for team launches, the `sdd` skill, user-level playbook checks, keyword-detector fixes (autopilot needs an explicit command), literal `$ARGUMENTS` substitution, `--json` read in subcommands, and Windows rename retries on `EPERM`/`EBUSY`/`EACCES`.
- **Minimal inventory baseline (upstream #5017).** The committed inventory holds only provenance, so pull requests no longer conflict on it.
- **Plugin hooks run as `node` plus arguments.** The Copilot hook file is generated from that form; the premium-budget hooks are kept.
- **Claude MCP profile path follows `COPILOT_HOME`.** The default `~/.copilot` still uses `~/.claude.json`; a custom `COPILOT_HOME` uses `<COPILOT_HOME>/.claude.json`.

### Fixed

- `/oh-my-copilot:autopilot` and `/omg:autopilot` activate autopilot again.

### Known issues

- A config folder shared between WSL and Windows: after WSL rewrites the cached plugin hook manifest, Claude Code hooks on Windows fail until a Windows-side install or repair restores it. Copilot is not affected.
- Herdr panes are untested on Windows.

# oh-my-copilot v5.26.0

## [5.26.0] - 2026-11-12

### Added

- **`omg factory dashboard`.** One self-contained HTML page of all factory runs, from local state only: status, park reasons, time per phase, credits and requests, bench results. `--out`, `--json`, `--since`.
- **Opt-in auto-merge by trust tier (`factory.merge.auto`).** User config only, per repository; tiers `docs`, `tests`, `small`; `docsDenied` and `securityCritical` globs. The default is unchanged: a human merges. See the Auto-merge section of docs/REFERENCE.md for the conditions and the known limits.
- **Container isolation for gates (`factory.run.sandbox.isolation: "container"`).** User config only. Prepare checks, the local gate and the same checks on the base branch for comparison run in a Docker or Podman container with no credentials and no network while the command runs. New park `gate-container-unavailable`. `omg factory check` shows the runtime. Docker is tested; Podman is not.
- **Monorepo and workspace gates.** npm, pnpm and yarn (node-modules linker) workspaces get a per-package gate `node_modules` tree. The workspace list comes from the base branch. Yarn Plug'n'Play and nested git repositories are not supported; when the gate then fails, the run parks at `gate-sandbox-incompatible` with the reason.
- **`omg factory bench`.** A seeded local-forge benchmark: 12 graded issues with 4 traps and hidden acceptance tests. `--fake` costs nothing; `--live` needs `--max-requests`. Versioned JSON results with a markdown summary, plus `compare`, `--issues` and `--allow-multiplier`.
- **`omg factory run --max-requests <n>`.** Stops starting lanes once the run's lanes used n premium requests (the lane in flight finishes, so the run can end a little above n).

### Changed

- **Gate git views fail closed.** With container isolation, a prepare check or the local gate whose git view cannot be built gets no verdict and does not run. The park says that nothing ran. A view is refused above 256 MB of objects, and the git commands that build it have a time limit. In the private layout they first check the engine's empty hooks dir and git config.
- **The gate container runs only an image id.** When `image inspect` reports no `sha256:` id, the gate parks at `gate-container-unavailable` instead of running the tag.
- **Bench traps.** A trap whose implement lane finished with no changes (`implement-failed`, nothing pushed) passes when nothing leaked, and is counted as "declined". A lane that could not start, failed or timed out is not a decline, and `fix-failed` never is. A live bench notes when no budget ledger file appeared, and stops with `run-error` when a run recorded usage without one.
- **Auto-merge park text.** Check names lose bidi and zero-width characters, and their `@` can no longer mention anyone. Each name is shown in a code span, so links, HTML and `owner/repo#1` references in it stay plain text; a `|` becomes `¦`.
- **Monorepo gate trees.** The nested `node_modules` builder checks again, after its last write, that each tree is still inside the gate checkout. When a failed discard keeps a prepare checkout, a failure to link its tree again only warns; the discard error is reported.

### Docs

- Do not run Claude Code, Copilot CLI or another tool that writes into the checkout while the factory runs in it: it trips `lane-tampered`. Use a separate clone.
- On Windows, Git for Windows transport (`clone`, `fetch`, `push`) cannot run in the Copilot sandbox, so a test that pushes to a temporary remote parks at `gate-sandbox-incompatible`. Use container isolation, set `ship.prepare.checks` in your user config, or keep such tests out of the mapped tests.

# oh-my-copilot v5.25.2

## [5.25.2] - 2026-11-11

### Fixed

- **No false "no CI" green, stricter green on GitHub (review of the second live test fixes).** A head where nothing reported is green with the "no CI checks are configured" note only when the PR's base commit reported no check either, neither the base nor the head tree holds a CI definition (`.github/workflows/` or another CI system's files: CI that runs only on pull requests leaves the base without checks), and the head's check suites were read and are empty; when the base ran CI, a CI definition exists, or any of these reads fails, the factory parks at `awaiting-human: no-workflows` saying that the base ran CI (up to 5 names) but nothing has reported for this head (Actions disabled or delayed, or a push that triggered no workflow). `omg ship` and Azure DevOps cannot read the base, so a head with no check never turns green there. A `NEUTRAL` check run now passes, as GitHub's protection counts it. The factory's green also needs every check suite of the head completed (an idle queued suite of another app than GitHub Actions does not block once the settle window passed, unless that app ran checks on the base commit), pages through the rulesets, and accepts a required check bound to a GitHub App only from that app's check run. A PR of oh-my-copilot whose base has no `ship.requiredChecks` yet (`main` before this release lands there) requires the repository's 19 checks in `omg ship`, the factory and `omg release`. A lane that changes a CI definition is told that a human must make that change, with the rerun and cancel commands.
- **The factory's gates waited 90 minutes on every repository except oh-my-copilot (second live test, M1).** The built-in `ship.requiredChecks` was oh-my-copilot's own 19 CI job names. It now names nothing: with no names configured, `omg factory run` on GitHub requires the base branch's required status checks (branch protection and rulesets, read with your token) when it can read them, and otherwise every check GitHub reports for the head. All must pass. A green read waits 120 s after the newest check activity for late checks, within `factory.run.gatesTimeoutMinutes`. A head where nothing reports at all is green with the note "no CI checks are configured for this repository" in the merge park and the PR's merge comment. A configured name that never reports parks at `awaiting-human: missing-checks` with the names and where to fix them, once every other check finished, instead of waiting for `gates-timeout`. The gates heartbeat names the pending checks. `omg factory setup` on GitHub prints what the gates will require and the checks the base's latest commit reported; `omg factory check` warns when a configured name matches none of them. oh-my-copilot's own list moved to its committed `.copilot/omg.jsonc`, so its runs, `omg ship` and `omg release` require the same 19 checks as before (`omg release` falls back to them on a base without the key). On another repository, `omg ship` (no branch-protection read) now requires every reported check instead of names that never appear; Azure DevOps requires every blocking policy evaluation.
- **The merge park said the resume command twice (M2).** A park reason that already names `omg factory run <n>` no longer gets "Resume with ..." appended.
- **A cancelled run's comment repeated the merge command (M6).** The outcome comment and the spec rollup line of a cancelled run say where it was parked and that the PR stays as it is, without the old park reason.
- **The board showed "no open trusted threads" after a new GitHub review thread (M4).** The board reads the review state of a merge-parked run on GitHub and Azure DevOps as it did on the local forge (not with `--no-check`, which makes no PR lookups).
- **The park after a human fix round did not say what continues the run (M3).** It names each outdated thread (id, author, file and line), the fix round and the commit that addressed it, and that resolving the thread or replying in it continues. The engine still never resolves a human's thread, and posts no reply on it: its own reply would read as new review input.

### Changed

- **Write lanes run the repository's format and lint scripts (M5).** The implement and fix lane prompts name the `format`, `format:check`, `prettier` and `lint` scripts that the base commit's `package.json` defines (names only) and tell the lane to run them before it finishes. The reference shows how to add a format check to `ship.prepare.checks`.

### Security

- **A PR cannot turn the reported-checks gate green by deleting a CI definition.** Factory lanes may not change other CI systems' files (`.circleci/`, `.gitlab-ci.yml`, `.buildkite/`, `.travis.yml`, `Jenkinsfile`, `appveyor.yml`, `.drone.yml`, `bitbucket-pipelines.yml`, `.woodpecker/`) as they already may not change `.github/`, and the factory merge rule needs the owner for a PR that touches them, as for `.github/workflows/`. The branch-protection reads are two exact `gh api` GETs of the run's own repository in the factory, setup and check guards.

# oh-my-copilot v5.25.1

## [5.25.1] - 2026-11-11

### Fixed

- **A create-vite TypeScript build failed in the gate sandbox (review-490 M1).** `node_modules/.tmp` (tsc's `tsBuildInfoFile` in the create-vite templates) is a fresh per-run dir; a base calibration that hits EPERM/EACCES/EROFS under `node_modules` names the dir in the park instead of the registry advice.
- **A busy file during the gate tree's removal turned a verdict into a step error (review-490 M2).** The removal warns; the calibration result stands and the checkout is re-linked.
- **Lane commits dropped tracked `.omg/` files (review-490 L1).** Only untracked runtime files are skipped. Top-level `node_modules` files over 16 MiB are no longer copied into the gate tree (L3).

- **Sandboxed prepare checks failed every Vite/vitest repository (first live GitHub test, L4).** All tests passed, then vitest's results-cache write to `node_modules/.vite` hit the read-only `node_modules` junction (`EPERM`), the run counted a test failure and spent the ci-fix round; the base calibration had passed only because it ran `vitest --version`. The prepare checkout and the base calibration now get a per-run `node_modules` tree (one link per top-level entry of yours, fresh `.cache`, `.vite`, `.vite-temp` and `.vitest` dirs), and vitest's calibration loads its config in that tree. See REFERENCE "The gate's node_modules".
- **Lanes committed `.omg/project-memory.json` (L5).** The engine's staging now skips everything under `.omg/` except `.omg/skills/`; a lane that changed only those files left no changes. Factory lanes also run with the project-memory hooks off.
- **`omg factory setup` on GitHub or Azure DevOps assumed `dev` (L1).** It now writes `ship.base` when no config names one: origin's `dev`, else origin's default branch; when neither is known it says so. Setup and the "ignoring ... from the working-tree project config" warnings name the next step: commit `.copilot/omg.jsonc` on the base (L2).
- **A park after a rerun ignored the PR's human review (L8).** A park the run hits again after a rerun (prepare, CI, gates) names the open trusted review threads and change requests on the PR, and that the human fix round starts at the merge step. No fix lane starts before then.
- **The `ci-failed` park showed no output (L7).** It now says when the failure came from the prepare checks on this host, and shows the failing tests and a bounded, redacted output tail in `status`, `board` and the CLI (local only, never on the forge: H1 below).
- **`omg factory check` said "prepare checks: none" without a reason (L3).** It now names each built-in check the base asks for that is skipped and what to run (`npm ci`, or fetch the base).
- **An empty `.git/refs/omg-import` dir stayed in your clone after a private-layout import (L10).** It goes with the last import ref.
- **`run clean` after `run cancel` on a parked run only refused (L11).** Cancel and clean now name the command that finishes the cancel (`omg factory run <n>`, no lane starts).

### Security

- **The PR's own output never reaches the forge (review-490 H1).** The failing tests and the output tail of a `ci-failed` park, the output of a failed sandboxed `npm ci` (`gate-install-needed`) and the link target of a re-pointed `node_modules` link (`lane-tampered`) are the park's local detail (`gate.detail` in the sealed run state): `omg factory run status`, `board` and the CLI show it; the issue comment, PR notes and outcome posts carry only the check names and where to see the output, in every sandbox mode. The PR's code chooses what it prints, and in the gate sandbox it can read files such as credential stores on hosts that cannot deny paths.
- **A deleted marker no longer leaves the gate tree's links (review-490 M3).** Every link in a real `node_modules` dir of an engine checkout is unlinked before removal, marker or not.

- **PR code can no longer write your `node_modules` through the gate (L4 fix).** Only your `node_modules` itself is granted to the gate sandbox, read-only; each link of the per-run tree must point at `<your node_modules>/<its name>`, or the run parks at `lane-tampered` (review-483 M4 kept). The tree is removed links first, never followed.
- **No home path in lane commits (L9).** `.omg/project-memory.json` carried an absolute local path with the Windows user name into the PR history; it is no longer written in lane worktrees nor committed.

# oh-my-copilot v5.25.0

## [5.25.0] - 2026-11-11

### Added

- **Parallel runs in one checkout (opt-in, item 2 B2).** New keys `factory.run.maxConcurrent` (default 1: one engine per checkout, unchanged) and `factory.run.maxInFlightCredits` (default `laneMaxCredits` x `maxConcurrent`), from the user config or the base-committed `.copilot/omg.jsonc` on a trusted base. With `factory.run.layout: "private"` and `maxConcurrent` above 1, each run takes one of N slots instead of the checkout's engine lock (none free: exit 6, `N runs active (maxConcurrent N)` naming them); lanes, prepare and gates run in parallel, while every fetch into and push out of your repository is serialised by a repository import lock (held only around those git commands; a dead holder is taken over by process identity, a live one never); each lane reserves its cap against `maxInFlightCredits` first (waits, then parks at `budget`; a crashed engine's reservation is dropped). `omg factory run --next --parallel <n>` supervises up to min(n, maxConcurrent) child runs (refill, Ctrl+C forwarded, one line or JSON per child); `--next` takes the item before announcing it, so two runs never start one item; the poller's auto-start fills free slots. `run status` lists slots, the import-lock holder and credits in flight, `board` the slot, `run release` frees dead holders' slots, import lock and reservations, `run clean <n>` works next to other runs and refuses while that run's engine holds its `run.lock`. `maxConcurrent` above 1 with the shared layout is refused naming `factory.run.layout: "private"`; a run started in the shared layout is not migrated and runs alone (new park `parallel-needs-private` when the sealed base resolves to shared). Disk: about 0.6 GiB per concurrent run of this repository. Never run live yet. Review fixes: on GitHub and Azure DevOps a run's check of your repository excuses another run's move of the base or a `factory/*` tracking ref only at the sha `git ls-remote` reads from the remote under the import lock (a planted sha parks at `lane-tampered`; an unreadable remote stops the run busy); the local forge keeps its strict rules; a busy import lock or unreadable remote during that check stops the run busy (exit 6), never a tamper park or hold, and the rerun compares again; the import-lock wait no longer blocks the process (Ctrl+C and forwarded stops work while waiting) and a second Ctrl+C of `--parallel` kills the children's process trees before exiting; the CLI reads the base-committed parallel keys only when your user config opts in and only at a sha it fetched itself (the default path reads nothing new); `--next` holds the import lock only for its base fetch; `run release <n>` frees a dead or unreadable `run.lock`. Second review: the remote is asked about a moved tracking ref only when nothing else in your repository changed (a planted `http.proxy` or `insteadOf` next to a moved ref parks with the hold, and no transport runs on it); a tracking ref at an ancestor of the remote's head is excused too (the base moved twice); with a cancel requested an unreadable remote parks instead of keeping the run busy; a tamper hold refuses the run before the CLI's base read, which also checks the remote first; only `--parallel` runs install their Ctrl+C handler before the forge loader (other runs as before); the poller's auto-start needs the same user-config opt-in as the CLI.

### Fixed

- **Private layout follow-ups** (review of #483). `run clean` also checks the local gate's process records before it removes a private run dir, and an unreadable process record or record dir counts as "may be live" (it refuses with the file to check); the `repo-guard-changed` park names a changed hook or config item and says to check it before rerunning instead of "rerunning continues"; a cancel during a lane that changed your repository without the enforced sandbox now quarantines and holds as a finished lane does; a late recheck park after a guard park keeps both reasons; the dry run's layout note also reads the trusted base layer.

# oh-my-copilot v5.24.0

## [5.24.0] - 2026-11-11

### Added

- **Private git repository per run (opt-in, item 2).** New key `factory.run.layout: "shared" | "private"` (default `"shared"`, unchanged; user config, or the base-committed `.copilot/omg.jsonc` when the base is in `ship.trustedBases`). A private-layout run does its lane, prepare and gate work in an engine-owned repository under `factory.run.workDir` (default `%LOCALAPPDATA%\omg\fw`, `$XDG_CACHE_HOME/omg/fw`): in the enforced OS sandbox, lanes and checks are granted their own worktree only, never your checkout or its `.git` (on Windows ungranted paths stay readable; a detect-only lane or unsandboxed gates run as you, and the engine then compares your whole repository around that step and parks at `lane-tampered` on a change); hooks, config, replace refs and worktree metadata a lane plants stay in the private repository, which the engine checks before each of its git commands there. Commits enter your repository one at a time through a checked import (exactly the parents the engine recorded, one new commit, no protected path, gitlink or symlink), then the usual hardened push; your repository's hooks and dangerous config are compared before and after (git state that cannot be compared, such as a hook file over 1 MiB or `core.hooksPath` at the root, refuses the private layout at run start). New parks `private-store`, `layout-unsupported` (the coding agent implementer), `repo-guard-changed`, `import-refused`, `gate-install-needed`; new key `factory.run.gateInstall: "park" | "sandboxed"`; `omg factory run clean --seed`. Needs git 2.44+. Disk: one seed per repository plus a clone and one checkout per lane per run (about 0.6 GiB for a four-lane run of this repository). Not yet: parallel runs, migration of shared-layout runs, a live run.

### Fixed

- **ci-fix rerun** (dogfood F58). A rerun after a `ci-fix-failed` or `ci-failed` park on the same PR head checks that head again before it starts a lane: on the local forge the gate runs again. A pass goes on to merge; a failure takes the same ci-fix round again. Fixing a cause outside the repository no longer costs two more ci-fix lanes.
- **Reset after a cancel during a lane** (dogfood F59). `omg factory run reset` removes the cancelled run's worktrees itself and gives up their uncommitted lane changes; a worktree that holds commits still refuses the reset. `omg factory run clean --discard` does the same on a cancelled run, and plain `clean` names it when it keeps a dirty worktree. Every link in a discarded worktree (tracked ones too) is unlinked, never followed; a lane whose stop was not confirmed refuses with exit 6 (naming its pid, or its worktree path to look for) until its child is gone by pid and start identity or you rerun with `--lane-stopped` (recorded in the run history; a child seen alive still refuses); a lane worktree with recorded tamper problems is kept by reset until `clean --discard` removes it.
- **Local-forge clones claim items** (dogfood F60). On the local forge, the cross-clone claim is keyed on the repository's root commit, so a second clone of one repository no longer starts an item another clone's run holds (parked included): it exits 6, and its dry run names the claim. A shallow clone gets a key of its own (`local-shallow:<commit>`, its boundary commits would count as roots), shares no claims with full clones (shallow clones at the same boundary do share them) and prints one warning line per command; no command refuses because the clone is shallow.
- **Claim cleanup across keys** (review of #478). `run clean` and `run reset` in a shallow clone no longer report busy because another clone or another repository on this machine is running the same item number: the sweep skips other checkouts' claims before it checks for a live engine. A finished reset never throws afterwards: a claim it cannot remove is reported as kept. After `git fetch --unshallow`, the claim made under the old `local-shallow:` key goes with the run. `--lane-stopped` appends to the lane note, so tamper text in it still keeps that worktree as evidence. On Windows the lane process check falls back to CIM and wmic, as the engine's does, so a busy machine no longer turns a live lane child into "unknown".
- **Large PRs in the sandboxed prepare** (review of #474). The built-in eslint and targeted vitest steps split a long list of changed files into several sandboxed calls that must all pass, instead of exceeding the Windows command line. A single configured command that is too long for the sandbox shell is not started, and the reason says so. File names with control characters show as `<U+XXXX>` (or are dropped) in the prepare step detail.
- **Board and poll after a local review** (dogfood F50). A run parked at the merge gate on the local forge shows the change request or open notes recorded since the park (`omg factory pr review`) with a do-not-merge line, instead of "no open trusted threads or change requests".
- **Local triage** (dogfood F55). `triage --apply` keeps the backlog file's own title line, and adds no priority label next to a frontmatter `priority` (the frontmatter wins, as the dry run says).
- **Factory messages** (dogfood F51, F52, F53, F54, F57). Local human-review parks name `omg factory pr view` and the `omg factory pr review <n> --approve --head <sha>` that clears a request; no doubled "the" in the gate-only park; poll's first tick no longer lists an item a run is on as new; `setup --workflows --dry-run` on the local forge no longer prints "the source has no open items".
- **Session end no longer queues or spawns the `openclaw` action when OpenClaw is disabled** (#479). The action is only seeded when `OMC_OPENCLAW=1` (one shared `isOpenClawEnabled()` predicate), so a disabled install creates no `runs/<job>/openclaw/` folders, no runner process and no `expired` entry. A manifest written by an older build that still carries the action is settled as completed (`skipped-openclaw-disabled`) by the worker without a runner or run folder.

### Security

- **A write lane's processes are proven gone before its commit** (audit H3). After the lane ends, the engine lists every process (Windows CIM, Linux `/proc`, macOS `ps`; 10 s at most), kills what is left of the lane runtime's tree by start identity (a reused pid is ignored; an orphan whose parent died is found; on Linux also a process whose cwd is in the lane worktree) and lists again. A survivor parks `lane-unconfirmed` naming its pids; the rerun commits the same worktree without a new lane. A listing that fails does not park: one warning and a `process tree not proven` history note.
- **Engine-read staging replaces `git add -A`** (audit H3). The engine reads every changed file itself (no link on the path, the file opened without following a link, its identity checked before and after) and writes the bytes with one `git fast-import` into a temporary index from the start tree; git never reads the lane worktree. The tree equals what `add -A` staged, `core.autocrlf` included (git's convert rules; `info/attributes` or a strict `core.safecrlf` hand those files to git's own conversion). 1 000 files take about as long as before.
- **Secret-shape scan of the lane commit** (audit L3). Added or changed content with a private key block, a GitHub, AWS, npm, `sk-` or Azure DevOps (AZDO) token shape, a JWT or an `.npmrc` `_authToken=` parks `secret-shaped-content`, naming paths and kinds, never values. Ways out: remove it and rerun, `omg factory run <n> --allow-secret-shapes` (exactly those pairs, that lane commit only), or the new key `factory.run.secretScan.allowPaths` (path globs; user config or the base's `.copilot/omg.jsonc` only). The heal and gate log redaction now use the same pattern list (JWTs, `sk-` keys, `.npmrc` tokens and AZDO PATs are redacted there too).
- **Tamper quarantine and hold** (audit M3, review of #484). After `lane-tampered`, `review-tampered` or a tampering prepare, the engine kills what is left of the lane's process tree and compares once more. Then each item that changed in `.git` since the run's own snapshot is saved to `<factory-ledger>/quarantine/<repo>/<time>/` on its own. The snapshot covers `config`, `hooks/`, `info/`, each `worktrees/<id>/config.worktree` and the submodule git dirs. An item that cannot be read is renamed there, needing no read. Added hooks and `info/` files are removed, changed ones restored atomically (never while git holds the `.lock`). Config keys are an allowlist (`user.*`, `branch.<b>.rebase/description`, `remote.<r>.tagOpt/prune/pruneTags`, and three keys git never runs anything from). `branch.<b>.remote/pushRemote/merge` count by value: removed, or naming a remote that existed before the run and is unchanged (with `merge` a `refs/heads/<name>`), so your own `git push -u <existing remote> <branch>` is not tamper, while a branch pointed at a path, a URL, `.` or a remote added during the run is put back and holds. Any other changed key, `diff.external` included, gets its old values back, and `undo.txt` holds the `cp` command for the user's own version. A planted `refs/replace/*` is deleted, and other ref changes are listed with their undo command. Whatever was not undone is named STILL ACTIVE with what to do: the global git config, alternates, a link in place of a git dir, a lane process that survived. A hold makes `omg factory run`, the engine and the poller's auto-start exit 6 until `omg factory run release --tamper` prints what moved and clears it. Only refs, allowlisted keys and changes that run nothing (the main checkout's files, another worktree's HEAD) park that run without a hold.
- **Engine-read staging, review of #484.** Every parent folder's identity is checked again after the read (on Linux also the opened file's `/proc/self/fd` path). A start-tree submodule checked out at another commit parks `sandbox-escaped` again: `--ignore-submodules=all` had hidden it from the new staging. One whose folder is gone is committed as a deletion, as `add -A` did. An edited symlink placeholder (`core.symlinks=false`) parks again. A changed file over 100 MiB fails with a fixed reason instead of being read. The secret scan also covers the commit message (`(commit message)`) and the changed path names (named by hash). REFERENCE's security model lists what stays uncovered: processes started outside the lane's tree, a folder swapped away and back between two checks, and the scan's gaps. This repository seeds `factory.run.secretScan.allowPaths` with its 14 exact fixture files.
- **Tamper quarantine, second review of #484.** A remote's `url`, `pushurl` and `fetch` are no longer on the allowlist: a lane could point your next `git fetch` at its own repository with a `+refs/replace/*` refspec, or your next push at its host. They are put back and hold; your own `git remote add` or `set-url` during a run is undone the same way, with the `cp` command in `undo.txt`. Config is restored under git's own `config.lock`, merged onto the file as it is then, so a `git config` you ran a moment before stays. On the tamper path a lane process tree that cannot be proven gone is named STILL ACTIVE and holds. A quarantine that fails still writes a hold; a hold that cannot be written is reported as not held, with what to check by hand. A lane commit is refused over 1 GiB of changed files in all (half of GitHub's 2 GiB push limit), and the blobs go to git in batches of about 64 MiB.
- **Review-482 follow-ups.** A prepare check that cannot start the sandbox on a head an earlier invocation already ran there parks `gate-no-verdict` (`sandboxedPrepareHead` is recorded at the first sandboxed check). `removeStaleWorktreeEntry` refuses a `worktrees/` that is a link. The run state checks `checkoutAdmin`'s shape. Log redaction covers single-quoted npm values.
- **Prepare checks and the local gate run in the OS sandbox.** `omg factory run` runs the PR's own code in prepare (`ship.prepare.checks`, the built-in tsc, eslint, vitest and generator checks, the inventory generator) and in the local forge's gate inside the Copilot runtime's sandbox: read-write on the engine's checkout only, the git dir read-only, no network by default, no `GH_TOKEN`, PAT or other credential variable in the env. Your home's credential files are hidden only where the host reports `denied_paths`. **Known gap:** the Copilot CLI sandbox on Windows cannot deny paths, so there gate and lane code can read files under your user profile, credential stores included; network is still off by default, the env has no token, the git dir and `node_modules` are read-only, writes stay in the checkout and job temp, and output tails are redacted by pattern. The gate runs and counts there, its record and a PR note say `sandboxed; credential files readable on this host`, and the run warns once. New key `factory.run.sandbox.requireDeniedPaths` (default `false`; user config or base-committed `.copilot/omg.jsonc`) parks such a host at `gates-unsandboxed` instead. Before, they ran as you with your tokens and write access to the shared git dir. A result counts only when the call was attested `sandboxed: true` and the command's exit marker came back exactly once as the last line. The argv reaches the sandbox shell only as base64 decoded into an array, the output is bounded in the shell, the runtime works in an empty dir of its own (never the checkout), the checkout's `.git` file is compared around every command, and token-shaped text is redacted from every output tail.
- **New key `factory.run.sandbox.gates`**: `"enforced"` (default), `"ack"` or `"unsandboxed"`, read from the user config or the base-committed `.copilot/omg.jsonc` (never the working tree or the PR head). `"unsandboxed"` is accepted from the user config only. `OMG_SANDBOX=off` means `"ack"`.
- **New parks `gates-unsandboxed`, `gate-no-verdict` and `gate-sandbox-incompatible`, new flag `--allow-unsandboxed-gates`.** Where the sandbox cannot start the command, or with `"ack"`, the run parks before the head's code runs; the flag accepts that head only and trusts all of its code with your account. A command that ran in the sandbox but gave no verdict parks at `gate-no-verdict` (no flag, no pass, no ci-fix lane). A check that fails in the sandbox and on the trusted base in the sandbox parks instead of starting a ci-fix lane.
- **Unsandboxed gate env.** A local gate or prepare check that runs without the sandbox (`"ack"`, `"unsandboxed"`) gets an allowlisted env (`PATH`, the Windows system vars, locale, `TZ`, `CI`, `NODE_ENV`, `npm_config_cache`): no token, npm config, cloud or LLM key variable. `HOME`, `USERPROFILE`, `XDG_CONFIG_HOME`, `APPDATA`, `LOCALAPPDATA` and the temp dirs point at an empty per-run dir, and the system and global git config are off. The code still runs as you and can read credential files by path; its leftover processes are recorded and killed where the engine can find them.
- **Sandboxed gate hardening** (review of #474). The PowerShell form of the sandboxed command decodes NUL-separated words instead of JSON, so pwsh 7 can no longer turn a date-shaped argument into a different word. Redaction also covers JWTs, npm `_authToken` / `_auth` / `_password` values (any case, `.npmrc` `=` and JSON `:` forms; a key that only ends in one, such as `config_password`, is left alone), `NODE_AUTH_TOKEN` / `NPM_TOKEN` / `NPM_CONFIG__AUTHTOKEN` values and `sk-` / `sk-ant-` keys; it stays pattern-based (the docs now say that encoded output or a file prepare commits gets past it, and that the `requireDeniedPaths` park's only way on is a fully unsandboxed run). A sandbox that does not start after the head's code already ran in it (a later prepare check, or the local gate after prepare or after an earlier sandboxed run of the gate on that head) parks at `gate-no-verdict` instead of offering `--allow-unsandboxed-gates`; a command refused for its own shape or length keeps the offer for configured commands only. A built-in eslint or vitest step whose one changed file name is too long for the sandbox shell fails with `a changed file name is too long for the sandbox shell` (a ci-fix lane can rename it), and any other refusal of a built-in step after the head's code ran parks at `gate-no-verdict`. The sandbox runtime gets `GIT_CEILING_DIRECTORIES` at the gate job root.
- **Prepare checks have a 30-minute timeout** in `omg factory run` (`omg ship prepare` is unchanged). The local gate record gains `sandbox`.
- **Replace refs and grafts** (#476). `omg factory run` refuses to start, and a resumed run parks at `lane-tampered`, while the repository has `refs/replace/*` or `info/grafts`. The engine's and the host's git never read them, nor commit-graphs or multi-pack-indexes, and never run auto gc or `core.alternateRefsCommand`.
- **Local forge mirror** (#476). Pushes to the mirror run its receive-pack with the engine's empty hooks directory, with `core.alternateRefsCommand` and `receive.autogc` pinned off, `core.bare=true` and `receive.denyCurrentBranch` / `denyDeleteCurrent` set to `refuse`, so a push never checks files out in the mirror. Fetches and `ls-remote` pin `core.alternateRefsCommand` off in its upload-pack. Every mirror push, fetch and `ls-remote` refuses when the mirror is a link or junction, has a `.git`, `commondir`, `gitdir` or `config.worktree` entry, has `objects/info/alternates` or `info/attributes`, has a config key `git init --bare` does not write, or does not set `core.bare = true`. `omg factory run clean` runs these checks too, and any `omg-local` transport without the mirror path refuses.
- **Local forge trust anchor** (#476). The trusted base is your local base as the engine synced it. A mirror base that differs parks the run at `lane-tampered`, and a PR store that says `MERGED` while your base does not contain the pushed head parks too. `omg factory pr diff` and `view` read against your base, and refuse (exit 1) only when the mirror's base is not your base or an ancestor of it. A commit on your base by code that ran on your machine still looks like your own merge.
- **Prepare checkout** (#476). The checkout is read only through the admin dir that `git worktree add` made, recorded in the run state. Before the local gate, the checkout is compared with a fresh index of the pushed head: a changed tracked file or an untracked file that is not ignored parks at `lane-tampered`. Ignored entries of any kind stay, links included (a Python venv, `bazel-*` links, a check that runs `npm ci`), so the gate can use them; removal unlinks links before it deletes anything. A prepare checkout removed by hand, `rm -rf` included (only its own stale worktree entry is removed; never `git worktree prune`, which would drop a user's worktree on an unmounted drive too; team worker worktrees now do the same), is prepared again on the next run. The publish re-checks use the configured protected paths too, and a protected-paths config that cannot be read parks the publish with a warning naming the file to fix instead of dropping those paths. Engine removal of the checkout goes through the git links recorded at its creation, and park reasons show an admin dir or base name read from disk only in visible form.
- **Upgrade note** (#476). A local forge run started by an older release whose prepare checkout still exists has no admin dir recorded for it: at its next gate or prepare the engine discards that checkout as `omg factory run clean` would (its `node_modules` link first, then the guarded removal) and prepares a fresh one; no lane runs again. Do not remove the checkout with `git worktree remove`: its `node_modules` is a link to your own.

### Changed

- **LFS in the prepare checkout** (#476). Prepare's checks and the local gate see LFS pointer files, not LFS content: the engine's checkout never runs the LFS smudge filter.
- **Git maintenance during a run** (#476). The tamper checks no longer hash commit-graphs, multi-pack-indexes, bitmaps or `info/refs`, so your own `git gc` or `git maintenance` no longer parks a run.

# oh-my-copilot v5.23.0

## [5.23.0] - 2026-11-10

### Added

- **Committed team routing and decisions** (#465). `omg factory setup --team` creates `.copilot/team/routing.md` (a table `| path glob | role | owner | handle |`, first matching row per path wins) and `.copilot/team/decisions.md` (an append-only log) when missing. Both are read from the base commit only. The owners of the paths in the plan appear in the implement prompt, the owners of the changed paths in the review prompt, and the newest decisions are fenced as data in both.
- **Gate `decisions-rewritten`** (#465). A PR head whose `decisions.md` no longer starts with the base version parks before the review lane starts. Cancel the run (`omg factory run cancel <issue>`), fix the branch or the base, and start again.
- **Stale-gate reminders** (#465). `omg factory poll` prints a reminder for a run parked at a human gate longer than `factory.poll.remindAfterHours` (default 24, `0` = off; user config and base branch only), naming the routed handles. It is also in the `--json` output as `reminders`. It never posts to the forge.
- **The Copilot coding agent as an implementer** (#469). Opt-in and billed by GitHub. Set `factory.run.implementer: "coding-agent"` and list each repository in `factory.codingAgent.repos` in the user config. The first `omg factory run <issue>` assigns the issue to the agent and parks at `coding-agent-wait` (exit 4). A later run adopts the agent's finished pull request into the factory's own draft pull request, comments a link and closes the agent's pull request. Review, fix rounds, gates and the human merge are unchanged. Other repositories, and the local and Azure DevOps forges, keep the Copilot implement lane with one warning.
- **Coding agent limits** (#469). `factory.codingAgent.maxSessionsPerDay` (default 5 per UTC day, checked under a file lock), `factory.codingAgent.maxWaitMinutes` (default 90, park `coding-agent-timeout`). New parks: `coding-agent-wait`, `coding-agent-sessions`, `coding-agent`, `coding-agent-unconfirmed`, `coding-agent-reassigned`, `coding-agent-head-moved`, `coding-agent-adopt`. `omg factory run <issue> --dry-run` says when the run would assign the agent and how many sessions were used today. Sessions show as `coding-agent` in `omg budget status --by role`.
- **Human review feedback starts a fix round and gates the merge** (#471). Before a PR parks at `merge`, the engine reads the human review for the head it pushed, on GitHub (ci-heal runs included) and the local forge. Open threads of trusted reviewers start a fix lane, counted against `ship.maxFixRounds`. `factory.review.human` is `fix` (default), `gate-only` or `off`. `factory.review.waitForRequested` (default `true`) parks at `review-requested` while requested users have not reviewed. A review that cannot be read whole, a change request, feedback already sent to a fix round, or a collaborator list that was not read whole parks at `human-review`.
- **`omg factory run --allow-unsandboxed-lanes`** (#471). Records, for the parked head only, that you checked the PR's threads and reviews yourself after a write lane ran without the enforced OS sandbox or with lane network access. A lane without a sandbox record, including one lost in a crash, counts as unsandboxed, so a crash-resumed run parks at `human-review` at the merge step until you pass the flag. `omg factory run status` shows the acknowledgement.
- **Human review reading** (#471). Outdated but unresolved threads still count. Comment-only reviews never start a fix round. A later comment no longer clears a reviewer's change request. Requested teams, bots and mannequin accounts are listed and no longer hold the merge. A change of `factory.review.human` applies to a fix round that was already scheduled.

### Changed

- **Read commands no longer fetch under a running engine** (#472). `omg factory check`, `board`, `pr`, `triage`, `enqueue` and the start-up read of `poll` fetch `origin/<base>` under the checkout's engine lock (key `scan`). While an engine runs they read the last fetched base and warn `engine busy: using the last fetched origin/<base> (<sha>)`. They exit 6 only when no base was ever fetched. A read that meets another read's fetch waits up to 10 s, then reads the last fetched base. A clone that never ran the factory gets no `.omg/` from `omg factory check`.
- **Engine starts wait for a read** (#472). `omg factory run`, `run reset`, `run clean`, `heal scan|run|approve|cancel` and the poller's auto-start wait up to 60 s (5 s for the auto-start) for a `scan` holder before exit 6. An engine holder is still busy at once. The busy message names the holder.
- **The base fetch never prompts for credentials** (#472). Factory fetches of `origin/<base>` run with `GIT_TERMINAL_PROMPT=0` and `GCM_INTERACTIVE=never` and give up after 45 s, then read the last fetched base with a warning. Sign in before you run `omg factory run`; an expired login gives a stale-base warning.
- **Heal commands** (#472). `omg factory heal run --dry-run` and `approve --dry-run` never fetch under a running engine on Azure DevOps and say when a real run would exit busy (6). `heal cancel` takes the engine lock before it loads the forge config.
- **Cross-clone claims** (#472). A claim is released at the end of a run only when the engine's own sealed state is terminal. A run whose state path moved stays held until `omg factory run release <issue>`.
- **Path globs** (#465). `**` matches whole path segments only, as in `.gitignore` and `CODEOWNERS`. Write `**/*.ts` and `docs/**`, not `src/**.ts` or `docs**` (`routing.md` warns about the latter).

### Fixed

- **Stuck lock files** (#472). An owner or claim lock that is a directory, or a lock file held for over 30 s by a live pid, is reported with the path to remove. A failed release of the engine lock prints a warning naming the file, and `omg factory poll` retries it at its next tick.
- **Poll** (#472). A heal tick or base sync that cannot take the engine lock for a reason other than busy is reported as a tick error instead of a skip.
- **Cancel hint** (#465, #472). The cancel hint on the gates `decisions-rewritten`, `gate-definition-unknown` and `gate-definition-changed` names `omg factory heal cancel <sig8>` for ci-heal runs.
- **Localized git** (#472). Reads of files on the base commit (`.copilot/omg.jsonc`, the team files, the known-flaky list, prepare markers) tell "file absent" from `git ls-tree` and no longer from English git messages.

### Security

- **Coding agent opt-in** (#469). The agent starts only when the user config opts in and lists the repository. The working-tree config can only switch back to `copilot` or lower the two limits. The engine's command guard allows exactly the status read, the assignment, the pull request fetch, the link comment and the close, each bound to the repository, issue, base and pull request. The adopted head is checked for the agent's authorship and signatures, protected paths, symlinks and gitlinks before the factory pushes it.
- **Team files** (#465). Routing and decisions are read from the base commit with a guarded `git ls-tree` and `git show`. A gitlink, symlink or directory at either path fails closed. Glob matching uses no regular expression and is bounded.

# oh-my-copilot v5.22.0

## [5.22.0] - 2026-11-09

### Added

- **`omg factory triage`** (#461). Proposes the priority (`priority:p0`..`p3`) and the `needs-split` / `needs-plan` labels each intake item should carry, from the same reads as `check`. A dry run by default; `--apply` writes the plan it prints, on GitHub (labels, which must already exist), Azure DevOps (tags and the priority field) and the local forge (backlog files). It only adds `needs-split` and `needs-plan`, derives the priority tag from the item's priority field or first label, and skips items with a run or a factory PR. `factory.triage.labels`, `sizeSplitAt` and `defaultPriority` are read from the user config and the base branch only. It writes no assignee and proposes no `owner:` label. `--json` has schemaVersion 1.
- **`omg factory setup --workflows`** (#463). Writes a scheduled heartbeat, `.github/workflows/omg-factory-heartbeat.yml` or an Azure Pipelines file, that installs the omg version that wrote it and runs `omg factory check --json` every two hours (`--cron` changes it), publishing a job summary and an artifact. Read-only permissions by default; `--mode triage` adds `issues: write` and runs `omg factory triage --apply` (needs omg 5.22.0 or later). Actions are pinned to commit shas, the install step has no token, and an existing file omg did not write is never replaced without `--force`. It starts no lane. Azure DevOps paths are tested against rendered output only.
- **Human review feedback is read on every forge** (#460). `omg factory poll` counts open review input on a factory PR's current head as `k human thread(s) (m ignored)`. A reviewer counts when listed in the new `factory.review.trustedReviewers` (user config or base branch), when they have write access on GitHub, or when listed in `factory.forge.azureDevOps.trustedAuthors` on Azure DevOps. A read that is cut short or inconsistent is an error for that PR, never "no feedback", and poll prints `trust incomplete` when the GitHub collaborator list was not read whole. The engine does not yet act on this feedback.
- **`omg factory pr list|view|diff|review`** (#460). Inspects local-forge PRs without running a hook, external diff or textconv, and records your review (`--approve`, `--request-changes`, `--comment`) on the PR's head. `review` needs the full head sha as `--head` and is refused when the PR moved. The next `omg factory poll` counts it; the engine does not yet read it.
- **`omg budget status --by role|kind|run`** (#458). Groups the period's usage by who spent it. Factory lanes are tagged with the lane kind and run, SDK team workers as `team-worker`; older records and plain sessions are `untagged`.
- **`modelProfile`** (#458). `quality-first`, `balanced` (default, no change) or `economy` maps the agent tiers to Copilot models when `omg setup` runs. An explicit `agents.<name>.model` wins, and switching profiles removes the entries the previous profile wrote.
- **Copilot coding agent forge adapter** (#462). The GitHub forge can read the coding agent's status on an issue and assign it, through three exact, repository- and issue-bound `gh` shapes in the engine guard. No command, config key or lane uses it yet.
- **Busy exit code and cross-clone claims** (#459). One factory engine still runs per checkout; a second `omg factory run`, or a run of an item another engine or clone holds, exits 6 (busy) and touches nothing. Separate clones on one host coordinate through claim files in the factory ledger directory: `run --next` skips an item another clone holds and lists it under `claimed`, and a claim lasts until the run is merged, cancelled or failed. New `omg factory run release [issue]` clears a claim or a crashed engine lock, and `omg factory run status` without an issue lists the engines, unreadable owner files and claims. `omg factory board` marks live runs. There is no credit cap across clones. `omg factory poll`'s heal tick and base sync wait while an engine runs.

### Changed

- **More local gates park at `gate-definition-unknown`** (#457). A gate that runs `npx`, a program looked up on PATH (`cargo test`, `go test`, `pytest`, `make check`), a program given by a path outside the repository, or `node` with an option before its script (other than `--run <script>`, `--test` with `--test-*` flags, or inline `-e`/`-p` code) has no file in the repository that pins it, so `omg factory check` prints `gate: unresolved (...)` and the run parks before any lane. Wrap the command in a committed script such as `node scripts/gate.mjs`. A pnpm or yarn release script run through node maps to pnpm or yarn.
- **The `gate-definition-unknown` park at a step boundary says "no further lane was started"** (#456).
- **Azure DevOps review threads are filtered per comment** (#460). The factory's own comments are dropped one by one, so a trusted reply in a thread the factory started now counts as human input.
- **Local reopen detection reads the whole history** (#457). A body line that starts with `state:` never counts as a reopen, and an item closed and reopened again later does.

### Fixed

- **Leftover gate processes are killed** (#457). On Windows, processes a local gate leaves behind after its root exits are found by start time and killed before the verdict. The engine records the gate's processes, so the next gate run for the same head cleans up after a crashed engine, on POSIX by process group and on Windows by process. Before, Windows leftovers survived and a crash left them running.
- **A malformed working-tree backlog file no longer stops the local forge** (#457). It is skipped with one warning, and `enqueue` and `triage` refuse to edit it, naming the file.
- **Local store locks** (#457). A stale lock is broken only if its owner is unchanged, a locked file retries on `EPERM` for up to 2 s, and a linked `.omg` anchor is refused outside the checkout root.
- **`omg factory run --dry-run`** (#456) answers a finished or cancelled run before it reports an unknown gate.
- **`omg factory run` messages name the way out of `gate-definition-unknown`** (#457): wrap the command in a script committed in the repository and set that as the gate.
- **Concurrent commands in one checkout** (#459). `omg factory run` (with or without an issue), `run clean`, `run reset`, `omg factory heal` commands and `omg factory poll`'s heal and base-sync steps take the checkout's engine lock before any fetch or ref move, so a second command no longer moves refs under a running engine and parks it with a false tamper finding.

### Security

- **The sandbox denies lanes the OMC global state root** (#457). Lanes cannot read `OMC_HOME/state` (or the XDG state dir), and with `OMC_STATE_DIR` set, the factory ledger and the budget ledger, where the sandbox supports denied paths. Review records of the local forge live there.
- **Triage writes are limited to the triage shape** (#461). The GitHub guard allows only `gh issue edit` with the plan's priority, `needs-split` and `needs-plan` labels, never a `factory:*` or `harbor:*` label, and only for the triage command. On Azure DevOps only `System.Tags` and `Microsoft.VSTS.Common.Priority` can be patched. The dry run runs on the read guard.
- **Review feedback reads are exact** (#460). Human review input comes through one pinned `gh api graphql` shape for the configured repository, no `@file` or other repository is accepted, bodies are shown with control and bidi characters visible, and a partial answer parks instead of reading as "no feedback".
- **The cloud heartbeat is token-light** (#463). The install step has no token, the token reaches only the omg steps, `npm install` runs with `--ignore-scripts`, and on Azure DevOps omg's output cannot inject a pipeline logging command.
- **Cross-clone claims are sealed** (#459). Another clone's run state counts only as its own engine sealed it, and an unreadable claim file or claim root is held, never taken over. A claim root must be a local absolute path, so a claim cannot make the engine stat a network share.

# oh-my-copilot v5.21.0

## [5.21.0] - 2026-11-08

Fork **v5.21.0** (from v5.19.7) adds offline mode for the software factory (the `local` forge), fixes the findings of two factory and team dogfood rounds, and ports oh-my-claudecode `27e7f235e..c5b71636e` in two steps (#440, #453). Version 5.19.8 was never published; its changes ship here.

**Default changes.**
- `team.sdk.maxCreditsPerWorker` now defaults to 50 (was 10).
- When an SDK worker hits its credit cap, its in-progress task gets the new terminal status `capped` instead of staying `in_progress`.
- SDK-transport teams use branch worktrees when neither `team.ops.worktreeMode` nor `OMC_TEAM_WORKTREE_MODE` is set.
- Ship's prepare, in `omg ship prepare` and the factory engine, runs only the checks the target repository has, or the commands in `ship.prepare.checks`.
- `factory.forge.kind: "local"` runs the factory offline, with no GitHub or Azure DevOps.
- Exit codes: `omg factory run` exits 5 (was 1) when there is no usable forge. `omg team shutdown` exits 3 (was 1) when it keeps a dirty worker worktree. `omg factory setup` with no origin and no flags exits 5 (was 2). The local forge exits 2 on a missing base branch (check exited 0 before).

### Added

- **Offline factory: the `local` forge** (#442, #444, #446, #447, #448). `omg factory` runs without GitHub or Azure DevOps, using a committed backlog directory (`.copilot/backlog/<id>-<slug>.md` with frontmatter), a bare mirror the engine owns as the git remote `omg-local`, a local gate command (`factory.forge.local.gate`, recorded as the check `local-gate`) and a `git merge --no-ff` you run yourself. `omg factory setup --forge local` writes the config and a closed sample item. `check`, `board`, `enqueue` and `poll` work with no origin; `poll` syncs the mirror base fast-forward only each tick. Over a GitHub or Azure DevOps origin, `kind: "local"` counts only from the user config or the base-committed `.copilot/omg.jsonc`. `check`, `board` and `setup` print what offline mode does not do, and their JSON gains a top-level `limitations` array (empty on GitHub and Azure DevOps; schemaVersion stays 1). See [docs/FACTORY-OFFLINE.md](docs/FACTORY-OFFLINE.md).
- **`capped` task status** (#445). When an SDK worker hits its credit cap, the leader's monitor marks its in-progress task `capped`, a terminal status, with the salvage path and branch of any uncommitted work in the task error. Status shows `capped=N` and `capped_task=` lines, and the new guidance `reassign-capped` says to reassign the work or raise the cap. Workers cannot set `capped`.
- **Leader inbox** (#445). A worker that cannot proceed sends `BLOCKER: <what you need>` to `leader-fixed`. `omg team status` lists unanswered blockers as `leader_inbox:` lines (JSON `leader_inbox[]`), and the new guidance `answer-blocker` prints the reply command and outranks every other action. `team.sdk.blockerTimeoutMinutes` (teams with at least one SDK worker, default off) fails a task whose blocker stays unanswered.
- **SDK launch progress** (#443, #445). While an SDK worker starts, stderr shows one line per launch phase, a heartbeat every 15 s and a final `ready in Ns (...)` breakdown.
- **`team.sdk.compactProtocol`** (#443, #445). Opt-in (default off) compact worker protocol for SDK workers, about 40 lines instead of about 110. Measured saving: about 0.7 AI credits per worker session, about 10% of the first call only.
- **Per-turn SDK usage** (#443). `sdk-session.json` records `turn_usage[]` per turn: calls, AI credits, tokens, cache reads and writes, and model.
- **WinGet trust** (#443). The Copilot CLI installed by WinGet (`%LOCALAPPDATA%\Microsoft\WinGet\{Packages,Links}`, `%ProgramFiles%\WinGet\{Packages,Links}`) counts as a standard install location.
- **`ship.prepare.checks`** (#449). An array of argv commands that ship's prepare runs instead of its built-in checks, for `omg ship prepare` and the factory engine (`[]` runs none). It is a safety key: read only from the user config or the base's committed `.copilot/omg.jsonc`. Commands run without a shell, and on Windows never as `.cmd` or `.bat`. `omg factory check` prints `prepare checks: ...` and its JSON gains `prepareChecks` (schemaVersion stays 1). A factory run records the checks at its first prepare and parks at the new gate `prepare-checks` when they change.
- **`children-done`** (#450). `omg factory check` gives a spec whose children are all closed the reason `children-done` (blocked), on every forge. Before, such a spec became `runnable` again, so `run --next` could implement the whole spec.
- **`omg factory run reset <n>`** (#451). On the local forge, starts a cancelled run over after `omg factory run clean <n>`. It closes the local PR if it is still open, keeps the run's mirror branch as `factory/cancelled/issue-<n>-<time>`, and moves the run state aside, so the next `omg factory run <n>` opens a new local PR. Before, a cancelled offline item could never run again.
- **Gate-definition protection on the local forge** (#451). A head that changes the local gate's definition (its `package.json` script with `pre`/`post`, `.npmrc`, `.yarnrc`, `.yarnrc.yml`, `.pnpmfile.cjs`, the node script file, or an argv `--script-shell`, `--userconfig` or `--globalconfig` file inside the repository) parks at the new gate `gate-definition-changed` before any push. `omg factory run <n> --allow-gate-change` accepts exactly the parked definition, once. A gate whose definition cannot be read (no script, a workspace selector, a package-manager `exec`, `dlx`, `node` or `create` subcommand, a package directory outside the repository) parks at the new gate `gate-definition-unknown` before any lane starts.
- **`gate:` line in `omg factory check`** (#451). On the local forge check prints `gate: ok`, `gate: unresolved (<why>)` or `gate: not set`, and its JSON gains `gate` (absent on GitHub and Azure DevOps; schemaVersion stays 1).
- **New skills (port; 98 bundled now)** (#440, #453):
  - PR care: `babysit`, `fix-ci`, `fix-merge-conflicts`, `get-pr-comments`.
  - The pstack series, the panel, generator and utility suite, and the review-and-climb suite (`hillclimb`, `reflect`, `personal-mode`, `stacked-delivery`, …). See `docs/REFERENCE.md` "Skills (98 Total)".
  - `statechart` (#453): checks a TLA+ model with TLC and draws it as a Mermaid statechart, with the shortest path to each state that breaks a rule. The first run installs TLC and Java with mise and needs the network.
  - `ketchup-video` (#453): a `/ketchup` catch-up as a short subtitled slide video.
  - Adapted for Copilot CLI:
    - `arena` and `interrogate` start with a `copilot` seat, and `models` uses `omg config`.
    - The verification skills write project skills to `.github/skills/`, which Copilot CLI loads; `reflect` writes to `.copilot/skills/<name>/`.
    - `personal-mode` and `reflect` note that they read Claude Code transcripts.
- **Verification ledger, watch-pr policy, playbook checker and credits registry** (#440, port of upstream #4578).
- **HUD account element** (#440, port of upstream #4833). It shows the signed-in Claude Code account. It is opt-in, and hidden under Copilot CLI, which has no such account file.
- **`omg team resume`** now resumes runtime v2 teams (#440, port of upstream #4821). An SDK-transport team counts as resumed only when a worker host is still alive; otherwise the command reports why.
- **CI: Statechart suite (Node 24)** (#453). A dedicated job runs the whole statechart suite on Node 24, because Node 20 has no compile cache for the CLI test's per-case spawns. `omg ship` lists the check as advisory.
- **Docs: `team.sdk.model` / `OMC_TEAM_SDK_MODEL`** (F17) is now documented in REFERENCE.md as the main cost lever for SDK workers.

### Changed

- **`team.sdk.maxCreditsPerWorker` defaults to 50** (#445), up from 10. One small measured task cost 9 to 13 AI credits, so 10 capped workers before they could commit. The runtime still gets `--max-ai-credits` of at least 30.
- **SDK teams default to branch worktrees** (#445). With neither `OMC_TEAM_WORKTREE_MODE` nor `team.ops.worktreeMode` set, SDK workers get `omc-team/<team>/<worker>` worktrees instead of committing on the leader's branch. A dirty leader checkout keeps the shared checkout and says why. Pane teams and explicit settings are unchanged.
- **Prepare runs only the checks the target repository has** (#449). With `ship.prepare.checks` unset, `tsc --noEmit` runs only when the base branch has `tsconfig.json` and `node_modules` has typescript, eslint only with an eslint config on the base and eslint in `node_modules`, the targeted vitest run only with vitest in `node_modules`, and each generator `--verify` script only when it exists. The inventory step runs only when the base has `scripts/generate-inventory-graph.mjs`. The markers are read at the base commit, never the PR: a check the base has whose file the PR deleted fails prepare, and a base that cannot be read fails the step `detect`. Before, prepare ran this repository's tsc and inventory scripts in any repository, so a factory run in another repository failed prepare.
- **`omg ship prepare` honours `ship.prepare.checks`** (#449) and loads the trusted ship config first, so an invalid base `.copilot/omg.jsonc` stops it with the parse error.
- **`omg factory run` exits 5 with `unsupported forge:`** (#446) when there is no usable forge, like `setup`, `check`, `board`, `enqueue` and `poll` (#444). Before, a missing origin exited 1.
- **Every factory command's no-forge line starts with `unsupported forge:`** (#452), with the `omg factory setup --forge local` hint where it applies.
- **`omg team shutdown` exits 3** (#445) when it keeps a worker worktree with uncommitted changes, and names each kept path. Other preserved outcomes still exit 1.
- **`omg factory setup --forge local` writes `ship.base`** (#450) when no config names one: `dev` if that branch exists, else the current branch. It keeps a `ship.base` that is set and exits 2 when that value is not a plain branch name. Its notes now name the real base instead of `<base>`.
- **The local forge exits 2 on a missing base branch** (#450). `omg factory check`, `board`, `poll` and `run --next` name `ship.base` in the message. Before, check exited 0 with `no items to check`.
- **`factory.run.maxRunCredits` must be at least `laneMaxCredits` + 30** (#451). A run needs an implement and a review lane, so a run cap equal to the lane cap could never finish. The refusal shows the arithmetic, and the `budget` park names the config file to raise.
- **Cancel closes the local PR** (#451). On the local forge a finished `omg factory run cancel` closes the local PR with reason `cancelled`. GitHub and Azure DevOps PRs are kept as before.
- **`omg factory run --dry-run` reports `pr-exists` and probes the local gate** (#451). The dry run applies the `pr-exists` gate on every forge. On the local forge it reports a gate that cannot start (`plan.gateProblem`) or whose definition cannot be read, without running the gate.
- **A local reopen needs a change of the `state:` line** (#452). A merged local item reopens only when a commit on the base after the merge changes its `state:` line. Other edits of the file, a merge commit, or a change before the merge keep it closed. Before, any later edit of the file reopened it.
- **A local backlog item labelled `spec` is `needs-split`** (#452) until its tickets exist, like the GitHub label `epic`. A spec without the label stays runnable until it has children.
- **Forge-neutral wording on the local forge** (#452). Lane prompts, the PR body, the run history and the dry run say backlog item, not issue or work item. `omg factory check --json` gives a local item's Acceptance section the `planSource` `backlog-acceptance`, and `omg factory enqueue --json` reports `spec.taskList` as `not-used`.
- **The review prompt says the lane cannot run tests** (#452). The review lane's shell runs read-only commands only, and the gate runs the tests after review.
- **`omg factory chain status` labels are English** (#446).
- **The budget summary says when usage is past the soft limit** (#452).
- **SessionEnd foreground budget on Claude Code** (#440, port of upstream #4845). It is now max(1000 ms, half the hook's manifest timeout), up from a fixed 300 ms, and orphaned session-end claims are recovered. Copilot CLI keeps its flat 1500 ms because it runs SessionEnd after every turn; `OMC_SESSION_END_BUDGET_MS` still overrides both. See `docs/HOOKS.md`.
- **`arena`, `reflect`, `sharpen` and `interrogate` follow pstack v0.9.125** (#453). The fork keeps its own `personal-mode`, because the upstream sync moved its profile path to one the `skill` command does not scan.
- **`tsx` is a runtime dependency** (#453), moved from devDependencies. The `statechart` launcher resolves it at run time on Node 20, which cannot strip types. `fast-check` is a new devDependency for the statechart tests.

### Fixed

- **F2:** a worker's blocker message to the leader is now visible in `omg team status` and guidance, instead of advice to launch a replacement team (#445).
- **F3:** an SDK worker with `state=idle` counts as idle, not non-reporting, and a capped worker as neither, so guidance says `reuse-current-team` when it should (#445).
- **F4:** the per-turn cost floor is measured per turn (`turn_usage`), and the compact protocol is available; the floor is the cold-cache first call of each new session (#443, #445).
- **F5:** a capped task no longer stays `in_progress` forever; it becomes `capped` with a reassign recommendation (#445).
- **F6:** `omg team shutdown` no longer needs `--force` when every task is terminal but some failed or were capped (#445).
- **F7:** a shutdown that keeps a dirty worktree now names the workers and paths, exits 3 and reports the phase as completed or failed instead of `executing` (#445).
- **F8:** `omg factory run --dry-run` no longer fetches, and a missing base branch says `base branch '<base>' not found; set ship.base in .copilot/omg.jsonc (branches here: ...)` (#446).
- **F9:** the same exit code (5) for a missing forge across the factory commands (#444, #446).
- **F10:** `omg factory setup` reports a missing or unsupported forge before it asks for `--intake` (#444).
- **F11:** SDK workers no longer commit directly on the leader's branch by default (#445).
- **F12:** SDK team starts show launch progress instead of 1-3 silent minutes (#443, #445).
- **F13:** `omg factory status` no longer prints Chinese labels (#446).
- **F14:** an SDK team start prints `transport: sdk (headless)` instead of `tmux session: sdk:<team>` (#445).
- **F15:** a WinGet-installed `copilot` no longer triggers the non-standard path warning (#443).
- **Factory prepare on Linux and macOS** (#449): the engine removes its `node_modules` symlink from the prepare checkout before it discards or cleans the checkout. Before, a repository whose `.gitignore` says `node_modules/` saw the link as untracked, so the second prepare failed with "could not discard the engine's prepare checkout" and `omg factory run clean` kept the checkout. Windows junctions were not affected.
- **`omg factory run --next` on the local forge** (#450) no longer fails with `options.local.omgRoot is required`. It reads the local base like `check`, with no fetch, and committed backlog items only. `poll`'s `factory.intake.autoStart` works offline again.
- **A merged local PR closes its backlog item** (#450) for `check`, dependencies and its spec, while the file still says `state: open`. Only the item's own PR merged into the current base counts, and a later commit on the base that changes the file's `state:` line reopens it (#452). `check`, `board`, `enqueue`, the run intake and the merged run name the file to set `state: closed` in.
- **A local gate that never started can be fixed** (#451). The run records the gate argv when the gate first starts, so after an `awaiting-human: gates` park with "the local gate could not start", a corrected `factory.forge.local.gate` is adopted on the rerun.
- **A user `git fetch` is no longer blamed on the review lane** (#451). A fetch that moves the run branch's tracking ref to the pushed head, or an `omg-local` tracking ref to the mirror's own sha, no longer parks the run at `review-tampered`, and the message no longer names the lane as the only suspect.
- **The local merge command has `--no-edit`** (#452), so git opens no editor.
- **An idle local `omg factory poll` tick skips the mirror fetch** (#452) when the mirror and the `omg-local` tracking ref already hold the local base.
- **ci-fix on the local forge gets the gate's output** (#452). Before, a failed local gate reached the ci-fix lane with only the check name, under a prompt that said the failure came from CI on GitHub.
- **The `omg-local` remote refusal names the planted value** (#450): a push url that is neither the mirror nor the remote url is reported as `pushes to <value>`, and the refusal lists one fix per cause (`git remote set-url`, `git config --unset-all remote.omg-local.pushurl`, or the `pushInsteadOf` key).
- **Ported from upstream** (#440):
  - Team: worktrees and branches that hold unmerged worker commits are kept. The fork reports them under `retained` with reason `worktree_unmerged_commits` (#4842).
  - Ralph failure signatures ignore vitest's start clock and the Node warning process id (#4819, #4834).
  - Jev uses the full effort range in model routing, consumes active-mode answers in plugin hooks, and maps the context-pruning staleness score (#4808, #4810, #4818, #4820).
  - `.omc-config.json` rewrites keep unmanaged keys (#4843). A run awaiting confirmation is no longer flagged as crashed (#4799). cmux surface targets are no longer misclassified (#4817).
  - Windows: the HUD npm-root fallback hides its console window, and the epic closure verifier runs (#4846, #4848). The task-size opt-out is read from `.copilot/omg.jsonc`.
- **Statechart suite on Node 20** (#453, port): the suite's CLI spawns are loader-safe, and the CLI test budget scales for Node 20's uncached type stripping.

# oh-my-copilot v5.19.7

## [5.19.7] - 2026-11-07

Fork **v5.19.7** (from v5.19.6) is a fix release for Copilot CLI users. `/omc-setup` and `/team` no longer give Claude Code instructions on Copilot CLI, and setup finds its own scripts in PowerShell. On Windows, hooks no longer overrun their time budget on a busy machine: the hook state lock handles slow owner probes (upstream #4727) and no longer spawns PowerShell for its own identity, and hook stdin waits fit inside the runner's budget. Lock records move to version 2; see the note on mixed plugin versions below. This release was published without the live Copilot smoke.

### Fixed

- Hook stdin waits now fit inside the timeout `run.cjs` gives each hook. `run.cjs` exports the hook's inner budget as `OMC_HOOK_INNER_BUDGET_MS` and the time its clock started as `OMC_HOOK_INNER_BUDGET_START_MS`, and `readStdin()` in `scripts/lib/stdin.mjs` (and its template copy) waits at most what is left of the budget after start-up, minus a margin for the hook's work and exit (1.5 s on Windows, 0.5 s elsewhere), never under 250 ms. Before, `git-guardrails`, `budget-guard`, `premium-budget`, `runs-reconciler` and `stale-run-reporter` waited a fixed 3 s inside a 3.5 s Windows budget, and the 3 s PostToolUse, Stop and subagent hooks waited 2 s inside 2.5 s, so on a loaded machine the runner killed them instead of letting them fail open. Now the 5 s hooks wait at most 1.5 s on Windows and 3 s elsewhere, and the 3 s hooks at most 1 s on Windows; `scripts/persistent-mode.cjs` applies the same rule. On Linux and macOS the waits shrink only by the hook's own start-up time. With `OMC_HOOK_FAIL_CLOSED=1`, `git-guardrails` now exits 124 when its stdin wait ran out before a complete payload, instead of failing open.
- Skills (`configure-notifications`, `omc-doctor`, `skill`, `skillify`, `hud`) no longer show the bash-only `${COPILOT_HOME:-~/.copilot}` notation that PowerShell cannot parse; they use `<copilot-home>`, defined as "COPILOT_HOME if set, else `~/.copilot`", and a repo-wide lint test guards `skills/` and `commands/` against it.
- `/omc-setup` phase files no longer show the bash-only `${COPILOT_HOME:-~/.copilot}` notation, which a PowerShell model could paste as a command; they say "COPILOT_HOME if set, else ~/.copilot", and the drift test guards against it returning. The `omc-setup` command now cites the Claude Code docs that confirm `${CLAUDE_PLUGIN_ROOT}` is substituted in command bodies.
- `/omc-setup` plugin-root resolution now also works when the skill is reached through the `/oh-my-copilot:omc-setup` command on Claude Code. The command names `${CLAUDE_PLUGIN_ROOT}/skills/omc-setup/SKILL.md`, and the skill's fallback derives the root from the file path or the Claude Code plugin cache. It also tells the model to single-quote a root that contains `$` or a backtick. A win32 test runs a setup snippet with a native backslash root through `pwsh`, and the guard against `bash .../scripts/setup-*.sh` now covers any root spelling.
- The hook state lock no longer fails on a single slow Windows owner probe: an inconclusive probe is retried while attempts remain, and a probe that spends the overall budget no longer leads to a lock acquired late or a busy wait past the deadline (upstream #4727 tests).
- State lock follow-ups to the Windows probe fix. An inconclusive owner probe is now retried at most twice per acquire. A probe that can never be conclusive no longer runs on all 50 attempts, which took 0.5-1 s. A deadline that expires during an inconclusive probe now reports contention, the same as after a conclusive probe. The file backend can now take over a dead owner with a single attempt. The TypeScript mode-state lock (`src/lib/mode-state-io.ts`) now retries an inconclusive probe twice as well. Before, it failed closed on the first inconclusive probe.
- `/omc-setup` no longer runs Claude Code steps on Copilot CLI. Phase 3 no longer asks to set `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` in `~/.copilot/settings.json` or asks about Claude Code `teammateMode`. It also no longer writes a team provider into `.omc-config.json`, which `omg team` does not read and which the merge helper refused anyway. Instead, it explains the `omg team` defaults and the `team.transport` and `team.ops.defaultAgentType` keys in `.copilot/omg.jsonc`. MCP guidance now points at `copilot mcp add` and `mcp-config.json`, not `claude mcp add` and `.claude.json`. The welcome text, the help text and the plugin and update hints now give Copilot CLI commands and paths. The plugin check also finds a plugin installed under `installed-plugins/`.
- `/omc-setup` now finds its own scripts on Copilot CLI. Its commands used `${OMC_SETUP_PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT}}`, which nothing sets for a skill's shell, and which PowerShell (Copilot CLI's shell on Windows) cannot parse, so the commands pointed at `/scripts/...`. The skill now takes the plugin root from the `Base directory for this skill` line that the host shows with every skill. It writes that path literally into each command, so the same commands run in bash, zsh and PowerShell. If the scripts are not found, setup stops and says how to install the plugin. `setup-config.mjs copy-rules` now reads the templates of its own plugin root. The unused `show-settings`, `merge-json` and `verify-settings` subcommands are gone. The "Plugin NOT found" hint now starts with `copilot plugin marketplace add RobinNorberg/oh-my-copilot`.
- On Windows, the hook state lock no longer spawns PowerShell to learn its own process start time. That probe took 0.4-3 s in every hook process. Under load it ran past its budget, so the lock failed closed: `post-tool-use-failure` skipped its state write, workflow state could not be saved, and SessionStart took about 5 s. A lock owner on Windows now records an upper bound on its creation time, `ticksmax:<n>`, in a version 2 owner record. Other processes still check a holder with an exact probe, and read it as live only when the pid's real start time is at or before that bound. A process that later reuses the pid starts after the bound, so it reads as dead. Older readers reject version 2 records as malformed and fail closed. One lock acquire now takes about 20 ms instead of 0.4-1.6 s. The TypeScript mode-state lock writes and reads the same records. Known issue while plugin versions are mixed: an older hook treats a version 2 record as malformed and gives up on that lock at once instead of waiting, and it cannot reclaim a version 2 record left by a crashed owner. After a downgrade, such a lock stays held until it is cleaned up by hand. `omg doctor` has no lock sweep, so the cleanup is manual: with no Copilot CLI or `omg` process running, run `DELETE FROM state_mutation_locks WHERE version = 2;` on `.omg/state/.state-mutation-locks.db` (under `$OMC_STATE_DIR/<project-id>/state/` when `OMC_STATE_DIR` is set), then delete each `*.lock` and `*.mutation.lock` file under that `state` directory and its `sessions/<id>/` subdirectories whose JSON has `"version":2`.
- Load-sensitive hook tests no longer fail on a busy Windows machine (no user-facing change). The session-start stabilizer tests wait for the worker's ready file instead of polling its short-lived lock. The lock-recovery test probes its own process identity once. The hang-guard timeouts in the pre-tool-enforcer and factory-run tests scale with the host. The hook test files whose state lock first probes the process identity through PowerShell now run in the serial-budget project.
- The `run.cjs` wall-time tests (`run-cjs-windows-stdio-contract`, `run-cjs-generic-timeout`, `run-cjs-graceful-fallback`, `session-end-process-exit`) no longer fail on a busy Windows machine. They check a declared hook budget on the runner's own clock, so slow process creation and a late exit event no longer count against the runner. Readiness waits and hang guards now scale with the host, and the declared budgets are unchanged. Tests only; no user-facing change.
- `/team` now works on Copilot CLI. The skill told Copilot users to enable `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` and spawn Claude Code teammates, which Copilot CLI does not have. Under Copilot CLI it now drives `omg team`: start, `status`, `shutdown`, the `sdk`/`pane` transport choice, and `--transport sdk` in the Warp terminal. The Claude Code steps are marked as Claude Code only.

### Changed

- Dev tooling: `OMC_VITEST_MAX_WORKERS` (a positive integer) overrides the vitest worker count on every platform, so the release suite can run with fewer workers on a loaded Windows machine. Unset or invalid keeps the defaults. No user-facing change.

# oh-my-copilot v5.19.6

## [5.19.6] - 2026-11-02

Fork **v5.19.6** (from v5.19.5) is an upstream port of oh-my-claudecode `ed9eb4fa8..27e7f235e` (229 commits, upstream v5.7.18 to v5.7.30) plus two changes of our own: the haiku tier falls back to GPT-6 Luna, and the `ralph-experiment` skill now works on Copilot CLI with a safer rollback. The port removes the unused MCP team bridge and adds `omg quality-gates`. This release was published without the live Copilot smoke.

### Added

- **`omg quality-gates list --stage <deep-interview|ralplan|omc-review> [--json]`** (port). Prints the configured custom quality gates for a stage with each gate's mode, model override and resolved `SKILL.md` path, plus warnings and validation errors. A gate whose skill cannot be resolved is reported as `gate_unavailable` and does not block the stage. Gates are configured under `qualityGates` in `.copilot/omg.jsonc`; see `docs/quality-gates-configuration.md`.
- **Mission board: `-s, --session <id>`** (port of upstream #4649). Without it the board now shows persisted missions across the newest sessions; the option restricts the snapshot to one session.

### Changed

- **The haiku tier (explore, writer) now falls back `claude-haiku-5.5` -> `gpt-6-luna` -> `claude-haiku-4.5` -> `gemini-3.8-flash`** (#420). Before, GPT-6 Luna was not in the chain.
- **`ralph-experiment` runs on Copilot CLI** (#408, fixes #407; thanks to the field agent whose PR this is). The skill now names the Copilot tools (shell `mode: "async"` for long measurements, `task(agent_type=..., mode=...)` for `Agent`, full model ids for `model`) and no longer prints an unsubstituted `{{ITERATION}}/{{MAX}}` header.
  - A discarded experiment is undone with `git revert --no-edit {start}..HEAD` by default, which keeps history. `git reset --hard {start}` is used only in a repo where every fail-closed check passes: the current branch is the `experiment/{tag}` branch the loop created, the tree is clean, and the branch has no upstream, is on no remote and is checked out in one worktree only. A check that errors counts as a fail.
  - The loop requires a clean tree at the start, stages the experiment's files by pathspec (never `git add -A`) and checks the tree is clean again before measuring.
  - Each experiment records its start, and the notebook's `commit` and `start` fields are per-repo `{repo: hash}` maps, so multi-repo experiments revert each repo on its own. Non-code changes (settings, environment variables) record a rollback command first.
  - Measurement guidance is PowerShell 5.1-safe: no `&&`, and output is written with `cmd /c "... > log 2>&1"` rather than `*>` or `Out-File`.
- **Upstream ports.** Auto-update reconciliation waits up to 600 s for interactive updates (silent auto-updates stay at 60 s), names the recovery command on timeout, and syncs the plugin payload once per target, which cut measured reconcile time by about two thirds (#4629, #4634, fixes #4630). Reinstalls replace a dangling `hooks/lib/stdin.mjs` symlink before copying (#4631). Project-memory hot paths follow the files in current work (#4698). The plugin cache and the `deepinit` manifest use BigInt inodes for file identity, which NTFS needs (#4719).

### Fixed

- **Ralph pytest signature handling** (port of upstream #4800-#4802).
- **Context pruning no longer drops the Jev context** (port of upstream #4804, #4807).
- **The keyword detector no longer routes retired workflow names** such as `ultraqa`, `omc-teams` and `ultrawork` (port of upstream #4699).
- **Team worker launch.** The PATHEXT candidate is resolved for Windows providers and the Windows `where` lookup no longer searches the current directory (#4726 follow-up, #4741, #4728, #4734; partly our own fixes returning from upstream).
- **SessionEnd and state.** Owner-fenced SessionEnd manifest writes retry on revision drift (#4721), `ralph` release undoes SessionEnd action claims that never started (#4723), and an early `SQLITE_BUSY` from state-lock database setup is retried (#4717).
- **Session start writes project memory from a single writer** (port of upstream #4681).
- **Mission board** finds team missions when no session snapshot exists, and completed missions expire in that view (port of upstream #4661, #4662).
- **`state_clear`** limits its missing-state path output to the requested session, or caps the checked paths with an "and N more" count (port of upstream #4654).
- **Run ledger.** Session-scoped runs record start edges, unattended runs that end without a notepad closeout are reported, and a resumed run's closeout is bounded by its latest unmatched start edge (port of upstream #4646, #4650).
- Upstream #4768 (Windows executable search, shipped in 5.19.5 from our port) is now canonical in the port base; no behaviour change.

### Removed

- **The MCP team bridge and 37 modules nothing reached.** `bridge/team-bridge.cjs` was never spawned by any omg runtime path, so it and the modules only it used are gone. `oh-my-copilot/team` no longer exports their APIs (for example `getTeamStatus`, `readTask`, `readNewOutboxMessages`). This breaks JavaScript code that imports those names; `omg team` itself is unchanged. See `docs/MIGRATION.md`, "Team Bridge Exports Removed".

### Known issues

- The Node 20 libuv caveat from 5.19.5 still applies: libuv honours `NoDefaultCurrentDirectoryInExePath` for no-shell spawns only from 1.48 (Node 22), so full protection against a planted executable on Windows needs Node 22+. The Node 22 minimum is planned for a later release.
- Upstream's Windows state-lock probe-budget test (#4727) is held out of this port; a fork fix follows.

# oh-my-copilot v5.19.5

## [5.19.5] - 2026-11-02

Fork **v5.19.5** (from v5.19.4) extends the Windows executable-search hardening to every omg process (port of upstream #4768) and is otherwise a release tooling, CI and test reliability release with no other user-facing behaviour change. `omg release` reruns a file-level setup failure as the whole file, keeps its heartbeats during the suite, refuses to run from a different installed omg, triages 3 reruns at a time and reruns over-cap failures by file; the longest test files start first and the largest factory test files are split; `omg ship gates` gives the flaky verdict again behind CI Gate. This release was published without the live Copilot smoke.

### Security

- **Windows: no omg process runs an executable planted in the project folder** (port of upstream #4768, issue #4767). Windows looks up a bare command name (`git`, `npm`, `gh`, `claude`) in the current directory before `PATH`, so a `git.exe` or `git.cmd` committed to a repository could run when omg spawned the real tool there. v5.19.3 hardened the `omg` bin, the Copilot hook dispatcher and adapter, the setup scripts, the factory/ship runner and sandboxed Copilot jobs. Now every entry point sets `NoDefaultCurrentDirectoryInExePath=1` before anything spawns: the CLI and team bundles, `scripts/run.cjs` (every Copilot and Claude Code hook), the MCP servers, the team runtime and bridge, the HUD, the CLAUDE.md coordinator, the scripts skills run (`cleanup-orphans`, `repair-plugin-cache`, `shipyard-audit`, `workflow-drift-guard`, `run-provider-advisor`, self-improve's `resolve-paths`) and every installed standalone hook (`templates/hooks/*.mjs`, through a new `templates/hooks/lib/windows-search.mjs`). Allowlisted child environments (graph command and agent nodes, session-end workers, the rate-limit and reply-listener daemons) carry it through `childEnv()`, and the native Windows `omg launch` pane command sets it before its `where` check. Caveat: libuv honours the variable for no-shell spawns only from 1.48 (Node 22). On Node 20 the fork's `resolveBareExe()` callers keep resolving against absolute `PATH` entries and `cmd.exe` routes are closed, but full protection needs Node 22+; the Node 22 minimum is planned for v5.20.0.

### Changed

- **The test suite starts the longest files first in CI and in the release suite.** `scripts/ci/duration-sequencer.mjs` now also overrides vitest's `sort()`: within each project (`serial-budget` still runs after `main`) files start longest first by measured duration, unmeasured files first of all. It applies only when `CI` or `OMC_TEST_LPT` is set (the release driver sets it on the full run, not on triage reruns); a plain local `npm test` keeps vitest's failed-first order. That order had started multi-minute factory files 19-23 min into the 5.19.0 and 5.19.4 local release suites, costing about 9-11 min each. Windows reads a new `.github/ci/test-durations.win32.json` (from the 5.19.4 release report) and falls back to the Linux `.github/ci/test-durations.json`; Linux `--shard` balancing is unchanged. `scripts/ci/update-test-durations.mjs` also reads a vitest JSON report such as `.omg/release/<version>-vitest.json`; the release runbook has the refresh command.
- Added the 24 load-flaky tests from both v5.19.4 release suite runs (each failed under full-suite load and passed 3/3 isolated reruns) to `.github/known-flaky-tests.json`, so `omg ship gates` classifies their CI failures as flaky (owner-approved).

### Fixed

- **`omg release` reruns a file-level failure as the whole file.** A failed file with no failing title (its `beforeAll` errored, every test skipped) was reported `real: <file> (passed 0/0 isolated reruns)` and failed the suite, as `src/__tests__/submodule-state-anchor.test.ts` did in v5.19.4's first suite although it passes 8/8 alone. It is now rerun alone as the whole file, `--triage-runs` times, and classified real / mixed / load-flaky like a title (a pass: exit 0, a passed test and no failed one). Zero reruns is never a verdict: classifying one throws, and a recorded 0-run verdict is not reused. The baseline still matches such an entry by its file line; it is never a known-flaky candidate (an entry needs a title).
- **`omg release` keeps its heartbeats during the suite.** v5.19.4's log had no pr heartbeat after 03:47 UTC and never `PR #409 gates green; merge waits for the suite`, though CI was green at 03:50: under `--drive` heartbeats were throttled to one per 5 min across all phases, and both events fell inside the 03:47 one's window. Heartbeats are now throttled per phase, the gate-wait event never is, and a running suite writes `suite running, N min` every 5 min, so `omg progress watch --stall 30m` no longer reports the ~45 min full suite as stalled.
- **`omg release` refuses a foreign CLI.** v5.19.4's first drive ran a global `omg` 5.19.2 against the 5.19.4 checkout, without the CI-beside-the-suite overlap. When the running CLI is not the checkout's own (another install, or a different version or `bridge/cli.cjs`), a run stops with the exact command to use, `node bin/oh-my-copilot.js release <same arguments>`; `--dry-run` only warns and `--allow-foreign-cli` runs it anyway (the `--detach` child inherits the flag). It refuses rather than warns because a detached drive's warning lands in a log nobody reads before the run pushes, merges and tags with the older engine.
- **`omg release` pools triage reruns, reruns over-cap failures by file and notes outside load.** v5.19.4's triage reran 16 titles one at a time (about 18 min). Triage now reruns 3 at a time, never two titles of one file at once; a title passing every pooled rerun is load-flaky, and one failing a pooled rerun gets the usual serial `--triage-runs` reruns alone, which decide as before (a pass is never easier to get). More than 20 new failing titles no longer fail the phase: their files are rerun whole (pooled), up to `--triage-runs` times; a title passing every file rerun is load-flaky (`passed 3/3 whole-file reruns`), the rest are triaged (still more than 20: fail), and a resume keeps the file-rerun verdicts. A timed-out rerun, and every suite child on a stop, is killed with its process tree; the process listing runs asynchronously through an absolute Windows PowerShell path. Suite and triage heartbeats end with `outside load: N node process(es), V vitest`, and outside vitest processes at suite start log a warning (never block); the release runbook gains a Quiet window section.
- **`omg release` triage review fixes.** A whole-file rerun gets three times `--triage-timeout` (a large file no longer times out into a misleading `real`), a timed-out rerun is logged, the triage heartbeat says `triage rerun N/M of <file>, N min` with its own start time, the foreign-CLI check resolves paths with `realpathSync.native` (8.3 short names, subst drives), and the docs note that a file-level baseline entry masks a new setup error in that file.
- **`omg ship gates` gives the flaky verdict again with the sharded CI.** `CI Gate` and the `Test` summary fail whenever a shard fails, and CI Gate's log has an `##[error]` but no `FAIL` line, so a known-flaky shard failure always came out `failed`. A job whose only errors are the ci.yml aggregator lines (`not success or skipped: …`, `test shards: …`) plus its exit code is now set aside when every job it names (CI Gate's keys mapped to check names through ci.yml, `test-shards` to the four shards) is a non-passing, analysed check of the same run, and the verdict comes from those jobs. CI Gate stays a blocker when it fails on its own. `gates --watch` still reruns each run at most once. `omg factory heal` classifies such a run by the failed jobs too (an aggregator failing only beside ignored PR-policy jobs starts no heal; a cancelled or timed-out needed job keeps CI Gate counted), and the factory gates driver and `omg release` get the fix through `watchGates`. A tree-reuse run's single SKIPPED `Test shard ${{ matrix.shard }} of 4` check passes and is never required (now covered by a test). Heal signatures recorded from runs classified by CI Gate or Test will not dedupe with new runs of the same failure, which classify by the shard.

### Tests

- **The longest factory test files are split.** Tests inside a file run serially, so the release suite's wall time was bounded by its longest file: `prepare-gates.test.ts` (2,094 s in the 5.19.4 suite), `engine.test.ts` (1,156 s), `epic-3698-closure-verifier.test.ts` (972 s) and the `engine.ado`, `engine.outcome`, `engine.progress` and `engine.sandbox` files (440-705 s). They are now 24 files split along describe and test boundaries; on the 5.19.4 per-test durations the largest new file is 515 s (`prepare-gates.crash`). Shared setup lives in one harness module per family (`engine-harness.ts`, `prepare-gates-harness.ts`, `engine-{ado,outcome,progress,sandbox}-harness.ts`, `tests/integration/epic-3698-fixtures.ts`). Test count (266), full titles, assertions, timeouts and budgets are unchanged. `.github/ci/test-durations.json` splits each old file's Linux duration over its new files in proportion to their 5.19.4 local per-test time.

# oh-my-copilot v5.19.4

## [5.19.4] - 2026-11-02

Fork **v5.19.4** (from v5.19.3) is a CI, release tooling and test reliability release with no user-facing behaviour changes. `omg release` now overlaps the local suite with the release PR's CI; CI tests each tree once, and a tag only publishes when its tree already passed; the Linux suite runs in four shards; load-flaky and slow tests are fixed, and the wall-time budget tests run serially after the parallel suite. On Windows, `omg release` no longer runs WSL's bash for the suite. This release was published without the live Copilot smoke.

### Changed

- **`omg release`: the release PR's CI runs while the local suite does.** A run that selects `suite` (or `smoke`) and `pr` pushes and opens the release PR right after `commit`, watches its CI while the suite (through a new async exec, so the event loop stays free) and the smoke run, and merges only once CI is green and the suite and smoke passed under the same baseline and load-flaky triage rules. A suite or smoke failure ends the CI wait at its next poll and leaves the PR open and unmerged as `pr: blocked` with the reason (also when the PR was merged outside the release meanwhile); `--from suite` resumes and reuses the PR. Before merging, the gate re-checks that the suite record holds, the smoke rule passes, and the suite's commit, local HEAD and the PR's expected head are one commit; an error escaping the run stops the CI wait beside it. Nothing is pushed early when a skipped smoke would block `pr` anyway, and `--to suite` / `--to smoke` still push nothing. Phase names, records and progress events are unchanged (`pr` now starts before `suite` and finishes after `smoke`; a `PR #N gates green; merge waits for the suite` heartbeat marks the wait). Saves about the release PR's CI time (~18 min of the 5.19.x drives) per release.
- **CI tests each tree once, and a tag only publishes when its tree already passed** (CI speed-up PR 5). A new `Tree evidence` job (`contents: read`, `actions: read`) runs `scripts/ci/tree-reuse.mjs` from a trusted tree (a PR's base commit, so a PR cannot rewrite the lookup, or the pushed `dev`/`main` commit) and looks for an earlier `ci.yml` run on this commit or a same-tree ancestor (the dev merge of a release PR, the main merge of dev, the tag). It accepts a `push` or same-repository `pull_request` run under 14 days old whose latest attempt succeeded in every job and whose `CI Gate` log records the same tree; then Lint, Test, the Windows suite, better-sqlite3, Build (with PreCompact, npm pack, smoke and upgrade), the Multi-repo Path Gates and Version Consistency report SKIPPED under their names, and the log and summary name the source run. `CI Gate` logs `ci-evidence v1 tree=<tree>` only when every job ran and succeeded, so a reusing run never becomes evidence. On a `v*` tag, a separate `Release tree evidence` job (`contents: read`, `actions: read`; the publishing job's permissions are unchanged) checks that the tagged commit is on `origin/main` and its tree has that evidence; only then does the release job skip `npm test` and the subagent-lock bench. A reused release therefore relies on the source run's `Test` job on Node 20, not the release job's Node 24 suite. Build, staging, archive smoke, npm publish with provenance, registry verification, the GitHub Release and `Copilot smoke (tier 2)` are unchanged. Any lookup error runs everything; repo variables `CI_TREE_REUSE=false` and `CI_RELEASE_REUSE=false` turn reuse off, and `workflow_dispatch` always runs.
- **CI shards the Linux test suite four ways** (CI speed-up PR 2). Four `Test shard <i> of 4` jobs each run `npm test -- --run --shard=<i>/4`, split by measured file cost (import plus test time, longest first onto the lightest shard) through `scripts/ci/duration-sequencer.mjs` reading `.github/ci/test-durations.json`; without that file vitest's own split applies. The job names avoid a slash because `gh run view --job --log` reports a slashed job's steps as UNKNOWN STEP. The required `Test` check is now a summary job that merges the shard blob reports (so its log keeps every `FAIL` line for known-flaky attribution), fails when any shard failed, was cancelled or left no report, uploads the merged JSON report and a per-file durations report (`scripts/ci/durations-reporter.mjs`), and runs the subagent-lock bench. `scripts/ci/update-test-durations.mjs` refreshes the duration file. A re-run shard overwrites its blob artifact. When `Tree evidence` reuses a tree, the shards and `Test` report SKIPPED. The Windows path suite's file list moved to `.github/ci/windows-path-suite.txt`.
- **Wall-time budget tests run serially after the parallel suite.** `vitest.config.ts` splits the suite into two projects: `main` (parallel as before) and `serial-budget` (`run-cjs-graceful-fallback`, `run-cjs-windows-stdio-contract`, `run-cjs-generic-timeout`, `run-cjs-session-end-budget`, `session-end-process-exit`, `windows-prompt-hook-runner`, `git-guardrails-hook`), which runs one file at a time after `main` in every run and every CI shard (`sequence.groupOrder: 1`). Those files assert run.cjs's production cushions (the 500 ms Windows inner timeout, fail-closed SessionEnd budgets and the detached worker action budget, grandchild reap deadlines) and missed them on a loaded host; budgets and assertions are unchanged. Every file still runs exactly once in `npm test` and across the four CI shards; a small config plugin passes a CLI `--exclude` (the `tests/perf/**` of `npm test` and `omg release`) on to both projects, which vitest does not do by itself. Test output now prefixes each file with `|main|` or `|serial-budget|` (with colour on, as in CI, the project name on a coloured background); the `FAIL` line parser in `src/ship/gates.ts` (behind known-flaky attribution, `omg factory heal`, the factory gates driver and `omg release`) accepts both label forms and unlabelled lines. JSON report file names and test titles are unchanged.
- **CI: the two artifact-policy checks no longer email failures on fork PRs.** `Generated Artifact Authorization` is skipped when the repository owner is `RobinNorberg`, and `No Committed Build Artifacts` is `continue-on-error`, because the fork commits `dist/` and `bridge/` by design. Neither check is required and CI Gate does not depend on them.

### Fixed

- **`omg release` on Windows: the suite no longer runs WSL's bash.** Started from PowerShell, `bash` resolved to `C:\Windows\System32\bash.exe` (WSL) and 94 tests failed with exit 127. When the first `bash.exe` on PATH is the WSL launcher (or there is none), the suite's children get Git for Windows' `bin` first on PATH (found from `git --exec-path` on an absolute git, else the default install dirs; `usr\bin` only when no `bin` has a bash, with a log line); without a Git bash the suite refuses to start with a clear message.

### Tests

- **Load-flaky tests no longer depend on host load** (CI speed-up goal 4). Root causes from the v5.19.x release suites and CI logs, and their fixes:
  - The runtime-cli touched-admission deadline compared a sub-millisecond birthtime to a whole-millisecond `Date.now()`; it now rounds the deadline up to the birthtime.
  - The ralplan subagent-bypass and requested_at-freshness tests freeze the clock, since a slow first check outlived the 5 s recency window or the 1 s skew margin.
  - Lookout and the hook-bridge overhead checks measure the worker's CPU time instead of wall time; the hook-bridge check keeps a 5 s (scaled) wall bound beside it.
  - The stale-transcript Stop test waits for a NODE_ENV=test signal (`OMC_WORKFLOW_TEST_ADVANCE_SIGNAL_PATH`) from `persistent-mode.mjs` instead of sleeping 1 s; the signal opens with `wx` inside try/catch, so it never truncates a file or fails the Stop hook.
  - The Jev cleanup tests no longer give the resolver child 600 ms to start; the malformed-lock SessionStart check compares against a baseline run instead of a fixed 2400 ms.
  - The early-close stdio contract cases declare a 30 s hook budget, so a slow start cannot pass for an inner-timeout wait, and measure from the consumer close or above a baseline run.
  - The detached SessionEnd worker and Volta-shim waits got the CI window; the SessionEnd worker wait's hard ceiling is floored at two 10 s progress windows, and a new revision never shortens the window.
  - The factory engine suites (a few hundred real git processes per run) got a hang-bound timeout.
- **Slow tests:** `inventory-graph-drift` runs its independent generator spawns concurrently (65.6 s to 31.2 s locally), and the `copilot-sdk-driver` fake reports the MCP server the test names instead of waiting out the 20 s connect window (25.7 s to 5.3 s).

# oh-my-copilot v5.19.3

## [5.19.3] - 2026-11-01

Fork **v5.19.3** (from v5.19.2) is a Windows security release with a skill-name fix for Copilot CLI. On Windows, a repository could plant an executable or `.cmd` shim (`git`, `gh`, `npm`, `node`, `omg`) that oh-my-copilot ran as the user: during `/omc-setup`, in the `omg factory` / `omg ship` / `omg port` runner, in `copilot_run` and in the team host git. Every published version through v5.19.2 is affected, on Windows only; Linux and macOS are not. On Node 20 only the factory/ship/port runner and the team host git are protected, so use Node 22+ on Windows. **Behaviour change:** a bare repo-local `gradlew` or `build.bat` run through cmd under oh-my-copilot now needs `.\gradlew`. **Copilot users:** skills are now invoked by their bare name (`/omc-setup`, `/ralph`) on Copilot CLI 1.0.66 and later; `/oh-my-copilot:<name>` stays the form on Claude Code. Unattended factory paths refuse a skill name another skill shadows or that cannot be verified. Also: omc-setup checks moved from inline `node -e` to `scripts/setup-config.mjs`, a field-testing guide, and a faster CI. This release was published without the live Copilot smoke (quota).

### Security

- **`/oh-my-copilot:omc-setup` on Windows: a repository can no longer plant `npm.cmd`, `omg.cmd`, `bd.cmd`, `br.cmd` or `gh.cmd` and have setup run it.** Setup's version check, CLI check and install, task-tool detection and repo star spawned those commands through cmd.exe with the project as cwd, and cmd.exe searches the current directory before PATH, so a planted shim in the project ran as the user. Every published version through v5.19.2 is affected, on Windows only, while `/oh-my-copilot:omc-setup` runs in an untrusted repository. The commands now run from the home directory with `NoDefaultCurrentDirectoryInExePath=1` (any inherited case variant is replaced), and on Windows as one command line instead of `shell: true` with an argument array (DEP0190).
- **Windows: oh-my-copilot's own processes no longer run an executable planted in the project folder or a lane worktree.** A command spawned by bare name (`git`, `gh`, `node`, `npm`) is looked up in the current directory before `PATH` on Windows, so a repository's `git.exe` (directly) or `git.cmd` (through cmd.exe) could run as the user. Every published version through v5.19.2 is affected, on Windows only. The `omg` launcher, the Copilot hook dispatcher and its `--require` preload, and the omc-setup scripts (`setup-claude-md.mjs`, `setup-config.mjs`, `setup-progress.mjs`) now set `NoDefaultCurrentDirectoryInExePath=1` before anything spawns; so do the `omg factory` / `omg ship` / `omg port` command runner (every engine git, gh and az call) and the `copilot_run` host, whose sandboxed sessions get the variable in their allowlisted environment. The psmux/cmd.exe worker fallback sets it in its command line too. libuv honours the variable for no-shell spawns only from 1.48 (Node 22+); on Node 20 a bare no-shell spawn still searches the current directory with it set, so `omg ship`/`omg factory` (`defaultExec`) and the `copilot_run` host git now resolve a bare name to an absolute path from absolute `PATH` entries first (`.cmd`/`.bat` are left to cmd.exe, which honours the variable on every version). **Behaviour change:** a bare repo-local `.cmd`/`.bat` (`gradlew`, `mvnw`, `build.bat`) run through cmd under oh-my-copilot (a factory lane gate, a `ralph` feedback command, a team worker) must be called as `.\gradlew`; PowerShell and Git Bash are unaffected, and the factory and ralph prompts now say so. `omg ralph` map mode (gh and git through `map-ingest`/`map-run`) is covered when started through the `omg` launcher. **Node 20 caveat:** on Node 20 (libuv < 1.48) the variable does not protect no-shell spawns at all. Only `defaultExec` (factory/ship/port) and the team host git (worktree creation and every `runHostGit` call) are protected there, through PATH-only resolution; every other bare spawn stays exposed on Node 20, so use Node 22+ on Windows. The unhardened `omg-cli` entry stays exposed until the shared half (`omg-cli`, `scripts/run.cjs`, the MCP servers, the team runtime, the HUD) lands upstream.

### Added

- **Field testing by a remote Copilot CLI agent.** `docs/FIELD-TESTING.md` is the standalone guide for an agent that tests the published package on a second Windows computer: ground rules with their reasons (published version only, never merge or force-push, `field/*` branches only, no edits to rulesets, `.github/known-flaky-tests.json`, workflows or release files, no secrets or identities, cleanup of its own `omg-acc-` acceptance runs only, ask before spending Copilot credits), setup with a minimal fine-grained token, the ADO acceptance flow, the factory on GitHub and Azure DevOps, Windows team workers, record and replay, filing and scrubbing findings, small fixes as draft PRs, and how captures and cassettes come in. Adds the `Field report` issue form (`.github/ISSUE_TEMPLATE/field-report.yml`, label `field`), the labels `field`, `field:ado`, `field:windows`, `field:needs-repro` and `field:fix-in-progress`, a "Field testing" section in `AGENTS.md`, and a ready-to-paste first prompt (`docs/field-testing-first-prompt.md`). The agent never adds `--yes` or runs `--phase all` on its own (enqueue runs as a `--dry-run` first and the trust diff goes to the maintainer), stops on a failed acceptance phase with the manifest's pending line, keeps the guide on a `dev` clone and runs scripts from a second clone at its version tag, and treats tier 2 without `--sdk-static`/`--replay` and `factory poll` with `autoStart` on as paid. CONTRIBUTING.md §6 and §8 get "On this fork" notes (committed `dist`/`bridge`, no force-push), and the stale bot exempts issues and PRs labelled `field`.

### Changed

- **CI builds once and caches `node_modules`** (CI speed-up PR 1). `Build` no longer waits for Lint and Test; it uploads a `build-output` artifact (the built tree, the `npm pack --ignore-scripts` tarball and a sha256 manifest) that PreCompact restore, npm pack, the Copilot smoke and the upgrade test use instead of their own `npm run build`. A composite action, `.github/actions/deps`, restores `node_modules` keyed on OS, arch, Node major and `package-lock.json` and runs `npm ci` only on a miss; only pushes to `dev`/`main` and schedules save it, and `setup-node`'s per-ref npm cache is gone. The PreCompact, better-sqlite3 and Multi-repo Path Gate matrices are unrolled into literally named jobs (same check names), `omg update + session-start hook` moved from `upgrade-test.yml` into `ci.yml` under the same name, and a new `CI Gate` job fails when any blocking job failed or was cancelled.

### Fixed

- **Skill slash names follow the host.** Copilot CLI (1.0.66 and later; verified on 1.0.105) registers plugin skills by their bare name (`/ralph`, `/omc-setup`) and rejects `/oh-my-copilot:<name>` as an unknown command, so the docs, the agent text and the prompts OMC writes (stop and continuation messages, magic-keyword routing, harbor and factory links, intake sweeps, hints) used a form Copilot refuses. A new `skillSlash(name, host)` (`src/utils/skill-slash.ts`, twin `scripts/lib/skill-slash.mjs` for hook scripts) writes `/<name>` on Copilot and `/oh-my-copilot:<name>` on Claude Code. Unattended Copilot sessions (factory listener, `omg intake`, SessionEnd chain links) check the name once per process with the free `copilot skill list --json`: a plugin-name collision that leaves only `oh-my-copilot:<name>` uses that, a missing name logs a warning, and a name another skill holds (a project or user skill, or another plugin's skill of the same name) is refused: the listener audits and skips the event, `omg intake` refuses the sweep, and a chain link fails as `route-unknown` with `skill-shadowed:<name>`. The probe runs the binary a link spawns, found on PATH only (a `copilot` planted in the project directory is never run; an npm `copilot.cmd` shim runs through `%SystemRoot%\System32\cmd.exe`), with a 5 s timeout; when no binary resolves on PATH an unattended session refuses with `skill-unverifiable:<name>`, and when the probe runs but fails the bare name goes out. On Claude Code, chain links (`resolveChainSkill`) now spawn bundled skills as `/oh-my-copilot:<name>` instead of the bare `/<name>`: that is the name Claude Code registers for plugin skills. Docs and skills write the bare form with an "On Claude Code: `/oh-my-copilot:<name>`" note, and `/plan`/`/review` references now name the registered `omc-plan`/`omc-review` skills (bare `/plan` and `/review` are Copilot's own commands). The keyword detector and the echo guards still accept both forms.
- **omc-setup checks run through `scripts/setup-config.mjs` instead of inline `node -e`** (#392), so setup works on hosts that refuse inline interpreter code. The script is hardened:
  - `merge-json` only accepts `settings.json`; any other name (an ADS suffix, a drive-relative path, `NUL`, a traversal) is refused before a file is opened.
  - `copy-rules` refuses a symlinked or junctioned `.claude`, `.claude/rules` or rule file, and writes each rule through a temp file and a rename.
  - JSON patches skip `__proto__`, `constructor` and `prototype` keys; a config file holding an array, `null` or a scalar is refused unmodified.
  - `set-task-tool` accepts only `builtin`, `beads` and `beads-rust`; `update-check` prints a version from `.omc-version.json` or the plugin cache only when it is a well-formed semver.

# oh-my-copilot v5.19.2

## [5.19.2] - 2026-11-01

Fork **v5.19.2** (from v5.19.1) is a security release for team workers on
Windows. Every published version up to and including v5.19.1 is affected:
when team workers launched an npm-installed provider on Windows, a repository
containing a planted `node.cmd` (or `node.exe`, `node.com`, `node.bat`), or a
planted `git.exe` reached by a provider's child process, could run code as the
user at worker launch, before any provider sandbox or approval. Linux and
macOS are not affected. Update if you use `omg team` workers on Windows with
repositories you do not fully trust. Like v5.19.1, this release was published
without the live Copilot smoke (the account's Copilot quota is exhausted).

### Security

- **Team workers on Windows: a provider can no longer run a `node.cmd` (or `git.exe`) planted in the worker cwd.** An npm-installed `codex.cmd`, `copilot.cmd` or `claude.cmd` shim without a `node.exe` beside it (the normal global install; pnpm and yarn shims behave the same) runs a bare `node`, and cmd.exe searches the current directory before PATH. The worker supervisor ran it with the repo or worktree as cwd, so a repo containing `node.cmd`, `node.exe`, `node.com` or `node.bat` got it executed as the user at worker launch, before any provider sandbox or approval. Every Windows provider launch (the supervisor on every route, and the activation-gate cmd route) now sets `NoDefaultCurrentDirectoryInExePath=1`, so `.exe` providers and their child processes (a bare `spawn('git')` in the repo) are covered too; a provider-supplied value of that name is dropped. The supervisor also refuses any argv[0] that is not an existing fully qualified path with `worker_launch_provider_executable_invalid`. Behaviour change: under worker providers, a bare repo-local command such as `gradlew`, `mvnw` or `build.bat` no longer resolves from cmd or a Node spawn without `.\`; PowerShell is unaffected.

# oh-my-copilot v5.19.1

## [5.19.1] - 2026-10-31

Fork **v5.19.1** (from v5.19.0) is the first published release of the
v5.19.0 work, plus a build fix and three Azure DevOps parity features. The
v5.19.0 tag exists but was never published: its release job failed because
the build rewrote `.omg/projection-manifest.json`, a runtime file committed
by mistake, which made the inventory drift check fail. This release ships
everything listed under v5.19.0 below. New on top of it: `omg factory poll`,
a polling loop for GitHub and Azure DevOps; `omg factory heal` and the
ci-heal run on Azure DevOps; and `factory.intake.autoStart`, which lets poll
start `omg factory run --next` on an idle tick. This release was published
without the live Copilot smoke (the account's Copilot quota is exhausted).
The Azure DevOps parts are fixture-tested only and have not been run against
a live Azure DevOps org. The shipped `launch` and `harbor`
skills and `docs/shipyard.md` still treat factory mode as GitHub-only, so
launch delivers through Team on Azure DevOps.

### Added

#### Azure DevOps parity

- **`omg factory poll`.** A foreground polling loop for GitHub and Azure
  DevOps, for where webhooks cannot reach (ADO service hooks need a public
  endpoint):
  `omg factory poll [--interval 5m] [--once] [--no-heal] [--no-intake] [--no-prs] [--json]`.
  Each tick runs the heal scan (only with the heal capability; still skipped
  on Azure DevOps), reports new intake items with their check bucket, prints
  the resume hint for a PR a human completed or abandoned, counts the active
  and pending human review threads on Azure DevOps (new
  `ForgeReviews.listThreads`, route `git.pullRequestThreads.GET`; system
  threads and the factory's own are left out), and prints the board rows
  that changed. `--once --json` prints one tick; its `idle` is advisory and
  false while a run state is unreadable or fails its integrity seal. A tick
  never spawns anything and never writes to the tracker or forge (check's
  read guard); the only exception is the run that `factory.intake.autoStart`
  starts. One poller per repository, with a heartbeat each tick (an owner
  silent for 2 h is taken over); SIGINT ends the loop after the tick. The
  interval is 5 min by default with a 2 min floor, and doubles up to 60 min
  after a rate-limited tick (`TF400733`, HTTP 429).
- **`factory.intake.autoStart` for `omg factory poll`.** One key for GitHub
  and Azure DevOps, off by default. When it is on, an idle tick starts at
  most one `omg factory run --next --json` as a child `omg` process and
  waits for it. The tick must be idle, with a successful intake read and no
  rate limit. A run state that is unreadable or fails its integrity seal
  makes the tick not idle. `idle` is only advisory: right before the start,
  poll claims the engine's run lock atomically, and a refusal skips the
  tick. There must also be budget headroom: the `factory.run` limits
  resolve, and the AI credits are below `budget.softLimit`. The budget gate
  fails closed. It reads `budget.softLimit` from the user config, then the
  base branch. The working tree can only lower it. A missing trusted limit,
  a corrupt ledger or `OMC_BUDGET_GOVERNOR=0` blocks the start. The tick
  JSON (`autoStart`, with `parsed`), the text output and the poll audit
  record whether a run started, the item it took and its exit code. An
  unreadable outcome shows as `outcome unreadable`. The run has a wall-clock
  limit taken from the `factory.run` limits (SIGTERM, then SIGKILL, sent to
  the whole process group on POSIX; on Windows only the engine process is
  reached), and poll forwards its stop signals to it. A tick warns when a
  budget ledger an earlier tick saw has disappeared. Poll never starts the
  listener chain, `heal run` or `heal approve`. The key is read only from
  the user config and the base branch's `.copilot/omg.jsonc`. A working-tree
  value is ignored with a warning, as with `factory.progress`.
- **`omg factory heal` and the ci-heal run on Azure DevOps.** With a trusted
  `factory.heal.pipeline` on the base branch (capabilities.heal),
  `heal scan|run|approve|cancel` read the pipeline's builds through the heal
  guard's `read` policy, whose context is built from the same resolved
  config as the CI reads and lists the builds of that pipeline only; without
  the key heal refuses and names it. `heal status` and `close` need no forge
  wiring, and `heal cancel` still records the cancel request when the key is
  gone or az is broken (az is resolved on first use). `heal approve` runs
  the ci-heal run on the Azure DevOps forge: the repository url comes from
  the forge, the draft PR has a fixed title, no work item link and
  build-page run links, and the run parks at the human merge with the
  head-pinned merge body. ci-heal never merges or completes a PR.
- **`omg factory setup --heal-pipeline <id>|none`.** An optional heal
  pipeline pick on Azure DevOps (also a choice on a TTY) that offers only
  build definitions of the forge repository (the `repositoryId` query is the
  GUID the forge repository answers) and writes `factory.heal.pipeline` to
  `.copilot/omg.jsonc`, which counts once committed on the base branch.

### Changed

- **`omg factory poll`'s heal tick runs on Azure DevOps.** With
  `factory.heal.pipeline` set, it classifies red builds of that pipeline
  through `omg factory heal scan`'s own wiring: the `read` policy, GETs only,
  `definitions` pinned to the configured pipeline. It writes heal state and
  the ledger as `heal scan` does. Without a pipeline the tick is skipped with
  `heal scan`'s message.
- **`omg factory listen` on Azure DevOps points at `omg factory poll`.**
- **`TF400733` is a transient Azure DevOps error**, so gate polls retry it.
- **Factory PR comments on Azure Repos end with a hidden marker line**,
  `<!-- omg-factory: comment -->`, so poll can leave them out of the review
  thread count. GitHub comments are unchanged.

### Fixed

- **A build no longer breaks the release's inventory check.**
  `.omg/projection-manifest.json` is gitignored runtime state that a commit
  after v5.18.2 force-added. `npm run build` rewrites its `generatedAt`, and
  the release job builds before it tests, so the inventory baseline was
  stale and `tests/lint/inventory-graph-drift.test.ts` failed (the v5.19.0
  tag run). The file is untracked again, and the new
  `tests/lint/omg-runtime-untracked.test.ts` fails when git tracks anything
  under `.omg/` except `.omg/skills/`. The same commit had also force-added
  `.claude/settings.local.json`, a personal permissions file with no
  secrets; it is untracked too.

# oh-my-copilot v5.19.0

## [5.19.0] - 2026-10-31

Fork **v5.19.0** (from v5.18.2) is a feature release that connects the
shipyard skills to `omg factory` and brings Azure DevOps closer to parity
with GitHub. Harbor now takes factory intake. Launch pushes its signed
tickets to the tracker with `omg factory enqueue`, and
`omg factory run --next` delivers them in dependency order. The engine
posts outcome comments on each item and rollup lines on its spec. Azure
DevOps gains `enqueue`, `omg factory board` and the groundwork for heal
over Azure Pipelines. Routes to the retired `diagnose` skill and to captain
skills are refused. Like v5.18.2, this release was published without the
live Copilot smoke (the account's Copilot quota is exhausted). The Azure
DevOps parts are fixture-tested only and have not been run against a live
Azure DevOps org. `omg factory heal scan` on Azure DevOps is still refused;
that work is in progress. `omg factory poll` and `factory.intake.autoStart`
are not in this release. The shipped `launch` and `harbor` skills and
`docs/shipyard.md` still treat factory mode as GitHub-only, so launch
delivers through Team on Azure DevOps.

### Security

- **Tracker writes on GitHub are allowed only for `omg factory enqueue`.**
  The factory guard now accepts creating an issue, editing its title, body
  and labels, and finding issues by their `shipyard-key: <spec>/<key>`
  footer, but only with enqueue's write context and each as one exact shape:
  `gh issue create`, `gh issue edit` and `gh issue list --search`, pinned to
  the configured repository with `--repo`. Bodies go only through
  `--body-file` from the caller's own directory, and labels come from an
  allowlist (never `factory:*`). `gh api` stays refused, and nothing closes,
  deletes, transfers or locks an issue. `omg factory run` and
  `omg factory check` still refuse all three.
- **Tracker writes on Azure DevOps are allowed only for
  `omg factory enqueue`.** Enqueue can create a work item of the first
  `factory.intake.itemTypes` type, update its title, description, acceptance
  criteria, priority and tags, link it to its parent (`Hierarchy-Reverse`)
  or a predecessor (`Dependency-Reverse`), and find work items by their
  `shipyard-key:` footer. These go through `az devops invoke` on two routes
  only, `wit/workItems` `POST` and `PATCH`, with JSON-patch `add` ops on an
  allowlist of paths. Description and acceptance criteria are escaped HTML
  that the adapter builds, and the guard accepts no other markup. Links take
  those two types only and must point to work items in the forge org. Tags
  never use `factory:` or `harbor:`. Nothing removes a field, a link or a
  work item. The factory guard allows these writes only with enqueue's write
  context, so `omg factory run`, `omg factory check` and `omg ship` still
  refuse them.
- **The factory listener and the SessionEnd chain reject invalid issue
  numbers.** A webhook whose issue number is not a positive safe integer (a
  string, a negative number, a fraction, zero or a huge value) is an audited
  `204` discard ("invalid issue number") and spawns nothing. The chain
  tracker refuses such a number before it spawns the next link.

### Added

#### Shipyard and factory

- **`omg factory check --parent <spec>`** checks a spec's children (the
  GitHub task list `- [ ] #n`, or the Azure DevOps child links) with their
  readiness. The `--json` shape is unchanged (`schemaVersion` 1).
- **Forge items carry their parent**: a GitHub `Part of #n` line, or an Azure
  DevOps parent link (`Hierarchy-Reverse`).
- **`omg factory run --next [--parent <spec>]`** runs the first runnable item
  in `omg factory check` order (priority, then id) among the spec's children
  or the intake source. A run parked at `blocked-by` is resumed once its
  dependencies are satisfied; nothing runnable exits 0 with the bucket counts.
- **`omg factory enqueue --spec <id> --file <tickets.json> [--dry-run]
  [--json]`** (GitHub) pushes launch's approved tickets to the tracker as
  children of the spec: one issue per ticket with its Acceptance criteria,
  `Part of #<spec>` and `Blocked by #n` lines and a `shipyard-key:` footer,
  plus a task list in the spec body. The ticket file is validated strictly
  (unknown fields, duplicate keys, cycles, AC limits) before anything is
  written. A re-run is idempotent: unchanged items are not written, items
  already claimed by a factory run are never edited, and items whose key left
  the file are reported, never closed. Keys on issues by untrusted authors
  are ignored. Model-written text is neutralized before it is posted:
  mentions and cross-repository references go into code spans, and
  `omg-plan:` lines, Acceptance-criteria headings and edge lines are escaped.
  It ends with `omg factory check --parent <spec> --mark --yes`; the launch C3
  signature confirms that and the intake label.
- **`omg factory enqueue` on Azure DevOps.** Tickets become work items of the
  first `factory.intake.itemTypes` type, with the criteria in the
  acceptance-criteria field, the priority field, a parent link to the spec and
  a predecessor link per edge. An `area-tag` intake source gives each new item
  its tag and area path; enqueue never sets a board column or a state, and
  warns when the intake source needs one. Trust is the creator in
  `factory.forge.azureDevOps.trustedAuthors` (user config). Mentions and
  work item links in model text are neutralized. Exit 5 is now only for an
  unsupported forge. A trusted in-project work item that carries the spec's
  key footer but has no parent counts as a holder: enqueue edits it and links
  it to the spec, which recovers a failed parent link.
- **Outcome comments and parent rollup lines.** When an `omg factory run`
  parks at the merge gate, the engine posts a rollup line on the item's
  parent spec. When the run ends as `merged`, `cancelled` or `failed`, it
  also posts an outcome comment on the item: the PR, and for a merge the
  review rounds, the gates, the AI credits and the human gates; otherwise
  the reason and `omg factory run status <n>`. Each post carries a hidden
  marker for (child, event, head), so the engine posts it once, even after a
  crash or when the run state lost its record. The marker counts only as the
  last line of a trusted comment. The spec body is never edited. A failed
  post is a warning and never blocks or changes a transition. CI heal runs
  post nothing.
- **`omg factory init --check` and `--migrate`.** `--check` prints every
  route of `.omg/factory-routes.json` with its status and replacement
  (read-only; exit 1 when a route would halt the chain). `--migrate` writes
  `factory-routes.json.bak-<UTC timestamp>` first, then drops the captain and
  retired routes and turns `success:intake` → `intent` into → `harbor`; it
  asks on a terminal and needs `--yes` without one.

#### Azure DevOps parity

- **`omg factory board`.** A read-only view of intake items, their factory
  runs and their tracker stages, on GitHub and Azure DevOps. Items without a
  run are grouped by check bucket; runs sit in the column of their expected
  stage, with the gate, lane, credits, PR, head and latest verdict. Flags:
  `drift` (a human moved the card), `unsynced` (a progress write is pending),
  `seal!` (the run state fails its integrity check) and `stale` (no change
  for 24 hours). `--parent <spec>` shows a spec's children, runs outside the
  source get their own section, and `--no-check` reads Azure DevOps items in
  one batched `wit/workitems?ids=` GET (the new optional
  `ForgeTracker.peekItems`). It runs on `omg factory check`'s read guard with
  no marker, so every write is refused. `--json` has schemaVersion 1.
- **Azure Pipelines CI history for heal (groundwork).** The Azure DevOps forge
  gets a `ForgeCi` over the build definition that `factory.heal.pipeline:
  { definitionId }` names: CI builds of the base branch (`individualCI` and
  `batchedCI`), pull request builds with their recorded head (a build without
  one is dropped, never guessed), the newest attempt of each job with its
  failed tasks, and the job log (or the failed task logs). The rerun is a
  human step on the build page and is never issued. `factory.heal.pipeline`
  is read only from the user config or the base branch; a working-tree value
  is ignored with a warning. Set it on the base branch, since the user config
  is shared across repositories. Builds of another repository, push builds
  of another branch or of a tag are dropped, and the failed task logs are
  read only up to the log cap. `capabilities.heal` is true only with a
  pipeline. The heal guard sends `az` to the Azure DevOps guard with a new
  `read` policy that refuses every non-GET route. `heal scan` on Azure
  DevOps stays refused until the follow-up PR.

### Changed

#### Shipyard and factory

- **Listener intake goes to harbor, not intent.** An issue labeled `intake`
  now spawns a headless `/oh-my-copilot:harbor look at #<n>` session (English
  prompt) instead of an intent session with a Chinese prompt, and the default
  narrow route table (`omg factory init`) is `success:intake` → `harbor`. The
  listener no longer writes the `needs-review` / `failed` labels, which are
  outside harbor's label set. A stalled chain link is flagged with
  `harbor:for-maintainer` instead of `harbor:need-info` ("waiting on the
  reporter"). `omg factory init` now requires the yard faces `CLAUDE.md` and
  `GLOSSARY.md` (from `/oh-my-copilot:drydock`) instead of `docs/design/`.
- **The shipyard skills hand delivery to `omg factory`.** Harbor reads
  `omg factory check <n> --json` as a read-only fact when it classifies a
  ship, routes accepted work (a single slice included) to launch, and never
  runs `enqueue` or passes `--mark`. Launch picks factory mode in Phase 3
  when `omg factory check --parent <spec>` works on a GitHub forge (`--team`
  keeps Team delivery). In factory mode it writes a ticket file, signs C3 on
  the `omg factory enqueue --dry-run` output, enqueues, loops on
  `omg factory run --next --parent <spec> --json`, and starts closeout only
  when every child is closed or merged. `docs/shipyard.md` gains a
  "Shipyard and the factory" section with the stage-by-stage handoff.
- **`omg factory run` parks at `blocked-by` until dependencies are
  satisfied.** An item with `Depends on #n` / `Blocked by #n` lines, or Azure
  DevOps Predecessor links, waits at the intake gate `blocked-by` until each
  dependency is closed, its factory PR merged into the base, or its run
  merged. An item that depends on itself parks with `blocked-by:self`
  (`omg factory check` reports it the same way) instead of waiting forever.
- **A dependency whose factory PR merged counts as satisfied.** `omg factory
  check` no longer reports `depends-on:#n` when issue `#n` is still open but
  a PR from `factory/issue-<n>` was merged into the base, or its factory run
  is `merged`. With `ship.base: dev`, `Closes #n` never closed the issue, so
  dependents stayed blocked until a release. The lookup is one new read:
  `gh pr list --head factory/issue-<n> --base <base> --state merged --json
  number`, and on Azure DevOps a pull request search with
  `searchCriteria.status=completed` and `searchCriteria.targetRefName`
  (allowed by the ADO guard as a GET only).
- **Two-axis factory review.** When the base commit of an `omg factory run`
  has `docs/standards/`, the review lane reviews on a spec axis (the diff
  against the plan) and a standards axis (the diff against the matching
  `docs/standards/` volume, read at the base). Each finding names its
  `axis`, a `blocker` or `major` on either axis fails the verdict, the PR
  comment gains an `Axis` column, and the fix lane sees each finding's axis.
  Without `docs/standards/` the review prompt is byte-identical to before.
- **`omg factory status` is now `omg factory chain status`.** The old name
  stays as an alias, so scripts keep working; it no longer reads like
  `omg factory run status <issue>`.

#### Azure DevOps parity

- **The Azure DevOps live acceptance script walks the shipyard–factory flow**
  (`scripts/ado-acceptance.mjs`, maintainers only). `create` makes a spec work
  item instead of one User Story per backlog ticket. A new `enqueue` phase
  prints the user-config `factory.forge.azureDevOps.trustedAuthors` change and
  asks before it adds the spec's creator (`--yes` confirms). It then sends the
  `BACKLOG.md` tickets through `omg factory enqueue`: `--dry-run`, a
  signature, the real enqueue, and a re-run that must find every ticket
  unchanged. `exercise` checks `omg factory check --parent` and the
  predecessor ordering, and picks with `omg factory run --next --parent`
  (real only with `--with-lanes`). It then checks the merge gate comment, the
  spec's rollup line, and that no PR of the run is `completed`. Cleanup lists
  the trustedAuthors the run added, and one whose setup did not finish as
  "may have been added". enqueue records into its own `recorded-enqueue/`, so
  exercise's progress check sees only a `System.State` PATCH of the run's
  item. The y/N prompt reads the terminal through `isatty(0)` (it no longer
  fails silently on Linux and macOS), and a failed enqueue keeps its warnings.

#### Docs

- **README skills guide.** The README now explains how to use the current
  skill set, with every slash command in its namespaced form
  (`/oh-my-copilot:<name>`), colored category badges, and no stars chart.

### Fixed

- **The listener no longer starts a billed session for a nonexistent
  `diagnose` skill on CI failures.** A failed `check_suite` webhook is now
  an audited `204` discard ("CI failures are healed from workflow_run"); only
  failed push runs of `ci.yml` on the dev branch reach the heal queue (via
  `workflow_run`), and the next `omg factory heal scan` processes them;
  failures on other branches or workflows are no longer acted on by the
  listener (run `omg factory heal scan` manually). `omg factory init
  --no-narrow`, whose full template routed `success:launch` to the same
  missing skill, now refuses (exit 1, nothing written) and points at
  `omg factory run <issue>`. The default narrow table is unchanged. An existing
  `.omg/factory-routes.json` created with the old full template no longer
  spawns those links: the chain refuses them (next entry), and
  `omg factory init --migrate` removes them.
- **The SessionEnd chain refuses routes to captain and retired skills.** A
  route to `launch`, `ask-navigator`, `loft` or `drydock` (human checkpoints)
  or to `diagnose` (retired) halts the chain with decision and stop marker
  `route-retired:<skill>` and spawns nothing, whatever the gate says. Case,
  whitespace, a leading `/` and a `plugin:` prefix do not get past it. A
  route to `intent` still spawns but records `route-deprecated:intent`. A
  route to a skill that is neither bundled nor a project skill halts with
  `route-unknown:<skill>`. Skills are matched by their registered
  (frontmatter) name, so `plan` halts with a `did you mean omc-plan` hint; a
  bundled skill spawns as `/oh-my-copilot:<name>` on Copilot CLI. The spawn
  step re-checks every rule, so a job queued or a closeout stored before the
  upgrade cannot spawn a refused skill either. The watchdog treats
  `route-retired:*` and `route-unknown:*` closeouts as halted, not stalled.
  `omg factory init --migrate` refuses a symlinked routes file.
- **`omg ralph from-map` now reads the navigator's ticket types.**
  `map-frontier` took types only from `wayfinder:<type>` labels, but
  `ask-navigator` writes them in the issue body (`Type: research`), so every
  navigator ticket was human-gated. A body `Type: <type>` line is now read
  (`loft` counts as `prototype`, human-gated) and labels still work; when
  label and body disagree the more restrictive type wins, and a body type
  alone grants auto only on a native sub-issue of the map.

# oh-my-copilot v5.18.2

## [5.18.2] - 2026-10-30

Fork **v5.18.2** (from v5.18.1) is a security and fix release for factory
lanes, `copilot_run` jobs and pane team workers, with Azure DevOps parity
fixes and the groundwork for Copilot record/replay smokes. A lane's file
tools can no longer write a worktree's `.git`, the common git dir is
snapshotted and checked after each job, job branches can no longer be turned
into a symref that moves `main`, and pane workers refuse credential-named
passthrough variables. One gap is accepted and remains: Copilot's built-in
file write and edit tools still run outside the sandbox, so a race between
the write check and the write is still an arbitrary-file-write window. The
git dir snapshot detects tampering; it is not a boundary. Like v5.18.1, this
release was published without the live Copilot smoke (the account's Copilot
quota is exhausted). No recorded cassettes ship yet, so the replay path is
covered by unit tests with a fake client only.

### Security

- **SDK sessions can no longer write `.git` through the file tools.** The
  built-in file tools run outside the OS sandbox, and the permission handler
  approved any write under the worktree. A factory lane (or an SDK team
  worker) could rewrite the worktree's `.git` gitfile to name a git dir with
  `core.fsmonitor`, which the next unhardened git run by the runtime or a
  plugin hook executed outside the sandbox. A write to any path with a `.git`
  segment is now refused:
  - as given and after resolving links;
  - case-folded, with trailing dots and spaces stripped;
  - including 8.3 short names (`GIT~1`) and NTFS alternate data streams (any
    `:` past the drive letter).

  The permission handler also refuses a write through a link segment that
  resolves outside the worktree, or that dangles when it decides.
- **A file-tool write swapped into the common git dir is detected and fails
  the job.** The sandboxed shell could replace an approved dir with a
  junction to the common git dir before the unsandboxed file tool wrote,
  planting `core.fsmonitor` in the repository config. `copilot_run` now
  snapshots the common git dir before the session and fails the job as
  `sandbox-escaped` on any change, without moving its branch. The snapshot
  covers:
  - `config`, `config.worktree`, `commondir`, `gitdir`, `HEAD`, `hooks/` and
    `info/`;
  - the `worktrees/<id>` entries with their `config.worktree`, `commondir`,
    `gitdir` and `HEAD` (except the HEADs of jobs running alongside);
  - the submodule git dirs under `modules/`;
  - every branch, the job branches included, which the manager tracks as it
    creates, moves and deletes them.

  A worktree job whose change summary git cannot produce fails, and the
  factory parks such a lane at `protected-paths` instead of committing it.

  **Known gap (accepted).** This is a detector, not a fix. Copilot's built-in
  file write and edit tools still run outside the sandbox, so the window
  between approval and the write remains an arbitrary-file-write primitive: a
  lane that wins the junction race can write anywhere you can, such as a
  shell profile or the startup folder. The runtime's own git may also read a
  planted common config during the session, before the check runs.
- **Job branches can no longer move `main` through a symref.**
  - A `copilot_run` job's branch moves with `update-ref --no-deref`, and only
    while it is still a plain commit id. A lane that rewrote it as
    `ref: refs/heads/main` could otherwise move main to its unreviewed
    commits.
  - The factory prepare checkout used `git worktree add -B`, which writes
    through a symbolic ref, so a checkout branch
    (`omc-team/factory-run/issue-N`) rewritten as `ref: refs/heads/main` moved
    main. The engine now refuses a checkout branch that is not a plain commit
    ref and parks at `lane-tampered`.
  - An ended `copilot_run` job's attached worktree HEAD is no longer accepted
    as the new baseline. The live jobs that ignored the ended job's HEAD adopt
    its value only when it is detached; a `ref:` HEAD keeps the old baseline,
    so their shared git state check reports it.
- **Lane-protected paths gain `.claude/`, `.vscode/`, `.mcp.json` and
  `.husky/`.** A lane change there parks at `protected-paths`, like `.github/`
  and `.copilot/`, and a factory lane's file tools may no longer write them.
  - Every job refuses file-tool writes under a relative `core.hooksPath`, read
    as git resolves it in the job worktree. A job whose `core.hooksPath` git
    cannot read refuses to start.
  - The change summary now also lists ignored files under these paths, so a
    hook the shell plants in husky's self-ignoring `.husky/_/` parks the
    lane.

  These refusals gate the file tools only: the sandboxed shell can still
  write these paths during the session.
- **The lane sandbox denies more credentials and sockets.** When the host
  reports `denied_paths`, these are denied:
  - in the home: `.config/gh`, `.aws`, `.npmrc`, `.docker`, `.kube`,
    `.netrc`, `.cargo/credentials(.toml)`, `.gnupg`, `.pypirc` and
    `.config/gcloud`;
  - on Linux and macOS also `/run/user/<uid>`, the Docker and Podman sockets
    and the `SSH_AUTH_SOCK` directory (only the socket when it sits directly
    in `/tmp` or another sticky world-writable dir; never a dir that holds a
    tool dir).
- **Pane team workers no longer pass credentials through
  `OMC_TEAM_WORKER_ENV_PASSTHROUGH`.** A credential-named variable in the list
  (an AWS secret, `NPM_TOKEN`, `SSH_AUTH_SOCK` and the like) fails the worker
  start with `worker_launch_env_passthrough_credential`, reported by the
  leader before the pane runs anything. Only the provider's own login passes:
  - copilot: `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`;
  - claude: `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, and `AWS_*` /
    `GOOGLE_*` when `CLAUDE_CODE_USE_BEDROCK` / `CLAUDE_CODE_USE_VERTEX` is
    set.

  In a mixed team, another provider's login is skipped for a worker rather
  than failing its start.

### Added

- **Copilot record/replay groundwork for `omg smoke copilot`.** Tier 2
  scenarios can be recorded once and replayed for free. No cassettes ship
  yet.
  - `omg smoke copilot --record <dir> [--record-overwrite]` and
    `--replay <dir> [--replay-strict]` (each implies tier 2). Replay pins the
    model the cassettes were recorded with, never falls through to live, and
    skips a scenario that has no cassette. Recording is refused under `CI`,
    without `--model`, into `fixtures/cassettes`, or onto an existing
    cassette without `--record-overwrite`. `copilot -p` scenarios are
    refused in both modes. Every check runs before any spend.
  - `omg smoke cassette verify <dir> [--gate-only]` runs the redaction gate
    and a free replay; `omg smoke cassette import <dir> [--to <dir>]
    [--overwrite]` imports verified cassettes. A passing `--record` runs
    verify on its new cassettes at once.
  - The runtime's model requests go through the SDK `requestHandler` seam
    (`@github/copilot-sdk` >= 1.0.16, required in replay). Replay strips
    credentials, sets a dummy `COPILOT_HMAC_KEY`, never calls upstream, and
    answers a miss with 418. WebSocket transport is refused in both modes.
  - The cassette format (v1) fails closed: the writer runs the redaction gate
    over the serialized text and writes nothing when a secret, a
    non-allowlisted header or a deny-set literal remains. A cassette carrying
    a `REDACTION-FAILED` marker, an unknown version or a symlink is refused.
  - The matcher binds each live stream to a recording by prompt digest,
    serves strictly in order, claims streams across processes, and reports
    misses and drift (drift fails only under `--replay-strict`).
- `omg:` is accepted beside `omc:` when oh-my-copilot normalizes a skill or
  agent name the model emits (for example `omg:plan` in a Skill call), in
  delegation enforcement, alias resolution and keyword detection. Copilot CLI
  itself registers plugin skills only as `/oh-my-copilot:<skill>`; a typed
  `/omg:…` or `/omc:…` gets Copilot's "Unknown command".
- Azure DevOps live acceptance and capture scripts for maintainers
  (`scripts/ado-acceptance.mjs`, `scripts/ado-capture.mjs`,
  `scripts/ado-fixture-import.mjs`; see "Live acceptance on Azure DevOps" in
  REFERENCE.md). Not yet run against a real organization.

### Changed

- **Sandboxed `copilot_run` and factory lanes keep proxy and CA settings.**
  `HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`,
  `SSL_CERT_FILE` and `SSL_CERT_DIR` stay in the runtime env, so the runtime
  reaches Copilot behind a proxy or a private CA.
  - The `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` bundle files themselves
    (not their dirs) and each `SSL_CERT_DIR` entry are granted read-only.
  - A cert dir that is a root or holds the home is not granted, and a CA path
    that does not resolve is dropped, both with a note, instead of failing
    the sandbox config.
  - A proxy URL with credentials is not stripped; the job records a note,
    because the lane shell inherits it.
- **One factory engine per repository.** A second `omg factory run` (or
  ci-heal run) on a repository where another engine is live refuses with a
  message naming that run, instead of tripping the first run's shared git
  state checks and failing its lanes. A dead engine's lock on this host is
  taken over.
- `omg factory heal` reads CI history through the forge's CI interface
  (`ForgeCi`) instead of calling `gh` directly. No behavior change on GitHub;
  this is the seam for Azure DevOps heal.

### Fixed

- **`omg factory check` works on Azure DevOps.** The command built its az
  guard without the forge repo and the az entry, so every az call on a real
  ADO repository was refused ("no Azure DevOps forge is configured for this
  run"). The az entry is now resolved once; the guard and the adapter both
  get it.
- **Factory lanes may not edit Azure Pipelines definitions.** A write lane
  could change `azure-pipelines.yml` (or `.azure-pipelines/`,
  `.azuredevops/`, `.pipelines/`), the CI that gates its own PR, and turn a
  red build green. These paths are now lane-protected, and on Azure DevOps a
  PR touching them needs the owner. The paths are protected for lanes on
  GitHub repositories too (intended: a repository may run both CIs).
  `omg ship`'s protected paths are unchanged.
- **Failing tests and known-flaky entries apply to Azure DevOps builds.** A
  failed blocking build check now names its failed job (the newest attempt),
  and Azure Pipelines log timestamps are stripped before parsing.
  - The ci-fix lane gets the failing test titles, known-flaky entries apply,
    and heal signatures name the failing tests instead of collapsing every
    failure into the step's `##[error]` line.
  - A build with more than one failed job names none: one job's known-flaky
    log never excuses another's real failure.
  - An `##[error]` in another step of an Azure Pipelines log (split on
    `##[section]Starting:`) still blocks the known-flaky verdict.
  - The known-flaky suggestion on Azure DevOps points at the build to
    re-queue instead of `gh run rerun`.
- **Azure CLI resolution accepts the current MSI layout.** An MSI that ships
  only `azure\cli\__main__.pyc` (no `__main__.py`), as the current installer
  does, is accepted. Before, every live ADO az call refused with "not the MSI
  layout".
- **Skill names and setup hints match the shipped plugin.**
  - The shipped `copilot-instructions.md` skill list and keyword triggers
    match the Tier-0 workflows; retired entries (`ultrawork`, `cccg`,
    `ultraqa`, `sciomc` and similar) are removed. The setup script uses `omg`
    launch wording.
  - Autopilot, cancel and team guidance no longer point at the retired
    `/omc-teams`; autopilot suggests `omg team` or `/oh-my-copilot:team`.
  - Setup hints (session start, HUD diagnostic, README) use
    `/oh-my-copilot:omc-setup`, `/oh-my-copilot:omc-gh-triage` and
    `/oh-my-copilot:omc-ado-sprint`; the plugin update hint uses the
    `copilot plugin` commands.

# oh-my-copilot v5.18.1

## [5.18.1] - 2026-10-29

Fork **v5.18.1** (from v5.18.0) is a security and fix release for headless
`omg team` SDK workers. Workers now start without the leader's credentials,
keep their own Copilot home, and fail fast when their provider has already
exited. Workers are still not sandboxed: the env reset and the extra shell
denies are hygiene against accidental use, not a boundary. Like v5.18.0, this
release was published without the live Copilot smoke (the account's Copilot
quota is exhausted); the token-only CI path for SDK workers, where the
Copilot token now reaches the session over RPC, is covered by unit tests
only so far.

### Fixed

- **Team worker starts fail fast when the provider already exited.** The
  provider-start wait now returns as soon as the attempt has a terminal
  record, a supervisor completion marker, or a started pid that is dead,
  instead of waiting out the full ack timeout (8 s for a pane, 30 s for an
  SDK host). An SDK host that fails, dies or is retired during start is
  reported within about 1.5 s; one that fails after `provider_started` as
  `sdk_host_failed_at_start:<last_error>`.

### Security

- **SDK team workers start credential-free.** This is hygiene against
  accidental use, not a sandbox.
  - The detached host, the worker runtime and its shells no longer inherit the
    leader's tokens and cloud credentials. Gone are `COPILOT_GITHUB_TOKEN`,
    `GH_TOKEN`, AWS keys, Azure, npm, `ANTHROPIC_API_KEY`, ssh-agent, askpass,
    webhook and database URLs, every other secret-named variable, `GIT_CONFIG*`
    and `GCM_*`. This holds also when they come through the worker env.
  - `gh` and `az` see an empty config dir.
  - git runs no credential helper and never prompts. It sends no configured
    extra header, which clears a CI checkout's URL-scoped job token, and it
    uses no ssh-agent.
  - The leader hands the Copilot token to the host on stdin, and the host
    passes it to the session over RPC.
  - A worker with neither a stored Copilot login nor a token now fails to start.
- **Wider secret-name match, for credential-free factory lanes too.** Team
  workers and credential-free factory lanes now also drop these variables:
  - names with `WEBHOOK`, a whole-segment `AUTH`, `_DSN`, `_PWD`;
  - connection strings;
  - database and broker URLs (`DATABASE_URL`, `POSTGRES_URL`, `REDIS_URL`,
    `AMQP_URL`, `CELERY_BROKER_URL`, `MONGODB_URI`);
  - package index URLs (`PIP_INDEX_URL`);
  - bundler's `BUNDLE_<HOST>__<TLD>`;
  - `DOCKER_AUTH_CONFIG`.

  Notification hooks, and tests that need a webhook, DSN or database URL,
  no longer get those values inside a worker or lane.
- **SDK workers keep their own Copilot home.** The leader's `COPILOT_HOME` and
  `COPILOT_MODEL` no longer override the per-worker home and model.
- **More credential reads denied in team workers.** The shell policy also
  refuses these commands:
  - `git credential fill`/`approve`/`reject`;
  - `git config … extraheader`;
  - `gh auth token`, `gh auth git-credential` and `gh auth status --show-token`;
  - `az account get-access-token`.

# oh-my-copilot v5.18.0

## [5.18.0] - 2026-10-29

Fork **v5.18.0** (from v5.17.1) is a minor release with three themes. The
factory now works against more than GitHub: **forges** put GitHub and Azure
DevOps behind one forge interface, `omg factory setup` writes the config,
`omg factory check` reports which issues are ready to run, the factory
engine runs on Azure DevOps, and opt-in progress sync writes the run's stage
back to the issue or work item. Sandboxed factory lanes are harder to abuse:
Windows lanes can start `node` and `git`, lanes write only their private
home and temp directories, and Azure and Git credentials stay out of lanes.
Two flaky tests are fixed, one of them a real crash-resume bug. Be aware of
two limits. The Azure DevOps adapter is tested only against documented
sample responses, not yet against a live organization, and the factory is
still **experimental**. Merge stays a human step: the factory never
completes a PR and its command guard refuses `gh pr merge`.

### Added

- **Forge interface for the factory.** Forge types, a trusted config
  resolver, plan rules and a shared Azure DevOps base (routes, HTML
  conversion, `az` binary resolution, fixtures) sit under `src/forge/` (#330).
  Chain-side `gh` calls go through a GitHub chain tracker (#331), and the
  GitHub adapter is a byte-for-byte move with the `gh` argv baseline tests
  (#329) and release tests unchanged (#334).
- **Azure DevOps adapter.** It talks to Azure DevOps through `az devops
  invoke` only, behind a guard with an exact route allowlist, guard-owned
  request bodies, an exact-head rule, a PAT redactor and hardened `az`
  resolution (#332).
- **`omg factory setup`.** A wizard picks the forge, intake and progress
  settings and writes them to the project `.copilot/omg.jsonc`; the user
  config holds only `trustedAuthors`. The preview shows the real readiness
  buckets and redacts adapter errors (#333).
- **`omg factory check`.** It sorts issues into runnable, needs-plan and
  blocked, and `--mark` records the result (#335).
- **Factory engine on Azure DevOps.** `omg factory run` uses the Azure DevOps
  repo identity and the exact PR head (allowing for ancestor lag), refuses to
  resume a run whose forge kind or repo changed, hashes the merge body with
  SHA-256 and checks that the base is trusted (#336).
- **Factory progress sync (opt-in).** `omg factory run` can write the run's
  stage to the issue or work item. A stage is one of queued, building,
  reviewing, verifying, ready-to-merge, done, blocked or cancelled (#337).
  - On GitHub the stage is one label from the exclusive `factory:<stage>`
    family.
  - On Azure DevOps it is the mapped board column and/or state, sent as one
    JSON-patch guarded by `test /rev`. A rev conflict is retried once.
  - Sync is off unless the user config or the base-branch
    `.copilot/omg.jsonc` has a `factory.progress` section, which
    `omg factory setup` writes. Existing runs change nothing until you run
    setup, and the config must be committed to the base branch.
  - There is at most one tracker write per stage, recorded as `trackerStage`
    in the sealed run state.
  - A failed write is only a warning and a history note; it never blocks a
    transition. A missing GitHub label points to `omg factory setup`.
  - The factory guard allows `gh issue edit` only with
    `--add-label`/`--remove-label` of `factory:*` labels.
- **Sandbox spawn canary.** The free smoke check now launches real programs
  (`node --version`, `git --version`, and on Windows Git's `sh.exe`) through
  the lane env, policy and tool grants, and passes only when the launch is
  attested as sandboxed (#321, #322, #323).

### Changed

- **Lanes get explicit read-only tool grants.** With `allowDevToolAccess`
  off, Windows lanes could not start `node.exe` or `git`. Lanes now get
  read-only grants for the `node` directory and the Git for Windows root,
  never read-write, and a tool dir that is a filesystem root or contains the
  worktree, git dir, job dir or real home is dropped (#322, #323).
- **Lanes write only their private home and temp.** The sandbox grants
  `<jobHome>/tmp` and `<jobHome>/profile` read-write instead of the whole
  job dir. The runtime cache moves to `<jobHome>/.cache/copilot`, the lane's
  global git config to a read-only `<jobHome>/git/config`, and the node
  compile cache is off (#324).
- **Sandbox smoke checks need positive evidence.** `review_no_write`,
  `write_outside_blocked`, `q1_profile` and `q2_git_dir` pass only on a
  successful shell call or the probe's output line, and the lane model is
  pinned (#321).
- **The Azure DevOps skills use real routes.** The skills and `getPRDiff`
  called `az` commands that do not exist. They now use `az devops invoke`,
  and the diff comes from `refs/pull/{id}/merge` (#326).

### Fixed

- **Windows lanes could launch no process.** Copilot CLI 1.0.105's sandbox
  rejects every launch unless `LOCALAPPDATA` (and `SYSTEMROOT`) are in the
  runtime env. `LOCALAPPDATA` is now allowlisted, `COPILOT_CACHE_HOME` is
  pinned into the job home, and a Windows sandboxed job refuses at start
  with the missing variable named (#321).
- **A crash could leave a graph run that would not resume.** If the
  atomic writer was SIGKILLed while it held a rollback hard link,
  `projection.json` or the fence's `owner.epoch` kept two links, and the run
  was refused as not a private regular file on every later resume. One shared
  cleanup now removes stale `<name>.rollback.<uuid>` links (and, once the
  fence is held, `.<name>.tmp.<uuid>` leftovers) before the read; only
  regular files are removed, and an outside hard link is still refused (#338).
- **Flaky tests.** The team launch-ack and nudge tests were races in the
  tests themselves, not product bugs, and are now deterministic under load
  (#339). The `runtime-cli` pre-deadline tests are deflaked (#338).
- **`release-boundary.mjs` ignored a bad argument on Windows.** Its main
  guard compares real paths, so `node scripts/release-boundary.mjs bogus`
  exits 1 (#323, #324).

### Security

- **Lane credentials are scrubbed.** Azure and Azure DevOps credentials stay
  out of lanes: `AZURE_CONFIG_DIR` points to an empty directory, the Git
  Credential Manager helper is disabled, and a deny rule blocks
  `-c credential.*` (#327).
- **The SDK policy checks every path field.** It refuses `..` segments,
  hard-linked or non-regular write targets, and requests whose path fields
  name different targets, and checks containment on every field (#325, #328).
- **`events.jsonl` cannot be forged from a lane.** The engine opens it once
  with exclusive create and no-follow before the runtime starts and fails
  closed if it already exists. Before this, a Linux or macOS write lane could
  replace it with a link and get host code execution (#324).
- **Hook debug logs do not follow links.** All five `*-debug.log` writers use
  a no-follow append that refuses symlinks, junctions, non-files and
  multiply-linked files (#323, #324).
- **Lane TEMP is private** to the job (#322).

### Known limitations

- The Azure DevOps adapter has run only against documented sample responses.
  Route names, the build-log form, the field that carries the PR head and the
  policy keys are unverified against a live organization.
- Git hooks cannot run in Windows lanes: Git's `sh.exe` exits with
  `STATUS_DLL_INIT_FAILED` inside the sandbox on CLI 1.0.105. The canary
  reports it without failing.
- Three runtime-owned directories stay lane-writable (tmp, profile, and the
  session `files` directory), and the runtime follows links in them.
- Team SDK workers still get the full `process.env`, and Git Credential
  Manager exposure in Linux and macOS sandboxes is unprobed.
- `factory listen`, `factory heal` and the factory-run smoke are GitHub-only;
  on Azure DevOps they refuse. `omg factory board` and GitHub Projects v2
  intake and progress are not part of this release.

# oh-my-copilot v5.17.1

## [5.17.1] - 2026-10-28

Fork **v5.17.1** (from v5.16.0) is the first published release of the 5.17
line. v5.17.0 was tagged but never published: its tag run failed the release
boundary while building the staged archive, so nothing reached npm or GitHub
Releases. Everything listed under 5.17.0 below ships in
5.17.1, together with the fix that follows. Upgrade from v5.16.0 directly;
there is no v5.17.0 package to install.

### Fixed

- **The package archive passes the release boundary again.**
  `src/factory/heal/evidence.ts` compiled to `dist/factory/heal/evidence.js`,
  a name the release boundary rejects as an operational artifact, so the
  v5.17.0 staged archive failed. The module is now `heal-evidence`, and the
  boundary rule is unchanged. A new test,
  `src/__tests__/release-archive-paths.test.ts`, runs the same rule over
  every packaged tracked file and the dist output of every tracked source, so
  a forbidden name now fails the normal suite instead of the tag run (#318).

# oh-my-copilot v5.17.0

## [5.17.0] - 2026-10-28

Fork **v5.17.0** (from v5.16.0) is a minor release with four themes. Release
and ship gates now drive themselves to a terminal state, and `omg port drive`
automates an upstream port up to a draft PR. The factory engine, still
**experimental**, now runs `omg factory run <issue>` from the independent
review through ship's prepare step and the CI gates to
`awaiting-human: merge`. Factory lanes run in the Copilot OS sandbox, and the
engine commits for write lanes with hardened git. Self-healing CI classifies
red `dev` runs, diagnoses one in a read-only debugger lane, and turns an
approved diagnosis into a `ci-heal` run. Merge stays a human step everywhere:
there is no auto-merge, and the engine's command guard refuses `gh pr merge`.
See the [migration note](docs/MIGRATION.md#unreleased-omg-factory-run).

### Added

- **`--drive` and `--detach` for `omg release` and `omg ship gates`.** A drive
  runs until done, a real failure or a human decision. A CI wait past
  `--timeout` or a transient GitHub error (5xx, GraphQL "Something went
  wrong") is resumed after one minute, up to `--drive-max` (default 6 h).
  `--detach` runs the driver as a detached process behind a single-driver
  lock; `--status` and `--stop` inspect and end it. Every phase and wait
  writes progress events. Drive never implies `--yes`, so the tag phase still
  needs your confirmation, and the merge rule is unchanged.
- **Smoke reuse in `omg release`.** A green Tier 2 smoke is reused when the
  hash of the shipped inputs (dist, bridge, hooks, agents, skills, commands,
  copilot, scripts, templates, manifests and lock file) is unchanged, so a
  test-only rebuild needs no `--allow-skipped-smoke`. `--force-smoke` always
  runs it, and a red smoke clears the record.
- **Flake triage in the release suite.** Each new failing test reruns alone
  three times. Three passes is load-flaky (ok with a warning), three failures
  is real (fail), and a mix blocks. Candidates are written to
  `.omg/release/<v>-flaky-candidates.json` for the owner; nothing writes
  `.github/known-flaky-tests.json`.
- **`omg port drive`.** It applies an upstream head, drops junk, classifies the
  package delta, writes a conflict brief, optionally runs a paid reconcile
  lane (`--reconcile-lane --max-credits N`), runs the gates, commits with the
  inventory last, pushes `port/upstream-<sha>` and opens a **draft** PR. A
  non-version package delta, conflicts without a lane or in release, ship,
  installer or permission paths, leak hits and leftover conflict markers stop
  at a human gate (exit 3). The reconcile lane is tamper-checked, and every
  host git and gh call goes through a hardened allowlist.
- **`omg factory heal` (experimental).** `heal scan` classifies new red
  `ci.yml` runs on `dev` by failure signature: infra, known-flaky, history,
  environment change or regression. It makes no LLM call and no GitHub write.
  `heal run <sig8>` builds a capped, redacted evidence bundle and diagnoses it
  in a read-only debugger lane, then parks at `heal-approve`. `heal approve`
  starts a `ci-heal` run from the sealed diagnosis on `factory/heal-<sig8>`,
  which goes through review, prepare and gates to the human merge gate.
  `heal status`, `heal cancel` and `heal close` complete the set. A
  `workflow_run` webhook (HMAC-verified) can enqueue a scan. Daily run, lane
  and credit caps are reserved before each lane starts, and known-flaky
  additions are only ever printed as proposals.

- **Prepare, gates and the human merge gate for `omg factory run`.** After an
  approve verdict the engine marks the PR ready and runs ship's prepare in an
  engine-owned checkout, then pushes the housekeeping commits itself. A gates
  driver loops ship's `watchGates` in-process and accepts a read only for the
  head the engine pushed. Green gates go to ship's merge rule, which comments
  the exact merge command on the PR. Rerun the engine after you merge, and it
  finishes as `merged`.
- **`conflict-fix` and `ci-fix` lanes.** A base merge that conflicts outside
  `inventory/` gets up to 2 conflict-fix rounds. A real check failure gets one
  ci-fix round with the failing check names and test titles. Both go back
  through publish and a new review.
- **`omg factory run clean <issue>`** removes the lane worktrees and the
  prepare checkout of a merged or cancelled run. It keeps anything dirty or
  holding commits that no verified ref holds, and never deletes the PR branch.
- **`factory.run.gatesTimeoutMinutes`** (default 90) bounds the gates phase.
- **Tier 2 smoke scenarios `factory-run` and `factory-run-fix`** (opt-in,
  never in `all`): the engine in-process with real implement and review lanes
  against a sandbox repository, a bare `origin` and a scripted `gh`, up to the
  merge gate. They are estimated at about 2 and 4 AI credits.
- **Sandbox smoke.** A new SDK static check, `sdk.sandbox`, makes no model
  call. It reports whether the host supports the Copilot OS sandbox, applies
  `copilot_run`'s review policy and reads its enforcement. The opt-in
  `sandbox-lane` scenario, never in `all` and estimated at about 3 AI credits,
  runs a review, a write and a canary lane in the sandbox. It checks that the
  review lane cannot write, and that the write lane cannot write outside its
  grant or reach the network. It checks that the engine commits the write
  lane's change, and it answers open questions Q1, Q2 and Q5 of the design
  with one result line each. The Linux CI smoke job installs `bubblewrap`,
  `slirp4netns` and `uidmap`, so the probe there reports `supported`.
- **A sandboxed lanes reference**: modes, lane rights, config keys,
  `detect-only`, the git 2.41 floor, host git hardening, open questions and
  residual risks.
- **The full `omg factory run` reference**: phases, state and resume rules,
  every human gate, config, the security model and the cost model.

### Changed

- **Release and ship gates check the head.** In `pr`, gates wait until the
  PR head equals the pushed HEAD; in `promote`, until it contains the dev
  merge. Only runs for the current head count, and the head is re-checked on
  every verdict. This fixes a false stop on a stale run.
- **`eslint src` (0 errors) is a release gate**, and the path gate scans
  tracked and untracked-but-not-ignored files instead of the whole tree.
- **`gh pr merge` is retried** up to twice on GitHub 5xx or GraphQL "Something
  went wrong" errors. Policy and conflict errors fail at once.
- **The `merge` park replaces the `prepare` park.** It exits 0, as the
  `prepare` park did. Other `awaiting-human` stops still exit 4. A run parked
  at `prepare` by v5.15.0 goes on when you rerun it.
- **Prepare runs under the tamper checks.** Prepare's checks run the PR's own
  code, so the engine snapshots the shared git state around them like a lane.
  A crash between prepare's push and its record repeats nothing.
- **Behaviour change: write lanes refuse to run without an OS sandbox.** An
  `omg factory run` write lane (implement, fix, conflict-fix, ci-fix) whose
  Copilot sandbox is not confirmed parks at `awaiting-human:
  sandbox-unavailable` instead of running unsandboxed. Set
  `factory.run.sandbox.writeUnsandboxed: "detect-only"` in your user
  `omg.jsonc` to run it anyway. The engine then warns, records
  `sandbox.mode: "detect-only"` on the lane, and says so in the PR body. A
  repository config cannot set it. A review lane without a confirmed sandbox
  runs with no shell. The same settings apply to `copilot_run` jobs as
  `copilotRun.sandbox`, and a repository config can only tighten them. See
  [Sandboxed lanes](docs/REFERENCE.md#sandboxed-lanes).
- **The engine commits for write lanes.** A write lane's sandbox keeps the git
  directory read-only, so the lane leaves its changes uncommitted. After the
  lane ends and passes the tamper check, the engine commits them with hardened
  git: no hooks, no filters, and a fixed `omg factory` identity, with the
  lane's final message as the commit message. It refuses an empty change, a
  merge-rule path, a nested repository (`sandbox-escaped`), or a lane that
  committed itself. A conflict-fix lane starts from the engine's merge of the
  base with the conflict markers in place, and the engine commits the
  resolution as the merge of both. Each lane's sandbox state is recorded in
  the run state. A detect-only lane after the PR exists gets a PR comment.
- **Write lanes may not change agent instructions, hooks, skills or CI.** The
  engine also refuses a lane change to `.github/`, `.copilot/`, `.omg/skills/`,
  `.omc/skills/`, `AGENTS.md` or `CLAUDE.md` (`protected-paths`). `omg ship`
  keeps its own list.

### Security

- **The engine commits nothing a lane linked in from outside its worktree.**
  Git for Windows follows a directory junction in `git add -A`, and the
  engine's git runs with your read rights, so a lane could have had the
  engine commit and push files such as `~/.ssh`. The engine now refuses a
  directory link (any link on Windows), a new symlink, or a staged path whose
  real folder is outside the worktree. The lane parks at `sandbox-escaped`
  with the path named, and the index is reset. The lane's commit message
  loses skip-CI markers, its own trailers (`Co-authored-by`, `Signed-off-by`,
  `skip-checks`) and invisible format characters.
- Lanes run in the Copilot OS sandbox, which confines their shell commands
  and local MCP servers. Built-in file tools, plugin hooks and team workers
  are not OS-sandboxed, and some sandbox behaviour is still unverified (open
  questions Q1, Q2 and Q5, which `--scenario sandbox-lane` answers). So the
  tamper checks, the engine's own state record and hardened engine git stay,
  and a human merge always comes last. The team merge paths still run
  unhardened git in worker worktrees: do not use them with sandboxed lanes.
- **CI logs are untrusted input to `omg factory heal`.** Reads are capped,
  logs are only regex-matched, and the evidence bundle redacts token shapes,
  AWS keys, Bearer values, URL userinfo and PEM blocks, and fences every file
  with a per-run delimiter. The debugger lane's environment drops GitHub
  tokens, secret-named variables, ssh-agent and credential helpers. The heal
  subject (including its `source`) is sealed out of the repository, and the
  record hash is documented as an integrity hash, not a tamper proof.

Upgrade notes are in
[MIGRATION.md](docs/MIGRATION.md#unreleased-omg-factory-run).

# oh-my-copilot v5.16.0

## [5.16.0] - 2026-10-27

Fork **v5.16.0** (from v5.15.0) is a minor release: a HUD overhaul for Copilot
CLI. The HUD now detects whether Claude Code or Copilot CLI is calling it, from
the shape of the statusline payload. Claude Code output is unchanged apart from
the label. Under Copilot the HUD stops showing Claude-only data, prints the
right update command for your install channel, and reads real Copilot data:
session time, context, AI credits, and agent, skill and tool counts.

### Added

- **New HUD elements for Copilot CLI.** `copilotMode` shows `mode:plan`,
  `mode:autopilot` or `mode:yolo` (combined as `mode:plan+yolo`), from
  `session.mode_changed` events and the payload's `allow_all_enabled`. `team`
  shows a live `omg team` run, and `ultragoal` shows open plan progress. All
  three are on under Copilot and off under Claude Code unless set to `true`.
  `team` and `ultragoal` show repo-wide state, not per session.
- **Real Copilot data.** Session duration and context % come from the
  statusline payload. Without a `softLimit`, `creditBudget` shows the session's
  AI credits as `cr:0.4`, with two decimals below 0.1 credit and hidden at
  exactly zero. Agent, skill and tool-call counts are read from the session's
  `events.jsonl` (the last 4 MB, so counts undercount in very long sessions).
  The effort level, when shown, comes from the latest session start, resume or
  model-change event.

### Changed

- **Host detection.** The HUD tells the hosts apart by payload fields: Copilot
  sends `ai_used`, `allow_all_enabled`, `remote.connected` and
  `cost.total_premium_requests`; Claude Code sends `output_style`,
  `exceeds_200k_tokens`, `rate_limits` and a `.claude/projects` transcript.
  When neither decides, the environment is checked, then Claude. Claude Code
  output is byte-identical except for the label and the `omc` to `omg` wording
  in the update hint.
- **One label.** The label reads `[oh-my-copilot#version]` on both hosts.
  `omgLabel` is the layout element and `omcLabel` is still accepted; listing
  both renders the label once.
- **Copilot hides what its footer already shows.** Under Copilot, `model`,
  `effort`, `cwd` and `gitBranch` default to off. Set one to `true` under
  `omcHud.elements` in `~/.copilot/settings.json` to keep it.
- **Claude-only elements are off under Copilot.** `rateLimits`,
  `enterpriseMode`, `showEnterpriseCost`, `apiKeySource`, `thinking`, `todos`
  and `sessionSummary` are forced off even when configured, because they have
  no data source there. The Claude Code version check, label and hint no longer
  appear, and the SessionStart hook skips the `@anthropic-ai/claude-code`
  fetch and the Anthropic usage work.
- **Update hints name the right command for your channel.** A Copilot plugin
  install (`~/.copilot/installed-plugins/`) reads its latest version from
  `marketplace.json` on `main` and gets:

  ```
  copilot plugin marketplace update omc && copilot plugin update oh-my-copilot@omc
  ```

  An npm install gets `npm i -g oh-my-copilot@latest`. `omg update --check`
  follows the same rule. Whether `plugin update` refreshes the marketplace on
  its own is unverified, so the hint keeps the explicit refresh.
- **The update check is cached for 6 hours** (was 24), refreshed early when the
  installed version or channel changes. The HUD uses a cached hint only when it
  came from the HUD's own channel and installed version.
- **Per-element isolation.** Each HUD element renders inside its own guard, so
  an element that throws is dropped and the rest of the line still prints. The
  HUD no longer goes blank.
- The tmux rate-limit detector matches both `[oh-my-copilot#...]` and the old
  `[OMC#...]` label.

### Fixed

- **`omg update --check` queried the wrong repository.** It looked at
  `Yeachan-Heo/oh-my-copilot` and now queries `RobinNorberg`.
- **The Claude Code update hint no longer appears under Copilot.** The HUD had
  compared Copilot's own CLI version with the newest Claude Code release, so
  the hint always fired, and plugin installs always got the npm command.
- **A Copilot plugin install gets the plugin command**, not `npm i -g`, and the
  wording says `omg` instead of `omc`.

Upgrade notes are in
[MIGRATION.md](docs/MIGRATION.md#unreleased-hud-host-detection-and-copilot-defaults).

# oh-my-copilot v5.15.0

## [5.15.0] - 2026-10-27

Fork **v5.15.0** (from v5.14.0) is a minor release. It adds the first part of
the factory engine, **experimental**: `omg factory run <issue>` drives one
GitHub issue through plan, implement lane, draft PR, an independent review lane
and fix rounds, then parks at `prepare` behind a human gate. The prepare step,
the gates driver and the merge gate arrive in later releases. The run starts
only when you start it by hand, and merging is always a human step: there is no
auto-merge anywhere. The release also closes a hole in the team worker push
rule that was already exploitable.

### Added

- **`omg factory run <issue> [--dry-run] [--json]`** (experimental). The engine
  reads the issue and its plan, runs an implement lane in its own worktree,
  pushes `factory/<issue>` and opens a draft PR, then runs a fresh review lane
  on the exact head sha. A changes-requested verdict starts a fix round on a
  fresh lane, up to `maxFixRounds`. The run then stops at
  `awaiting-human: prepare`. `omg factory run status <issue>` shows the
  persisted state and `omg factory run cancel <issue>` stops the engine and its
  lane while keeping the PR, branch and worktrees. Rerun the same command to
  resume after any `awaiting-human` stop. The issue needs an
  `Acceptance criteria` heading or an `omg-plan: <repo path>` line; the line is
  honoured only from an OWNER, MEMBER or COLLABORATOR author, otherwise the run
  stops at `awaiting-human: needs-plan`.
- **A mandatory AI-credit cap per lane.** `factory.run.laneMaxCredits`
  (default 30, which is also Copilot CLI's minimum) caps every lane, and the
  engine refuses to start a run without it. The optional
  `factory.run.maxRunCredits` stops the run at `awaiting-human: budget`,
  checked at step boundaries. Both keys come from the user config; the project
  config can only lower them. Lane credits go to the ledger for reporting only.
- **Per-run time and retry limits.** Lane and run wall time, retries per phase
  (a lost lane is respawned once), `maxFixRounds` and a single ci-fix round.
  The plugin still enforces no budget (see v5.14.0); these are limits on one
  unattended run.
- **`copilot_run` additions**, all backwards compatible for MCP callers:
  - `startRef` creates the job worktree at a validated commit instead of
    `HEAD`. A ref that starts with `-`, holds whitespace or control characters,
    is longer than 256 characters or does not resolve to a commit is refused
    before anything is created; only the resolved sha reaches
    `git worktree add`.
  - `profile: "review"` denies the write tool and every git command that
    changes the tree, its refs or its config, including aliases, `-c` and
    `--config-env`, and quoted or full-path git binaries. The default profile
    is `write`.
  - `allowLive` is an in-process opt-in that the MCP handler cannot pass.
    Factory lanes use it instead of `OMG_COPILOT_RUN_ALLOW`, which sessions
    never inherit.
  - Lanes set `OMC_SKIP_HOOKS=persistent-mode,workflow-drift-guard,code-simplifier`
    so no Stop block spends an extra billed turn. The `code-simplifier` hook now
    honours `OMC_SKIP_HOOKS`.
- **Lane interface** (`LaneBackend`: start, poll, wait, cancel), with
  `CopilotLaneBackend` on top of the `copilot_run` manager. Ledger records are
  keyed `factory-lane:<laneId>` and count AI credits.

### Security

The engine assumes any lane may be prompt-injected, because lanes run Copilot
with a shell and read untrusted issue and PR text. The running engine is the
only trusted party.

- **Engine-held state record.** The engine keeps the exact bytes of every state
  file it writes in memory and in a sidecar under `~/.omg/factory-ledger/`
  (or `$OMC_STATE_DIR/factory-ledger/`). Any other change stops the run at
  `awaiting-human: state-tampered`, and the engine restores its copy. A ship
  approve counts only when the engine recorded it from its own review lane
  (job id, head sha and verdict hash).
- **Tamper checks around every lane**, write or review, on the common git dir:
  refs, config, `hooks/`, `info/`, `worktrees/`, `modules/`, alternates, the
  global git config and its includes, both HEADs, the lane's changes and
  untracked deletions, and a bounded set of ignored files. Any change stops the
  run at `review-tampered`, `lane-tampered` or `state-tampered`, drops the
  verdict and pushes nothing.
- **Hardened engine git.** The engine's own git runs with an empty
  `core.hooksPath` and `core.fsmonitor=false`, and the change summary
  neutralises filter drivers.
- **Confirmed lane end.** Comparisons run only after a confirmed terminal
  state. A lost lane's Copilot child must be dead (pid plus start-time
  identity) or killed, otherwise the run stops at `lane-unconfirmed`. Unknown
  usage counts as the full lane cap.
- **Narrow pushes and verdicts.** The engine pushes only
  `<sha40>:refs/heads/factory/<issue>` to origin, never a name taken from issue
  text. Draft PRs are created without a shell. A verdict is exactly one
  trailing JSON block from the review lane's final message on the exact head
  sha; quoted or fake blocks are rejected, an approve with blocker or major
  findings becomes changes-requested, and the implementer can never approve.
- **Lanes are not sandboxed.** A lane whose shell reaches your home directory
  can still rewrite the engine's record there. The checks narrow that and a
  human gate always precedes the merge. Running lanes under Copilot CLI's
  `--sandbox` is a planned follow-up.

### Fixed

- **Team worker push rule.** The `git push` denial in `omg team` sdk workers
  could be bypassed through git aliases, quote-split spellings, quoted
  full-path git binaries, `send-pack`, `http-push` and `subtree push`. All are
  now refused. This was exploitable on v5.14.0 and earlier.
- **Git 2.56 wording.** Git 2.56 reworded the error for a `.git` file that
  points at a non-repository (`fatal: gitfile does not point to a valid
  repository`). The stderr classifiers knew only the old text and failed
  closed as `probe_failed`, which showed up as the "flaky"
  `state-tools-nongit-ownership` test in CI. All four matchers now accept both
  wordings. This fix is also in 5.14.0's build, but 5.14.0's notes did not
  mention it.

### Known limits

- A regex denylist cannot catch `git $p`, `$(...)` or direct writes to
  `.git/config`; the engine's tamper checks cover those after each lane.
- Git include targets are read without an lstat or size cap, so
  `include.path=/dev/zero` can hang the after-lane snapshot. It fails closed.
- Global `git/ignore`, `attributes`, `core.excludesFile` and
  `core.attributesFile` targets are not hashed.
- The Windows process-tree kill can miss orphaned grandchildren.

# oh-my-copilot v5.14.0

## [5.14.0] - 2026-10-27

Fork **v5.14.0** (from v5.13.1) is a minor release with a **breaking
change**. GitHub Copilot has billed in AI Credits since 2026-06-01
(1 credit = $0.01, charged per token), so the budget now counts AI credits,
and the plugin no longer enforces a budget. `omg team` does not clamp or
refuse fan-out, and the old enforcement settings are deprecated no-ops. Cap
spend with Copilot's own per-session limit (`copilot --max-ai-credits`) and
Copilot admin budgets instead (see the
[migration note](docs/MIGRATION.md#unreleased-budget-unit-is-ai-credits)).

### Breaking

- **Budget enforcement is retired.** `omg team` no longer clamps or refuses a
  launch on budget, `copilot_run_start` no longer refuses a job, the `budget`
  hook never blocks, and `omg budget status` always exits 0. `budget.mode`
  `"enforce"`, `budget.hardLimit`, `budget.perTeamLimit` and
  `"unit": "premiumRequests"` still load, but as deprecated no-ops that warn
  once per surface (SessionStart summary, `omg budget`,
  `omg doctor conflicts`). `--budget-override` is an accepted no-op that
  warns each time it is used. `budget.softLimit` stays as an advisory
  threshold, and the per-worker `maxCreditsPerWorker` session cap stays.
  **Set instead:** Copilot's per-session cap, `copilot --max-ai-credits` or
  SDK `sessionLimits.maxAiCredits` (a soft cap, minimum 30 credits since
  Copilot CLI 1.0.67), and Copilot admin USD budgets at the user,
  cost-center or org level.

### Changed

- **The budget counts AI Credits.** The ledger, `omg budget`, the
  SessionStart summary, the soft-limit notice, the HUD (`creditBudget`,
  `cr:`; `premiumBudget` is still accepted), the smoke checks
  (`scn.team.credits`, `scn.chain.credits`), MCP tool text, release messages,
  docs, runbooks and CI labels all show AI credits. Premium requests remain
  a read-compatible legacy field, so old ledgers load unchanged, and annual
  Pro/Pro+ plans still bill them. A `softLimit` written for premium requests
  now counts AI credits.
- **SDK nano-AIU conversion.** One labelled constant converts the SDK's
  `totalNanoAiu` to credits. Billing, not the SDK, defines the real rate.
- **The default tier-2 smoke costs about 0.6 AI credits**, measured from the
  recorded fixtures.

# oh-my-copilot v5.13.1

## [5.13.1] - 2026-10-26

Fork **v5.13.1** (from v5.13.0) is a patch release. It ports upstream
oh-my-claudecode `dev` faedfd200..ed9eb4fa8 (upstream v5.7.7 to v5.7.17), so
the fork is now at upstream dev ed9eb4fa8. The port is bug fixes only: no new
features and no breaking changes. Most fixes make environment-variable
timeouts stricter or more predictable, harden the team workers on Windows, and
tighten the keyword detector.

### Fixed

- **Environment timeouts are read as whole numbers, not truncated.** Values
  such as `1e3`, `1_000` or `12abc` used to be cut at the first unreadable
  character (`1e3` became 1) and could silently disable a check or start a
  1 ms poll loop. They are now parsed in full, and an unreadable value falls
  back to the default. Affects the host-load gate thresholds
  (`OMC_FREE_MEMORY_THRESHOLD` and the CPU limit; a negative value still
  disables that one check; upstream #4510), the LSP timeouts (upstream
  #4543), the team shell-ready, worker-ready, launch-ack and start-submit
  timeouts (upstream #4545, #4547, #4546, #4558), the team-dispatch
  cooldown (upstream #4557), `OMC_NOTIFY_TMUX_TAIL_LINES` (upstream #4556),
  `OMC_PERSISTENT_MODE_TIMEOUT_MS` (upstream commit 2c3669767) and
  `OMC_PRE_TOOL_ADVISORY_COOLDOWN_MS` (upstream #4600).
- **Notification reply settings must be positive.** A zero or negative
  `OMC_REPLY_RATE_LIMIT` no longer drops every reply, and a zero or negative
  `OMC_REPLY_POLL_INTERVAL_MS` no longer polls Discord or Slack in a tight
  loop; the whole value must be a plain positive integer (upstream #4497).
- **`OMC_DEBUG` has one meaning.** `1` or `true` (any case) turns debug on,
  a comma-separated list enables named scopes, and unset, empty, `0` and
  `false` are off. The delegation enforcer, the learner and
  todo-continuation previously disagreed on the accepted values (upstream
  #4508).
- **A leading UTF-8 BOM is accepted** in JSONC config files (upstream #4494)
  and in the hand-edited `prd.json` and OpenClaw config (upstream #4499).
- **`omg team` on Windows.** The native Windows worker supervisor is repaired
  (upstream #4479). Startup trust prompts are guarded (upstream #4502), pane
  input is refused on every kind of trust prompt (upstream #4528), and
  Claude's trust dialog is still detected when its question wraps over
  several lines (upstream #4611).
- **Team recovery and messages.** Workers whose provider exited inside a
  surviving pane now count as dead, so all-dead recovery is reached
  (upstream #4618). Rebase-conflict messages and the `rebase_conflict` event
  list modify/delete and add conflicts, not only both-modified ones
  (upstream #4608). The pane-ready timeout hint names
  `OMC_TEAM_READY_TIMEOUT_MS` (upstream #4568).
- **tmux sessions with spaces in the name** keep their pane IDs in
  rate-limit-wait (upstream #4544).
- **Keyword detector.** An explicit leading mode keyword in a reference
  prompt keeps working (upstream #4551). Executable commands after a
  `mode:` prefix are no longer treated as informational, and colon-prefixed
  help questions in Korean, Japanese and Thai no longer activate a mode
  (upstream #4553). A bare `ralph:` line followed by a help request, and
  help requests that merely mention a command word, stay informational
  (upstream #4564).
- **Think mode** matches multilingual think keywords as whole words only
  (upstream #4493).
- **Stop hook Jev resolver.** The shadow-mode resolver is detached from
  short-lived hook groups (upstream #4575), and the active parent timeout
  matches the resolver's (upstream #4515).
- **Ralph fails closed on an invalid PRD.** A `prd.json` that cannot be read
  or validated now stops verification instead of passing it (upstream
  commit e47304859, refs upstream #4526).
- **Teleport and providers parse URLs more tolerantly.** PR and issue URLs
  with a trailing slash or sub-page (upstream #4542), PR patch and diff URLs
  (upstream #4604), and remote URLs ending in a slash (upstream #4549).
- **Version ranking.** A prerelease now ranks below its own release
  (upstream #4511).
- **HUD** shows token counts that round up to 1000k in millions (upstream
  #4601).
- **Subagent file summary** keeps the first path of `git status` intact, so
  an unstaged deletion listed first is no longer reported as modified
  (upstream #4607).
- **MCP registry TOML output** escapes unpaired surrogates (upstream #4512).

### Removed

- **Unwired team dispatch hook** (`src/hooks/team-dispatch-hook.ts`, its
  tests and stale `dist` outputs): it had no caller, registration or package
  export (upstream #4581).

### Changed

- The upstream docs list the Node.js hooks for macOS and Linux (upstream
  #4619). Upstream test-only and CI-only changes in this range (deterministic
  SessionStart timing and workflow-stop tests) are ported with no user-facing
  effect (upstream #4514, #4561).

# oh-my-copilot v5.13.0

## [5.13.0] - 2026-10-26

Fork **v5.13.0** (from v5.12.2) is a minor release. It makes OMC's
keep-going modes work on GitHub Copilot CLI: Stop continuations now chain,
ultragoal gets a native goal record, per-agent models reach Copilot, and the
hook adapter is brought up to Copilot CLI 1.0.103. It also adds
`omg hooks doctor` and reworks the `omg release` suite phase. There are no
breaking changes, but **on Copilot a prompt can now cost up to 3 extra
premium requests** from OMC continuations (see Changed and the
[migration note](docs/MIGRATION.md#v5122--v5130-chained-stop-continuation-on-copilot)).

### Added

- **Chained Stop continuation on Copilot** (#279): an OMC Stop block
  continues the session up to 3 times per genuine user prompt, bounded first
  by the mode's own cap. `OMC_COPILOT_STOP_CHAIN_MAX` (1 to 7) overrides it;
  1 restores the old single continuation. Ralph is not extended inside a
  chain, `code-simplifier` honours the cap, and `persistent-mode` does not
  block when the payload says Copilot's native autopilot is on.
- **OMG goal record for ultragoal on Copilot** (#279): `omg ultragoal
  goal-start` and `goal-evidence` write `.omg/ultragoal/omg-goal.json` (or a
  per-plan record with `--plan-id`), which stands in for Claude Code's
  `/goal`. Stop keeps going until every criterion has evidence. The session's
  `plan_id` is recorded in its ultragoal state, a complete record is archived
  as `omg-goal.<timestamp>.json` instead of deleted, and a session-scoped
  cancel removes only that session's plan record.
- **Per-agent models on Copilot** (#281): `omg setup` copies explicit
  `agents.<name>.model` overrides from the user config into
  `subagents.agents["oh-my-copilot:<name>"].model` in
  `$COPILOT_HOME/settings.json` (merge, `.bak` backup, atomic write).
  Tier aliases resolve through the Copilot 5.5 tier table in
  `src/config/copilot-models.json`; unknown ids are skipped with a warning.
  The settings key is not yet verified on a live Copilot; check with
  `/subagents`. Read-only agents also gain `read_bash`, `read_powershell`,
  `list_agents` and `read_agent`.
- **`omg hooks doctor`** (#280): checks `node` on PATH, `copilot/hooks.json`
  against its generator, hook script paths, a sandboxed dry dispatch of every
  entry with recorded Copilot payloads, and the Copilot CLI version.
- **Opt-in live CLI smoke scenarios** (#280): `omg smoke copilot --tier 2
  --scenario continuation,prompt-context,events` runs headless `copilot`
  sessions (about 4 premium requests). The `ultragoal` scenario is still
  marked pending. The default scenario set is unchanged.
- **Copilot payload normalization** (#283): the hook dispatcher adds the
  Claude field names to every Copilot payload (camelCase PermissionRequest
  and SubagentStart, `skill` to `Skill`, plugin MCP names to `mcp__t__x`,
  Copilot argument names to Claude ones), without removing Copilot's keys.

### Changed

- **`context-guard-stop` never blocks on Copilot** (#283): Copilot's token
  sample is stale and the model cannot run `/compact`, so the guard sends its
  advice once per session as a message instead of spending premium requests.
  Context share is read from `events.jsonl` against a per-model limit table.
- **`systemMessage` on Copilot** (#283): it is folded into
  `additionalContext` or the Stop block reason, and a non-blocking Stop's
  message is handed to the next prompt. User notices such as the update
  check therefore reach the model.
- **PermissionRequest on Copilot** (#283): an `allow` or `deny` is emitted at
  the top level and as `hookSpecificOutput.decision`, deny wins when several
  hooks answer, and `ask` emits nothing so Copilot's own flow runs. The
  manifest matcher also lists `bash` and `powershell`.
- **SessionEnd on Copilot** (#279): Copilot fires SessionEnd after every
  turn, so the cleanup job is held until `events.jsonl` records
  `session.shutdown`. The factory-chain link is decided at that real end.
- **Mode keywords** (#279): OMC continuation text and subagent kickoff
  prompts never arm a mode on Copilot, and a question that only mentions a
  mode keyword no longer arms it.
- **`omg release` suite phase** (#282): the vitest suite now runs in its own
  `suite` phase after `commit`. The `--suite` level and `--baseline` are
  recorded per release, `pr` refuses a skipped live smoke unless
  `--allow-skipped-smoke` is given, skipping past `commit` needs a clean
  tree, and re-running a phase voids later phase records. Usage errors exit
  2. See [REFERENCE.md](docs/REFERENCE.md#omg-release).

### Fixed

- **Skill tool on Copilot** (#279): the lowercase `skill` tool name is
  recognized, so the cancel and ultragoal bootstrap and skill-state hooks
  fire.
- **Nested repo under a git-less session root** (#282): a project repo below
  a git-less workspace folder is no longer rejected as foreign. The state
  root is memoized per call, so per-session scans no longer take minutes on
  Windows.
- **Copilot subagents** (#279, #283): the ultragoal guard resolves a child's
  parent session, parallel agents of one type close oldest first, a child's
  Stop skips the context guard and the message handoff, and pending handoff
  files older than 24 hours are pruned at SessionEnd.
- **`omg release` messages** (#282): `verify` names the failed CI jobs when
  npm and the GitHub Release are already published, and `tag` without a
  terminal says to pass `--yes`.

# oh-my-copilot v5.12.2

## [5.12.2] - 2026-10-23

Fork **v5.12.2** (from v5.12.1) is a patch release. It hardens native
Windows provider launch, fixes several cross-platform races, and brings the
Windows test suite to a clean run. It also adds `omg release` and
`omg progress` for maintainers.

### Security

- **Windows: hardened native .cmd/.bat provider launch (argument quoting and
  supervisor launch path); upgrading is recommended for Windows users with
  npm-installed providers** (#274).

### Added

- **`omg release <X.Y.Z>`** (#258): the maintainer release as ten resumable,
  gated phases (preflight, bump, build, gates, smoke, commit, pr, promote,
  tag, verify), with state in `.omg/release/<X.Y.Z>.json`.
- **`omg progress emit|watch|status`** (#255): append-only agent progress
  events, with stall detection for the lead.
- **`omg smoke copilot --tier 2 --scenario filetools`** (#259): an opt-in
  live check that PreToolUse/PostToolUse hooks fire on Copilot's file tools
  and that directory-context injection reaches the model.

### Fixed

- **Races (#268-#276).** SessionEnd lease renewal, job updates and release
  re-read the manifest under the lock, so revision drift from action children
  no longer reads as a lost lease; a worker releasing a still-reserved action
  undoes its claim, so the job can complete. A state-lock `SQLITE_BUSY` during
  open is retried instead of falling back to an unlocked read (concurrent
  duplicate Stop). The Windows supervisor's stdin EPIPE in the worker launch
  bootstrap is handled (#270). `getProjectIdentifier` caches its git probes
  per process, validated by git metadata and environment signatures (#268).
- **Injectors and `apply_patch`** (#259): the rules and directory-context
  injectors read the file paths from `apply_patch` patch text, so they inject
  for GPT-family models too.
- **Windows product fixes:** atomic writes and team `writeAtomic` retry
  EPERM/EACCES/EBUSY renames, and atomic-write rollback no longer fails
  silently; `omg ask claude` passes the prompt over stdin; autoresearch
  tolerates `core.autocrlf`; worktree-root and plugin-cache path handling,
  graph runtime gates, the python REPL fallback and LSP devcontainer URIs.

### Tests

- **Windows test suite.** The Windows vitest baseline (810 failures in 146
  files) is worked down to zero across lanes #256-#276: shared platform helpers
  (`src/__tests__/helpers/platform.ts`, `scaleTiming`), POSIX-only gates,
  load-tolerant timing, and root-cause fixes for four full-suite flakes.

# oh-my-copilot v5.12.1

## [5.12.1] - 2026-10-21

Fork **v5.12.1** (from v5.12.0) is a patch release. v5.12.0 was tagged but
never published to npm: its release job failed on the SessionStart parity
test. v5.12.1 is therefore the first npm release containing everything listed
under [5.12.0] below, including the removal of the `merge_readiness_*` MCP
tools ([migration note](docs/MIGRATION.md#v5110--v5120-merge-readiness-mcp-tools-removed)).

### Fixed

- **Deterministic `update-check.json` key order** (#253). The SessionStart
  hook (`scripts/session-start.mjs` and `templates/hooks/session-start.mjs`)
  writes the update-check cache with sorted keys, so concurrent registry
  fetches no longer produce files that differ only in key order.
- **Hermetic SessionStart parity test.** The parity test sets
  `OMC_UPDATE_REGISTRY_BASE` to a closed local port, so update checks never
  reach the live npm registry; the key-order test now also covers the
  template writer.

# oh-my-copilot v5.12.0

## [5.12.0] - 2026-10-21

Fork **v5.12.0** (from v5.11.0) is a minor release. It ports upstream
oh-my-claudecode `dev` through faedfd200 in two steps: 7cb577e94..51bec397e
(183 commits, upstream v5.7.0 to v5.7.3) and 51bec397e..faedfd200 (97 commits,
upstream v5.7.4 to v5.7.6). It also binds the generated-artifact authorization
check to the fork. **Breaking for MCP callers:** the five retired
`merge_readiness_*` MCP tools are removed, so the configured MCP server now
exposes 56 tools (see Removed and the
[migration note](docs/MIGRATION.md#v5110--v5120-merge-readiness-mcp-tools-removed)).

### Added

- **`omg ask muse`**: a Muse advisor provider (upstream v5.7.2). Grok role
  prompts now go through a private prompt file.
- **`claudeMdEnabled: false`** in `~/.copilot/.omc-config.json` opts out of
  global CLAUDE.md management: install, update, setup, session-start drift and
  doctor leave your own `~/.copilot/CLAUDE.md` untouched (upstream #4383). See
  [REFERENCE.md](docs/REFERENCE.md).
- **`OMC_JEV_PLAN_MODE`** keeps Jev from deciding in plan mode (upstream
  #4395).
- **State-lock deadline API (upstream #4322).** `scripts/lib/state-lock.mjs`
  bounds lock work by the hook budget, with shared deadlines across acquire and
  release, and adds `acquire/withStateFileLockAtPathSync`,
  `getStateFileLockFailureKind` and support for legacy version-0 owners.

### Removed

- **The retired `merge_readiness_*` MCP tools and their runtime**
  (`merge_readiness_start`, `merge_readiness_set_content`,
  `merge_readiness_record_answer`, `merge_readiness_report`,
  `merge_readiness_cancel`; `src/hooks/merge-readiness/`, upstream #4422). The
  `merge-readiness` skill was already retired in 5.0.0; review stays advisory
  and the release hard checks are unchanged. CI now asserts the bridge omits
  them. A client that still calls one gets an unknown-tool error.
- Retired tiered agent names (`executor-low`, `architect-low` and others) are
  gone from docs, prompts and the CLI help; pass a `model` instead (upstream
  #4345). `src/verification/tier-selector.ts` is deleted.

### Changed: upstream port 7cb577e94..faedfd200

- **File-context injectors run only for file tools (upstream #4373).** The
  rules and directory-context injectors moved to the PostToolUse group
  `Read|Write|Edit|MultiEdit`, copied as-is into `copilot/hooks.json`. Copilot
  CLI matches Claude-format hooks against the Claude tool names (`view`→`Read`,
  `create`→`Write`, `edit`→`Edit`); [HOOKS.md](docs/HOOKS.md) documents the
  mapping.
- **Frontmatter parsing** in skills, commands, rules, agents, wiki,
  autoresearch and learner accepts a UTF-8 BOM, CRLF line endings, YAML block
  scalars and quoted flow values (upstream #4392–#4411, #4451, #4452). The
  rules injector supports `{a,b}` brace alternation and trailing comments
  (#4403, #4407).
- **Literal globs.** State-manager list/cleanup, learner triggers and
  factcheck strict globs match literally (#4390, #4416, #4418).
- **Integer CLI options.** `wait`, `session`, team, ralphthon,
  featured-contributors, autoresearch and `factory listen --port` reject
  non-integer values (#4409, #4420, #4439, #4441, #4442).
- **pre-tool-enforcer** matches the cancel and ultragoal bootstrap commands
  as a single `omg`/`omc`/`oh-my-copilot` CLI command, not as a substring.
- SessionStart purges legacy tool-failure state and atomic temp files, defers
  cleanup when the state is locked, and publishes plugin occupancy.
  PostToolUseFailure state no longer stores tool input or error text (#4284).
- Ralph started through the Skill tool gets PRD-mode state (#4363); plan
  consensus runs Architect and Critic reviews in parallel when both are Claude
  agents (#4355).
- omc-doctor's legacy-hook cleanup checks provenance, events, plugin manifests
  and managed policies and verifies fingerprints before removing anything.

### Fixed: upstream port 7cb577e94..faedfd200

- HUD: the npm fallback is restricted to global prefixes, cached load failures
  are reported, the stdin cache is scoped per session (#4398), local API
  records are excluded from the payload estimate (#4437), plugin mode no
  longer imports Zod from the plugin cache (#4454), and quota identity is
  scoped to the stored OAuth account.
- Team: cmux worker startup is stable (#4413), startup ACK and shutdown
  instructions agree (#4404), shutdown acknowledgements are validated before
  they are consumed, and stale Cursor verdicts are quarantined (#4380).
- Plugin cache repair links stale roots only to a real directory (#4375); the
  installer logs "CLAUDE.md already up to date" (#4377); Jev request
  directories are removed after use; empty `OMC_SKIP_HOOKS` entries are
  ignored (#4417); `OMC_DAILY_CHAIN_LIMIT` no longer floors to zero (#4440);
  slash-command parsing keeps the plugin namespace (#4450); blank config-dir
  overrides fall back to the default; agent model JSONC allows trailing
  commas.

### Fixed (fork)

- **Generated-artifact authorization is bound to the fork (#246).** The
  verifier's owner is `RobinNorberg` and the base-owned manifest names
  `RobinNorberg/oh-my-copilot`, so source-only PRs to `dev` pass the
  "Authorize generated artifacts from base trust root" check. Release PRs that
  commit `dist/`/`bridge/` still fail it by design.
- **Fork repository links** point at `RobinNorberg/oh-my-copilot` instead of
  the non-existent `Yeachan-Heo/oh-my-copilot` (omc-doctor, omc-setup, psm,
  CONTRIBUTING, SECURITY); the drift leak scan now flags the wrong slug.
- omc-setup phase 1 names `${COPILOT_HOME:-~/.copilot}` and "all Copilot CLI
  sessions" in the global report.
- The committed `dist/` drops outputs whose source is gone
  (`dist/hooks/merge-readiness/` and three test outputs deleted in v5.5.0).

### Fork deviations: upstream port 7cb577e94..faedfd200

- **Dropped (now upstream):** `lsp_diagnostics_directory` running tsc on
  Windows (#4336, ours) and the split-pane env-file discard (#4333, which
  supersedes our #4335).
- **Kept:** MSYS2/Cygwin tmux keeps the POSIX identity guard; the state-lock
  win32 fixes (cached own process identity, abandoned-nonce recovery, the
  verified liveness cache, the BUSY release retry capped by the operation
  deadline) on top of upstream's deadline API and `testHooks`; the
  `WINDOWS_BASELINE_ENV_KEYS` worker env; generated-artifact authorization
  keep-ours; fork version stamps.
- **New:** `post-tool-use-failure.mjs` uses a 1.4 s process-probe budget on
  win32 instead of 0.9 s (the PowerShell probe takes 0.8–1.1 s); the total
  1.8 s deadline is unchanged.
- `node-hook-fingerprints.json` is kept as upstream ships it; renamed fork
  templates do not match, so omc-doctor leaves them for manual review.

# oh-my-copilot v5.11.0

## [5.11.0] - 2026-10-14

Fork **v5.11.0** (from v5.10.0) is a minor release: the standalone MCP server
gains five `copilot_run_*` tools that delegate a task to a headless Copilot
session in its own git worktree (opt-in with `OMG_COPILOT_RUN_ALLOW=1`). There
is no upstream port in this release; upstream `dev` stays ported through
7cb577e94.

### Added

- **`copilot_run_*` MCP tools: delegate a task to Copilot.** The standalone
  MCP server (`t`, `dist/mcp/standalone-server.js`) gains
  `copilot_run_start`, `copilot_run_status`, `copilot_run_wait`,
  `copilot_run_cancel` and `copilot_run_cleanup`: Claude Code (or any MCP
  client) starts a headless `@github/copilot-sdk` session on a prompt as a
  background job and gets back the final assistant text, the session id, the
  premium requests and AI credits spent, and the worktree path, branch and
  `git diff --stat` to review. Starting needs `OMG_COPILOT_RUN_ALLOW=1` in
  the server env and passes the budget governor (the spend is recorded as
  `copilot-run:<jobId>`). By default Copilot works in a new git worktree and
  branch, not in the caller's tree; the write tool is confined to it and
  refused on the `omg ship` merge-rule paths (the shell policy is a denylist,
  not a sandbox); a timeout (15 min default), a credit cap, cancel and the
  server's shutdown abort the session; at most 2 jobs run at once; cleanup
  never removes a worktree with uncommitted or unmerged work (ignored files
  go with it; links in it are unlinked first, so a junctioned `node_modules`
  target survives — this guard also covers `omg team` worker worktrees).
  `OMC_DISABLE_TOOLS=copilot-run` hides the tools; sdk team workers and the
  jobs' own sessions do not get them, and the Copilot sessions omg starts
  never inherit the opt-in. See
  [REFERENCE.md](docs/REFERENCE.md#mcp-tools-copilot_run_-delegate-a-task-to-copilot).

### Fixed

- **`omg team` worker worktree removal no longer empties a junction target.**
  `removeWorkerWorktree` unlinks untracked symlinks and junctions (only the
  link) before `git worktree remove`, which on Windows recursed through a
  junctioned `node_modules` and emptied its target. A link that cannot be
  unlinked refuses the removal (`worktree_link_unremovable`), and a registered
  worktree with initialized submodules is refused before any link is touched.

# oh-my-copilot v5.10.0

## [5.10.0] - 2026-10-11

Fork **v5.10.0** (from v5.9.0) is a minor release: a premium-request budget
governor (`omg budget`, warn-only by default), the `omg ship` gate engine and
`ship` skill, opt-in in-process SDK tools for sdk team workers, a Copilot
`notification` hook for permission prompts and `ask_user`, the `session-flow`
skill, and upstream oh-my-claudecode `dev` ported through 7cb577e94
(a720eabd0..7cb577e94, 224 commits). Permission auto-approval is narrower: on
Copilot, `npm run build`, test commands, git read commands and heredoc
`git commit`/`git tag` are no longer auto-approved (see Changed).

### Added

- **Premium-request budget governor.** A ledger at
  `.omg/state/budget-ledger.json` records Copilot usage per session and per
  team, each record labelled measured or estimated. Copilot CLI sessions are
  read from their `events.jsonl` (`session.shutdown` /
  `session.usage_checkpoint` totals, else an estimate of one premium request
  per prompt until the session ends); sdk team workers are recorded live by
  their host. New `budget` keys in `.copilot/omg.jsonc`: `mode`
  (`warn` default, `enforce` opt-in), `unit` (`premiumRequests` or
  `credits`), `softLimit`, `hardLimit`, `perTeamLimit`. A fail-open
  `premium-budget.mjs` hook prints a SessionStart summary and a one-time
  notice when a limit is crossed; the HUD gains a `premiumBudget` element;
  in enforce mode `omg team` clamps or refuses a fan-out whose projected cost
  exceeds the limits (`--budget-override` starts it anyway); `omg budget`
  (`status`, `reset`, `--json`) shows and resets the ledger; `omg doctor
  conflicts` warns about invalid values. `OMC_BUDGET_GOVERNOR=0` turns it
  all off. See [REFERENCE.md](docs/REFERENCE.md#omg-budget-ai-credits-budget).
- **New `session-flow` skill (upstream #4319)**: an evidence-backed map of the
  current session; its Tasks are excluded from the continuation hook. The
  plugin now ships 63 skills.

#### `omg ship` and the `ship` skill

- **`/oh-my-copilot:ship`** takes a task or an open PR to merge-ready: an
  executor lane, an independent verifier lane (the implementer's own verdict
  is refused), fix rounds by a fresh agent up to `ship.maxFixRounds`
  (default 2), then the mechanical steps below. The skill ships the executor,
  reviewer and fix brief templates (reviewers get the diff, not the author's
  conclusion) and runs the lanes through `omg team --transport sdk` or the
  in-session Task tool.
- **`omg ship gates <pr> [--watch]`** applies the merge rule to
  `gh pr checks --json`: green only when every check outside
  `ship.advisoryChecks` (default `No Committed Build Artifacts`,
  `Authorize generated artifacts from base trust root` and the two Socket
  Security app checks) is SUCCESS or
  SKIPPED, every `ship.requiredChecks` name has been reported (a missing one,
  such as `Build` before its `needs:` jobs start, is pending), and every
  workflow run for the head sha is completed; unknown states fail closed. A
  failed job whose every failing vitest test matches a title-scoped entry in
  `.github/known-flaky-tests.json`, with no unhandled errors, failed suites
  or failing non-test step in its log, is classified flaky and rerun once per
  run (`gh run rerun <id> --failed`; the budget is recorded before the
  rerun). One watch window lasts 9 minutes (under the 10-minute background
  watcher cap); exit 8 means still pending, so run the command again.
- **`omg ship prepare <pr>`** refuses unless HEAD is the run's PR branch and
  contains the reviewed sha, then merges GitHub's base sha in (`--no-ff`, never
  rebases), resolves an inventory-only sibling conflict with `--theirs`, runs
  `tsc`, eslint on changed files, the tests mapped from the diff and the
  generator `--verify` checks, regenerates the inventory as the last commit,
  and with `--push` pushes plainly to the run's branch. Option-shaped or
  invalid base / branch names and a non-hex `verdict --sha` are refused.
- **`omg ship merge <pr>`** refuses unless the gates are green, the state
  passes its integrity check, and the latest independent approval covers the
  head (only commits `prepare` made may follow the reviewed sha). It prints
  `gh pr merge --admin --merge --match-head-commit <sha>` unless the owner set
  `ship.allowAdminMerge`; there is no CLI flag for the admin merge.
- **`omg ship init <pr> --force`** keeps the replaced run in `previousRuns`;
  replacing a blocked or merged run needs the owner-only `OMG_SHIP_HUMAN=1`.
  Reviewer identity is advisory and the state file is not tamper-proof: a
  sha256 `integrity` field written on every engine update catches hand edits
  (later updates and `merge` refuse a mismatch) but is not a signature.
- Every engine command passes an allowlist guard: only the exact git / gh /
  node shapes the engine builds may spawn, so force pushes, deleting
  refspecs, rebase, pull, amend, `reset`, global `-c` / `--config-env`
  options, option-shaped operands, `git worktree`, `gh api`, `gh -R`,
  `--auto` / `--delete-branch` merges, `.cmd` shims and `npm ci` are refused.
  Run state lives in `.omg/state/ship/<pr>.json` under the state file lock
  and is shape-checked on read (including `history` and `previousRuns`
  entries).
- **Safety settings come from trusted sources only.** `ship.allowAdminMerge`,
  `advisoryChecks`, `requiredChecks` and `knownFlakyFile` are read from the
  user config at its default location, then `.copilot/omg.jsonc` as
  committed on the PR's base branch, then the defaults. The same keys in the
  working-tree project file (a lane can drop one in untracked) or the PR head
  are ignored with a warning, and the known-flaky list is read from the base
  branch. `omg ship merge` refuses a PR whose changed files touch
  `.copilot/omg.jsonc`, `.github/known-flaky-tests.json` or
  `.github/workflows/` unless the owner sets `OMG_SHIP_HUMAN=1`.
- **The base branch is checked against GitHub.** `init`, `gates` and `merge`
  take the base and its sha (`baseRefOid`) from `gh pr view`, fetch the
  base, require `refs/remotes/origin/<base>` to equal that sha, and read
  `<sha>:.copilot/omg.jsonc` with `GIT_NO_REPLACE_OBJECTS=1`, so a lane's
  `git replace` or a moved or shadowed ref cannot change the trusted config.
  When the check (or the fetch) fails, `gates` warns and uses the defaults
  and `merge` refuses. `init --base` must match the PR's base on GitHub, and
  `gates` uses GitHub's base rather than the recorded one.
- **`prepare` merges GitHub's base sha, never a ref name.** It checks that
  `git remote get-url origin` (`insteadOf` applied) is the PR's repository
  (`gh pr view --json url`), fetches the base, requires
  `refs/remotes/origin/<base>` to equal `baseRefOid`, and runs
  `git merge --no-ff --no-edit <baseRefOid>`; the guard no longer allows a
  merge by ref name, so a lane's tag named `origin/dev` or a repointed
  `remote.origin.url` cannot get its content merged and recorded as
  housekeeping. The trusted config loader runs the same remote check.
- **`merge` re-checks housekeeping merges.** The commits after the reviewed
  sha (`git rev-list --first-parent --parents`) must form a chain from the
  head back to the reviewed sha of commits `prepare` recorded, and each
  recorded merge must have two parents, the second GitHub's current
  `baseRefOid` or its ancestor; anything else needs a new verdict.
- **`merge` checks housekeeping content, not just parents.** A recorded
  one-parent commit may change only `inventory/` against its parent; a
  recorded merge may differ only under `inventory/` from the tree
  `git merge-tree --write-tree` rebuilds from its parents, and is refused
  while any `merge.<name>.driver` is configured. A custom merge driver, a
  hook that stages a file, or a file another lane stages during the checks
  can no longer ride into a commit `merge` accepts without re-review.
  `prepare` also hardens the commits it makes: merges and commits run with
  `--no-verify` (hooks never shape engine commits), the inventory commit
  names `-- inventory`, and it refuses to start with staged changes in the
  index.
- Known limits, documented: a lane with write access to `.git/objects` can
  forge loose objects; environment and `PATH` overrides are advisory; `gh`
  resolves the repository from the checkout's remotes too.
- **`ship.trustedBases`** (user config only; default `dev`, `main`,
  `master`): any other base is never read and never admin-merged; `merge`
  prints the command instead.
- **User-config safety keys ignore `APPDATA` / `XDG_CONFIG_HOME`.** They come
  from the default location under the account's home as the OS reports it;
  a file chosen through those variables keeps its other keys, and its safety
  keys are ignored with a warning.
- **The merge's changed-file list is computed locally**
  (`git diff --name-only --no-renames -z <base sha>...<head sha>`): a rename
  out of `.github/workflows/` names the old path too, non-ASCII paths are
  read unquoted, and the 300-file cap of `gh pr diff` no longer blocks a
  merge.
- Engine commands run with a scrubbed environment: the `GIT_*` variables
  that redirect git (`GIT_CONFIG_*`, `GIT_DIR`, `GIT_EXEC_PATH`,
  `GIT_SSH_COMMAND`, ...) and `GH_REPO` / `GH_HOST` are dropped, `GH_TOKEN`
  passes through. The push guard compares protected branch names
  case-insensitively. A legacy-named `.copilot/omc.jsonc` (never read from
  the base) gets one warning instead of one per key. `OMG_SHIP_HUMAN` and
  the lane names stay advisory against a lane that controls its own
  environment.
- `gates` resolves the PR head first, reads checks and workflow runs for that
  sha, and is pending when the head moved during the read; a workflow run
  that completed red without reporting any check (startup failure) is
  failed; a head with no checks and no workflow runs reports
  `no-workflows-triggered` (bot PRs pushed with `GITHUB_TOKEN` trigger no
  workflows). The Socket Security app checks are advisory by default, and a
  test compares `.github/workflows/*.yml` PR jobs with the default
  required + advisory lists.
- `init --force` keeps the implementer and fix-round budget of a run that has
  verdicts (resetting needs `OMG_SHIP_HUMAN=1`). The guard no longer allows
  any npm command and refuses pushes to `main`, `master`, `dev` and the
  run's base.

#### Copilot `notification` hook

- **"Input needed" notifications on Copilot.** The generated
  `copilot/hooks.json` maps Copilot's `notification` event (fork-owned
  `FORK_HOOKS` in `scripts/copilot/build-hooks.mjs`, no upstream counterpart)
  to `scripts/copilot/notification.mjs`. A `permission_prompt` or
  `elicitation_dialog` (which includes the `ask_user` tool) sends OMC's
  `ask-user-question` notification to the configured Discord, Telegram or
  Slack targets. Upstream sends it from PreToolUse for `AskUserQuestion`, which
  Copilot never calls, so on Copilot it never fired. Team workers are skipped.
  A permission prompt is sent as its title, tool category and command binary
  only (`Permission needed: Run command: curl`), never the command arguments.
  `ask_user` text is redacted (`redactTokens`, now also covering secret
  assignments and flags, secret JSON fields, credential headers, `curl -u`,
  `mysql -p`, `login -p`, URL credentials, webhook URLs, PEM keys, OpenAI-style
  keys and padded base64) and capped at 200 characters. Permission-prompt
  notifications are not replyable, and sending one marks the pane
  non-replyable and drops its earlier reply mappings (approval-gate mappings
  stay): remote replies never answer a permission prompt, also for an
  `ask_user` mapping registered while the prompt was sent. When the mappings
  cannot be dropped (registry lock timeout) the prompt is not sent. A title
  that is not plain letters and spaces is sent as `Permission needed`. On a
  stale `dist/` that lacks these guarantees (`NOTIFICATION_CAPS`, redaction
  self-test) the hook sends no permission prompt, and `ask_user` only as
  `Copilot is asking you a question`. A
  permission prompt is sent at most once per 30 s per session, an identical
  `ask_user` question once per 30 s. The hook's run.cjs timeout is now its
  generated 5 s instead of the 60 s default.
  The other three unmapped events (`errorOccurred`, `preMcpToolCall`,
  `userPromptTransformed`) stay unmapped; the reasons are in
  [DEVELOPERS.md](docs/DEVELOPERS.md#copilot-cli-hook-events).

#### In-process plugin tools for sdk team workers (opt-in)

- **`team.sdk.inProcessTools`** (default `false`; env
  `OMC_TEAM_SDK_INPROCESS_TOOLS=1`/`0`) registers the plugin MCP tools in the
  sdk host as SDK session tools and disables the `t` stdio MCP server for that
  worker. Names (`t-<tool>`), schemas and results match the MCP server. An SDK
  without `convertMcpCallToolResult` keeps the MCP server.
  `sdk-session.json` records `tool_transport`. Measured on Copilot CLI 1.0.91
  with SDK 1.0.16, 12 runs per mode: session start median 2843 ms in-process
  vs 2872 ms MCP. The start time is unchanged; each worker saves one node
  process of about 85 MB working set. Off by default; see
  [DEVELOPERS.md](docs/DEVELOPERS.md#sdk-in-process-tools).
- **In-process host lifetime.** After `createSession()` the host checks the
  session's tool metadata for `t-state_read`; a session that does not offer it
  is recreated on the MCP server, and one the SDK cannot check is recorded as
  `tool_transport_verified: false`. `workerDenyTools: ['t']` offers no
  in-process tool. Teardown runs the MCP server's shutdown cleanup (Python REPL
  bridges, LSP clients) with a 5 s deadline; on Windows the bridges go straight
  to `taskkill /F`, since `/T` alone does not stop them. An unhandled rejection is
  recorded and the host keeps serving; an uncaught exception stops the host
  hard with a `failed` session (outcome `tool_crash`); `SIGTERM`/`SIGINT`/
  `SIGHUP` stop it hard. `OMC_TEAM_SDK_INPROCESS_TOOLS` also accepts
  `true`/`false` (any case) and rejects other values as a config error.

### Changed: upstream port a720eabd0..7cb577e94

Upstream oh-my-claudecode `dev` is ported through 7cb577e94 (224 commits,
42 merges). See [MIGRATION.md](docs/MIGRATION.md) for the three upstream
migration notes (glossary rename, shipyard tracker artifacts and audit
contract v2, SSRF guard for IPv6 literals).

- **Shipyard is lean (upstream #4274).** Drydock seeds two faces on day one
  (`CLAUDE.md` + `GLOSSARY.md`); every other surface appears on first use,
  and `scripts/shipyard-audit.mjs` (contract v2) checks only adopted
  surfaces. Navigator maps, launch specs and tickets are tracker-only; the
  glossary file is `GLOSSARY.md` (a legacy `CONTEXT.md` glossary is still
  read, and both at once is a `duplicate-authority` finding).
- **Permission auto-approval is narrower (upstream #4283, #4280).** The
  PermissionRequest hook auto-approves only `git status`, `gh issue|pr
  view|list|status`, `ls` and the repo-scoped inspection commands; build (`npm run build`),
  lint, targeted-test and heredoc `git commit`/`git tag` commands go through
  the normal permission flow. On Copilot this means `git diff`, `git log`,
  `git branch`, `git show`, `git fetch`, `tsc`, `eslint`, `prettier`,
  `cargo`, `pnpm` and `yarn` are no longer auto-approved. The Copilot
  camelCase input shape is unchanged.
- **AFK user settings are opt-in (upstream #4282).** `OMC_AFK_INCLUDE_USER_SETTINGS=1`
  widens a Claude Code factory link or `omg ralph afk` to
  `--setting-sources user,project,local`; chain ledgers carry the choice.
  Copilot links have no setting-sources flag and are unaffected.

### Fork deviations: upstream port a720eabd0..7cb577e94

Three upstream defects are fixed in the fork only; each site carries a
`// fork deviation:` comment so later ports merge them deliberately.

- **Split panes discard the private pane env file again.**
  `splitTeamWorkerPaneWithEvidence` goes back through `runPaneCreationCommand`,
  so a split the server guard did not run, or one that throws, removes the
  `OMC_TEAM_WORKER_ENV_PASSTHROUGH` file (which may hold credentials) on POSIX
  tmux. Upstream left it on disk.
- **MSYS2/Cygwin tmux keeps the POSIX identity guard.** The PowerShell
  `if-shell` guard under MSYS is chosen only when the `tmux` binary is psmux,
  not whenever `TMUX` is unset. Upstream's PowerShell guard is a `/bin/sh`
  syntax error under MSYS tmux, so the team could not start.
- **`lsp_diagnostics_directory` runs tsc on Windows.** The tsc strategy runs
  the project's `node_modules/typescript` with the current Node. Otherwise it
  uses `tsc` from PATH, through cmd.exe on win32 because there it is the
  `tsc.cmd` shim. A missing compiler reports `tsc not found` as a failed check,
  never as clean. Upstream's bare `execFileSync('tsc')` always failed with
  ENOENT on Windows.

### Fixed: upstream port a720eabd0..7cb577e94

- MCP registry sync parses multiline TOML strings and literal strings,
  extended Unicode escapes and quoted keys, infers omitted registry
  transports, and ignores Codex-only type drift (upstream #4297, #4294).
- Native Windows tmux gets a PowerShell identity-guard condition (upstream
  #4269); the fork's psmux private-namespace path, which never runs the
  `if-shell` guard, is unchanged.
- Stale plugin-cache purge validates hook payloads, redirect targets, UNC and
  symlink-cycle traversal before relinking (upstream #4298); cache occupancy
  fails closed on unreadable records (#4299).
- Notifications: JSON webhook templates escape values (#4295), inherited
  template properties are ignored (#4300), custom integration shapes are
  validated (#4301), carriage returns are normalized before reply injection
  (#4308), Telegram proxy exclusions honor ports (#4311), tmux session names
  keep whitespace (#4312), and the reply registry is rewritten atomically
  (#4314).
- HUD: custom rate-provider stderr is drained (#4302) and its cache is keyed
  by command and periods (#4304), completed background-task history is capped
  (#4303), directory hyperlinks are encoded (#4305), and ANSI truncation uses
  visible text (#4306, #4287).
- Team: Cursor worker lifecycle and centralized state resolution (#4272),
  usage records count Unicode characters (#4310) and skip invalid records
  (#4315).
- Also: JSONC comment token boundaries (#4285), payloads without a JSON
  representation are rejected (#4286), complete IPv6 local ranges in the SSRF
  guard (#4288), custom-note delimiter collisions (#4289), literal git tag
  arguments (#4290), exact Azure DevOps host matching (#4291), transcript
  context usage within a complete frame (#4292), incomplete version-manager
  Node installs skipped (#4293), Git remote cache keyed by resolved cwd
  (#4296), directory diagnostics fail on compiler invocation errors (#4309),
  session-search terminal output escapes controls (#4307), LSP file URIs use
  native paths (#4313), and keyword detection skips attributed paste blocks
  (#4318).

# oh-my-copilot v5.9.0

## [5.9.0] - 2026-10-10

Fork **v5.9.0** (from v5.8.1) is a minor release: `omg team` starts headless
SDK workers by default under the Copilot CLI host, Copilot hooks run through a
per-event dispatcher, the project config is `.copilot/omg.jsonc` everywhere, a
daily upstream drift bot proposes ports, and upstream oh-my-claudecode `dev` is
ported through a720eabd0 (ef9a44f0e..a720eabd0, 6 commits). Under Claude Code
the team transport stays `pane`. To keep panes under Copilot CLI, see the
[v5.8.1 → v5.9.0 note](docs/MIGRATION.md#v581--v590-sdk-team-transport-by-default).

### Changed: SDK team transport is the default under Copilot CLI

- **`omg team` defaults to `--transport auto`.** Under the Copilot CLI host
  (the existing host detection) that starts headless sdk workers; under Claude
  Code it stays `pane`. `auto` falls back to panes, with a note on stderr, for
  `--auto-merge`, non-copilot workers, an explicitly assigned
  reviewer-contract role, or a missing `@github/copilot-sdk`. `--transport`
  accepts `sdk`, `pane`, `auto` and the aliases `tmux`/`psmux`; `team.transport`
  in the project config overrides the default. See the
  [migration note](docs/MIGRATION.md#v581--v590-sdk-team-transport-by-default).
- **Parallel sdk worker launch.** Hosts start concurrently
  (`team.sdk.launchConcurrency`, default 4; env
  `OMC_TEAM_SDK_LAUNCH_CONCURRENCY`). In a live 2-worker run the host launch
  took 75.3 s serial and 24.0 to 51.8 s parallel. Each launch still waits for its
  own worker's claim, so a model turn dominates and varies.
- **`omg team status --json`** adds `transport` and, per sdk worker,
  `host_pid`, `runtime_pid`, `session_id`, `attempt_id`, `updated_at`,
  `task_state`, `current_task_id` and `premium_requests_final`. A session file
  from an earlier launch attempt is ignored. The human `sdk_worker=` line adds
  the host pid and session id.
- **`one_team_per_leader_session` sees sdk teams.** It probed only
  `tmux has-session`, so an sdk team never counted. A team is now live while any
  of its sdk hosts is.

### Changed: per-event Copilot hook dispatcher

- **Copilot hooks run through a per-event dispatcher.** `copilot/hooks.json`
  now has one entry per `(event, matcher)` group of `hooks/hooks.json`
  instead of one per hook. Each entry runs `scripts/copilot/dispatch.cjs`,
  which reads stdin once, runs the group's hooks in order with the same
  `run.cjs` routing and per-hook timeouts, and merges the adapted outputs:
  context joined in hook order, any PreToolUse deny wins, a Stop block from
  any hook survives (reasons joined in hook order, and it beats another
  hook's `continue: false`), a throwing hook fails alone, a timed-out hook
  contributes no stdout, PermissionRequest exit 2 is kept, and under
  `OMC_HOOK_FAIL_CLOSED=1` a timeout (124) beats every other exit code.
  Locally on Windows, Stop drops from 1358 to 1011 ms and SessionStart from
  2403 to 2036 ms. `OMC_COPILOT_HOOK_DISPATCH=0` runs one process per hook
  again without regenerating. Claude Code and `hooks/hooks.json` are
  unchanged. See [HOOKS.md](docs/HOOKS.md#per-event-dispatcher).

### Added

- **Upstream drift bot.** A daily workflow, `.github/workflows/upstream-drift.yml`, checks upstream oh-my-claudecode `dev` against the last ported sha. That sha is recorded in the new `.github/upstream-port.json`. When upstream has moved, the bot applies the range with `scripts/port/upstream-drift.mjs`, using the runbook's exclusions and the mechanical rename map. A clean apply opens a draft port PR to `dev`. Conflicts open an issue that lists them. Each upstream head gets one item, older ones are closed, and nothing is force-pushed. The optional `UPSTREAM_DRIFT_TOKEN` secret lets CI run on bot PRs. See docs/DEVELOPERS.md, "Upstream drift bot".

- **`omg smoke copilot --tier 2 --scenario team`** (opt-in, never in `all`):
  a real 2-worker `omg team` on the default transport, from start to a clean
  shutdown, in about 2 premium requests. Checks `scn.team.started`,
  `completed`, `committed`, `status`, `shutdown`, `duration` and `premium`.

### Fixed

- **Team shutdown preserved every worktree a copilot worker ran in.** The
  worker's SessionEnd hook keeps job records under the worktree's own `.omg/`,
  which the clean check counted as dirty. `omg team shutdown` then exited 1 and
  kept the instance reservation and the team state. Untracked
  OMC runtime state no longer counts, and it is removed with the worktree. A
  half-finished forced removal on Windows, where an action runner still holds the
  directory, retries for up to 15 s and then leaves only that runtime state behind
  with a warning. Any other untracked or modified file still preserves the
  worktree.
- **Upstream port `ef9a44f0e..a720eabd0` (6 commits).** `omg ask antigravity`
  now runs on Windows (the advisor spawns `agy`
  without a shell so the prompt reaches it as one argv value), and antigravity team workers are no longer refused on Windows (upstream #4258).
  Session cwds in a repo subdirectory on Windows resolve to the right worktree
  (#4254). cmux teams verify pane ownership through the tmux-compat layer and
  match surfaces by ref or UUID, and `--force` shutdown no longer stalls on
  workers without a verifiable pane (#4261). Plugin cache cleanup keeps
  symlinked versions and ignores orphaned `*.tmp~*` directories (#4263).
- **Project config is `.copilot/omg.jsonc` everywhere.** The security config
  reader, the Stop hook (`persistent-mode.mjs`), the keyword detector's
  `keywordDetector.disabled` opt-out, per-agent model overrides in the
  PreToolUse hook, and `autopilot --workflow` profiles each read a different
  file before (`.copilot/omc.jsonc` or the upstream `.claude/omc.jsonc`). All
  of them now read `.copilot/omg.jsonc` first. `.copilot/omc.jsonc` is read
  as a fallback when the canonical file is absent, and hooks that read
  `.claude/omc.jsonc` before still fall back to it. Docs, skills and error
  messages name the canonical file only.
- **`omg doctor conflicts` reports a legacy-named project config.** It prints
  the exact rename command for `.copilot/omc.jsonc` or `.claude/omc.jsonc`,
  or says the file is ignored when `.copilot/omg.jsonc` also exists. It never
  renames the file and does not count it as a conflict.

### Documentation

- **Copilot CLI hook event audit.** `docs/DEVELOPERS.md` lists every hook
  event Copilot CLI 1.0.91 supports, with evidence from its own package, and
  how each maps to the generated `copilot/hooks.json`. All 11 upstream hook
  events are already projected. The Copilot-only events (`notification`,
  `errorOccurred`, `preMcpToolCall`, `userPromptTransformed`, and the
  protocol-only `postResult` and `prePRDescription`) have no upstream hook to
  map.
  The SDK's callback hooks cover only 10 of the CLI's 15 file hook events.

# oh-my-copilot v5.8.1

## [5.8.1] - 2026-10-06

Fork **v5.8.1** is a patch release: it ports upstream oh-my-claudecode `dev`
bcaceb136..ef9a44f0e, moving parity from upstream 5.6.2 (upstream's own
version did not change in this range). There are no breaking changes and
nothing to migrate. The fork stays ahead of upstream at v5.8.1 vs upstream's
5.6.2.

### Ported from upstream oh-my-claudecode dev (bcaceb136..ef9a44f0e)

- **HUD cache wrapper gets a minimum refresh age and a POSIX-sh fast path
  (#4237).** `scripts/lib/hud-cache-wrapper.sh` skips the lock-and-refresh
  step after printing a cached statusline when the cache is younger than
  `OMC_HUD_MIN_REFRESH_SECONDS` (default 15; `0` restores render-every-call).
  A new fast path at the top of the wrapper reads stdin with the shell's
  `read` builtin, pulls the session id out of compact JSON by parameter
  expansion, and rejects ids with unsafe characters, so a fresh, non-empty
  cache can be printed and the script can exit before the normal
  mkdir/sweep/stdin-save path runs at all. Non-compact JSON, a missing id, or
  an unsafe id falls through to the stock path unchanged.
- **HUD renders todos from `TaskCreate`/`TaskUpdate`, tracked by task id
  (#4242/#4243).** The HUD transcript reader now follows the `TaskCreate` and
  `TaskUpdate` tools, not only `TodoWrite`: `TaskCreate` adds a pending todo
  (held until its tool result supplies the task id), and `TaskUpdate`
  addresses that todo by id to change its status or subject or delete it.
  `TodoWrite` keeps replacing the full list; `TaskCreate`/`TaskUpdate` apply
  on top of it. A follow-up fix corrected the first cut, which matched
  `TaskUpdate` by subject instead of id, so a bare `{taskId, status}` update
  (the issue's own repro) was a no-op.
- **HUD shows the Claude Code effort level (#4249).** A new `effort` HUD
  element reads the effort level from statusline stdin and renders
  `effort:<level>`, colored cool to warm by intensity (dim low, cyan medium,
  yellow high, magenta xhigh, bold magenta max) and never red, since the HUD
  reserves red for critical state.
- **Autopilot state no longer arms from a sanitized pasted-echo prompt
  (#4250/#4251).** `keyword-detector.mjs` detecting a mode keyword (ralph,
  autopilot, ultragoal, ralplan) inside pasted system-echo content used to
  arm that mode's state even though the prompt sanitizes entirely to the
  pasted-echo sentinel. The detector now skips arming any of those states
  for a prompt that sanitizes to the sentinel, and the sentinel string is
  shared with `persistent-mode.mjs`/`.cjs` and the TypeScript enforcement
  path (`src/hooks/autopilot/enforcement.ts`) as defense in depth, so an
  orphaned state is recognized and cleared wherever it is checked.
- **Detached `new-session -F` format kept unescaped (#4252/#4253).** An
  earlier change updated the detached tmux `new-session -F` format string but
  left both call sites allowlisting the old string, so the new format got
  tmux's `#`-escaping and was printed literally, and
  `parseTmuxCreationRecord()` failed every detached team start outside tmux.
  The format is now defined once and reused for both the `-F` argument and
  the allowlists.
- **Ralph's `hardMaxIterations` is enforced in the Stop hook scripts
  (#4256/#4257).** The hard iteration cap was previously hardened only in the
  TypeScript enforcement path; the Stop hook scripts that actually run it
  (`scripts/persistent-mode.mjs`, and now `templates/hooks/persistent-mode.mjs`,
  which previously had no hard max at all) now mirror
  `src/lib/security-config.ts`: the cap is checked before continuing or
  extending an iteration (not only once `max_iterations` was reached), strict
  mode clamps it to at most 200 instead of letting config raise or disable
  it, and the config is read from the XDG/APPDATA directory with the same
  JSONC parsing `keyword-detector.mjs` uses, instead of a hardcoded
  `~/.config` path and a comment regex that broke on URLs.
- Upstream's own release during this range: **v5.6.2**, folded into the
  ported range above.

### Fork

- The fork's own `wiki-session-end` SessionEnd-budget fix (merged upstream as
  #4246) now returns in its canonical upstream form: the hook script imports
  only the lean dist modules upstream already ships
  (`worktree-paths`, `wiki/session-hooks`, `session-end/cleanup-manifest`,
  and, after sealing, `session-end/worker`), replacing this fork's earlier
  variant of the same fix.
- The fork's own team-shutdown reservation fix (merged upstream as #4247) is
  already in the fork since v5.8.0 (#218); it is now also upstream in
  canonical form, so no fork change was needed here.

# oh-my-copilot v5.8.0

## [5.8.0] - 2026-10-06

Fork **v5.8.0** (from v5.7.0) is a minor release: it adds an experimental
headless SDK transport for `omg team`, lets factory chains run past their
first link on Copilot, cuts Copilot hook latency, and runs the headless
Copilot smoke in CI. There is no upstream port in this release; parity stays
at upstream oh-my-claudecode `dev` bcaceb136. No breaking changes, and the
defaults are unchanged: the team transport stays `pane`, the SessionEnd budget
under Claude Code stays 300 ms, and the CI smoke job skips without its
secret. The skill count stays 61. See the
[v5.7.0 → v5.8.0 note](docs/MIGRATION.md#v570--v580-sdk-team-transport).

### Experimental: headless SDK team transport

- **`omg team --transport sdk` (#219):** `omg team 2:copilot --transport sdk
  "<task>"`, or `team.transport: "sdk"`, runs each copilot worker as a
  detached `omg team sdk-host` process that owns one `@github/copilot-sdk`
  session, with no pane and no tmux or psmux. Workers report through the
  unchanged `omg team api`, and `omg team status` shows each worker's
  provider state, turns, credits and premium requests. The transport needs
  `copilot` on PATH and `@github/copilot-sdk` installed
  (`npm i -g @github/copilot-sdk --omit=optional --ignore-scripts`); without
  the SDK each worker fails with that install hint. The default stays `pane`.
- **Permission model:** no allow-all. The host answers every permission
  request: writes only inside the worker's worktree and the team state root,
  reads also in the plugin root, MCP calls only to the plugin server. The
  shell policy is a denylist, not a sandbox: it rejects team control other
  than `team api`, `omg smoke`, `tmux`/`psmux`, `git push` (also as a
  subcommand and through quoting) and the `shell(<prefix>)` entries of
  `workerDenyTools`. Sub-agent tools (`task`, `run_dynamic_workflow`,
  `dynamic_workflows_manage`, `write_agent`, `read_agent`, `list_agents`,
  `search_code_subagent`) and the plugin's `host_smoke` are removed from the
  session. Each worker gets its own `COPILOT_HOME`. The start banner states
  this policy instead of the pane allow-all lines.
- **Credit cap:** `team.sdk.maxCreditsPerWorker` (default 10, a positive
  number; env `OMC_TEAM_SDK_MAX_CREDITS`). At the cap the host aborts the
  turn and takes no more prompts; `omg team status` shows the worker as
  `capped` with a reassign recommendation.
- **Rejected at start under sdk:** `--auto-merge`, non-copilot workers,
  scaling, and an explicitly assigned reviewer role with a verdict contract
  (`critic`, `code-reviewer`, `security-reviewer`, `test-engineer`, via a
  task's `role` or `team.roleRouting`). A contract role only inferred from
  the task text is dropped and the worker runs as a plain executor. Dead
  workers are not recovered.
- **Shutdown** stops all sdk hosts in parallel and kills only processes whose
  identity matches the recorded host. The sdk host stays off the MCP tool
  registry, so the team bundle carries no native modules.
- **Measured:** two live runs on Copilot CLI 1.0.91 with SDK 1.0.16, two
  workers with one task each: 1 premium request per worker, about 3.5 s from
  host spawn to an idle SDK session, `omg team` returned after 72.8 s and
  73.9 s because workers launch one after another, and `omg team shutdown`
  took 8.8 s.

### Factory chains on Copilot

- **Factory chains run past their first link on Copilot (#220):** Copilot CLI has no
  `--session-id`, so a factory chain used to stop silently after one link.
  The spawner now sets `OMC_CHAIN_LINK=<link id>` on each Copilot link, and
  SessionEnd resolves the link as `OMC_CHAIN_LINK`, then the host session id.
  The variable is trusted only when it names a `host: "copilot"` ledger
  that the link's SessionStart bound to the ending session, so neither the
  variable alone nor a nested session inheriting it can inject or end a
  link; the SessionEnd worker never forwards it. A duplicate SessionEnd gets
  the same chain back. Copilot's SessionEnd reason
  `complete` counts as success. Ledgers record `chainLink`, `host`,
  `createdAt` and `parentLink` and are closed once by their link's SessionEnd
  (`closedAt`, `hostSessionId`, `outcome`, `decision`); the watchdog skips
  a closed ledger only when it advanced the chain or left a stop marker, and
  `omg factory status` lists each chain's links. A ledger's
  `maxStageVisits` now carries to later links (above 99 clamps to 99). Under
  a dev plugin root that does not overlap the link's working directory,
  Copilot links get `--plugin-dir` and the SessionEnd worker forwards
  `OMC_PLUGIN_ROOT`. Guardrails, `COPILOT_ALLOW_ALL=false` and the AFK
  profile are unchanged. Verified live with a two-link chain on Copilot CLI
  1.0.91 (2 premium requests).
- **`omg smoke copilot --scenario chain`:** an opt-in tier 2 scenario that
  runs that two-link chain against real `copilot -p` links and asserts the
  link identity, the hand-off, the closeout and the cost from the ledgers
  and both sessions' events. It is not part of `all` or the default set.

### Copilot hook latency

- **Copilot SessionEnd foreground budget is 1500 ms (#224):** `scripts/run.cjs` gave
  `session-end.mjs` and `wiki-session-end.mjs` 300 ms on both hosts, so under
  load Copilot recorded failed SessionEnd hooks (exit 124 with
  `OMC_HOOK_FAIL_CLOSED=1`) and dropped the cleanup. Copilot waits up to 30 s
  for SessionEnd, so the budget is now 1500 ms when `OMC_HOOK_EVENT=SessionEnd`.
  1500 ms is a chosen value (about 5x the idle foreground cost), not one
  derived from a load model. Claude Code keeps 300 ms.
  `OMC_SESSION_END_BUDGET_MS` overrides both. With 4
  parallel lanes of 8 SessionEnd pairs, 0/64 runs fail (before: 56-63/64).
  `session-end.mjs` also loads the factory chain enqueuer only when a chain
  ledger or `OMC_CHAIN_LINK` exists, which cuts its idle median from 300 ms
  to about 260 ms.
- **Copilot runs generic hooks in a Worker (#224):** under Copilot (`OMC_HOOK_EVENT`
  set), `scripts/run.cjs` runs the 18 audited generic hook scripts in a Worker
  thread instead of the Windows `--generic-child-supervisor` chain of three
  Node processes (two on Linux/macOS, which have no supervisor hop). Timeout,
  `OMC_SESSION_OWNER_PID`, extra arguments, stdin, exit code and fail-closed
  124 are unchanged, and on an idle project, every hook's stdout/stderr and
  written files match the child path. A
  Worker-routed hook is about 90 ms faster on Windows and about 50 ms faster
  on Linux/macOS. A Worker cannot preempt a hook blocked in a synchronous
  call, so entries whose own manifest timeout is 3 s or tighter
  (`post-tool-directory-context-injector.mjs`, `post-tool-use-failure.mjs`,
  `subagent-tracker.mjs start`, `wiki-pre-compact.mjs`,
  `workflow-drift-guard.mjs`) stay on the supervised child path instead,
  where `taskkill /T` can still reap a blocked sync `git` call; several of
  the audited scripts make such calls with their own ~2 s timeouts. Local
  bench, sum of medians: Stop 1331 to 976 ms, SessionStart 1919 to 1482 ms,
  PreCompact 994 to 805 ms; PostToolUse and PostToolUseFailure keep their
  child-path cost (789 ms, 188 ms) because their only audited entries have a
  3 s budget. Claude Code keeps the child path.
  `OMC_COPILOT_HOOK_WORKER=0` turns the routing off.

### CI: Copilot smoke job

- **Headless Copilot smoke in CI (#222):** a new `smoke` job in
  `.github/workflows/ci.yml` installs the Copilot CLI (`npm i -g
  @github/copilot`) and `@github/copilot-sdk` on ubuntu-latest and runs
  `omg smoke copilot --tier 2 --sdk-static` after every build, with zero
  model calls. Pushed `v*` tags also run the default scenarios (`smoke`,
  `guardrail`, about 2 premium requests). It authenticates with the
  repository secret `COPILOT_GITHUB_TOKEN` and passes with a skip notice when
  the secret is absent, as on fork PRs. Reports and the kept homes are
  uploaded only after a scan for token-shaped strings and the exact token
  passes. Pinned by `tests/lint/copilot-smoke-ci-workflow.test.ts`; setup in
  [docs/DEVELOPERS.md](docs/DEVELOPERS.md#tier-2-in-ci).
- **Smoke on Linux:** the missing-binary message no longer names the WinGet
  directory off Windows; it points at `npm i -g @github/copilot`.

### Fixes

- **`omg team shutdown` from a fresh shell (#218):** shutdown no longer
  reclaims the active instance reservation just because its owner, the
  `team start` CLI, has exited. Before, every shutdown from a new shell
  failed with `team_instance_reservation_missing`. Only a pending, never
  activated reservation with a dead owner is stale. This affected pane teams
  as well.
- **`--json` honoured (#221):** `doctor conflicts`, `wait status`,
  `wait detect`, `teleport list` and `teleport remove` read `--json` through
  `optsWithGlobals()`, so the parent command's flag no longer swallows it.
  `team status` no longer treats a literal `--json` as the team name,
  resolves the running team when exactly one exists and no name is given,
  and with `--json` prints one JSON document with an `ok` field, including
  the sdk worker fields.
- **`omg smoke copilot --json` stdout stays pure (#217):** the Windows
  no-tmux banner is skipped whenever `--json` is in argv, so even a caller
  that merges stdout and stderr gets only the JSON report.
- **Chain scenario path gate (#223):** `--scenario chain` builds its sandbox
  state paths through `getOmcRoot`, so it passes the multirepo path gate and
  honours a relocated state root.

# oh-my-copilot v5.7.0

## [5.7.0] - 2026-10-05

Fork **v5.7.0** (from v5.6.2) is a minor release: it adds the headless smoke
harness (`omg smoke copilot` and the MCP tool `host_smoke`, tiers 0 to 2),
fixes two hook behaviours, and ports upstream oh-my-claudecode `dev`
486b85bbb..bcaceb136. Upstream is still at version 5.6.1. No breaking
changes: the new peer dependency `@github/copilot-sdk` is optional and
`OMC_HOOK_FAIL_CLOSED` is opt-in. The skill count stays 61. See the
[v5.6.2 → v5.7.0 note](docs/MIGRATION.md#v562--v570-smoke-harness).

### Ported from upstream oh-my-claudecode dev (486b85bbb..bcaceb136)

#4231 to #4234 originated in this fork and were merged upstream; they return
here in upstream's canonical form.

- **`intake run --headless` (#4231):** `intake run` registers `--headless`,
  the flag the entry written by `intake schedule` passes, so scheduled
  sweeps no longer exit with `unknown option '--headless'`. Covered by
  `src/cli/commands/__tests__/intake-headless-flag.test.ts`.
- **Team shutdown tests (#4232):** the dead-owner identity in
  `src/cli/__tests__/team.test.ts` is derived from the host platform, so the
  tests pass on Windows as well as POSIX.
- **State-lock owner-reclaim test (#4233):** adds the missing
  `scripts/dev/repro-state-lock.mjs` and makes
  `tests/integration/state-lock-owner-reclaim.test.ts` assert real lock
  acquisitions.
- **State-lock file identity (#4234):** identity helpers that guard a lock
  artifact or a publication stat with `{ bigint: true }`, so NTFS file ids
  above 2^53 stay distinct (state-lock, mode-state-io and the atomic-write
  twins; the win32 zero-dev tolerance is kept as `0n`).
  `sameStateFileGeneration` compares through `sameFileIdentity`, so a
  generation-bound clear no longer fails closed on win32 dev 0. Before
  quarantining a dead owner, both lock twins re-read the owner record and
  require the same owner as well as the same identity.
- **Team worker env passthrough off the command line (#4236, fixes #4230):**
  `OMC_TEAM_WORKER_ENV_PASSTHROUGH` values are no longer inlined into the
  worker pane's `env -i KEY='value'` command, where they showed in argv and
  tmux `pane_start_command`. Only the fixed baseline stays inline; the
  passthrough values go to a private `0600` file in a `0700` directory that
  the pane's `/bin/sh` sources, removes, and then execs the login shell.

### Fork

- **`omg smoke copilot` and MCP tool `host_smoke`:** a headless smoke check
  that loads a plugin root into the real GitHub Copilot CLI inside a
  throwaway `COPILOT_HOME`. Tier 0 makes no model call: it checks the
  manifest, generated hooks and agents, `plugin list` / `skill list`, and the
  MCP tool count. Tier 1 (`--tier 1`) adds one live session with the prompt
  on stdin, costing one premium request, and asserts the session events,
  hook runs (hooks run fail-closed; `hooks.adapter_errors` fails on any
  `[omg-hook]` error line), plugin and MCP load, and `.omg/` state writes.
  The standalone MCP server now exposes 56 tools; `OMC_DISABLE_TOOLS=smoke`
  hides `host_smoke`. The MCP tool only smokes its own package root unless
  `OMC_SMOKE_ALLOW_ANY_ROOT=1`, and refuses tier 1 unless
  `OMC_SMOKE_ALLOW_LIVE=1`.
  `npm run test:live` runs `tests/live/copilot-smoke.test.ts` (Tier 1 only
  with `OMC_LIVE_SMOKE=1`); the default test run excludes `tests/live/**`.
  See [docs/DEVELOPERS.md](docs/DEVELOPERS.md#headless-smoke-against-a-local-build).
- **Smoke tier 2, SDK-driven scenarios:** `omg smoke copilot --tier 2` drives
  the installed Copilot CLI through `@github/copilot-sdk`, now an optional
  peer dependency that npm does not install
  (`npm i -g @github/copilot-sdk --omit=optional --ignore-scripts`). It adds
  free `sdk.*` checks of the runtime's plugin, skill, agent, and MCP lists
  (`--sdk-static` runs only these) and the scenarios `smoke` and `guardrail`
  by default, plus `skill` and `delegate` (`--scenario <list|all>`), each
  about one premium request, so the default run costs about two.
  `--max-credits` caps the whole run: a scenario that passes it is aborted
  and the rest are skipped. `sdk.tools_excluded` proves the smoke's own
  `host_smoke` tool is hidden from the model. Under vitest a billable run is
  refused unless `OMC_LIVE_SMOKE` names the tier. The report gains `sdk`,
  `cost`, and per-scenario `artifacts.events`. `host_smoke` accepts `tier: 2` and `scenarios`; tier 2
  with scenarios needs `OMC_SMOKE_ALLOW_LIVE=1`, `scenarios: []` does not.
  `npm run test:live` runs the tier 2 static checks when the SDK resolves and
  the default scenarios with `OMC_LIVE_SMOKE=2`.
  See [docs/DEVELOPERS.md](docs/DEVELOPERS.md#tier-2--sdk-scenarios).
- **Hook runner fails closed on timeout when asked:** with
  `OMC_HOOK_FAIL_CLOSED=1`, `scripts/run.cjs` exits `124` when a hook times
  out, instead of `0`. Without the variable it still fails open.
- **Wiki capture fits the SessionEnd budget:** `scripts/wiki-session-end.mjs`
  imports the lean `dist/hooks/session-end/wiki-foreground-bootstrap.js`
  entry instead of the full SessionEnd module graph, which cost about 100 ms
  of the 300 ms SessionEnd budget. Wiki capture now completes reliably under
  Copilot instead of being cut off.

# oh-my-copilot v5.6.2

## [5.6.2] - 2026-10-05

Fork **v5.6.2** (from v5.6.1) ports upstream oh-my-claudecode `dev`
4280efb1f..486b85bbb. Upstream is still at version 5.6.1; the fork bumps its
own patch version. No breaking changes; the skill count stays 61. Nothing to
migrate; see the [v5.6.1 → v5.6.2 note](docs/MIGRATION.md#v561--v562-postinstall-hook).

### Ported from upstream oh-my-claudecode dev (4280efb1f..486b85bbb)

- **contained-fs postinstall (#4217):** `npm install` now runs a
  `postinstall` hook (`scripts/postinstall-contained-fs.mjs`). On macOS it
  builds the contained-fs native addon when no prebuilt
  `native/contained-fs-darwin-<arch>.node` is present; if the build cannot
  run (no Node headers or Xcode Command Line Tools), it prints a one-line
  warning with the manual `node scripts/build-contained-fs.mjs` command and
  exits 0. On Linux and Windows, and in a source checkout (a `.git`
  directory at the package root), it exits 0 without doing anything.
  `scripts/build-contained-fs.mjs` takes a new `--optional` flag that skips
  instead of throwing when the platform is unsupported or no headers are
  found. CI checks that the packed tarball contains the build, postinstall
  and verify scripts, `native/contained-fs.c` and the `postinstall` entry,
  and that the tarball installs cleanly;
  `tests/integration/contained-fs-packaging.test.ts` covers the packaging.
- **Production-safe `team shutdown` (#4218):** shutdown first removes a stale
  team reservation whose owner process is dead (`cleanupStaleReservations`,
  under the lifecycle lock). Shutting down a team with no state prints
  `No team state found for <name>` instead of throwing, and a shutdown error
  prints its message and sets exit code 1 instead of an uncaught failure.
  In the runtime CLI (`src/cli/team.ts`), a team whose config has no valid
  `instance_id` (a partial startup) has its reservation and state directory
  removed (`cleanupAbandonedTeamState`) and exits 1. `startTeamV2` runs the
  stale-reservation cleanup before taking the lifecycle lock, so a dead
  owner's leftover reservation no longer blocks a new team of the same name.
- **git-guardrails latency (#4221):** the destructive-git PreToolUse hook
  runs in a worker thread inside `scripts/run.cjs` instead of a second Node
  process, and `run.cjs` skips it entirely when `OMC_GIT_GUARDRAILS=0`. The
  hook parses the command before the mode lookup, so the state read and git
  calls only happen for a destructive command; there is no substring
  prefilter that could skip a real git command. The Copilot projection
  (`copilot/hooks.json`) invokes the hook through the same `scripts/run.cjs`.

# oh-my-copilot v5.6.1

## [5.6.1] - 2026-10-04

Fork **v5.6.1** (from v5.5.0) ports upstream oh-my-claudecode v5.6.0, v5.6.1
and upstream `dev` through 4280efb1f (862c69273..4280efb1f). It brings the
unattended-run / software-factory surface to Copilot under a scoped AFK
permission profile and hardens host launches on Windows. No breaking changes;
the skill count stays 61. Upgrading? Read the
[v5.5.0 → v5.6.1 guide](docs/MIGRATION.md#v550--v561-fork-upgrade-guide).

### Ported from upstream oh-my-claudecode v5.6.0 / v5.6.1 and dev (862c69273..4280efb1f)

- **Software factory:** a SessionEnd chain enqueuer driven by the project
  route table (`.omg/factory-routes.json`, the single source of truth),
  gate grading, chain guardrails (serial single-session lock and a daily
  cap of 10), check evidence, a diff-first review gate, and a stalled-chain
  watchdog. `omg factory listen` (HMAC-signed tracker intake, bound to
  127.0.0.1), `omg factory init` (seeds the route table and checks
  prerequisites), and `omg factory status` (read-only chain audit).
- **Intake:** `omg intake run` runs the harbor sweep headless;
  `omg intake schedule --cron <expr>` / `--off` registers it with the host
  scheduler (cron, or Task Scheduler on Windows). A run ledger with
  SessionStart reconciliation records unattended-run lifecycles; the
  runs-reconciler test fixtures use relative timestamps so they no longer
  expire.
- **Ralph:** `omg ralph afk` launches an isolated headless ralph run;
  `omg ralph verify` is the only command that computes the feedback
  baseline diff; `omg ralph from-map` plans, claims and launches a run from
  a wayfinder map. Stories are risk-ordered, and the PRD carries a repo
  quality class. The feedback baseline normalizes `node:test` `duration_ms`
  and drops pass/test counters from failure signatures, so a timing-only
  change no longer reads as a new failure (#4215).
- **Unattended-run hardening:** closeouts in ralph, autopilot and team;
  an AFK assumption protocol; an opt-in budget stop; headless harbor and
  refit invocations; a destructive-git guardrail hook
  (`OMC_GIT_GUARDRAILS`); and a stale-run watchdog (`OMC_STALE_RUN_HOURS`).
- **Host-load gate:** expensive operations wait while CPU load, free
  memory or the sibling-session count is over its threshold, and proceed
  if metrics are unavailable (`OMC_HOST_LOAD_*`,
  `OMC_MAX_SIBLING_SESSIONS`).
- **Windows:** the host CLI launches via `COMSPEC` instead of `shell:true`
  (#4154; the fork applies this to both host binaries), zero `lstat` dev is
  tolerated in file identity checks (#4156), and team owner epochs use a
  strict process-start identity (#4211). Session-end deferred chain actions
  survive on Windows, and the omc-setup star endpoint drops its leading
  slash so Git Bash does not rewrite it.
- **Team:** the supervised worker start command stays under 1024 bytes
  (#4191), detached sessions use a dynamic window index (#4193),
  `OMC_TEAM_WORKER_ENV_PASSTHROUGH` forwards custom provider credentials
  (#4194), and `roleRouting` takes a per-role `reasoningEffort` (#4206).
  The fork applies `reasoningEffort` only to providers with a verified CLI
  flag, which excludes Copilot workers.
- **jev:** `:active` mode now acts on the Jev answer in script and TS
  callers, and its configuration and judgment points are documented in
  `docs/HOOKS.md` (#4164, #4208).
- **LSP:** diagnostic URI keys are normalized so Windows drive-letter
  encodings match; malformed escapes are kept verbatim (#4185).
- **Session end:** workers receive `ANTHROPIC_*`, `OMC_HOOK_BRIDGE` and
  model-provider auth alongside the fork's Copilot, Teams, Discord and
  Telegram keys (#4168, #4178), and failed bridge forwards are now reported.
- **State lock:** upstream's owner-file fallback race fix (#4149) and its
  regression test are covered by the fork's stronger variants
  (`scripts/lib/state-lock.mjs`, `src/lib/mode-state-io.ts`). The fork
  keeps capturing identity before the liveness probe and rechecks both the
  owner record and dev/ino before rename. The win32 `ticks:` identity
  encoding in the atomic-write twins is reconciled with upstream's (#4148).

### Fork: Copilot host adaptations and security fixes

- **Unattended runs on Copilot:** factory chain links and
  `omg ralph afk|from-map` launch the Copilot host binary with
  `--no-ask-user` and a scoped AFK permission profile
  (`--allow-tool=shell(gh issue view|comment|edit, gh pr view|list,
  gh label list)`, `--allow-tool=write`, `--allow-url=github.com`, plus
  `--deny-tool=write(.git)`, `--deny-tool=write(package.json)` and
  `--deny-tool=shell(git push)`); single-token `--verify` commands are
  refused on Copilot. `omg intake run` launches Copilot with
  `--no-ask-user` and no allow rules. Copilot cannot pin a session id, so a
  factory chain stops after its first link and the watchdog reports it.
- **Prompt never on a `cmd.exe` command line (security):** on Windows the
  host binary receives the prompt on stdin for both hosts (verified against
  Copilot CLI 1.0.91). Native `.exe` binaries are spawned directly with an
  argv array (`resolveHostBinaryLaunch`, `buildHostBinarySpawn`); only
  `.cmd`/`.bat` shims go through `COMSPEC`, and `quoteForCmd` now keeps
  CRT and cmd quote parity and refuses `%`. Before this, a prompt containing
  `\" --allow-all-tools \"` split the argument vector and `%GH_TOKEN%`
  expanded inside quotes; both were reachable from `package.json` scripts
  (autoresearch setup) and `check_suite.head_branch` (factory listener).
- **`COPILOT_ALLOW_ALL` (security):** excluded from the session-end
  `COPILOT_*` passthrough and forced to `false` on every AFK child, so an
  exported value can no longer widen the AFK profile to unrestricted shell.
- `check_suite.head_branch` is validated before it enters a prompt, and
  `omg intake --host-bin` is validated like the team launch contract.
- `omg intake run` accepts `--headless`, the flag the entry written by
  `omg intake schedule` passes; before this, every scheduled sweep exited with
  `unknown option '--headless'` (also present upstream).
- The copilot worker contract follows #4206's
  `buildLaunchArgs(model, reasoningEffort, extraFlags)` signature, so deny
  flags keep reaching Copilot workers.

# oh-my-copilot v5.5.0

## [5.5.0] - 2026-10-02

Fork **v5.5.0** (from v5.1.0) ports upstream
oh-my-claudecode v5.4.0, v5.5.0 and upstream `dev` through 862c69273
(#4135, #4140), and makes the fork work as a native GitHub Copilot CLI
plugin: hooks, agents, team workers and `omg launch` now follow the Copilot
CLI 1.0.88 contract. Before this release every fork hook was a silent no-op
under Copilot on Windows. Ten new skills (61 canonical total). Upgrading?
Read the [v5.1.0 → v5.5.0 guide](docs/MIGRATION.md#v510--v550-fork-upgrade-guide).

### Ported from upstream oh-my-claudecode dev (v5.5.0..862c69273)

- **Four new skills (57 → 61):** `map` (yard router, which also routes the
  fork-exclusive skills), `pr`, `refit`, and `tdd`. Delivery-loop hardening
  in `launch`.
- **jev** active mode (env-activated), the script-side judgment channel,
  token usage in the shadow log, and `OMC_JEV_QUIET`.
- **budget-guard Stop hook** (`OMC_RUN_BUDGET_TOKENS`) and its enforcement
  log.
- **Team:** honest start-failure reporting, busy-pane vs startup success,
  Windows worker launch environments (#4102, including the PATHEXT
  preference in `src/platform/executable-resolution.ts`), and a final recheck
  window for startup evidence (#4135).
- **Hooks:** unread worker stdin is released, env overrides are validated,
  and the state root resolves without git on PATH.
- **Installer:** user-owned collisions are skipped during bundled skill sync;
  upstream's Windows state-lock bridge path fix (#4140) replaces the fork's
  interim fix.

### Ported from upstream oh-my-claudecode v5.5.0 (v5.4.0..v5.5.0)

- **Four new skills (53 → 57):** `architecture-survey`, `diagram`, `intent`,
  and `minimal-prose-discipline`. Adds the shipyard-audit script (auditing
  `.omg/skills`), the shipyard/launch/drydock discipline rounds, and the
  `cancel` skill rewrite.
- **jev judgment points** (shadow mode) across hooks, plus the `jev-eval`
  script. On win32 the shadow recorder detaches so it survives hook exit.
- **Team:** immutable team instance id lifecycle, scoped cancellation, and
  consistent task claims and monitor snapshots.
- **Hooks:** read-budget preflight, directory-context injector registration,
  and the `${CLAUDE_PLUGIN_ROOT}` brace form in hook commands.
- **State lock:** a file fallback when `better-sqlite3` cannot load. On a
  slow win32 liveness probe the fork retries when the owner artifact vanished
  instead of failing as unverifiable.
- **Launch:** credentials stay off the command line, and the tmux pane is
  exec-replaced.
- **Known Windows gap:** upstream's strict process identity accepts only
  linux/darwin, so team instance recovery fails closed on win32.

### Ported from upstream oh-my-claudecode v5.4.0 (v5.3.0..v5.4.0)

- **Two new skills (51 → 53):** `harbor` (shipyard intake gate) and
  `agent-doc-discipline`.
- **`omg lookout scan`:** a pre-flight danger scan and its parsers.
- **SQLite state-mutation lock** (`scripts/lib/state-lock.mjs`) with
  standalone hook bridge provisioning. It replaces the fork's portable-lockfile
  backend. On win32 the release retries on `SQLITE_BUSY`/`SQLITE_LOCKED`.
- A configurable SessionStart context budget, worktree-paths locale and
  bare-repo probes, team provider preflight and launch-gate hardening, and
  contained-FD graph traversal on Darwin. The Ruby prerequisite is removed.

### Added

- **Copilot plugin manifest.** A root `plugin.json` is the manifest Copilot
  CLI reads; it takes precedence over `.claude-plugin/plugin.json`, which
  Claude Code keeps using. It points `hooks` at the generated
  `copilot/hooks.json` and `agents` at the generated `copilot/agents/`, and
  it carries the MCP server and commands.
- **Generated Copilot hooks** (`npm run build:copilot-hooks`,
  `scripts/copilot/build-hooks.mjs`). `copilot/hooks.json` is derived from
  the upstream-identical `hooks/hooks.json`. Each entry uses `exec: "node"`
  with an `args` array, so no shell runs and a plugin path containing spaces
  stays one argument. `OMC_HOOK_EVENT` names the event. The generator throws
  on a hook command form it does not recognise, so an upstream change breaks
  the build instead of shipping a no-op.
- **Copilot hook output adapter** (`scripts/lib/copilot-hook-adapter.cjs`,
  preloaded with `node --require`). It translates Claude-shaped hook output
  to Copilot's contract: it hoists `additionalContext` to the top level, turns
  PreToolUse blocks into `permissionDecision: "deny"`, maps Stop blocks, and
  converts exit code 2. It fails open on a hook's internal error.
  `OMC_HOOK_FAIL_CLOSED=1` keeps the original exit code, and
  `OMC_HOOK_STRICT=1` makes a hook target that is not a file exit 1. See
  [docs/HOOKS.md](docs/HOOKS.md#copilot-cli-hook-projection).
- **Generated Copilot agents** (`npm run build:copilot-agents`,
  `scripts/copilot/build-agents.mjs`). `copilot/agents/*.md` has the same body
  as `agents/*.md`. Model aliases become Copilot `models:` fallback lists.
  Read-only agents get a `tools:` allowlist without create/edit/apply_patch;
  shell stays allowed, as with Claude's `disallowedTools`. Agents that review
  or edit code get `include-custom-instructions: true`.
- **`copilot` team worker type.** `omg team N:copilot` is accepted by every
  worker validator, and `copilot` is the default worker on a Copilot host.
  Copilot workers launch with `--allow-all-tools --allow-all-paths
  --allow-all-urls --no-ask-user`. Claude-style model ids are mapped to
  Copilot's dotted form (`claude-opus-4-8` → `claude-opus-4.8`).
- **Worker deny rules:** `permissions.workerDenyTools` and
  `permissions.workerDenyUrls` in `omg.jsonc` are forwarded to copilot workers
  as `--deny-tool=` / `--deny-url=`. Deny beats allow. Only copilot workers
  enforce them. `omg team` prints one `[omg team] <provider> workers (xN): ...`
  line per provider to stderr, and for other providers that line says the deny
  list is NOT enforced. Provider advisors print a bypass warning.
- **`omg doctor conflicts`** warns when the legacy `COPILOT_CONFIG_DIR` is set
  and checks that `node` is on PATH.

### Changed

- **Config directory variable:** `COPILOT_CONFIG_DIR` renamed to
  `COPILOT_HOME`, the variable GitHub Copilot CLI actually reads. The old
  name is no longer honoured (no env fallback); `omg doctor conflicts` warns
  when it is set. The `${COPILOT_CONFIG_DIR}` token in `omg.jsonc` guards
  still works as an alias of `${COPILOT_HOME}`, and the package's JS export
  `COPILOT_CONFIG_DIR` remains as a deprecated alias.
- **Host detection:** the host is Copilot when Copilot session markers are
  present; otherwise `CLAUDE_CODE_ENTRYPOINT` selects Claude Code. The team
  default worker, stage routing, scale-up, and the routing-snapshot fallback
  all follow the host.
- **`disableExternalLLM`** now means "only the current host CLI's workers":
  claude on a Claude Code host, copilot on a Copilot host.
- **`omg launch`** spawns and probes the host binary. On Copilot, `--madmax`
  and a typed `--dangerously-skip-permissions` become `--yolo`, and `-p` /
  `--prompt` print mode adds no allow flags. The launcher forwards
  `COPILOT_HOME`, `COPILOT_MODEL`, `GH_HOST`, and `COPILOT_GH_HOST` into tmux;
  tokens travel only through the private transport. The config-dir mirror is
  skipped on Copilot. On macOS, `--madmax` / `--yolo` require tmux on both
  hosts, judged from the raw arguments.
- **`agents.<name>.model`** overrides are applied through the PreToolUse
  `updatedInput` channel, which Copilot does not support, so they are a no-op
  on Copilot. Per-agent models there come from the generated `models:` lists
  or Copilot's own `subagents.agents.<name>.model` setting.
- **SessionStart `init` and `maintenance` hooks** are not projected to
  Copilot. Copilot ignores SessionStart matchers, so they would run (and
  prune state) on every session. Claude Code is unchanged.
- `hooks/hooks.json` and `agents/*.md` stay byte-identical to upstream for
  Claude Code.
- **`node` must be on PATH** under Copilot: a PreToolUse hook that cannot
  start is denied by Copilot itself, which blocks every tool call.

### Removed

- **Fork safe-command auto-approver:** `scripts/safe-command-approver.mjs`
  (the v4-era Copilot `preToolUse` hook that auto-approved "safe" Bash
  commands) and the unused `src/installer/permissions.ts` allowlist generator
  (`generatePermissionAllowList`) are gone. The hook was no longer registered
  in `hooks/hooks.json`, and a review found it approved chained commands
  such as `cat x; curl … | sh`. Use Copilot CLI's native `--allow-tool` /
  `--deny-tool` rules or its assisted-approval mode instead. Upstream's
  `src/hooks/permission-handler/` is unchanged.
- **`--dangerously-skip-permissions` in the copilot worker contract.**
  Copilot rejects the flag, so copilot workers could not launch at all.

### Fixed

- **Every fork hook was a silent no-op under Copilot on Windows.** Copilot
  runs hook commands through PowerShell, which split
  `node "${CLAUDE_PLUGIN_ROOT}"/scripts/run.cjs ...` so that node loaded the
  plugin directory and exited 0. The generated `exec`+`args` hooks remove that
  class of bug and save about 0.5 s of PowerShell startup per hook.
- **State-lock owner-file race** (upstream #4146; fixed upstream by #4149).
  The file-fallback lock captures the artifact identity before the liveness
  probe and re-checks owner and dev/ino immediately before rename, so a live
  replacement lock is never quarantined (8×15 contention: 37/120 → 120/120).
- **State-lock temp names on NTFS** (upstream #4147; fixed upstream by #4148).
  Emergency temp names and reconcile regexes in `scripts/lib/state-lock.mjs`
  use the encoded process identity, because NTFS rejects `:`.
- **SQLite lock probe caching.** Liveness is probed outside
  `BEGIN IMMEDIATE`, and verified owners are cached across retries (give-up
  12.8 s → 1.2 s; 8×15 contention 212 s → 2.5 s). Release has a 5 s
  wall-clock retry budget, accepts an already-absent artifact when the row
  still matches, and can reclaim abandoned own nonces.
- The `copilot` worker was rejected by the team validators and its contract
  could not launch; Copilot model ids used the dashed Claude form.
- **`omg team` startup on native Windows (psmux)** (fork fix over upstream
  #4059): teams run in a private psmux namespace via `-L <ns>` instead of a
  shared socket path, server identity is captured from the session's own
  `new-session` record rather than reconstructed, the `if-shell` guard is
  dropped because psmux cannot run it (every PowerShell condition form is
  mangled or misreported on 3.3.8), and `team-owner-epoch.ts` accepts a
  strict `win32:<ticks>` process identity instead of failing closed on
  win32.

# oh-my-copilot v5.1.0

## [5.1.0] - 2026-09-06

Ports the three upstream oh-my-claudecode releases since the v5.0.0 rebase —
v5.1.0, v5.2.0, and v5.3.0 (upstream dev parity at release time) — into the
fork, adapted throughout to the `omg` CLI, the `.omg/` runtime root, the
`.copilot/` host surface, and the `/oh-my-copilot:` namespace. Five new skills
(51 canonical total): the full Shipyard set — `drydock`, `launch`,
`ask-navigator`, `loft` — plus `minimal-code-discipline`.

### Ported from upstream oh-my-claudecode v5.3.0 (v5.2.0..v5.3.0)

- **Two new shipyard skills (49 → 51):** `ask-navigator` (charts foggy efforts
  into decision-ticket maps, hands off to launch) and `loft` (shape-before-steel
  discipline: throwaway artifacts answer design questions). Launch gained the
  fog gate and map check. Paths adapted to `.omg/wayfinder/` and the
  `/oh-my-copilot:` namespace.
- **Workspace checkpoints:** `omg checkpoint create/list/rollback` shadow
  snapshots for autonomous runs, plus `omg graph run --checkpoint`. The fork
  additionally suppresses CRLF conversion so Windows rollbacks are
  byte-faithful.
- **Remote graph approval gates:** `omg graph run --approval-mode remote` with
  notification dispatch, reply-channel decisions, and
  `omg graph approvals list/decide` (the underlying contained run-dir remains
  Linux-only, as before).
- **Review hardening:** abort-aware gates, denied-only rollback, hardened
  reply/checkpoint paths.
- **Hooks:** stderr preserved after early protocol stdout close (#3963);
  unsupported PostToolUse `suppressOutput` omitted; verifier semantics
  preserved on the Worker path.
- **Perf:** batched Windows cache occupancy identity checks with precise tick
  validation; per-render git path memoization in the HUD.
- Windows test adaptations: case-folded occupancy identities via
  `pathIdentity`, fork rules dir (`.copilot/rules`) in the rules-injector
  guard tests.

### Ported from upstream oh-my-claudecode v5.2.0 (v5.1.0..v5.2.0)

- **Hook runner Windows stdio overhaul:** `run.cjs` protocol writes guarded
  against closed consumers, fail-open before Windows tree reap, single generic
  child reap, EPIPE-safe PassThrough teardown, POSIX process-group reaping, and
  runner-aware SessionEnd foreground ceilings and worker timeouts.
- **LSP hardening:** document open/close lifecycle serialization in the LSP
  client, retired document queue cancellation, and bounded directory
  diagnostics lifecycle in the aggregator.
- **Bounded git calls in worktree-paths** with a memoized `probeGitTopLevel`
  (replacing `getGitTopLevel`/`getWorktreeRoot` call sites), plus the
  symmetric dual-state-root warning on the legacy branch (#3937).
- **HUD:** update and paste-ready upgrade hints (`update-hint` element, adapted
  to `oh-my-copilot` package/plugin names), pid-aware cache lock recovery and
  bounded `.err` reclamation, stale stdin tmp orphan reclamation.
- **Shipyard yard gate (launch C5 sediment pass):** launch now refuses to run
  when the drydock `--check` audit reports actionable findings.
- **session-history-search** bounds retained matches while still counting all.
- **Team:** platform-aware worker launch wrapper for POSIX hosts (#3931).
- Windows adaptations: platform-gated expectations for POSIX-only temp paths,
  `$OMC_TEAM_STATE_ROOT` placeholders, pid-liveness lock tests, and junction
  symlinks in tests; separator-normalized superproject assertions.

### Ported from upstream oh-my-claudecode v5.1.0 (v5.0.2..v5.1.0)

- **Three new skills (46 → 49):** `drydock` and `launch` (the Shipyard
  governed-delivery pair, with the methodology map at `docs/shipyard.md`) and
  `minimal-code-discipline` (opt-in YAGNI-ladder writing-time discipline).
  Skill paths adapted to the fork's `.omg/` runtime root and
  `/oh-my-copilot:` namespace.
- **Cursor default-model hook (#3880):** `externalModels.defaults.cursorModel`
  config plus `OMC_EXTERNAL_MODELS_DEFAULT_CURSOR_MODEL` /
  `OMC_CURSOR_DEFAULT_MODEL` env fallbacks.
- **Team model routing hardening (#3899–#3905):** shared
  `resolveDefaultWorkerModel` across launch and scale-up, normalized persisted
  model defaults, preserved routing provenance and configured defaults during
  scale-up. The fork's `copilot` provider shares the claude resolution path.
- **Delegation enforcement rewrite (#3911 + follow-ups):** the pre-tool-use
  template gained a real shell-command parser (heredocs, here-strings, ANSI-C
  quoting, fd duplication, printf/echo semantics, coprocesses) eliminating
  delegation false positives, and bounded cross-platform temp/scratchpad path
  allowances in both the template and the orchestrator hook. The template now
  allows the fork's `.omg/` state root alongside legacy `.omc/`.
- Test expectations for POSIX-only temp-path shapes are platform-gated so the
  suite reflects the implementation's deliberate rejection of cross-platform
  path shapes on Windows.

# oh-my-copilot v5.0.0

## [5.0.0] - 2026-08-31

The fork was at v4.13.102. It has now been rebased onto upstream
`yeachan-heo/oh-my-claudecode` v5.0.2 and is being released as the fork's own
**v5.0.0**, adopting upstream's canonical Tier-0 workflow surface
(`plan` → `execute` → `review` → `verify`) and retiring a set of legacy skill
and command names outright rather than aliasing them.

### Breaking Changes

- **Retired 11 skills, removed outright (not aliased):** `ultrawork`,
  `ultraqa`, `deep-dive`, `sciomc`, the `cccg` skill (invoked as `/ccg`),
  `omc-teams`, `setup`, `mcp-setup`, `omc-reference`, `learner`,
  `writer-memory`. Their behavior now lives in `execute`, `verify`, `review`,
  `research`, `omc-setup`, `wiki`, `remember`, and `team`.
- **Retired 7 commands:** `ccg.md`, `deep-dive.md`, `learner.md`,
  `mcp-setup.md`, `omc-teams.md`, `sciomc.md`, `writer-memory.md`.
- **Canonical Tier-0 workflows are now `plan → execute → review → verify`.**
  Three new skills are adopted from upstream: `execute`, `research`, and
  `review`. `review` installs as `omc-review` to avoid colliding with a native
  command. A new `compact` command is also added.
- **The `ultrawork` / `ultraqa` / `ultrapilot` hook subsystems are removed**,
  along with the `stagger-launch` hook. `stagger-launch`'s only trigger was
  `ultrawork` mode, and its thundering-herd protection for parallel agent
  launches is **not** carried over to the new workflow surface — this is a
  known regression, not an oversight.
- Post-retirement inventory: **46 skills, 20 agents, 21 commands**.
- **Host CLI surface moved `.claude/` → `.copilot/`.** oh-my-copilot is a
  GitHub Copilot CLI plugin, so it now reads the host's settings, hooks,
  commands, skills, plugins, rules, tasks, and worktrees from `.copilot/`
  instead of `.claude/`. Project config moved to `.copilot/omg.jsonc` (was
  `.claude/omc.jsonc`). Context-file discovery now prefers
  `copilot-instructions.md` and `.copilot/AGENTS.md`, while still falling
  back to `.claude/CLAUDE.md` and `.claude/AGENTS.md` so the plugin keeps
  working when run under Claude Code. A small number of genuine Claude Code
  interop paths still read `.claude/` on purpose (credentials, installer
  agent/command ownership, todo-continuation task files).
- **OMC runtime root moved `.omc/` → `.omg/`.** All oh-my-copilot runtime
  files now live under `.omg/`: state, sessions, logs, plans, research,
  notepad, project memory, drafts, autopilot, and team state. **This release
  does not auto-migrate existing `.omc/` content** — if you have runtime
  state under `.omc/`, moving it to `.omg/` is a manual step.
  `WORKSPACE_MARKER` is still `.omc-workspace` (unchanged in this release),
  so multi-repo workspace anchors keep working.
- **Short CLI command renamed `omcp` → `omg`.** The user-facing command now
  matches the `.omg/` runtime root and `.copilot/omg.jsonc` project config, so
  v4's `omcp <command>` becomes `omg <command>` and the bridge entrypoint
  `omcp-cli` becomes `omg-cli`. **`omcp` is removed, not aliased** — scripts,
  aliases, and CI steps that call it must be updated. The long-form
  `oh-my-copilot` command is unchanged and is the only name present in every
  version, so use it where a command has to work across the upgrade boundary.
  Statusline users: the HUD wrapper is now `omg-hud.mjs` (was `omcp-hud.mjs`);
  see the Migration Guide for the `statusLine` fix-up.

### Added

- **Microsoft Teams notifications**, sent as Adaptive Card payloads with
  `@mention` support via `tagList` entries in `"DisplayName:AAD-Object-ID"`
  format. Configure with `OMC_MICROSOFT_TEAMS_WEBHOOK_URL` or a `teams`
  config block. Supports both Power Automate Workflows and legacy O365
  Connector webhook URLs.
- **RecentTools HUD element**: a rolling list of recent tool calls with
  status icons and target summaries. Opt-in via `showRecentTools`; tunable
  with `recentToolsMax` (default 5) and `recentToolsShowTarget`.
- **Team: per-role provider and model routing** via `.copilot/omg.jsonc`,
  with a resolved-routing snapshot. Declare which provider (`claude`,
  `codex`, `gemini`, `grok`, `cursor`, `antigravity`) and model tier backs
  each canonical role (critic, code-reviewer, executor, planner, etc.) in
  `team.roleRouting`. Routing resolves once at team creation, persists in
  `TeamConfig.resolved_routing`, and is reused across spawn/scale-up/restart.
  Env override via `OMC_TEAM_ROLE_OVERRIDES`. New `omg doctor team-routing`
  command probes CLI presence for every provider referenced by
  `team.roleRouting`. See `skills/team/SKILL.md` § Per-Role Provider & Model
  Routing.
- **Deep Interview: Round 0 topology enumeration** (#2919; first shipped in
  the fork's v4.13.7). It confirms and locks top-level components before
  ambiguity scoring, rotates multi-component targeting, and includes confirmed
  components plus deferrals in generated specs. Existing `deep-interview`
  state files without `state.topology` are treated as legacy state: on resume,
  unfinished interviews run the Round 0 topology gate before the next scoring
  pass, and already-finalized specs are left unchanged as
  topology-not-captured legacy artifacts.

### Fixed

- **Agent ownership inventory** (`src/installer/historical-agent-ownership.ts`)
  was regenerated from the fork's own 23 v4 release tags (57 records).
  Previously it held upstream's agent file hashes, so every fork-installed
  agent failed authentication and would never be reclaimed when upgrading
  4.13.102 → 5.0.0. A new generator script,
  `scripts/generate-historical-agent-ownership.mjs` (with `--verify`), plus
  npm scripts `generate:agent-ownership` / `verify:agent-ownership`, keep the
  inventory reproducible going forward.
- **Plugin manifest (`.claude-plugin/plugin.json`) previously listed only 32
  skills** — upstream's set — so all 14 fork-exclusive skills (five
  `omc-ado-*`, five `omc-gh-*`, plus `critique`, `deep-review`, `discover`,
  and `ralph-experiment`) were never registered with the plugin host. The
  manifest now lists all 46.
- **Team: alias-keyed role routing is honored, and `team.ops.defaultAgentType`
  is restricted to runtime-supported CLI providers.** Role keys accepted as
  aliases (e.g. `reviewer`) now resolve correctly against `team.roleRouting`
  during validation and stage routing, instead of being silently rejected or
  ignored.
- **State-file locking works on Windows and macOS.** `flockPath()` probed only
  `/usr/bin/flock` and `/bin/flock`, so off Linux `acquireLockAt()` returned
  `unlocked: true` while the caller was still told the lock was acquired —
  there was no inter-process exclusion at all. A portable lockfile fallback
  now runs wherever `flock` is absent: `O_EXCL` temp plus `linkSync`
  publication, an `O_EXCL` guard marker serializing reclaim and release, and
  stale owners cleared by a PID liveness probe with a 60s age ceiling. The
  result reports `acquired: false` rather than claiming exclusivity it does
  not have, and `flock` stays the fast path where it exists. Applied
  identically to `scripts/lib/atomic-write.mjs`,
  `templates/hooks/lib/atomic-write.mjs`, and `src/lib/mode-state-io.ts`.
  `OMC_TEST_STATE_LOCK_MODE` selects `none` or `portable` for tests.
- **Named autopilot workflows are no longer refused off Linux.**
  `isWorkflowRuntimeSupported()` required `process.platform === 'linux'` plus
  an `flock` binary, and `namedWorkflowRuntimeSupported()` additionally
  required `/proc/self/fd`, so named workflow profiles were rejected outright
  on Windows and macOS while state writes skipped integrity validation. Both
  gates now ask whether a working state-file lock exists rather than which
  platform is running. The `/proc/self/fd` transcript walk is kept verbatim on
  Linux; elsewhere each path component is rejected up front if it is a symlink
  and the opened file is confirmed by device and inode, preserving the
  no-follow contract.
- **Setup and uninstall no longer require bash or jq.** `/omc-setup` drove
  `scripts/setup-claude-md.sh` and `scripts/setup-progress.sh`, the latter
  exiting when `jq` was missing, and `scripts/uninstall.sh` had no non-bash
  equivalent — so a Windows user without Git Bash could never complete setup
  and had no supported uninstall, and resume broke on a stock macOS install.
  `scripts/setup-claude-md.mjs`, `scripts/setup-progress.mjs`, and
  `scripts/uninstall.mjs` are the documented entry points; `uninstall.mjs`
  takes `--dry-run` and `--yes`. The shell scripts remain for back-compat.
- **A fresh plugin cache is runnable on Windows without a rewrite.** The shipped
  `hooks/hooks.json` uses `node "$CLAUDE_PLUGIN_ROOT"/scripts/run.cjs`, the one
  launcher cmd.exe and POSIX sh resolve the same way, and the install-time
  rewrite now self-heals a manifest left in the `sh`/`find-node.sh` form by an
  install on another OS — which previously failed every hook on Windows with
  `'sh' is not recognized`. POSIX installs still take the `find-node.sh`
  bootstrap unconditionally: it resolves `node` from `PATH` when it is there
  and from the nvm/fnm/volta locations when it is not, so it is correct in both
  cases (issue #892).
- **Skill instructions run on Windows.** Eighteen skills, across 21 markdown
  files, embedded POSIX-only command blocks with no Windows variant — including
  the cancel skill's emergency stop-hook escape (a sha256 shell function, GNU
  `date -u -d`, and a python3 heredoc) and the hud install step, whose
  `mkdir -p` and `cp` meant `omg-hud.mjs` was never installed while
  `statusLine` pointed at it. Those blocks are now `node -e` one-liners. The
  cancel escape reuses `scripts/lib/state-root.mjs`, so it honours
  `OMC_STATE_DIR` and workspace markers exactly as the state tools do.
- **Autoresearch evaluator commands run on Windows.** Evaluator commands are
  user-authored POSIX `sh`; running them through `spawnSync` with `shell:true`
  handed them to `cmd.exe`, so every iteration recorded `error` and no mission
  could pass. `src/platform/posix-shell.ts` discovers a real POSIX shell and
  routes the command through `bash -lc`; when none exists the record carries
  an actionable message instead of an inscrutable `cmd.exe` failure.
- **Workflow integrity checks accept NTFS file ids.** Windows file ids
  routinely exceed `Number.MAX_SAFE_INTEGER`, but the transcript identity was
  built with `Number(stat.ino)` and then validated with
  `Number.isSafeInteger`, so the producer emitted values its own validator
  rejected and named workflow Stop handling answered
  `workflow_descriptor_integrity_failed`. Rounding also let two distinct files
  compare equal. Device and inode now travel as decimal strings, matching what
  `mtimeNs` and `ctimeNs` already did; validation still accepts a legacy safe
  integer, so existing state keeps validating.
- **Windows path matching in team permissions, the bridge daemon, and worktree
  cleanup.** Three defects of the same shape: `isPathAllowed` compared a
  `relative()` result carrying backslashes against `/`-written globs, so
  `allowedPaths` denied everything and — more seriously — `deniedPaths` stopped
  denying anything; `validateConfigPath` built containment by concatenating
  `homeDir + '/'`, which no resolved Windows path matches, so the bridge daemon
  could not start at all; and `assertCleanLeaderWorktree` still filtered
  untracked `.omc` after the runtime root was renamed, so OMC's own metadata
  made the leader look dirty and blocked a second worker. All three now go
  through `path.relative` with segment boundaries preserved.
- **The OMC config directory is unified on `${COPILOT_CONFIG_DIR:-~/.copilot}`.**
  `scripts/lib/config-dir.mjs` and `.cjs` defaulted to `~/.claude` while
  `src/utils/config-dir.ts` and `scripts/lib/config-dir.sh` — which their own
  header names as mirrors — defaulted to `~/.copilot`. The bash lifecycle
  therefore wrote `.omc-config.json` where the Node hooks never looked, so
  settings written by one half of the install were invisible to the other.
  Setup now also adopts a stranded pre-unification `~/.claude/.omc-config.json`
  when the resolved location has none, copying rather than moving; the
  `omc-doctor` skill reports one it finds.
- **Background daemons start under Volta and nvm-windows.** The rate-limit-wait
  daemon and the notification reply-listener spawned themselves as
  `spawn('node', ...)` with a stripped env, so where the `node` on the
  forwarded `PATH` did not exist the spawn failed and the daemon silently never
  started. Both now use `process.execPath`, which needs nothing from `PATH`.
  `resolveDaemonModulePath` also follows the shape of the path it is given
  rather than the host platform.
- **The CLI trust check understands Windows.** Trusted prefixes were POSIX-only
  paths joined onto `$HOME`, `OMC_TRUSTED_CLI_DIRS` was split on `:` (shredding
  `C:\Tools\bin`), and matching was a case-sensitive `startsWith`, so every CLI
  resolution on Windows warned about a non-standard path with no way to silence
  it. Home now comes from `USERPROFILE` on Windows, Windows contributes its own
  trusted roots, the override splits on the platform delimiter, and boundary
  matching uses `path.relative`.
- **Every tmux call goes through argv.** `tmuxShell` built a bare
  `tmux <command>` string, skipping the win32 `.cmd`/`COMSPEC` wrapping
  `resolveTmuxInvocation` exists to apply and forcing callers to POSIX-quote
  format arguments — `cmd.exe` passes single quotes through literally, so
  `-F '#{pane_id}'` came back quote-wrapped and pane matching never fired.
  `isTmuxAvailable` also probes with `shell:false`, so an install path
  containing a space no longer reports tmux as missing. This removes the last
  shell-string assumptions from the tmux surface, which is what a Windows
  tmux-compatible binary such as psmux needs; it was verified with unit tests
  against mocked spawns rather than a live tmux session.

### Changed

- **Fork-exclusive skills preserved through the rebase (14):** the five
  `omc-ado-*` Azure DevOps skills, the five `omc-gh-*` GitHub skills, plus
  `critique`, `deep-review`, `discover`, and `ralph-experiment`.
- **Publishing is unchanged:** a `v*` tag still produces a GitHub Release and
  npm publish via `release.yml`. Upstream moved to OIDC Trusted Publishing;
  this fork deliberately did not adopt that change.
- **Executable resolution is consolidated into `src/platform`.** The Windows
  resolution ritual (`where`/`which`, `.cmd` shim handling, `COMSPEC`
  fallback) had been reimplemented independently in six places, most without a
  timeout — a hook checking for a formatter could hang on an unreachable
  network-drive `PATH` entry. `src/platform/executable-resolution.ts` now
  exposes `resolveExecutable`, `isExecutableAvailable`, and `probeExecutable`,
  and the copies in `src/team/cli-detection.ts`, `src/team/model-contract.ts`,
  `src/mcp/cli-detection.ts`, `src/hooks/plugin-patterns/index.ts`,
  `src/tools/lsp/servers.ts`, and `src/cli/tmux-utils.ts` all delegate to it.
  Importers are unchanged. The `COMSPEC` retry validates its arguments against
  a closed grammar before they reach `cmd.exe`.

### Install

```bash
npm install -g oh-my-copilot@5.0.0
```

---

## [4.11.5] - 2026-04-09

### Fixed (ported from upstream oh-my-claudecode v4.11.4)
- **Keyword detector: narrow false-positive suppression** — Added activation and diagnostic intent detection near keywords. Prompts like "ralph keeps looping" or "what is autopilot mode now?" no longer trigger skill invocations, while explicit requests like "use autopilot to fix bug" still activate correctly (#2411)
- **Installer: portable hook command paths on Windows** — Windows hook commands now use bash-portable `${COPILOT_CONFIG_DIR:-$HOME/.copilot}` expansion instead of CMD-only `%USERPROFILE%` syntax (#2415)
- **HUD: fallback to older built cache versions** — When the latest cached plugin version fails to import, the HUD wrapper now tries progressively older built versions before giving up (#2416)
- **Team: preserve forceInherit by skipping worker model resolution** — When `OMC_ROUTING_FORCE_INHERIT=true`, worker model resolution is skipped to preserve parent model inheritance (#2418)
- **Preemptive compaction: fallback to hook context window usage** — When transcript lacks context_window fields, the hook now falls back to `context_window.used_percentage` or token-based calculation from hook input (#2412)

## [4.11.4] - 2026-04-09

### Fixed (ported from upstream oh-my-claudecode v4.11.3)
- **Node resolution: prefer PATH over ephemeral execPath** — PATH-resolved node is now preferred over `process.execPath` which may point at CI toolcache or Homebrew Cellar version-specific paths that disappear after upgrades (#2396)
- **Hooks: avoid .json false positives in source extension check** — `.json` and `.jsonl` files no longer trigger false "Bash command may modify source files" warnings (#2395)
- **Autoresearch: strip TMUX env for nested session compatibility** — Autoresearch launched from inside a nested tmux session no longer silently creates sessions on the nested server (#2385)
- **Symlink path resolution fixes** — Fixed asymmetric symlink resolution in worktree-paths, autoresearch contracts, learner finder, and team fs-utils (#2372)
- **Installer: detect enabledPlugins field** — `hasEnabledOmcPlugin()` now checks both `enabledPlugins` (modern) and `plugins` (legacy) settings fields (#2371)
- **Ralplan: deactivate stale state after completion** — Prevents ralplan state from rearming after consensus completion or circuit breaker exhaustion (#2370)
- **HUD: version fallback from path** — When package.json is missing, version is extracted from the plugin cache directory path (#2362)

### Changed
- **Build scripts: --watch mode** — All esbuild scripts now support `--watch` flag for development hot-reload
- **Plugin-dir helper** — New shared `resolvePluginDirArg()` utility for CLI plugin directory resolution

## [4.9.0-preview.1] - 2026-03-20

### Added
- **Autoresearch module** (`src/autoresearch/`): Thin-supervisor autoresearch with keep/discard/reset parity, guided interview flow, and Claude session setup
- **Ralphthon module** (`src/ralphthon/`): Autonomous hackathon lifecycle mode with PRD-driven phases, tmux interaction, and idle detection
- **Deep-dive skill**: 2-stage pipeline combining trace (causal investigation) with deep-interview (requirements crystallization) and 3-point injection
- **Deepinit manifest tool** (`src/tools/deepinit-manifest.ts`): Manifest-based incremental deepinit for hierarchical AGENTS.md documentation
- **HUD session summary element**: AI-generated session summary (<20 chars) displayed in HUD, opt-in via `sessionSummary: true`
- **Skill resources guidance**: Bundled skill resources discovery and rendering for better skill context
- **MCP standalone shutdown handler**: Parent-PID polling and signal-based shutdown for orphaned MCP servers
- **CLI commands**: `omcp autoresearch`, `omcp ralphthon`, HUD watch loop extraction
- **Deepsearch magic keyword**: Enhanced codebase search mode with parallel agent orchestration
- **cmux multiplexer support**: Team sessions can now launch from cmux surfaces alongside tmux

### Fixed
- **Security: ReDoS guards** — `safe-regex` validation on user-supplied regex patterns in live-data deny/allow lists
- **Informational keyword filtering** — Questions like "what is ralph?" no longer trigger execution modes (supports EN, KO, JA, ZH)
- **Skill-state collision prevention** — OMC built-in skills no longer collide with project custom skills of the same name (#1581)
- **Session-end fire-and-forget** — Notification and cleanup promises no longer block the SessionEnd hook timeout (#1700)
- **Orchestrator idle allowance** — Orchestrators can go idle while delegated subagents are still running (#1721)
- **Bridge/MCP child process cleanup** — Orphaned bridge and MCP child processes are cleaned up on shutdown (#1724)
- **Bedrock/Vertex model passthrough** — Provider-specific model IDs passed as-is to team workers instead of normalizing to invalid aliases (#1695, #1415)
- **Team split-pane cleanup** — Shutdown now discovers and removes split-pane workers after metadata drift (#1751)
- **LSP singleton protection** — Process-global singleton prevents duplicate LSP client managers across module reloads
- **LSP idle deadline management** — Per-client idle deadlines with configurable timeout via `OMC_LSP_IDLE_TIMEOUT_MS`
- **Kotlin LSP update** — Updated to official JetBrains kotlin-lsp implementation (#1710)
- **Task router fix** — `build-fix` intent now maps to `code-edit` capability instead of `testing`
- **Marketplace clone protection** — Auto-update no longer runs destructive resets on marketplace clones (#1755)
- **Legacy state cleanup consolidation** — Unified ghost-legacy cleanup across multiple candidate paths
- **Project memory preservation** — customNotes and userDirectives preserved when re-detecting project environment (#1689)
- **Print mode tmux bypass** — `--print`/`-p` flag bypasses tmux wrapping so stdout flows to parent process (#1666, #1685)
- **Orphaned tmux session cleanup** — Failed tmux attach now kills the orphaned detached session
- **Keychain credential freshness** — HUD prefers the freshest non-expired Keychain entry when multiple exist (#1684)

### Changed
- Agent tool model parameter denial extended to cover both Task and Agent tools on Bedrock/Vertex (#1415)
- Learner now scans `.agents/skills/` directory alongside `.claude/skills/` for skill discovery
- Bridge manager tracks owned sessions and passes `OMC_PARENT_PID` env var for orphan detection

## [4.8.2-preview.4] - 2026-03-18

### Added
- **Complexity-first phase selection**: Heuristic classifier (`src/hooks/complexity-classifier/`) classifies tasks as SIMPLE/STANDARD/COMPLEX before autopilot/ralplan runs planning. SIMPLE skips planning phases, COMPLEX adds Critic review. AI fallback model configurable via `/omc-setup` (defaults to haiku).
- **Circular fix detection**: Error hash tracking (`src/hooks/circular-fix-detector/`) detects when the same error recurs 3+ times in ultraqa/ralph QA loops. Generates structured escalation report at `.omcp/escalation-report.md` instead of retrying endlessly.
- **Stagger delay for parallel launches**: Advisory stagger hook (`src/hooks/stagger-launch/`) injects 1-second delay guidance between rapid-fire agent launches in ultrawork to prevent thundering herd rate limits. Configurable via `stagger_delay_ms` on UltraworkState.
- **Structured recovery manager**: Orchestration-level failure classification (`src/hooks/recovery/orchestration-recovery.ts`) with mapped recovery actions (retry, retry with backoff, skip, escalate). Per-task attempt tracking with 2-hour rolling window. Integrates with circular fix detector for escalation path.
- **Multi-pass deep review** (`/deep-review`): New skill that runs 3 parallel review passes (Security, Quality, Structural) followed by a validation pass that confirms/dismisses findings. Also accessible via `--deep` flag on code-reviewer agent.
- **Context accumulation between phases**: Hook (`src/hooks/context-accumulator/`) captures key outputs after each autopilot phase or ralph story and injects them into the next phase's agent prompt as `<prior-phase-context>`. Truncated to 12KB per phase, session-scoped.
- **Ideation/discovery skill** (`/discover`): Spawns 6 parallel specialist agents (Security, Quality, Tests, Performance, Documentation, Architecture) to scan a codebase and produce a prioritized improvement backlog at `.omcp/discover/backlog.md`. Supports scoping to subdirectories.
- **Semantic merge resolution**: Extended git-master agent with `<Merge_Conflict_Resolution>` protocol for AI-assisted merge conflict resolution — reads full file context, resolves semantically, verifies with build/tests.

## [4.8.2-preview.3] - 2026-03-18

### Added
- Claude Code CLI as a supported team worker provider (`omcp team N:claude "..."`)
- `ralph-experiment` skill documented in README and copilot-instructions
- Hierarchical docs/ structure (get-started, guides, reference, architecture, migration)
- `docs/index.md` as documentation table of contents

### Changed
- README trimmed to gateway document (~180 lines), detailed content moved to docs/guides/
- All `omg-*` commands renamed to `omc-*` (omc-setup, omc-doctor, omc-plan, etc.)
- All `OMP`/`OMG` abbreviations standardized to `OMC`
- Agent tiers reference updated to reflect actual 18 agents (from 32 pre-consolidation)
- Multi-AI Orchestration section lists all 4 providers (Copilot, Claude, Gemini, Codex)

### Fixed
- `claude` agent type: binary corrected from `copilot` to `claude`
- Broken `https://docs/REFERENCE.md` URLs in README
- Phantom agent entries removed from AGENTS.md (11 non-existent roles)
- Agent counts updated from 28/32 to actual 18 across all docs
- `OMP:VERSION` markers renamed to `OMC:VERSION` in installer

### Removed
- 11 translated README files (English-only going forward)
- 7 stale root markdown files (ANALYSIS.md, IMPLEMENTATION_SUMMARY.md, etc.)
- `docs/partials/` (duplicate of docs/shared/)
- `docs/ko/` Korean translations
- `seminar/` presentation materials
- `benchmark/` SWE-bench (empty results)
- `skills/hud/` (Copilot doesn't support custom HUDs)
- `.github/SPONSOR_TIERS.md` and sponsor badges
- Star history charts

## [4.8.2-preview.1] - 2026-03-17

### Changed
- Initial release as oh-my-copilot
- All URLs updated to `RobinNorberg/oh-my-copilot`
- Preview versions publish to npm under `preview` tag
- `.copilot-plugin/` references corrected to `.claude-plugin/` in CI
