#!/usr/bin/env bash
# Oh-My-Copilot Uninstaller
# Completely removes all OMC-installed files and configurations

set -e

BLUE='\033[0;34m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

echo -e "${BLUE}Oh-My-Copilot Uninstaller${NC}"
echo ""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$SCRIPT_DIR/lib/config-dir.sh"

# A bare $COPILOT_HOME in a hook command names the selected root only when this environment sets it.
config_dir_env_set=false
if [[ -n "${COPILOT_HOME//[[:space:]]/}" ]]; then config_dir_env_set=true; fi

# Copilot config directory (defaults to ~/.copilot)
COPILOT_HOME="$(resolve_claude_config_dir)"
# Match the installer's lexical normalization without following directory links.
COPILOT_HOME="$(sh "$SCRIPT_DIR/find-node.sh" -p 'require("node:path").normalize(process.argv[1])' -- "$COPILOT_HOME")"
# The hook bootstrap exits successfully even when it cannot find Node.
if [[ -z "$COPILOT_HOME" ]]; then
  echo "Unable to normalize the configuration directory. Uninstallation cancelled." >&2
  exit 1
fi
if [[ "$COPILOT_HOME" != / ]]; then
  COPILOT_HOME="${COPILOT_HOME%/}"
fi

echo "This will remove ALL OMC components from:"
echo "  $COPILOT_HOME"
echo ""
echo "Components to be removed:"
echo "  - Agents identical to bundled definitions (modified and legacy files kept)"
echo "  - Unmodified bundled files in marked skill directories"
echo "  - Hooks (keyword-detector, session-start, persistent-mode, etc.) and hooks/lib"
echo "  - HUD statusline (hud/)"
echo "  - Version and state files"
echo "  - OMC hook entries and statusLine in settings.json"
echo "  - Unmodified commands and the hooks left by older releases"
echo ""
if [ -t 0 ]; then
    read -p "Continue? (y/N) " -n 1 -r
    echo
else
    # Try reading from terminal if script is piped
    if [ -c /dev/tty ]; then
        echo -n "Continue? (y/N) " >&2
        read -n 1 -r < /dev/tty
        echo
    else
        echo "Non-interactive mode detected or terminal not available. Uninstallation cancelled."
        exit 1
    fi
fi

if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Cancelled."
    exit 0
fi

# Remove a file only when it is byte-identical to its bundled copy. Install skips existing
# files and some names (agents, hooks, HUD) are generic, so a matching name alone does not prove ownership.
remove_if_bundled() {
  local installed="$1" bundled="$2"
  if [[ -f "$bundled" && -f "$installed" && ! -L "$installed" && ! "$bundled" -ef "$installed" ]] &&
      cmp -s "$bundled" "$installed"; then
    rm -f "$installed"
  fi
}

# The installer writes hooks/lib/state-lock.mjs as a generated bridge (its paths vary per install), not a byte copy.
# Recognize that generated structure; any other file with this name belongs to the user.
is_state_lock_bridge() {
  local file="$1"
  [[ -f "$file" && ! -L "$file" ]] || return 1
  grep -Fq 'OMC state-lock bridge' "$file" &&
    grep -Fqx 'const canonical = await import(pathToFileURL(HELPER_PATH).href);' "$file" &&
    grep -Fqx 'export const isEmergencyOwnerLive = canonical.isEmergencyOwnerLive;' "$file"
}

# The installer writes hud/omg-hud.mjs and hud/omg-hud-cache.sh from package templates that carry these headers.
# Any other file under those names is the user's own (the HUD may have been skipped), so it is kept with a statusLine that runs it.
is_omc_hud_file() {
  local file="$1" header="$2"
  [[ -f "$file" && ! -L "$file" ]] && grep -Fq "$header" "$file"
}

# The installer rebinds one import of workflow-stage-prompts.mjs (readStandaloneHookLibPayload in src/installer/index.ts),
# so its installed form is compared with the bundled copy after the same replacement.
remove_if_rebound_stage_prompts() {
  local installed="$1" bundled="$2"
  [[ -f "$bundled" && -f "$installed" && ! -L "$installed" && ! "$bundled" -ef "$installed" ]] || return 0
  if sed -e 's/\r$//' -e "s|^import { skillSlash } from './skill-slash.mjs';\$|const skillSlash = (name) => \`/\${name}\`;|" "$bundled" | cmp -s - "$installed"; then
    rm -f "$installed"
  fi
}

