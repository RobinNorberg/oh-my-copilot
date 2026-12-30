import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import copilotModels from '../config/copilot-models.json' with { type: 'json' };

/**
 * Copilot CLI loads the fork's agents from the generated copilot/agents/ (root
 * plugin.json `agents`, which REPLACES default agents/ discovery). agents/*.md
 * stays upstream-identical; scripts/copilot/build-agents.mjs remaps the
 * Claude-only frontmatter (model alias, disallowedTools, level).
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..');
const SOURCE_DIR = join(REPO_ROOT, 'agents');
const OUT_DIR = join(REPO_ROOT, 'copilot', 'agents');

type Generator = {
  MODEL_TABLE: Record<string, string[]>;
  FULL_TOOLS: string[];
  DISALLOWED_TOOL_MAP: Record<string, string[]>;
  buildCopilotAgent(sourceText: string, fileName?: string): string;
  renderCopilotAgents(sourceDir?: string): Map<string, string>;
};

const generator = import(
  pathToFileURL(join(REPO_ROOT, 'scripts', 'copilot', 'build-agents.mjs')).href
) as Promise<Generator>;

const READ_ONLY_AGENTS = [
  'analyst', 'architect', 'code-reviewer', 'critic', 'devils-advocate',
  'document-specialist', 'explore', 'scientist', 'security-reviewer', 'verifier',
];
const DELEGATING_READ_ONLY_AGENTS = ['architect', 'code-reviewer', 'devils-advocate', 'security-reviewer'];
const EXPECTED_TOOLS = [
  'view', 'rg', 'grep', 'glob', 'bash', 'powershell', 'read_bash', 'read_powershell', 'web_fetch',
  'task', 'list_agents', 'read_agent', 'skill', 'ask_user', 'update_todo', 't/*',
];
const WRITE_TOOLS = ['create', 'edit', 'apply_patch', 'str_replace_editor', 'write'];
/** Agents that search or read docs only and therefore skip repository custom instructions. */
const NO_CUSTOM_INSTRUCTIONS = ['document-specialist', 'explore'];
// The one known-models list (src/config/copilot-models.json), shared with the generator.
const ALLOWED_MODEL_IDS = new Set<string>(copilotModels.knownModels);

const listMd = (dir: string) => readdirSync(dir).filter(f => f.endsWith('.md')).sort();
const sourceFiles = listMd(SOURCE_DIR);
const generatedFiles = listMd(OUT_DIR);

function split(text: string): { fields: Map<string, string>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error('missing frontmatter');
  const fields = new Map<string, string>();
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    fields.set(line.slice(0, idx), line.slice(idx + 1).trim());
  }
  return { fields, body: text.slice(match[0].length) };
}

const generated = new Map(generatedFiles.map(f => [f, split(readFileSync(join(OUT_DIR, f), 'utf8'))]));
const source = new Map(sourceFiles.map(f => [f, split(readFileSync(join(SOURCE_DIR, f), 'utf8'))]));

