/**
 * Agent Utilities
 *
 * Shared utilities for agent creation and management.
 * Includes prompt builders and configuration helpers.
 *
 * Ported from oh-my-opencode's agent utils.
 */
import { stripFrontmatter } from './standing-principles.js';
import type { AgentConfig, AgentPromptMetadata, AvailableAgent, AgentOverrideConfig } from './types.js';
export { stripFrontmatter };
/**
 * Load an agent prompt with its canonical lane and every-lane guidance.
 * Embedded and filesystem prompts share the same composition boundary, and
 * the marker-aware unwrap keeps the block exactly once whether the body is
 * raw, projected, or injected by the bundler.
 */
export declare function loadAgentPrompt(agentName: string): string;
/**
 * Create tool restrictions configuration
 * Returns an object that can be spread into agent config to restrict tools
 */
export declare function createAgentToolRestrictions(blockedTools: string[]): {
    tools: Record<string, boolean>;
};
/**
 * Merge agent configuration with overrides
 */
export declare function mergeAgentConfig(base: AgentConfig, override: AgentOverrideConfig): AgentConfig;
/**
 * Build delegation table section for OMC prompt
 */
export declare function buildDelegationTable(availableAgents: AvailableAgent[]): string;
/**
 * Build use/avoid section for an agent
 */
export declare function buildUseAvoidSection(metadata: AgentPromptMetadata): string;
/**
 * Create environment context for agents
 */
export declare function createEnvContext(): string;
/**
 * Get all available agents as AvailableAgent descriptors
 */
export declare function getAvailableAgents(agents: Record<string, AgentConfig>): AvailableAgent[];
/**
 * Build key triggers section for OMC prompt
 */
export declare function buildKeyTriggersSection(availableAgents: AvailableAgent[]): string;
/**
 * Validate agent configuration
 */
export declare function validateAgentConfig(config: AgentConfig): string[];
/**
 * Parse disallowedTools from agent markdown frontmatter
 */
export declare function parseDisallowedTools(agentName: string): string[] | undefined;
/**
 * Parse the tools allowlist from agent markdown frontmatter for the SDK path.
 * Plugin-session MCP names are dropped because SDK sessions do not recognise them;
 * the SDK-form names remain in the list.
 */
export declare function parseTools(agentName: string): string[] | undefined;
/**
 * Read the comma-separated tools allowlist from agent frontmatter.
 */
export declare function extractTools(content: string): string[] | undefined;
/**
 * Read the comma-separated disallowedTools list from agent frontmatter.
 */
export declare function extractDisallowedTools(content: string): string[] | undefined;
/**
 * Standard path for open questions file
 */
export declare const OPEN_QUESTIONS_PATH = ".omg/plans/open-questions.md";
/**
 * Format open questions for appending to the standard open-questions.md file.
 *
 * @param topic - The plan or analysis topic name
 * @param questions - Array of { question, reason } objects
 * @returns Formatted markdown string ready to append
 */
export declare function formatOpenQuestions(topic: string, questions: Array<{
    question: string;
    reason: string;
}>): string;
/**
 * Deep merge utility for configurations
 */
export declare function deepMerge<T extends Record<string, unknown>>(target: T, source: Partial<T>): T;
