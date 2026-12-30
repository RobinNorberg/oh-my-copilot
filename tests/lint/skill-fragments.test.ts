import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Long skills are split: the body that is printed on request moves to a guide or a reference file, and the skill keeps
// a pointer to each section. These checks hold the split in place: the byte limits, and every pointer finding its target.

const read = (rel: string): string => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const bytes = (text: string): number => Buffer.byteLength(text, 'utf8');
const headings = (text: string): Set<string> =>
  new Set([...text.matchAll(/^#{1,6} (.+)$/gm)].map((match) => match[1].trim()));

// Limits are the measured size after the split, rounded up to 1000 bytes.
const LIMITS: Record<string, number> = {
  'skills/team/SKILL.md': 40000, // fork: Copilot host sections
};

// fork: omc-doctor keeps its Copilot skill in one file, so only the team split is checked.
const team = read('skills/team/SKILL.md');
const teamReference = read('skills/team/reference.md');

describe('skill size and fragments on request', () => {
  it.each(Object.entries(LIMITS))('%s stays within its byte limit', (file, limit) => {
    expect(bytes(read(file))).toBeLessThanOrEqual(limit);
  });

  it('every reference.md section the team skill points to exists in reference.md', () => {
    const named = [...team.matchAll(/`reference\.md`, section `([^`]+)`/g)].map((match) => match[1]);
    const names = headings(teamReference);
    const missing = [...new Set(named)].filter((name) => !names.has(name));
    expect(missing, `reference.md sections named by the team skill but missing from reference.md`).toEqual([]);
    expect(named.length).toBeGreaterThan(0);
  });

  it('keeps the stop rules and the resume check in the team skill', () => {
    expect(team).toContain('### Verify/Fix Loop and Stop Conditions');
    expect(team).toContain('### Resume Check (Before Initialization)');
    expect(team).toContain('### Shutdown Protocol (BLOCKING)');
    expect(bytes(team.slice(0, team.indexOf('### Verify/Fix Loop and Stop Conditions')))).toBeLessThan(28000);
  });

});
