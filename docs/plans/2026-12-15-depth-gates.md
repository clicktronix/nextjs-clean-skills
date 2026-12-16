# Depth gates: route-private behaviour, surface consumption, interface-first tests

**Goal** — Help agents choose ownership and preserve behaviour during refactors. Provide optional
evidence for the decision in any project that adopts the contract.

**Architecture** — Ship `rules/check-module-depth.mjs` with the existing installer. Use the
project profile and shared resolver in `contract-paths.mjs`. Report three kinds of evidence.

1. Identify cross-route imports and files shared by child subtrees. Count behaviour markers
   separately from reuse. Keep layout in the common ancestor when it has no product rules.
2. Classify imports of public names by their production callers. Follow named, type-only,
   namespace, dynamic and re-exported bindings. Treat an escaped namespace as a use of every
   name. Report unresolved imports without judging the targets they could reach.
3. Separate tests importing public surfaces, domain code and other private files. Show tests
   without a direct import from their capability separately.

Exit 0 on findings. Configuration and execution errors remain visible. No size threshold,
architecture score or mandatory cleanup. Compare change radius only with a baseline.

## Domain model and design
Research: not needed — every fact is in this repository (contract-paths resolution, rule toolchain, install path) or in the measured adopter snapshot; no dependency API changes
Glossary: unchanged — there is no GLOSSARY.md, and the skill glossary reference sits at its 2600-character lint limit; route-private code is defined in the contract section Route-Private Code, interface tests and redundant coverage in testing-by-capability.md, unconsumed exports in rules/README.md
ADR: none — recorded as "Amendment 2026-12-15" in docs/0001-capability-first-modules.md, the repository's only ADR, following its 2026-11-23 amendment
Prototype: not needed — no UI or state model; the observable is the advisory report, whose sections and classifications are fixed in Architecture, and the problem was drawn for the owner before this spec
Seams: the CLI of rules/check-module-depth.mjs run in a sandbox project by scripts/validate-module-depth.mjs, as validate-module-cohesion.mjs drives the cohesion advisor; skill and contract prose through validate-docs.mjs, lint-no-content-duplication.mjs, lint-provenance.mjs and validate-scenarios.mjs
Modules: rules/check-module-depth.mjs (new; interface: run from a project root, reads its contract, prints three sections and an unmeasured line, exit 0 on findings, non-zero on configuration errors); scripts/validate-module-depth.mjs (new validator); contract-paths.mjs shares requireTarget and lets the advisor check loader bindings in moduleEdges

## Definition of Ready
- [x] Problem/baseline: a production adopter on 4.8.0 has about 95 600 route-private lines beside 137 000 in 23 capabilities, 305 of 1 664 surface names unconsumed outside their capability by a regex hand count (319 of 1 728 by the tool), and 793 of 918 capability test files importing private files; 4.8.0 has no rule or report for any of the three
- [x] Scope: rules/check-module-depth.mjs, scripts/validate-module-depth.mjs, package.json, rules/README.md, docs/architecture-contract.md, docs/adoption-and-enforcement.md, docs/evidence.md, designing-architecture (SKILL.md, capability-granularity.md, testing-by-capability.md, glossary.md), creating-react-components component-testing.md, migrating-architecture (SKILL.md, move-and-verify.md), two scenarios, plugin mirror; out of scope: adopter code, gating, contract keys, paid evals, tests/architecture-evals snapshots
- [x] Acceptance: every criterion below has a deciding check
- [x] Test plan: commands, expected first failure, environment, and data are explicit
- [x] Delivery: one repository, feat/depth-gates → main, host github, PR, CI GitHub Actions validate.yml

## Acceptance criteria
- [x] [machine] A route whose private code is imported by another route, or holds a provider, a query or mutation hook, fetch, or 'use server' (prologue or function), is flagged with its markers, lines and files; a presentation-only route is not flagged; a `_components` and an `_internal` folder and a non-convention file beside page.tsx are all walked; exit 0 — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] Each surface name lands in consumed outside / only by the capability / unconsumed for every listed import form, by alias and relative path; a name used only by a test or story is unconsumed; own-only names of actions.ts and query-cache.ts are not flagged; an unresolvable import is printed as unmeasured and leaves its target unflagged — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] Section 3 lists, per capability, test files crossing only root surfaces and test files importing private files, with the private importers named — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] Hoisted reuse (an ancestor's private code imported by two or more child subtrees) and markers inside convention files are reported; a sourceRoot of "." skips node_modules and build output; a capability or route named tests is walked — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] A missing contract or moduleRoot exits non-zero with the reason — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] install-rules installs rules/check-module-depth.mjs and the plugin mirror matches — checked by: node scripts/validate-rules-install.mjs && node scripts/sync-plugin-contract.mjs --check
- [x] [machine] The skills link to the route ownership rule and explain how to preserve interface, domain and local-store coverage. Use a provider fake, server or injected adapter. Obtain identity through the existing resolver or privileged factory in a development fixture. Treat public UI and client tests as interface tests. Removing redundant coverage during migration requires a caller test that passes before and after and fails under a named mutation. The two scenarios cover shared route layout and tests protecting multiple outcomes. Check docs, duplication, provenance and scenarios with the repository validators.
- [ ] [eyes] On the adopter snapshot, a sample of 10 names reported unconsumed and 5 flagged routes holds no false positive — checked by: the implementer greps each sampled name and route across the snapshot and shares the table privately with the owner, the owner reads it; machine replacement: none; waiver: none
- [x] [machine] Full validation passes — checked by: npm run validate

## Test plan
- Regression test: scripts/validate-module-depth.mjs, a sandbox project with modules/work-items and app routes covering each criterion above
- First failing check: node scripts/validate-module-depth.mjs; expected failure: the validator reports that rules/check-module-depth.mjs does not exist
- Targeted checks: node scripts/validate-module-depth.mjs; node scripts/validate-docs.mjs; node scripts/validate-scenarios.mjs; node scripts/lint-no-content-duplication.mjs; node scripts/lint-provenance.mjs
- Full regression: npm run validate
- Static/build checks: not applicable — plain Node ESM without a build; npm run validate carries the lint-style checks
- Runtime/acceptance environment: Node and node_modules of this repository; the pilot uses a detached worktree of the adopter at its pinned commit with node_modules linked from the adopter checkout, outside this repository; no credentials
- Negative/mutation proof (name what the killed test must SAY, not only that it goes red): drop the test-file exclusion from consumer discovery; validate-module-depth.mjs must say that a name imported only by a test was not reported as unconsumed

## Definition of Done
Recorded before merge where the host keeps records (PR comment, MR note, git note), not ticked here (it would move the reviewed SHA).
- Regression check was observed failing for the expected reason before the fix
- Targeted, full, static/build, runtime, and acceptance checks passed as specified; verify's record is published where the route puts records
- Complete diff and formatter/autofix output were read; no unexplained files remain
- One advisory route ran (with at most one escalation to deep-review); valid findings were addressed or concretely refuted; the required review `review:` names approved the exact candidate SHA
- The head of the PR equals the reviewed SHA, and CI is green on that SHA under the mode `ci:` declares

## Completion and reconciliation
Reported after merge, not committed.
- The PR is merged with the configured method
- Spec/archive, issue/board, target sync, branches, and worktrees are reconciled

## Run config
branch: feat/depth-gates
target: main
host: github
merge: squash
auto_ready: no — one [eyes] criterion without a machine replacement, and the owner merges by hand
ci: required — GitHub Actions validate.yml on the PR head, observed with gh pr checks
target_test: node scripts/validate-module-depth.mjs
full_test: npm run validate
full_test_cadence: per-candidate