# Commands older releases installed under generic names. A file is ours only when its text is one that a release shipped:
# the list holds the first 32 hex digits of the SHA-256 of each shipped text, without CRs and outer whitespace.
legacy_command_hashes='
06aa5cce373a83282ab8c6834a5d5f91
06c3f03a59696fbad5cc34b1759df729
09c5254a7420060689bf99e12cad6c68
165d5e158c3af8ea139388a59b7b028d
1916d9e81ed9bedbae50f9f8c741a005
19d35edfbd3ef604667ee1df3ab52ec5
1aa7871ba31c9f7c056b34b4f716a8ce
1e1470ac8cd79276afeea3c9408fb8de
2271161fd1c1770e94a73ad57f825d3f
349999d56e414f82ba0a88fc115a3695
3aea97913c7893ac564a2e93b7a97cec
3e821d3ddd16ea371a4c74915ac0d8ca
40c3c4cc1a6ec2a86eda3493e2d0e291
499ec3db6d6836bc0d445dc4d1613fc0
5b801cf0ee3497336d131ae15cd69b2d
6c13c318287a7a96443ab6bc18e56198
7009d6b3d8a0abe0cd032570320cef7b
846ccd8d475371ea32041fc14b5e15e1
9085befb2ffb1e661df07a84f379932c
94f27c3eae7f352103aa7313457730da
b09279e37d572ee171be03bce296a9fd
b390f1a03da5ba36f0cd8f440fb144f9
b6f28bcfbe8f014e8d9e57b519caecd3
bb1632514d5e41a4baac15500b9282e0
bfb6518eb0f9e653146daf1aeac86541
c20fc0ee8a34da652934149f3a96cfd9
c85e8fa2391365acbf5f2260eb34b82b
d0f5e2ac1f2f9d08e7d85dbe03b5ad52
d57559a33139f48d14e7eb2275488cde
f13b3e748c4c21a947ee579116cd534f
fda5738b8f70c2bfaf3f658b5e29771e
fdf29716e0847c43be85af86d6223535
'
remove_legacy_command() {
  local file="$1" hash=""
  [[ -e "$file" || -L "$file" ]] || return 0
  if [[ -f "$file" && ! -L "$file" ]]; then
    hash="$(sh "$SCRIPT_DIR/find-node.sh" -p 'require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1], "utf8").replace(/\r/g, "").trim()).digest("hex").slice(0, 32)' -- "$file" 2>/dev/null)" || hash=""
  fi
  if [[ ${#hash} -eq 32 && "$legacy_command_hashes" == *"$hash"* ]]; then
    rm -f "$file"
  else
    echo "  Kept $file (not a file this package installed, or changed since)"
  fi
}

echo -e "${BLUE}Removing agents...${NC}"
if [[ ! -L "$COPILOT_HOME/agents" ]]; then
  for bundled in "$SCRIPT_DIR"/../agents/*.md; do
    remove_if_bundled "$COPILOT_HOME/agents/${bundled##*/}" "$bundled"
  done
fi

# Remove commands (older releases only; current installs write none)
echo -e "${BLUE}Removing commands...${NC}"
# A linked commands directory may be shared with another config; never delete through it.
if [[ ! -L "$COPILOT_HOME/commands" ]]; then
  for name in coordinator omc ultrawork deepsearch planner orchestrator; do
    remove_legacy_command "$COPILOT_HOME/commands/$name.md"
  done
fi

# Installation merges into existing directories. Walk only bundled entries, never user links.
remove_skill_copies() {
  local installed="$1" bundled="$2" entry target
  [[ -d "$installed" && ! -L "$installed" ]] || return 0
  for entry in "$bundled"/* "$bundled"/.[!.]* "$bundled"/..?*; do
    [[ -e "$entry" && ! -L "$entry" ]] || continue
    target="$installed/${entry##*/}"
    if [[ -d "$entry" ]]; then
      remove_skill_copies "$target" "$entry"
    else
      remove_if_bundled "$target" "$entry"
    fi
  done
  rmdir "$installed" 2>/dev/null || true
}

echo -e "${BLUE}Removing skills...${NC}"
for bundled in "$SCRIPT_DIR"/../skills/*; do
  skill="$COPILOT_HOME/skills/${bundled##*/}"
  marker="$skill/.omc-managed"
  [[ -f "$bundled/SKILL.md" && -f "$marker" && ! -L "$marker" ]] || continue
  [[ ! -L "$COPILOT_HOME/skills" && ! -L "$skill" ]] || continue
  rm -f "$marker"
  # A retained entrypoint can still depend on every bundled file.
  remove_if_bundled "$skill/SKILL.md" "$bundled/SKILL.md"
  [[ ! -e "$skill/SKILL.md" && ! -L "$skill/SKILL.md" ]] || continue
  remove_skill_copies "$skill" "$bundled"
