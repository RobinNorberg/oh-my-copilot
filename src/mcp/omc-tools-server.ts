/**
 * OMC Tools Server - tool-name registry and stdio server config for Agent SDK hosts
 *
 * Exposes the OMC custom tools (LSP, AST, python_repl, skills, state, ...) to
 * local Node.js Agent SDK integrations as the "t" MCP server. The server is
 * the shipped standalone stdio bundle (bridge/mcp-server.cjs), so this module
 * needs no Agent SDK at runtime. This is not a VS Code extension host or CI
 * runner by itself.
 */

import { existsSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import { resolvePackageRoot } from "../smoke/copilot-session-env.js";
import { lspTools } from "../tools/lsp-tools.js";
import { astTools } from "../tools/ast-tools.js";
import { pythonReplTool } from "../tools/python-repl/index.js";
import { skillsTools } from "../tools/skills-tools.js";
import { stateTools } from "../tools/state-tools.js";
import { notepadTools } from "../tools/notepad-tools.js";
import { memoryTools } from "../tools/memory-tools.js";
import { traceTools } from "../tools/trace-tools.js";
import { sharedMemoryTools } from "../tools/shared-memory-tools.js";
import { deepinitManifestTool } from "../tools/deepinit-manifest.js";
import { wikiTools } from "../tools/wiki-tools.js";
import { taskListTool } from "../tools/task-list-tools.js";
import { TOOL_CATEGORIES, type ToolCategory } from "../constants/index.js";
import { filterDisabledTools, tagCategory } from "./disable-tools.js";
export { DISABLE_TOOLS_GROUP_MAP, parseDisabledGroups } from "./disable-tools.js";

// Type for our tool definitions
interface ToolDef {
  name: string;
  description: string;
  category?: ToolCategory;
  schema: Record<string, unknown>;
  handler: (args: unknown) => Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }>;
}


// Aggregate all custom tools with category metadata (full list, unfiltered).
// Only tools the stdio server (bridge/mcp-server.cjs) serves belong here; it
// does not serve the interop tools, so OMC_INTEROP_TOOLS_ENABLED adds none.

const allTools: ToolDef[] = [
  ...tagCategory(lspTools as unknown as ToolDef[], TOOL_CATEGORIES.LSP),
  ...tagCategory(astTools as unknown as ToolDef[], TOOL_CATEGORIES.AST),
  { ...(pythonReplTool as unknown as ToolDef), category: TOOL_CATEGORIES.PYTHON },
  ...tagCategory(skillsTools as unknown as ToolDef[], TOOL_CATEGORIES.SKILLS),
  ...tagCategory(stateTools as unknown as ToolDef[], TOOL_CATEGORIES.STATE),
  ...tagCategory(notepadTools as unknown as ToolDef[], TOOL_CATEGORIES.NOTEPAD),
  ...tagCategory(memoryTools as unknown as ToolDef[], TOOL_CATEGORIES.MEMORY),
  ...tagCategory(traceTools as unknown as ToolDef[], TOOL_CATEGORIES.TRACE),
  ...tagCategory(sharedMemoryTools as unknown as ToolDef[], TOOL_CATEGORIES.SHARED_MEMORY),
  { ...(deepinitManifestTool as unknown as ToolDef), category: TOOL_CATEGORIES.DEEPINIT },
  ...tagCategory(wikiTools as unknown as ToolDef[], TOOL_CATEGORIES.WIKI),
  // Opt-in, as in tool-registry.ts: the task-list tool exists only when OMC_TASK_LIST=1 is set when the server starts.
  ...(process.env.OMC_TASK_LIST === '1'
    ? [{ ...(taskListTool as unknown as ToolDef), category: TOOL_CATEGORIES.TASK_LIST }]
    : []),
];

// Read OMC_DISABLE_TOOLS once at startup and filter tools accordingly
const enabledTools: ToolDef[] = filterDisabledTools(allTools);

/**
 * Path of the shipped stdio server: <package root>/bridge/mcp-server.cjs, or
 * the bridge two levels above this module (dist/mcp or src/mcp) when no
 * package root is found. Throws when neither file exists.
 */
export function resolveOmcMcpServerPath(
  packageRoot: string | null = resolvePackageRoot(),
  moduleUrl: string | null = import.meta.url ?? null,
): string {
  const candidates: string[] = [];
  if (packageRoot) candidates.push(join(packageRoot, "bridge", "mcp-server.cjs"));
  try {
    if (moduleUrl) candidates.push(fileURLToPath(new URL("../../bridge/mcp-server.cjs", moduleUrl)));
  } catch { /* CJS bundle: no import.meta.url */ }
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `oh-my-copilot MCP server bridge/mcp-server.cjs not found (looked in: ${candidates.join(", ") || "no candidate paths"}); reinstall oh-my-copilot`,
    );
  }
  return found;
}

