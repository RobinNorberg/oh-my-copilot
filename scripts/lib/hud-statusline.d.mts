/** Types of hud-statusline.mjs (the TypeScript installer imports it). */

export interface HudStatusLineCommandOptions {
  /** Quote with double quotes (Windows) instead of POSIX single-command escaping. */
  windows: boolean;
  /** The config dir is the default ~/.copilot, so the command uses ${COPILOT_HOME:-$HOME/.copilot}. */
  defaultConfigDir: boolean;
  nodeBin: string;
  hudScriptPath: string;
  findNodePath?: string;
  cacheWrapperPath?: string;
}

/** The statusLine command that runs the HUD script. */
export function buildStatusLineCommand(options: HudStatusLineCommandOptions): string;

/** Whether a statusLine setting was written by OMC (its command names omg-hud). */
export function isOmcStatusLine(statusLine: unknown): boolean;
