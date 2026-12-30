/**
 * Tool Registry for the Standalone MCP Server
 *
 * Single source of truth for the tool surface exposed by standalone-server.ts.
 * Extracted here so tests can import the same aggregation path without triggering
 * server-side effects (Server construction, transport startup, process.exit hooks).
 *
 * AST tools (ast_grep_search, ast_grep_replace) gracefully degrade at *runtime*
 * when @ast-grep/napi is unavailable — they are always present in the registry
 * but return a helpful error message instead of results.
 *
 * Team runtime tools (omc_run_team_start, omc_run_team_status) are intentionally
 * excluded: they live in the separate "team" MCP server (bridge/team-mcp.cjs).
 */

import { lspTools } from '../tools/lsp-tools.js';
import { astTools } from '../tools/ast-tools.js';
// IMPORTANT: Import from tool.js, NOT index.js!
// tool.js exports pythonReplTool with wrapped handler returning { content: [...] }
// index.js exports pythonReplTool with raw handler returning string
import { pythonReplTool } from '../tools/python-repl/tool.js';
import { stateTools } from '../tools/state-tools.js';
import { notepadTools } from '../tools/notepad-tools.js';
import { memoryTools } from '../tools/memory-tools.js';
import { traceTools } from '../tools/trace-tools.js';
import { sharedMemoryTools } from '../tools/shared-memory-tools.js';
import { deepinitManifestTool } from '../tools/deepinit-manifest.js';
import { wikiTools } from '../tools/wiki-tools.js';
import { hostSmokeTool } from '../tools/host-smoke-tool.js';
import { copilotRunTools } from '../tools/copilot-run-tools.js';
import { skillsTools } from '../tools/skills-tools.js';
import { taskListTool } from '../tools/task-list-tools.js';
import { isSharedMemoryEnabled } from '../lib/shared-memory.js';
import { TOOL_CATEGORIES, type ToolCategory } from '../constants/index.js';
import { filterDisabledTools, tagCategory } from './disable-tools.js';
import { z } from 'zod';
import { zodToJsonSchema } from '../tools/zod-json-schema.js';

/** Minimal tool definition shape shared across all tool families. */
export interface ToolDef {
  name: string;
  description: string;
  category?: ToolCategory;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  schema: z.ZodRawShape | z.ZodObject<z.ZodRawShape>;
  handler: (
    args: unknown,
  ) => Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }>;
}

/** All tools exposed by the standalone server, in registration order. */
export const allTools: ToolDef[] = [
  ...tagCategory(lspTools as unknown as ToolDef[], TOOL_CATEGORIES.LSP),
  ...tagCategory(astTools as unknown as ToolDef[], TOOL_CATEGORIES.AST),
  { ...(pythonReplTool as unknown as ToolDef), category: TOOL_CATEGORIES.PYTHON },
  ...tagCategory(stateTools as unknown as ToolDef[], TOOL_CATEGORIES.STATE),
  ...tagCategory(notepadTools as unknown as ToolDef[], TOOL_CATEGORIES.NOTEPAD),
  ...tagCategory(memoryTools as unknown as ToolDef[], TOOL_CATEGORIES.MEMORY),
  ...tagCategory(traceTools as unknown as ToolDef[], TOOL_CATEGORIES.TRACE),
  // Opt-out: agents.sharedMemory.enabled=false in the OMC config leaves the shared_memory_* tools out when the server starts.
  ...(isSharedMemoryEnabled()
    ? tagCategory(sharedMemoryTools as unknown as ToolDef[], TOOL_CATEGORIES.SHARED_MEMORY)
    : []),
  { ...(deepinitManifestTool as unknown as ToolDef), category: TOOL_CATEGORIES.DEEPINIT },
  ...tagCategory(wikiTools as unknown as ToolDef[], TOOL_CATEGORIES.WIKI),
  ...tagCategory(skillsTools as unknown as ToolDef[], TOOL_CATEGORIES.SKILLS),
  { ...(hostSmokeTool as unknown as ToolDef), category: TOOL_CATEGORIES.SMOKE },
  ...tagCategory(copilotRunTools as unknown as ToolDef[], TOOL_CATEGORIES.COPILOT_RUN),
  // Opt-in: the task-list tool is registered only when OMC_TASK_LIST=1 is set when the server starts.
  ...(process.env.OMC_TASK_LIST === '1'
    ? [{ ...(taskListTool as unknown as ToolDef), category: TOOL_CATEGORIES.TASK_LIST }]
    : []),
];

/** Tools currently enabled for standalone ListTools after OMC_DISABLE_TOOLS filtering. */
export function getEnabledTools(envValue?: string): ToolDef[] {
  return filterDisabledTools(allTools, envValue);
}

/** The CallTool result the standalone server returns for one call. */
// A type alias, not an interface: it must fit the MCP SDK's index-signature CallToolResult.
export type CallToolEntryResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError: boolean;
};

/**
 * Run one tool call exactly as the standalone server's CallTool handler does:
 * unknown names and thrown errors become `isError` text results. The SDK
 * in-process tools (src/team/sdk-inprocess-tools.ts) call this too.
 */
export async function callTool(
  name: string,
  args: unknown,
  tools: ToolDef[] = getEnabledTools(),
): Promise<CallToolEntryResult> {
  const tool = tools.find(t => t.name === name);
  if (!tool) {
    return {
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
      isError: true,
    };
  }

  try {
    const result = await tool.handler((args ?? {}) as unknown);
    return {
      content: result.content,
      isError: result.isError ?? false,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Error: ${errorMessage}` }],
      isError: true,
    };
  }
}
/** The exact payload returned by the ListTools MCP handler. */
export interface ListToolsEntry {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required: string[] };
  annotations?: ToolDef['annotations'];
}

/**
 * Build the ListTools response payload exactly as standalone-server.ts sends it.
 * Tests call this directly to exercise the same code path as the live server.
 */
export function buildListToolsResponse(envValue?: string): { tools: ListToolsEntry[] } {
  return {
    tools: getEnabledTools(envValue).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: zodToJsonSchema(tool.schema),
      ...(tool.annotations ? { annotations: tool.annotations } : {}),
    })),
  };
}
