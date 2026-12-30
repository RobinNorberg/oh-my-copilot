# Phase 4: Completion

`<plugin-root>` is the plugin directory resolved in the omc-setup skill's "Plugin Root" step. Write it as a literal absolute path in every command below, never as a shell variable.

## Detect Upgrade from 2.x

Read the previous setup metadata even on resume or `--force`. Step 2.4 leaves it intact until Mark Completion below. A config file alone is not evidence of an upgrade: Phase 2 can create one on a fresh install.

```bash
node "<plugin-root>/scripts/setup-config.mjs" detect-upgrade
```

Set `IS_UPGRADE=true` only for `upgrade-2x` (the special 2.x welcome).

## Show Welcome Message

### For New Users (IS_UPGRADE is not true):

```
OMC Setup Complete!

You don't need to learn any commands. I now have intelligent behaviors that activate automatically.

WHAT HAPPENS AUTOMATICALLY:
- Complex tasks -> I parallelize and delegate to specialists

MAGIC KEYWORDS (optional power-user shortcuts):
Just include these words naturally in your request:

| Keyword | Effect | Example |
|---------|--------|---------|
| autopilot | Autonomous execution | "autopilot build me a todo app" |
| ralph | Persistence mode | "ralph: fix the auth bug" |
| ralplan | Iterative consensus planning | "ralplan this feature" |
| deep interview | Requirements interview | "deep interview me before coding" |
| deslop / anti-slop | Cleanup review | "deslop this module" |
| deep-analyze | Analysis mode | "deep-analyze the flaky test" |
| tdd | TDD mode | "tdd the parser" |
| deepsearch | Codebase search | "deepsearch where config is loaded" |
| cancelomc | Stop active OMC modes | "cancelomc" |

CANONICAL WORKFLOWS (Tier-0):
omc-plan -> execute -> omc-review -> verify, invoked as /omc-plan and /omc-review.
/deep-interview and /ralplan are independent planning workflows.
/research and /team are internal lanes; /autopilot, /autoresearch, /ralph, /ultragoal stay directly invocable.

TEAMS:
Spawn coordinated Copilot CLI workers on a shared task list:
- omg team 3:executor "fix all TypeScript errors"
- omg team 5:debugger "fix build errors in src/"
Under Copilot CLI, workers run headless as copilot-sdk sessions by default (--transport pane puts them in tmux/psmux panes). Team orchestration is explicit via omg team — there is no bare "team" keyword.

MCP SERVERS:
Register extra MCP servers (web search, GitHub, etc.) through Copilot CLI's native MCP config (`copilot mcp add ...`, stored in `mcp-config.json` in the Copilot config directory). OMC's bundled MCP server is already registered via the plugin's .mcp.json.

HUD STATUSLINE:
The status line now shows OMC state. Restart Copilot CLI to see it.

OMC CLI HELPERS (if installed):
- omg hud         - Render the current HUD statusline
- omg teleport    - Create an isolated git worktree
- omg team status - Inspect a running team job
- Session summaries are written to `.omg/sessions/*.json`

That's it! Just use Copilot CLI normally.
```

### Retired in 5.0.0 (older configuration only)

Show this section for `upgrade-2x` or `legacy-setup` from the Detect Upgrade output (`legacy-setup` covers any persisted `setupVersion` 2.x-4.x, so 4.x users see it, and includes migration the installer left pending). Skip it for `standard`.

The following commands and keywords were removed in 5.0.0 and are not aliased:
/ultrawork, /ultraqa, /ultrapilot, /swarm, /pipeline, /merge-readiness,
/deep-dive, /sciomc, /ccg, /omc-teams, /setup, /mcp-setup, /omc-reference,
/learner, /writer-memory, /local-build-reminder.
Use the replacement instead — see the migration table in docs/MIGRATION.md
(commonly /execute for ultrawork, /verify for ultraqa, /team for omc-teams,
/omc-setup for setup, and Copilot CLI's native MCP config (`copilot mcp add`) for mcp-setup;
/wiki for omc-reference).

### For Users Upgrading from 2.x (IS_UPGRADE is true):

```
OMC Setup Complete! (Upgraded from 2.x)

IMPORTANT: Some legacy 2.x and 3.x commands were retired in 5.0.0 and are
not aliased. Use the replacement workflows listed in the migration table.

WHAT'S NEW in 3.0:
You no longer NEED those commands. Everything is automatic now:
- Just say "autopilot build me ..." instead of /autopilot
- Just say "ralph: <task>" instead of /ralph
- Just say "cancelomc" instead of /cancel

MAGIC KEYWORDS (power-user shortcuts):
| Keyword | Same as old... | Example |
|---------|----------------|---------|
| autopilot | /autopilot | "autopilot build me a todo app" |
| ralph | /ralph | "ralph: fix the bug" |
| ralplan | /ralplan | "ralplan this feature" |
| deep interview | /deep-interview | "deep interview me before coding" |
| cancelomc | /cancel | "cancelomc" |

TEAMS (NEW!):
Spawn coordinated Copilot CLI workers on a shared task list:
- omg team 3:executor "fix all TypeScript errors"
- Under Copilot CLI, workers run headless as copilot-sdk sessions by default (--transport pane puts them in tmux/psmux panes)

HUD STATUSLINE:
The status line now shows OMC state. Restart Copilot CLI to see it.

OMC CLI HELPERS (if installed):
- omg hud         - Render the current HUD statusline
- omg teleport    - Create an isolated git worktree
- omg team status - Inspect a running team job
- Session summaries are written to `.omg/sessions/*.json`

Your configuration is preserved; retired commands are not recreated.
```

## Optional Rule Templates

OMC includes rule templates you can copy to your project's `.claude/rules/` directory for automatic context injection:

| Template | Purpose |
|----------|---------|
| `coding-style.md` | Code style, immutability, file organization |
| `testing.md` | TDD workflow, 80% coverage target |
| `security.md` | Secret management, input validation |
| `performance.md` | Model selection, context management |
| `git-workflow.md` | Commit conventions, PR workflow |
| `karpathy-guidelines.md` | Coding discipline -- think before coding, simplicity, surgical changes |

Copy with:
```bash
node "<plugin-root>/scripts/setup-config.mjs" copy-rules
```

See `templates/rules/README.md` for details.

## Mark Completion

Mark setup complete:

```bash
node "<plugin-root>/scripts/setup-progress.mjs" complete
```

With no version argument, `complete` reads the `OMC:VERSION:` marker from `.claude/CLAUDE.md`, falls back to the marker in the global `CLAUDE.md` (honouring `COPILOT_HOME`), then to `omg --version`, and finally records `unknown`.
