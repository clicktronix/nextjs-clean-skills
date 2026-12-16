---
name: migrating-architecture
description: >-
  Use when adopting capability-first architecture in an existing Next.js repo,
  continuing a migration or enabling its boundary rules. Not for ordinary feature
  placement (use designing-architecture) or UI work (use creating-react-components).
---

# Migrating Architecture

Follow [adoption](../../docs/adoption-and-enforcement.md#adopt-in-an-existing-project)
one capability at a time. For a rules update alone, follow
[installation](../../rules/README.md#install). Keep the existing product stack.

Start on a clean working branch with passing project checks. Record the command that runs
the applicable type, lint, test and build checks. Work directly or delegate independent
tasks when useful. If delegating, report roles, model, effort and cost when known.

Set `PLUGIN` to `$CLAUDE_PLUGIN_ROOT` or the absolute directory two levels above this file's
folder. Export it in each shell. Commands below use
`node "$PLUGIN/bin/migration.mjs" <command> --repo <target>`.

## Step 1 — Inventory

Run `inventory --source-root <root>` once. Explain any generated directories excluded with
`--exclude <comma-separated names>`. Use the six topics in `$PLUGIN/workflows/inventory.js`
(`ALL_LENSES`) as a checklist. Cite paths and flag unknowns. The
[host workflows](../../workflows/README.md) are optional and require a `Workflow` tool.

## Step 2 — Assign

Write [assignment rules](references/inventory-and-assignment.md) and run `expand --rules <file>`.
Resolve uncovered files (exit 2) and check rules that matched nothing. Keep shared rows
outside capability plans.

Choose a complete pilot with real callers and few incoming dependencies. To compare the impact
of a future change, record one example and the files it would touch before migration.

## Step 3 — Enable the rules

1. Follow [installation](../../rules/README.md#install). The resolved checks need ESLint flat
   config, `eslint-plugin-import` and `eslint-import-resolver-typescript`.
2. In `rules/architecture-contract.json`, set roots and aliases, classify direct dependencies
   and list provider SDKs and server-only packages. For Supabase, declare database clients
   and resources. Resolve unclear classifications with the project owner.
3. Apply both configs through [censusScope](../../rules/README.md#census-scope). Warn on
   unmigrated code. Block only in accepted roots, initially none.
4. Include cycle and dependency classification checks in the project command. Include database
   ownership checks for Supabase. Both `check-module-cohesion.mjs` and `check-module-depth.mjs`
   are [optional](../../rules/README.md#optional-reports).
5. Make the lint step write its report with
   `node "$PLUGIN/bin/migration.mjs" lint --repo <target> --contract rules/architecture-contract.json
   --output-file "$NCS_ARTIFACTS/lint.json"`. Run
   `record --label baseline --artifact lint.json -- '<check command>'` with single quotes
   so the child process expands `$NCS_ARTIFACTS`.
6. Run `census --record <path> --lint-json lint.json --contract rules/architecture-contract.json`.
   Save the result for Step 6. Plain ESLint JSON lacks the file and rule coverage needed here.

## Step 4 — Plan one capability

Choose roles, relative paths and public surfaces for actual callers. Preserve useful folders
and colocated tests. Validate the [plan](references/plan-shape.md) with
`plan-check --contract rules/architecture-contract.json --capability <name> --plan <file>
--assignments .nextjs-clean-migration/assignments.json --consumers <file>`.
Correct any reported mismatch. Use `destination` to resolve the planned path.

## Step 5 — Move

[Cover behaviour at risk](../designing-architecture/references/quality/testing-by-capability.md#refactoring-without-losing-coverage)
before moving code. Follow [move and verify](references/move-and-verify.md) to move
internals, then switch callers to the new surfaces. If a role or surface changes, rerun
`plan-check`. Review the complete diff and untracked files before accepting the slice.

## Step 6 — Verify

1. Run `record --label check --artifact lint.json -- '<same check command>'` once per tree state.
   Check freshness with `record-fresh --record <path>`.
2. Run `census --record <path> --lint-json lint.json --contract <contract>
   --capability <name> --baseline <baseline census>`.
3. Review the diff and the same record using the brief and schema in `$PLUGIN/workflows/verify.js`.
   Cite the record ID. Label self-review and report unfinished checks. Compare change radius
   only if you have both `ordinaryChange` and `baselineRadius`.

## Step 7 — Fix or hand back

Verify findings and fix confirmed problems. Repeat Step 6 after changes that affect the checks.
If an attempt makes no progress, adjust the plan or narrow the slice.
Use [acceptance](references/acceptance.md) and `recommend --input <oracles.json>`
to distinguish a failed check from missing evidence or an exhausted budget.

## Decision Gate

Exercise the affected user path in the running app before accepting a pilot. Report any
unverified steps. Resolve missing evidence, then ask the user once whether to accept, revise
or reject the model. Continue under the agreed policy unless a decision would change it.
