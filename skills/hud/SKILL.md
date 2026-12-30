---
name: hud
description: Configure HUD display options (layout, presets, display elements)
argument-hint: "[setup|minimal|focused|full|status]"
role: config-writer  # DOCUMENTATION ONLY - This skill writes to ~/.copilot/ paths
scope: ~/.copilot/**  # DOCUMENTATION ONLY - Allowed write scope
level: 2
---

# HUD Skill
`<copilot-home>` means COPILOT_HOME if set, else `~/.copilot`.

Configure the OMC HUD (Heads-Up Display) for the statusline.

Note: All `~/.copilot/...` paths in this guide respect `COPILOT_HOME` when that environment variable is set.

## Quick Commands

| Command | Description |
|---------|-------------|
| `/hud` | Show current HUD status (auto-setup if needed) |
| `/hud setup` | Install/repair HUD statusline |
| `/hud minimal` | Switch to minimal display |
| `/hud focused` | Switch to focused display (default) |
| `/hud full` | Switch to full display |
| `/hud status` | Show detailed HUD status |

## Auto-Setup

`<plugin-root>` is two levels above the directory the host shows as `Base directory for this skill` (`CLAUDE_PLUGIN_ROOT` or `OMC_PLUGIN_ROOT` when no base directory is shown). Write it as a literal absolute path.

Always run the setup script below for `/hud setup`. For plain `/hud`, check the config directory (`<copilot-home>` means COPILOT_HOME if set, else `~/.copilot`). Run setup if `hud/omg-hud.mjs` is missing **or** `settings.json` is missing or has no `statusLine`. Check only whether the setting exists; do not print the settings file. After setup, report the script output and tell the user to restart Copilot CLI (or Claude Code).

**IMPORTANT**: Run the script. Do NOT write the wrapper or edit `settings.json` by hand.

### Setup (One Command)

```bash
node "<plugin-root>/scripts/hud-setup.mjs"
```

The script:
- copies the canonical wrapper `scripts/lib/hud-wrapper-template.txt` to `<copilot-home>/hud/omg-hud.mjs`, with its helpers (`omg-hud-cache.sh`, `find-node.sh`, `lib/config-dir.*`); the template is the single source of truth and is guarded by drift tests (`src/__tests__/hud-wrapper-template-sync.test.ts`, `src/__tests__/paths-consistency.test.ts`);
- sets `statusLine` to the same cached command the installer writes, so the HUD refreshes at most every 15 seconds per session. It replaces a missing `statusLine`, a legacy string, or an existing OMC `statusLine`;
- leaves a `statusLine` owned by another tool unchanged and reports it;
- removes the superseded wrappers (`omg-hud.js`, `omcp-hud.mjs`, `omcp-hud.js`, `omcp-hud-cache.sh`).

The command uses forward slashes and works on Windows as well.

To disable the 15-second refresh throttle, set `OMC_HUD_MIN_REFRESH_SECONDS=0` in the environment of Claude Code.

## Display Presets

### Minimal
Shows only the essentials:
```
[OMC] ralph | todos:2/5
```

### Focused (Default)
Shows all relevant elements:
```
[OMC] branch:[main] | ralph:3/10 | US-002 | skill:planner | ctx:67% | agents:2 | bg:3/5 | todos:2/5
```

### Full
Shows everything including multi-line agent details:
```
[OMC] repo:[oh-my-copilot] branch:[main] | ralph:3/10 | US-002 (2/5) | ctx:[████░░]67% | agents:3 | bg:3/5 | todos:2/5
├─ O architect    2m   analyzing architecture patterns...
├─ e explore     45s   searching for test files
└─ s executor     1m   implementing validation logic
```

### Presets per host

The same `minimal`, `focused` and `full` presets apply on both hosts. The HUD detects the host from the statusline payload and layers a Copilot overlay over the preset, under your own `elements`. The label reads `[oh-my-copilot#version]` on both.

Focused on Copilot CLI (the model, effort, directory and branch are left to Copilot's own footer):
```
[oh-my-copilot#5.13.1] | cr:0.4 | autopilot | session:25m | skill:ralph | ctx:[###-------]31% | agents:1 | T:5 A:2 S:1
└─ x exec          4m  lane-b: events reader (call_ta)
```

Defaults the overlay changes:
- **Off on Copilot:** `model`, `effort`, `cwd`, `gitBranch`. Set one to `true` to show it anyway.
- **On on Copilot, off on Claude Code:** `copilotMode` (plan or autopilot, and yolo), `team` (live `omg team` run), `ultragoal` (open plan progress).
- **Off on every host (opt-in):** `factory` (software factory items that need you: `factory:4! inspect`, `run:1` while engines run; counts only). Set `"factory": true` under `elements`; in a repository with factory state it costs about 0.5 s per status-line render (without one: a few file-system checks, no factory module loaded).

**Ignored on Copilot** (no data source, forced off even when set to `true`): `rateLimits`, `enterpriseMode`, `showEnterpriseCost`, `apiKeySource`, `thinking`, `todos`, `sessionSummary`, and the payload warning.

The `T:` `A:` `S:` counts and the agent list come from the last 4 MB of the session's `events.jsonl`, so they undercount in very long sessions. See [REFERENCE.md](../../docs/REFERENCE.md#configure-hud-statusline) for the full host matrix.

## Multi-Line Agent Display

When agents are running, the HUD shows detailed information on separate lines:
- **Tree characters** (`├─`, `└─`) show visual hierarchy
- **Agent code** (O, e, s) indicates agent type with model tier color
- **Duration** shows how long each agent has been running
- **Description** shows what each agent is doing (up to 45 chars)

## Display Elements

| Element | Description |
|---------|-------------|
| `[OMC]` | Mode identifier |
| `repo:[name]` | Git repository name (cyan) |
| `branch:[name]` | Git branch name (cyan); in a linked worktree followed by `wt:[name]`. The brackets let a double-click select only the value |
| `ralph:3/10` | Ralph loop iteration/max |
| `US-002` | Current PRD story ID |
| `skill:name` | Last activated skill (cyan) |
| `effort:high` | Effort level (Claude Code payload, or Copilot `reasoningEffort` events; off by default on Copilot) (dim low, cyan medium, yellow high, magenta xhigh, bold magenta max) |
| `ctx:67%` | Context window usage |
| `agents:2` | Running subagent count |
| `bg:3/5` | Background task slots |
| `todos:2/5` | Todo completion |
| `jev:1 active 0 shadow` | Jev judgment points that run, and an open breaker; nothing while Jev is off |

## Usage Limits

The five-hour and weekly limit values come from the `rate_limits` field that Claude Code sends on stdin. When stdin has none, the HUD reads them from the usage API with the OAuth token. A token without the `user:profile` scope (for example a `claude setup-token` token in headless setups, `CLAUDE_CODE_OAUTH_TOKEN`) gets no data from that API, so those values stay blank unless stdin carries `rate_limits`.

## Color Coding

- **Green**: Normal/healthy
- **Yellow**: Warning (context >70%, ralph >7)
- **Red**: Critical (context >85%, ralph at max)

## Configuration Location

HUD config is stored in `~/.copilot/settings.json` under the `omcHud` key (or your custom config directory if `COPILOT_HOME` is set).

Legacy config location (deprecated): `~/.claude/.omg/hud-config.json`

## Manual Configuration

You can manually edit the config file. Each option can be set individually - any unset values will use defaults.

```json
{
  "preset": "focused",
  "elements": {
    "omcLabel": true,
    "updateNotification": true,
    "ralph": true,
    "autopilot": true,
    "prdStory": true,
    "activeSkills": true,
    "lastSkill": true,
    "contextBar": true,
    "agents": true,
    "agentsFormat": "multiline",
    "backgroundTasks": true,
    "todos": true,
    "thinking": true,
    "thinkingFormat": "text",
    "permissionStatus": false,
    "apiKeySource": false,
    "profile": true,
    "promptTime": true,
    "sessionHealth": true,
    "sessionDisplay": "duration",
    "useBars": true,
    "showCallCounts": true,
    "callCountsFormat": "auto",
    "safeMode": true,
    "maxOutputLines": 4
  },
  "thresholds": {
    "contextWarning": 70,
    "contextCompactSuggestion": 80,
    "contextCritical": 85,
    "ralphWarning": 7
  },
  "staleTaskThresholdMinutes": 30,
  "contextLimitWarning": {
    "threshold": 80,
    "autoCompact": false
  }
}
```

### Stop guard

`omcHud.thresholds` and `omcHud.contextLimitWarning` control the HUD, not the Stop hook that asks you to run `/compact`. Set `OMC_CONTEXT_GUARD_THRESHOLD` to an integer from 1 to 94 (default 75%). Values of 95 or higher fall back to 75, not off. To disable just this hook, add `context-guard-stop` to the comma-separated `OMC_SKIP_HOOKS` environment variable.

Copilot notes: `thinking`, `todos` and `apiKeySource` above are ignored on Copilot. `effort` is off on Copilot by default and not in this example; add `"effort": true` to show it (Claude Code shows it by default).
### Call counts

The call-count badge covers the whole session transcript. Tool, agent and skill calls are counted once per `tool_use` id, also when the transcript repeats a record. For a transcript over 4 MiB the HUD keeps the counts and the position reached in `.omg/state/sessions/<session>/hud-call-counts.json` and reads only what was appended since. A backlog over 64 MiB is spread over several renders, which show the counts of the last 4 MiB until it is read. Lines over 16 MiB are not counted. The file is removed when its session ends.

### callCountsFormat

Controls the call-count badge icon style:
- `"auto"` (default): emoji on macOS/Linux, ASCII on Windows/WSL
- `"emoji"`: force `🔧 🤖 ⚡`
- `"ascii"`: force `T: A: S:`

### sessionDisplay

What the `session:` field shows (requires `sessionHealth`):
- `"duration"` (default): elapsed time, e.g. `session:12m`
- `"id"`: first 8 characters of the current status-line `session_id`, e.g. `session:abcd1234`; omitted when Claude Code sends no ID

### safeMode

When `safeMode` is `true` (default), the HUD strips ANSI codes and uses ASCII-only output to prevent terminal rendering corruption during concurrent updates. This is especially important on Windows and when using terminal multiplexers.

### agentsFormat Options

- `count`: agents:2
- `codes`: agents:Oes (type-coded with model tier casing)
- `codes-duration`: agents:O(2m)es (codes with duration)
- `detailed`: agents:[architect(2m),explore,exec]
- `descriptions`: O:analyzing code | e:searching (codes + what they're doing)
- `tasks`: [analyzing code, searching...] (just descriptions)
- `multiline`: Multi-line display with full agent details on separate lines

## Troubleshooting

If the HUD is not showing:
1. Run `/hud setup` to auto-install and configure
2. Restart Claude Code after setup completes
3. If still not working, run `/omc-doctor` for full diagnostics

**Legacy string format migration:** Older OMC versions wrote `statusLine` as a plain string pointing at the pre-v5 wrapper name (e.g., `"~/.claude/hud/omcp-hud.mjs"`). Modern Claude Code (v2.1+) requires an object format. Running the installer or `/oh-my-copilot:hud setup` will auto-migrate legacy strings to the correct object format:
```json
{
  "statusLine": {
    "type": "command",
    "command": "node ${COPILOT_HOME:-$HOME/.copilot}/hud/omg-hud.mjs"
  }
}
```

**Upgrading from v4 (`omcp-hud.mjs` → `omg-hud.mjs`):** v5.0.0 renamed the wrapper along with the `omcp` → `omg` command, and the old file is no longer installed. A `statusLine` left over from v4 still points at `hud/omcp-hud.mjs`, so the HUD silently renders nothing after the upgrade — the command is simply missing. Re-run `/hud setup` to rewrite the entry, or edit `~/.copilot/settings.json` by hand and replace `hud/omcp-hud.mjs` with `hud/omg-hud.mjs`. Step 6 above also clears the stale v4 files so they cannot be picked up again.

**Node 24+ compatibility:** The HUD wrapper script imports `homedir` from `node:os` (not `node:path`). If you encounter `SyntaxError: The requested module 'path' does not provide an export named 'homedir'`, re-run the installer to regenerate `omg-hud.mjs`.

Manual verification:
- HUD script: `~/.copilot/hud/omg-hud.mjs`
- Settings: `~/.copilot/settings.json` should have `statusLine` configured as an object with `type` and `command` fields

---

*The HUD updates automatically every ~300ms during active sessions.*
