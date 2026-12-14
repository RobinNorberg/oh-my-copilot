/**
 * Task List Tool
 *
 * MCP tool `task_list`: the task list of a subagent. Registered only when OMC_TASK_LIST=1, in the standalone registry
 * (tool-registry.ts), in the in-process server (omc-tools-server.ts) and in the public aggregate `allCustomTools` (index.ts), which
 * `omg capabilities` reads.
 * The server does not know which agent calls it, so the tool checks the shape of the call and confirms it; the PostToolUse hook
 * scripts/jev-task-list-state.mjs saves the list per agent_id.
 */
import { z } from 'zod';
export declare const taskListTool: {
    name: string;
    description: string;
    schema: {
        items: z.ZodOptional<z.ZodArray<z.ZodObject<{
            content: z.ZodString;
            status: z.ZodEnum<{
                pending: "pending";
                completed: "completed";
                in_progress: "in_progress";
            }>;
            note: z.ZodOptional<z.ZodString>;
        }, z.core.$strip>>>;
        advance: z.ZodOptional<z.ZodBoolean>;
        done: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        start: z.ZodOptional<z.ZodNumber>;
    };
    handler: (args: unknown) => Promise<{
        content: {
            type: "text";
            text: string;
        }[];
        isError: boolean;
    } | {
        content: {
            type: "text";
            text: string;
        }[];
    }>;
};
//# sourceMappingURL=task-list-tools.d.ts.map