/**
 * Stdio MCP server config exposing all OMC custom tools via the shipped
 * standalone server (bridge/mcp-server.cjs), for an Agent SDK `mcpServers`
 * entry named "t".
 *
 * Tools will be available as mcp__t__<tool_name>.
 * Tools in disabled groups (via OMC_DISABLE_TOOLS) are excluded at startup.
 */
let resolvedArgs: string[] | undefined;
export const omcToolsServer: { command: string; readonly args: string[] } = {
  command: process.execPath,
  // Resolved on first read, so importing this module never throws.
  get args() {
    return (resolvedArgs ??= [resolveOmcMcpServerPath()]);
  },
};

/** Async callers share the same eagerly constructed ESM singleton. */
export async function getOmcToolsServer() {
  return omcToolsServer;
}

/**
 * Tool names in MCP format for allowedTools configuration.
 * Only includes tools that are enabled (not disabled via OMC_DISABLE_TOOLS).
 */
export const omcToolNames = enabledTools.map(t => `mcp__t__${t.name}`);

// Build a map from MCP tool name to category for efficient lookup
// Built from allTools so getOmcToolNames() category filtering works correctly
const toolCategoryMap = new Map<string, ToolCategory>(
  allTools.map(t => [`mcp__t__${t.name}`, t.category!])
);

interface ToolNameFilterOptions {
  includeLsp?: boolean;
  includeAst?: boolean;
  includePython?: boolean;
  includeSkills?: boolean;
  includeState?: boolean;
  includeNotepad?: boolean;
  includeMemory?: boolean;
  includeTrace?: boolean;
  /** @deprecated No effect: interop tools are not served by the stdio server. */
  includeInterop?: boolean;
  includeSharedMemory?: boolean;
  includeDeepinit?: boolean;
  includeWiki?: boolean;
  includeTaskList?: boolean;
}

function getExcludedCategories(options?: ToolNameFilterOptions): Set<ToolCategory> {
  const {
    includeLsp = true,
    includeAst = true,
    includePython = true,
    includeSkills = true,
    includeState = true,
    includeNotepad = true,
    includeMemory = true,
    includeTrace = true,
    includeInterop = true,
    includeSharedMemory = true,
    includeDeepinit = true,
    includeWiki = true,
    includeTaskList = true,
  } = options || {};

  const excludedCategories = new Set<ToolCategory>();
  if (!includeLsp) excludedCategories.add(TOOL_CATEGORIES.LSP);
  if (!includeAst) excludedCategories.add(TOOL_CATEGORIES.AST);
  if (!includePython) excludedCategories.add(TOOL_CATEGORIES.PYTHON);
  if (!includeSkills) excludedCategories.add(TOOL_CATEGORIES.SKILLS);
  if (!includeState) excludedCategories.add(TOOL_CATEGORIES.STATE);
  if (!includeNotepad) excludedCategories.add(TOOL_CATEGORIES.NOTEPAD);
  if (!includeMemory) excludedCategories.add(TOOL_CATEGORIES.MEMORY);
  if (!includeTrace) excludedCategories.add(TOOL_CATEGORIES.TRACE);
  if (!includeInterop) excludedCategories.add(TOOL_CATEGORIES.INTEROP);
  if (!includeSharedMemory) excludedCategories.add(TOOL_CATEGORIES.SHARED_MEMORY);
  if (!includeDeepinit) excludedCategories.add(TOOL_CATEGORIES.DEEPINIT);
  if (!includeWiki) excludedCategories.add(TOOL_CATEGORIES.WIKI);
  if (!includeTaskList) excludedCategories.add(TOOL_CATEGORIES.TASK_LIST);
  return excludedCategories;
}

function filterToolNames(
  names: string[],
  categoriesByName: Map<string, ToolCategory>,
  options?: ToolNameFilterOptions,
): string[] {
  const excludedCategories = getExcludedCategories(options);
  if (excludedCategories.size === 0) return [...names];

  return names.filter(name => {
    const category = categoriesByName.get(name);
    return !category || !excludedCategories.has(category);
  });
}

/**
 * Get tool names filtered by category.
 * Uses category metadata instead of string heuristics.
 */
export function getOmcToolNames(options?: ToolNameFilterOptions): string[] {
  return filterToolNames(omcToolNames, toolCategoryMap, options);
}

/**
 * Test-only helper for deterministic category-filter verification independent of env startup state.
 */
export function _getAllToolNamesForTests(options?: ToolNameFilterOptions): string[] {
  const allToolNames = allTools.map(t => `mcp__t__${t.name}`);
  return filterToolNames(allToolNames, toolCategoryMap, options);
}