describe('copilot/agents generated from agents/', () => {
  it('is in sync with the generator (run: node scripts/copilot/build-agents.mjs --write)', async () => {
    const { renderCopilotAgents } = await generator;
    const rendered = renderCopilotAgents();
    expect([...rendered.keys()]).toEqual(generatedFiles);
    for (const [fileName, text] of rendered) {
      expect(readFileSync(join(OUT_DIR, fileName), 'utf8'), fileName).toBe(text);
    }
  });

  it('has exactly one counterpart per agents/*.md', () => {
    expect(sourceFiles.length).toBeGreaterThan(0);
    expect(generatedFiles).toEqual(sourceFiles);
  });

  it('copies bodies byte-for-byte and keeps name/description', () => {
    for (const fileName of sourceFiles) {
      const src = source.get(fileName)!;
      const out = generated.get(fileName)!;
      expect(out.body, fileName).toBe(src.body);
      expect(out.fields.get('name'), fileName).toBe(src.fields.get('name'));
      expect(out.fields.get('description'), fileName).toBe(src.fields.get('description'));
    }
  });

  it('leaves no Claude-only frontmatter keys', () => {
    for (const [fileName, { fields }] of generated) {
      for (const key of ['model', 'level', 'disallowedTools']) {
        expect(fields.has(key), `${fileName} ${key}`).toBe(false);
      }
    }
  });

  it('gives read-only agents the exact native allowlist and no write tools', () => {
    const readOnly = sourceFiles
      // Upstream now gives every agent a disallowedTools line (Claude desktop-app tools); read-only means Write is in it.
      .filter(f => /\bWrite\b/.test(source.get(f)!.fields.get('disallowedTools') ?? ''))
      .map(f => f.replace(/\.md$/, ''));
    expect(readOnly).toEqual(READ_ONLY_AGENTS);
    for (const name of READ_ONLY_AGENTS) {
      const { fields } = generated.get(`${name}.md`)!;
      const tools = JSON.parse(fields.get('tools') ?? 'null') as string[];
      // Upstream's tools allowlist (#5575) grants Agent/Task to these only; the fork's devils-advocate has no allowlist.
      expect(tools, name).toEqual(DELEGATING_READ_ONLY_AGENTS.includes(name) ? EXPECTED_TOOLS : EXPECTED_TOOLS.filter(tool => tool !== 'task'));
      for (const writeTool of WRITE_TOOLS) expect(tools, name).not.toContain(writeTool);
      expect(tools, name).not.toContain('web_search');
    }
  });

  it('builds allowlists by subtracting mapped ids from FULL_TOOLS', async () => {
    const { FULL_TOOLS, DISALLOWED_TOOL_MAP } = await generator;
    expect(FULL_TOOLS).not.toContain('web_search');
    for (const [claudeTool, ids] of Object.entries(DISALLOWED_TOOL_MAP)) {
      expect(ids.length, claudeTool).toBeGreaterThan(0);
      for (const id of ids) expect(FULL_TOOLS, `${claudeTool} -> ${id}`).toContain(id);
    }
    expect(FULL_TOOLS.filter(tool => !WRITE_TOOLS.includes(tool))).toEqual(EXPECTED_TOOLS);
  });

  it('gives reviewer and write-capable agents custom instructions, except explore/document-specialist', () => {
    for (const [fileName, { fields }] of generated) {
      const name = fileName.replace(/\.md$/, '');
      if (NO_CUSTOM_INSTRUCTIONS.includes(name)) {
        expect(fields.has('include-custom-instructions'), name).toBe(false);
      } else {
        expect(fields.get('include-custom-instructions'), name).toBe('true');
      }
    }
    for (const reviewer of ['code-reviewer', 'security-reviewer', 'critic', 'verifier', 'architect']) {
      expect(generated.get(`${reviewer}.md`)!.fields.get('include-custom-instructions'), reviewer).toBe('true');
    }
  });

  it('gives write-capable agents no tools restriction', () => {
    const writeCapable = sourceFiles.filter(f => !READ_ONLY_AGENTS.includes(f.replace(/\.md$/, '')));
    expect(writeCapable.length).toBeGreaterThan(0);
    for (const fileName of writeCapable) {
      expect(generated.get(fileName)!.fields.has('tools'), fileName).toBe(false);
    }
  });

  it('maps model aliases to a models fallback list from the table', async () => {
    const { MODEL_TABLE } = await generator;
    for (const ids of Object.values(MODEL_TABLE)) {
      expect(ids.length).toBeGreaterThanOrEqual(2);
      for (const id of ids) expect(ALLOWED_MODEL_IDS.has(id), id).toBe(true);
    }
    for (const fileName of sourceFiles) {
      const alias = source.get(fileName)!.fields.get('model');
      const models = generated.get(fileName)!.fields.get('models');
      if (alias && MODEL_TABLE[alias]) {
        expect(JSON.parse(models!), fileName).toEqual(MODEL_TABLE[alias]);
      } else {
        expect(models, fileName).toBeUndefined();
      }
    }
  });

  it('pins the ordered tier fallback lists', async () => {
    const { MODEL_TABLE } = await generator;
    expect(MODEL_TABLE).toEqual({
      opus: ['claude-opus-5.6', 'claude-opus-5.5', 'gpt-6.1-sol', 'claude-sonnet-5.6', 'mai-code-2'],
      sonnet: ['claude-sonnet-5.6', 'mai-code-2', 'mai-code-2-flash', 'gpt-6.1-terra'],
      haiku: ['gpt-6-luna', 'mai-code-2-flash', 'claude-haiku-5.5'],
      fable: ['claude-fable-5.2', 'gpt-6.2-astra'],
    });
  });

  it('lets read-only agents read async shell output and background subagents', () => {
    for (const name of READ_ONLY_AGENTS) {
      const tools = JSON.parse(generated.get(`${name}.md`)!.fields.get('tools')!) as string[];
      for (const tool of ['read_bash', 'read_powershell', 'list_agents', 'read_agent']) {
        expect(tools, `${name} ${tool}`).toContain(tool);
      }
    }
  });

  it('throws on unknown frontmatter keys and unmapped disallowed tools', async () => {
    const { buildCopilotAgent } = await generator;
    expect(() => buildCopilotAgent('---\nname: x\ncolor: red\n---\nbody\n')).toThrow(/unknown frontmatter key "color"/);
    expect(() => buildCopilotAgent('---\nname: x\ndisallowedTools: Glob\n---\nbody\n')).toThrow(/unmapped disallowed tool "Glob"/);
    expect(() => buildCopilotAgent('no frontmatter\n')).toThrow(/missing/);
  });

  it('removes Bash from the allowlist when upstream disallows it', async () => {
    const { buildCopilotAgent } = await generator;
    const out = split(buildCopilotAgent('---\nname: x\nmodel: unknown\ndisallowedTools: Bash\n---\nbody\n'));
    expect(JSON.parse(out.fields.get('tools')!)).not.toContain('powershell');
    expect(out.fields.has('models')).toBe(false);
    expect(out.body).toBe('body\n');
  });

  it('is wired through the root plugin.json agents path', () => {
    const plugin = JSON.parse(readFileSync(join(REPO_ROOT, 'plugin.json'), 'utf8')) as { agents?: string };
    expect(plugin.agents).toBe('./copilot/agents/');
    const target = join(REPO_ROOT, plugin.agents!);
    expect(existsSync(target) && statSync(target).isDirectory()).toBe(true);
  });
});
