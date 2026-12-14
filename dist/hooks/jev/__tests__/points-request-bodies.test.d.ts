/**
 * Golden request bodies of every judgment-point sending path.
 *
 * Each point-and-path pair is captured through the unchanged sending code with
 * a fixed input: the TypeScript paths through the resolver's injected
 * transport, the script paths through the real `scripts/jev-resolve.mjs`
 * child process against a loopback HTTP server (hook scripts hand their
 * request to that sender), and the compaction hooks module through its `$`
 * transport. The captured bodies are the "before" record for the changes that
 * move the question definitions onto the registry; the model-routing entries
 * cover every env-combination the paths can send.
 *
 * Regenerate the fixture after an intended wire change:
 *   OMC_REQUEST_BODY_FIXTURES_WRITE=1 npx vitest run src/hooks/jev/__tests__/points-request-bodies.test.ts
 */
export {};
//# sourceMappingURL=points-request-bodies.test.d.ts.map