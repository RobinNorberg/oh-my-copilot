/**
 * HUD statusLine command and OMC statusLine detection. Shared by
 * src/installer/index.ts and scripts/hud-setup.mjs so both write the same command.
 */

function quoteShellArg(value, windows) {
  // Normalize Windows separators before escaping shell expansions in both paths.
  const path = windows ? value.replace(/\\/g, '/') : value;
  return `"${path.replace(/["\\$`]/g, '\\$&')}"`;
}

/**
 * @param {{ windows: boolean, defaultConfigDir: boolean, nodeBin: string, hudScriptPath: string, findNodePath?: string, cacheWrapperPath?: string }} options
 */
export function buildStatusLineCommand({ windows, defaultConfigDir, nodeBin, hudScriptPath, findNodePath, cacheWrapperPath }) {
  const quote = (value) => quoteShellArg(value, windows);

  if (windows) {
    return `${quote(nodeBin)} ${quote(hudScriptPath)}`;
  }

  if (cacheWrapperPath) {
    if (defaultConfigDir) {
      return 'sh ${COPILOT_HOME:-$HOME/.copilot}/hud/omg-hud-cache.sh ${COPILOT_HOME:-$HOME/.copilot}/hud/omg-hud.mjs';
    }

    return `sh ${quote(cacheWrapperPath)} ${quote(hudScriptPath)}`;
  }

  if (defaultConfigDir) {
    if (findNodePath) {
      return 'sh ${COPILOT_HOME:-$HOME/.copilot}/hud/find-node.sh ${COPILOT_HOME:-$HOME/.copilot}/hud/omg-hud.mjs';
    }

    return 'node ${COPILOT_HOME:-$HOME/.copilot}/hud/omg-hud.mjs';
  }

  if (findNodePath) {
    return `sh ${quote(findNodePath)} ${quote(hudScriptPath)}`;
  }

  return `node ${quote(hudScriptPath)}`;
}

/**
 * fork: HUD wrapper basenames recognised as our own. Only `omg-hud` is ever
 * written. `omcp-hud` is the superseded fork name and is matched for detection
 * only: without it, a config still pointing at the old wrapper reads as "owned by
 * another tool" and is never repaired.
 */
const OMC_HUD_COMMAND_MARKERS = ['omg-hud', 'omcp-hud'];
const isOmcHudCommand = (command) => OMC_HUD_COMMAND_MARKERS.some((marker) => command.includes(marker));

/**
 * Detect whether a statusLine config belongs to oh-my-copilot: its command
 * names an omg-hud (or old omcp-hud) script. Legacy string format and object format are both checked.
 */
export function isOmcStatusLine(statusLine) {
  if (!statusLine) return false;
  // Legacy string format (pre-v4.5): "~/.claude/hud/omc-hud.mjs"
  if (typeof statusLine === 'string') {
    return isOmcHudCommand(statusLine);
  }
  // Current object format: { type: "command", command: "node ...omg-hud.mjs" }
  if (typeof statusLine === 'object' && typeof statusLine.command === 'string') {
    return isOmcHudCommand(statusLine.command);
  }
  return false;
}
