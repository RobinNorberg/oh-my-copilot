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
import { TOOL_CATEGORIES } from '../constants/index.js';
import { filterDisabledTools, tagCategory } from './disable-tools.js';
import { z } from 'zod';
/** All tools exposed by the standalone server, in registration order. */
export const allTools = [
    ...tagCategory(lspTools, TOOL_CATEGORIES.LSP),
    ...tagCategory(astTools, TOOL_CATEGORIES.AST),
    { ...pythonReplTool, category: TOOL_CATEGORIES.PYTHON },
    ...tagCategory(stateTools, TOOL_CATEGORIES.STATE),
    ...tagCategory(notepadTools, TOOL_CATEGORIES.NOTEPAD),
    ...tagCategory(memoryTools, TOOL_CATEGORIES.MEMORY),
    ...tagCategory(traceTools, TOOL_CATEGORIES.TRACE),
    ...tagCategory(sharedMemoryTools, TOOL_CATEGORIES.SHARED_MEMORY),
    { ...deepinitManifestTool, category: TOOL_CATEGORIES.DEEPINIT },
    ...tagCategory(wikiTools, TOOL_CATEGORIES.WIKI),
    ...tagCategory(skillsTools, TOOL_CATEGORIES.SKILLS),
    { ...hostSmokeTool, category: TOOL_CATEGORIES.SMOKE },
    ...tagCategory(copilotRunTools, TOOL_CATEGORIES.COPILOT_RUN),
    // Opt-in: the task-list tool is registered only when OMC_TASK_LIST=1 is set when the server starts.
    ...(process.env.OMC_TASK_LIST === '1'
        ? [{ ...taskListTool, category: TOOL_CATEGORIES.TASK_LIST }]
        : []),
];
/** Tools currently enabled for standalone ListTools after OMC_DISABLE_TOOLS filtering. */
export function getEnabledTools(envValue) {
    return filterDisabledTools(allTools, envValue);
}
/**
 * Run one tool call exactly as the standalone server's CallTool handler does:
 * unknown names and thrown errors become `isError` text results. The SDK
 * in-process tools (src/team/sdk-inprocess-tools.ts) call this too.
 */
export async function callTool(name, args, tools = getEnabledTools()) {
    const tool = tools.find(t => t.name === name);
    if (!tool) {
        return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true,
        };
    }
    try {
        const result = await tool.handler((args ?? {}));
        return {
            content: result.content,
            isError: result.isError ?? false,
        };
    }
    catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return {
            content: [{ type: 'text', text: `Error: ${errorMessage}` }],
            isError: true,
        };
    }
}
// ---------------------------------------------------------------------------
// Zod → JSON Schema helpers (mirrors what the MCP server sends over the wire)
// ---------------------------------------------------------------------------
function zodTypeToJsonSchema(zodType) {
    const result = {};
    if (!zodType || !zodType._def) {
        return { type: 'string' };
    }
    // `.optional()` / `.default()` are usually applied before `.describe()`, so the
    // description lives on the wrapper. Carry it onto the unwrapped schema instead
    // of dropping the parameter documentation MCP clients render.
    if (zodType instanceof z.ZodOptional) {
        const inner = zodTypeToJsonSchema(zodType.unwrap());
        if (zodType.description)
            inner.description = zodType.description;
        return inner;
    }
    if (zodType instanceof z.ZodDefault) {
        const inner = zodTypeToJsonSchema(zodType.unwrap());
        inner.default = zodType.def.defaultValue;
        if (zodType.description)
            inner.description = zodType.description;
        return inner;
    }
    const description = zodType.description;
    if (description) {
        result.description = description;
    }
    if (zodType instanceof z.ZodUnknown) {
        // A schema without validation keywords accepts any JSON value.
        return result;
    }
    if (zodType instanceof z.ZodString) {
        result.type = 'string';
    }
    else if (zodType instanceof z.ZodNumber) {
        result.type = zodType.isInt ? 'integer' : 'number';
    }
    else if (zodType instanceof z.ZodBoolean) {
        result.type = 'boolean';
    }
    else if (zodType instanceof z.ZodArray) {
        result.type = 'array';
        result.items = zodType.element ? zodTypeToJsonSchema(zodType.element) : { type: 'string' };
    }
    else if (zodType instanceof z.ZodEnum) {
        result.type = 'string';
        result.enum = zodType.options;
    }
    else if (zodType instanceof z.ZodObject) {
        return zodToJsonSchema(zodType.shape);
    }
    else if (zodType instanceof z.ZodRecord) {
        result.type = 'object';
        if (zodType.def.valueType) {
            result.additionalProperties = zodTypeToJsonSchema(zodType.def.valueType);
        }
    }
    else {
        result.type = 'string';
    }
    return result;
}
export function zodToJsonSchema(schema) {
    const rawShape = schema instanceof z.ZodObject ? schema.shape : schema;
    const properties = {};
    const required = [];
    for (const [key, value] of Object.entries(rawShape)) {
        const zodType = value;
        properties[key] = zodTypeToJsonSchema(zodType);
        const isOptional = zodType && typeof zodType.isOptional === 'function' && zodType.isOptional();
        if (!isOptional) {
            required.push(key);
        }
    }
    return { type: 'object', properties, required };
}
/**
 * Build the ListTools response payload exactly as standalone-server.ts sends it.
 * Tests call this directly to exercise the same code path as the live server.
 */
export function buildListToolsResponse(envValue) {
    return {
        tools: getEnabledTools(envValue).map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: zodToJsonSchema(tool.schema),
            ...(tool.annotations ? { annotations: tool.annotations } : {}),
        })),
    };
}
//# sourceMappingURL=tool-registry.js.map