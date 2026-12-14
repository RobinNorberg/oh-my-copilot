/**
 * Parity of the judgment-point registry (scripts/lib/jev-points.mjs) with the
 * definitions that exist in the code today.
 *
 * Three groups:
 * - TypeScript runtime values (src/hooks/jev): compared as imported values.
 * - Script constants (scripts/*.mjs, scripts/lib/*.mjs): read out of the file
 *   source. The scripts bind them to the registry, so the extraction evaluates
 *   with the registry in scope; these assertions lock each script's binding to
 *   the registry set the script sends.
 * - The compaction hooks module (hooks/jev-compaction.mjs): read out of the
 *   file source the same way; its assertions check that the module builds its
 *   questions from the registry, and stay while the module has those functions.
 *
 * The docs status block is checked against the registry with the same command
 * the repository gate uses (`npm run jev-points:check`).
 */
/**
 * Read named `const`/`function` declarations out of a script's source and
 * evaluate them. Returns the declarations by name; list the names in
 * dependency order (a declaration may reference the earlier ones). The
 * judgment-point registry is in scope, under the names the scripts import it
 * by (JEV_POINTS, REGISTRY_NAMED_ONLY_POINTS, REGISTRY_POINT_DEFAULT_EXCERPT_CHARS).
 */
export declare function extractDeclarations(relativePath: string, names: string[]): Record<string, unknown>;
//# sourceMappingURL=points-registry-parity.test.d.ts.map