done

# Remove hooks: entry points and helpers are removed only when identical to the copies bundled with this package
# (the installer copies them byte for byte). state-lock.mjs is removed only when it is the generated bridge; legacy files with OMC-specific names are removed by name.
echo -e "${BLUE}Removing hooks...${NC}"
hook_names_re='(keyword-detector|silent-auto-update|stop-continuation)[.]sh'
keep_helpers=false
if [[ -L "$COPILOT_HOME/hooks" ]]; then
  # Nothing under a shared hooks directory belongs to this uninstall.
  hook_names_re='(?!)'
else
  for hook in keyword-detector session-start session-end pre-tool-use post-tool-use post-tool-use-failure persistent-mode code-simplifier stop-continuation workflow-drift-guard; do
    installed_hook="$COPILOT_HOME/hooks/$hook.mjs"
    remove_if_bundled "$installed_hook" "$SCRIPT_DIR/../templates/hooks/$hook.mjs"
    # Prune removed or stale entries, but keep registrations for files and links we preserved.
    if [[ ! -e "$installed_hook" && ! -L "$installed_hook" ]]; then
      hook_names_re+="|$hook[.]mjs"
    elif [[ -L "$installed_hook" || ! -f "$installed_hook" || ! -r "$installed_hook" ]] ||
        grep -Eq 'lib/|find-node[.]sh' "$installed_hook"; then
      # Keep the whole dependency tree, including transitive imports.
      keep_helpers=true
    fi
  done
  if [[ "$keep_helpers" == false && ! -L "$COPILOT_HOME/hooks/lib" ]]; then
    remove_if_bundled "$COPILOT_HOME/hooks/find-node.sh" "$SCRIPT_DIR/find-node.sh"
    # Must match STANDALONE_HOOK_LIB_FILES in src/installer/index.ts (enforced by tests/scripts/uninstall.test.ts).
    for name in atomic-write.mjs bounded-git-timeout.mjs cache-occupancy.mjs config-dir.mjs model-routing-override-message.mjs precompact-publisher.mjs precompact-restore.mjs skill-entitlements.mjs state-root.mjs stdin.mjs utf8-bom.mjs windows-search.mjs workflow-profile-runtime.mjs workflow-stage-prompts.mjs; do
      remove_if_bundled "$COPILOT_HOME/hooks/lib/$name" "$SCRIPT_DIR/lib/$name"
    done
    remove_if_rebound_stage_prompts "$COPILOT_HOME/hooks/lib/workflow-stage-prompts.mjs" "$SCRIPT_DIR/lib/workflow-stage-prompts.mjs"
    remove_if_bundled "$COPILOT_HOME/hooks/lib/config-dir.sh" "$SCRIPT_DIR/lib/config-dir.sh"
    if is_state_lock_bridge "$COPILOT_HOME/hooks/lib/state-lock.mjs"; then
      rm -f "$COPILOT_HOME/hooks/lib/state-lock.mjs"
    else
      remove_if_bundled "$COPILOT_HOME/hooks/lib/state-lock.mjs" "$SCRIPT_DIR/lib/state-lock.mjs"
    fi
    rmdir "$COPILOT_HOME/hooks/lib" 2>/dev/null || true
  fi
  rm -f "$COPILOT_HOME/hooks/keyword-detector.sh"
  rm -f "$COPILOT_HOME/hooks/stop-continuation.sh"
  rm -f "$COPILOT_HOME/hooks/silent-auto-update.sh"
fi

# Remove version, state, and config files
echo -e "${BLUE}Removing state and config files...${NC}"
rm -f "$COPILOT_HOME/.omc-version.json"
rm -f "$COPILOT_HOME/.omc-silent-update.json"
rm -f "$COPILOT_HOME/.omc-update.log"

