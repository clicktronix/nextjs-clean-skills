# Depth gates: route-private behaviour, surface consumption, interface-first tests

**Goal:** the contract and skills state when route-private code belongs to a capability and that interface tests are a capability's primary lock, and one advisory report, `rules/check-module-depth.mjs`, shows route-private behaviour, how each surface name is consumed, and which capability tests pin private files, in any adopting project.
**Issue:** clicktronix/personal-os#1
**Architecture:** One advisory rule file beside `check-module-cohesion.mjs`, reusing `contract-paths.mjs` (`loadArchitecturePaths`, `resolveEdgeTargets`, `sourceFileAt`) so imports resolve exactly as the boundary rules resolve them; name extraction is new code inside the rule, `contract-paths.mjs` keeps its interface. It reads only the project's `rules/architecture-contract.json`. Section 1, route-private behaviour: a route's private code is every `_`-prefixed folder under `appRoot` and every non-convention file of a route segment; a route is the segment directory above its first `_` folder. A route is flagged when another route's subtree imports its private code (the primary marker), or when its private code calls `createContext`, a TanStack Query hook (`useQuery`, `useSuspenseQuery`, `useInfiniteQuery`, `useMutation`), `fetch`, or holds `'use server'` in a prologue or a function body; production lines and files are printed as context, never as a threshold. Section 2, surface consumption: every name a capability root surface exports is consumed outside (by `app/**`, another capability, or a root file such as `proxy.ts`), consumed only by the capability itself, or unconsumed. A name is consumed by a named or type-only import, a re-export (`export { GET } from`), a dynamic `import()` whose result is read by name, `typeof import('…').X`, or a namespace import (all names when the namespace escapes, only the accessed ones otherwise). Test, story, mock and fixture files and files outside `sourceRoot` are not consumers. `actions.ts` and `query-cache.ts` names consumed only by their own capability are not flagged, because the contract routes them inward. An import the resolver cannot settle is printed as unmeasured and never makes a name unconsumed. Review round 1 decisions: private code of an ancestor route (a root or group `_` folder) imported by two or more distinct child subtrees is flagged as hoisted reuse; markers inside convention files are reported on their own line; presentation two routes need goes to `shared/ui` under shared admission (rule 18); section 3, test coupling, lists per capability how many test files cross only root surfaces and how many import private files. Exit 0 with findings; non-zero only on configuration or execution errors. `install-rules` installs every file under `rules/`; `sync-plugin-contract.mjs` mirrors it. Rejected: a size threshold, a lines-per-export depth score (it rewards padding), contract keys for markers or folders, two scripts, extending the cohesion advisor, a failing gate, a provider-package marker (rule 17 already forbids it in routes), mocking private adapters in interface tests, a paid model evaluation.

## Domain model and design
Research: not needed — every fact is in this repository (contract-paths resolution, rule toolchain, install path) or in the measured adopter snapshot; no dependency API changes
Glossary: unchanged — there is no GLOSSARY.md, and the skill glossary reference sits at its 2600-character lint limit; route-private code is defined in the contract section Route-Private Code, interface and disposable tests in testing-by-capability.md, unconsumed exports in rules/README.md
ADR: none — recorded as "Amendment 2026-12-15" in docs/0001-capability-first-modules.md, the repository's only ADR, following its 2026-11-23 amendment
Prototype: not needed — no UI or state model; the observable is the advisory report, whose sections and classifications are fixed in Architecture, and the problem was drawn for the owner before this spec
Seams: the CLI of rules/check-module-depth.mjs run in a sandbox project by scripts/validate-module-depth.mjs, as validate-module-cohesion.mjs drives the cohesion advisor; skill and contract prose through validate-docs.mjs, lint-no-content-duplication.mjs, lint-provenance.mjs and validate-scenarios.mjs
Modules: rules/check-module-depth.mjs (new; interface: run from a project root, reads its contract, prints two sections and an unmeasured line, exit 0 on findings, non-zero on configuration errors); scripts/validate-module-depth.mjs (new validator); contract-paths.mjs unchanged

## Definition of Ready
- [x] Problem/baseline: a production adopter on 4.8.0 has about 95 600 route-private lines beside 137 000 in 23 capabilities, 305 of 1 664 surface names unconsumed outside their capability by a regex hand count (319 of 1 728 by the tool), and 793 of 918 capability test files importing private files; 4.8.0 has no rule or report for any of the three
- [x] Scope: rules/check-module-depth.mjs, scripts/validate-module-depth.mjs, package.json, rules/README.md, docs/architecture-contract.md, docs/adoption-and-enforcement.md, docs/evidence.md, designing-architecture (SKILL.md, capability-granularity.md, testing-by-capability.md, glossary.md), creating-react-components component-testing.md, migrating-architecture (SKILL.md, move-and-verify.md), two scenarios, plugin mirror; out of scope: adopter code, gating, contract keys, paid evals, tests/architecture-evals snapshots
- [x] Acceptance: every criterion below has a deciding check
- [x] Test plan: commands, expected first failure, environment, and data are explicit
- [x] Delivery: one repository, feat/depth-gates → main, host github, PR, CI GitHub Actions validate.yml, tracker GitHub issue in clicktronix/personal-os

## Acceptance criteria
- [x] [machine] A route whose private code is imported by another route, or holds a provider, a query or mutation hook, fetch, or 'use server' (prologue or function), is flagged with its markers, lines and files; a presentation-only route is not flagged; a `_components` and an `_internal` folder and a non-convention file beside page.tsx are all walked; exit 0 — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] Each surface name lands in consumed outside / only by the capability / unconsumed for every listed import form, by alias and relative path; a name used only by a test or story is unconsumed; own-only names of actions.ts and query-cache.ts are not flagged; an unresolvable import is printed as unmeasured and leaves its target unflagged — checked by: node scripts/validate-module-depth.mjs
- [ ] [machine] Section 3 lists, per capability, test files crossing only root surfaces and test files importing private files, with the private importers named — checked by: node scripts/validate-module-depth.mjs
- [ ] [machine] Hoisted reuse (an ancestor's private code imported by two or more child subtrees) and markers inside convention files are reported; a sourceRoot of "." skips node_modules and build output; a capability or route named tests is walked — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] A missing contract or moduleRoot exits non-zero with the reason — checked by: node scripts/validate-module-depth.mjs
- [x] [machine] install-rules installs rules/check-module-depth.mjs and the plugin mirror matches — checked by: node scripts/validate-rules-install.mjs && node scripts/sync-plugin-contract.mjs --check
- [x] [machine] The route-private rule, the interface-first test rule (provider replaced at the package or a fake server, identity from a shared/server fixture named as a development artifact and issued through the reason-taking factory, ui.ts/client.ts component tests as interface tests) and the migration rule (delete a disposable test only once an interface test passes before and after the change and fails under one named mutation) are stated once, with two scenarios, and no private provenance — checked by: node scripts/validate-docs.mjs && node scripts/lint-no-content-duplication.mjs && node scripts/lint-provenance.mjs && node scripts/validate-scenarios.mjs
- [ ] [eyes] On the adopter snapshot, a sample of 10 names reported unconsumed and 5 flagged routes holds no false positive — checked by: the implementer greps each sampled name and route across the snapshot and posts the table on the personal-os issue, the owner reads it; machine replacement: none; waiver: none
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
review: codex — cc-codex-triage reviews this repository
target_test: node scripts/validate-module-depth.mjs
full_test: npm run validate
full_test_cadence: per-candidate
tracker: other — GitHub issue in clicktronix/personal-os, created with gh after approval
board: Personal OS Workspace + clicktronix
