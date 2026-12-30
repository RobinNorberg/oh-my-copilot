---
name: figure-it-out
description: "Design a rigorous bespoke playbook for a task no bundled skill fits — steps that each end in a check, verification commands, failure branches — stored where the checker validates and anchor-validated. For recurring unusual task shapes."
aliases: []
metadata:
  credits:
    bespoke-playbook: pstack
    author: Lauren Tan
    url: "https://github.com/cursor/plugins/tree/main/pstack"
    port: pstack-claude
    port-author: Michael Denyer
    port-url: "https://github.com/michael-denyer/pstack-claude"
---

# Figure It Out

No bundled skill fits every task. This skill designs the playbook that does
fit — once, rigorously — and leaves it behind as a validated, rerunnable
artifact.

## When to use

- a task shape recurs and no bundled skill covers it (release cut from an
  unusual monorepo, a compliance sweep, a data backfill dance)
- a one-off that is high-stakes enough to deserve a designed procedure
  rather than improvisation

## When not to use

- a bundled skill already fits — check `map` first
- work one agent finishes inside one session — just do it via `execute`

## Design workflow

1. **Frame.** State a falsifiable done predicate, quantified scope and effort,
   known blockers, and a scope ceiling. Choose rigor by risk: irreversible
   decisions and wide impact need stronger checks than reversible local edits.
   Present the framing before a long run and state its checkpoint.
2. **Capture a baseline.** Build or reuse the rerunnable check before changing
   the product. Record the pre-change value and observation method. Separate
   pre-existing failures from failures introduced by this work.
3. **Sequence risk first.** Put the riskiest unknown first, then decompose into
   independently verifiable units. For each, name the hypothesis, exact command,
   expected observable, and failure branch: retry within a bound, revert owned
   edits, or stop and report. Use existing workflows where they fit. Parallelize
   only independent units with exclusive writes and account for handoff costs.
4. **Run the experiment loop.** State the hypothesis, make the smallest change,
   measure against the predicate on the real artifact, then keep or revert.
   Check each unit before the next. If a gate passes suspiciously easily,
   inspect the observation method. Correct a wrong gate in its own change,
   not by routing around it. Delegated output needs a separate judge; an
   author's self-report is not approval.
5. **Dry-run and verify.** Run the playbook end to end on the real task. Fix
   the procedure where reality disagrees. Check the whole against the original
   done predicate, not just the presence of a script or a passing syntax check.
   Record `VERIFIED`, `NOT VERIFIED`, or `INCONCLUSIVE` with commands and actual
   results. Inconclusive is not a pass. State untested scope and remaining
   blockers. This workflow grants no permission for billed model/API evals.

## Storage and validation

Resolve the checker and the playbooks directory it validates first. From a
target project the script does not exist at `./scripts/`, and `OMC_STATE_DIR`
or a parent `.omc-workspace` can redirect OMC state away from the checkout's
literal `.omg/`:

1. The checker is `<plugin-root>/scripts/check-omc-playbooks.mjs`, where
   `<plugin-root>` is the oh-my-copilot plugin directory. The host shows this
   skill's directory as `Base directory for this skill: <dir>`;
   `<plugin-root>` is `<dir>` without its trailing `skills/figure-it-out`.
   Only if no base directory is shown, use `CLAUDE_PLUGIN_ROOT` or
   `OMC_PLUGIN_ROOT` when one is set, else the package root that ships
   `scripts/` above the `omg` binary.
2. Ask the checker for the playbooks directory, from the project root:

   ```
   node "<plugin-root>/scripts/check-omc-playbooks.mjs" . --print-playbooks-dir
   ```

   Call the printed path `<playbooks-dir>`.

If the checker still cannot be found, report the resolution failure instead
of skipping validation.

Store the result at `<playbooks-dir>/<name>.md` with frontmatter:

```markdown
---
extends: <bundled-skill-name>
when: <one sentence naming the requests this playbook serves>
---
```

A personal playbook that should apply in every repository can live at
`<config-home>/omc/playbooks/<name>.md` instead (`<config-home>` is
COPILOT_HOME if set, else `~/.claude`) — the checker validates both scopes
and prefixes user-dir problems with `user/`.

Anchor every modification of a bundled step with `**After** "<quoted step
text>"` / `**Before**` / `**Replace**` / `**In**`, quoting the bundled skill
verbatim. Then run `node "<plugin-root>/scripts/check-omc-playbooks.mjs" .` to validate.

It fails when an OMC upgrade rewrites a step you anchored to. Report what it
prints; never guess where an unanchored change belongs.

## Rules

- A step without a check does not ship.
- The playbook states its own scope ceiling: what tasks it must NOT be used
  for.
- Dry-run evidence is recorded in the verification ledger at OMC's state
  root (`state/verification-ledger.tsv` under the resolved state root)
  before the playbook is declared done.