# HUD entrypoints the user owns, as a regex alternation for the settings filter ("(?!)" matches none).
user_hud_names='(?!)'
note_user_hud_entry() {
  local name="$1" header="$2" file="$COPILOT_HOME/hud/$1"
  [[ -e "$file" || -L "$file" ]] || return 0
  is_omc_hud_file "$file" "$header" || user_hud_names+="|${name//./[.]}"
}
# Linked HUD directories are not cleaned, but their entries are still judged by content before the status line is pruned.
note_user_hud_entry omg-hud.mjs 'OMC HUD - Statusline Script'
note_user_hud_entry omg-hud-cache.sh 'OMC HUD cached statusLine launcher'

# Remove hook configurations from settings.json
SETTINGS_FILE="$COPILOT_HOME/settings.json"
if [ -f "$SETTINGS_FILE" ] && command -v jq &> /dev/null; then
    echo -e "${BLUE}Removing hook configurations from settings.json...${NC}"

    # Create a backup
    cp "$SETTINGS_FILE" "$SETTINGS_FILE.bak"

    # Remove OMC-specific hooks from settings.json
    # This removes hooks that reference omc hook scripts
    TEMP_SETTINGS=$(mktemp)

    # Config dir spellings the installer writes into settings.json: the literal default
    # ("~/.copilot" on older installs) or the absolute COPILOT_HOME path. Regex-escaped.
    escape_regex() { printf '%s' "$1" | sed -e 's#[][\\.*^$+?(){}|/]#\\&#g'; }
    config_roots_re='\$\{COPILOT_HOME:-\$HOME/\.copilot\}'
    # The jq matcher adds the path separator itself, so a root of "/" must contribute an empty prefix, not "//".
    config_roots_re="$config_roots_re|$(escape_regex "${COPILOT_HOME%/}")"
    # quoteCommandPath escapes embedded double quotes before storing commands.
    if [[ "$COPILOT_HOME" == *'"'* ]]; then
      quoted_root="${COPILOT_HOME//\"/\\\"}"
      config_roots_re+="|$(escape_regex "$quoted_root")"
    fi
    # HOME may carry a trailing slash or dot segments, so compare against its normalized default root.
    default_claude_dir="$(sh "$SCRIPT_DIR/find-node.sh" -p 'require("node:path").normalize(process.argv[1])' -- "${HOME}/.copilot")"
    if [[ "$COPILOT_HOME" == "$default_claude_dir" ]]; then
      config_roots_re+='|~/\.copilot|\$HOME/\.copilot|\$\{HOME\}/\.copilot'
    fi
    if [[ "$config_dir_env_set" == true ]]; then
      config_roots_re+='|\$COPILOT_HOME|\$\{COPILOT_HOME\}'
    fi

    # Use jq to filter out OMC hooks
    jq --arg roots "$config_roots_re" --arg names "$hook_names_re" --arg user_huds "$user_hud_names" '
      # A hook command belongs to OMC when it runs a script from <config dir>/hooks/ under its installed name
      def installed_script(path_re):
        test("(^|[\\s\"\\x27])(" + $roots + ")/" + path_re + "($|[\\s\"\\x27<>|&;()])");
      # Match the script operand, never a later argument of a custom hook.
      def omc_hook:
        ("[\"\\x27]?(" + $roots + ")/hooks/") as $base
        | ("(sh|bash)\\s+" + $base + "find-node[.]sh[\"\\x27]?") as $bootstrap
        | (.command // "") | test("^\\s*(?:(?:node|bash|sh|" + $bootstrap + ")\\s+)?"
            + $base + "(" + $names + ")($|[\\s\"\\x27<>|&;()])");

      # Remove OMC hooks from every event, then drop groups left without hooks
      if .hooks then
        .hooks |= with_entries(
          .value |= (
            map(if .hooks then .hooks |= map(select(omc_hook | not)) else . end)
            | map(select(.hooks == null or (.hooks | length) > 0))
          )
        )
        | .hooks |= with_entries(select(.value | length > 0))
        | if .hooks == {} then del(.hooks) else . end
      else . end |

      # Remove the statusLine that runs the HUD script this script deletes, but keep one that runs a HUD file the user owns
      (.statusLine | if type == "string" then . elif type == "object" then (.command // "") else "" end) as $statusCommand
      | if ($statusCommand | installed_script("hud/omg-hud([.]mjs|-cache[.]sh)"))
          and ($statusCommand | installed_script("hud/(" + $user_huds + ")") | not)
        then del(.statusLine) else . end
    ' "$SETTINGS_FILE" > "$TEMP_SETTINGS" 2>/dev/null

    if [ $? -eq 0 ] && [ -s "$TEMP_SETTINGS" ]; then
        mv "$TEMP_SETTINGS" "$SETTINGS_FILE"
        echo -e "${GREEN}✓ Removed OMC hooks from settings.json${NC}"
        echo -e "${YELLOW}  Backup saved to: $SETTINGS_FILE.bak${NC}"
    else
        rm -f "$TEMP_SETTINGS"
        echo -e "${YELLOW}⚠ Could not modify settings.json automatically${NC}"
        echo "  Please manually remove OMC hooks from the 'hooks' section"
    fi
else
    if [ -f "$SETTINGS_FILE" ]; then
        echo -e "${YELLOW}⚠ jq not installed - cannot auto-remove hooks from settings.json${NC}"
        echo "  Please manually edit $SETTINGS_FILE and remove the hook entries that run"
        echo "  $COPILOT_HOME/hooks/<omc-hook>.mjs and the statusLine that runs omg-hud"
    fi
fi

# Check the surviving status command before removing shared HUD helpers.
echo -e "${BLUE}Removing HUD statusline...${NC}"
hud="$COPILOT_HOME/hud"
if [[ ! -L "$hud" ]]; then
  if is_omc_hud_file "$hud/omg-hud.mjs" 'OMC HUD - Statusline Script'; then rm -f "$hud/omg-hud.mjs"; fi
  # A user renderer can still run through the bundled cache launcher.
  status_unused() {
    [[ ! -f "$SETTINGS_FILE" ]] || {
      command -v jq &> /dev/null && jq -e --arg name "$1" '
        .statusLine | if type == "object" then .command else . end
        | (. // "") | contains($name) | not
      ' "$SETTINGS_FILE" >/dev/null
    }
  }
  if is_omc_hud_file "$hud/omg-hud-cache.sh" 'OMC HUD cached statusLine launcher' &&
      status_unused omg-hud-cache.sh; then
    rm -f "$hud/omg-hud-cache.sh"
  fi
  # Shared helpers stay while the surviving status command or another HUD file still references them.
  # Only exit 1 (no match) removes them; exit 2 (grep error) keeps them.
  hud_refs=0
  grep -rIqE --exclude=find-node.sh --exclude=config-dir.mjs --exclude=config-dir.sh 'find-node[.]sh|config-dir[.](mjs|sh)' "$hud" || hud_refs=$?
  if status_unused find-node.sh && [[ $hud_refs -eq 1 ]]; then
    remove_if_bundled "$hud/find-node.sh" "$SCRIPT_DIR/find-node.sh"
    if [[ ! -L "$hud/lib" ]]; then
      remove_if_bundled "$hud/lib/config-dir.mjs" "$SCRIPT_DIR/lib/config-dir.mjs"
      remove_if_bundled "$hud/lib/config-dir.sh" "$SCRIPT_DIR/lib/config-dir.sh"
      rmdir "$hud/lib" 2>/dev/null || true
    fi
  fi
  rmdir "$hud" 2>/dev/null || true
fi

# .omc-config.json holds the nodeBinary that a retained find-node.sh launcher (HUD or hooks) needs, so keep it while one remains.
if [[ ! -e "$COPILOT_HOME/hud/find-node.sh" && ! -L "$COPILOT_HOME/hud/find-node.sh" &&
      ! -e "$COPILOT_HOME/hooks/find-node.sh" && ! -L "$COPILOT_HOME/hooks/find-node.sh" ]]; then
  rm -f "$COPILOT_HOME/.omc-config.json"
fi

# Remove .omc directory if it exists (plans, notepads, drafts)
if [ -d "$COPILOT_HOME/../.omc" ] || [ -d ".omg" ]; then
    echo -e "${YELLOW}Note: .omc directory (plans/notepads) was not removed.${NC}"
    echo "  To remove project plans and notepads, run:"
    echo "    rm -rf .omc"
fi

echo ""
echo -e "${GREEN}Uninstallation complete!${NC}"
echo ""
echo -e "${YELLOW}Items NOT removed (manual cleanup if desired):${NC}"
echo "  - CLAUDE.md: rm $COPILOT_HOME/CLAUDE.md"
echo "  - settings.json backup: rm $COPILOT_HOME/settings.json.bak"
echo ""
echo "To verify complete removal, check:"
echo "  ls -la $COPILOT_HOME/"
