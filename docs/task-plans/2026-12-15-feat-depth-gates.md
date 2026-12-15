# Depth gates — plan

**Spec:** docs/plans/2026-12-15-depth-gates.md
**Branch:** feat/depth-gates

full_test_cadence: per-candidate

## Slice 1 — Route-private behaviour report
Blocked by: none
Owned paths: rules/check-module-depth.mjs, scripts/validate-module-depth.mjs, package.json
Deciding check: node scripts/validate-module-depth.mjs
Delivers: running node rules/check-module-depth.mjs in a project prints each route whose private code another route imports or that holds a provider, query or mutation hook, fetch or 'use server', with lines and files, and exits 0

- [x] A route imported by another route's subtree is flagged with the cross-route marker
- [x] A route holding createContext, a TanStack Query hook, fetch, or 'use server' in a prologue or a function is flagged with that marker
- [x] _components, _internal and a non-convention file beside page.tsx are walked; a presentation-only route is not flagged
- [x] A missing contract or moduleRoot exits non-zero with the reason
- [x] validate-module-depth.mjs runs in npm run validate
Evidence: node scripts/validate-module-depth.mjs → module depth tool ok (21 report cases, 3 configuration failures) @ 9b979cf

## Slice 2 — Surface consumption report
Blocked by: 1
Owned paths: rules/check-module-depth.mjs, scripts/validate-module-depth.mjs
Deciding check: node scripts/validate-module-depth.mjs
Delivers: the same run prints every surface name as consumed outside, consumed only by its capability, or unconsumed, and lists unmeasured imports

- [x] Named, type-only, re-export, dynamic import read by name, typeof import and namespace forms consume a name, by alias and relative path
- [x] A name used only by a test or story is unconsumed; own-only names of actions.ts and query-cache.ts are not flagged
- [x] An unresolvable import is printed as unmeasured and leaves its target unflagged
- [x] Mutation: with the test-file exclusion removed, the validator says a name imported only by a test was not reported as unconsumed
Evidence: node scripts/validate-module-depth.mjs → module depth tool ok (33 report cases, 3 configuration failures) @ 594a299
Mutation: test-file exclusion removed → "testOnly was not reported as unconsumed in modules/work-items/server.ts"; restored byte-identical

## Slice 3 — Contract, skills and scenarios state the three rules
Blocked by: 2
Owned paths: docs/architecture-contract.md, docs/adoption-and-enforcement.md, rules/README.md, plugins/nextjs-clean-skills/skills/designing-architecture/SKILL.md, plugins/nextjs-clean-skills/skills/designing-architecture/references/placement/capability-granularity.md, plugins/nextjs-clean-skills/skills/designing-architecture/references/quality/testing-by-capability.md, plugins/nextjs-clean-skills/skills/creating-react-components/references/component-testing.md, plugins/nextjs-clean-skills/skills/migrating-architecture/SKILL.md, plugins/nextjs-clean-skills/skills/migrating-architecture/references/move-and-verify.md, tests/scenarios/designing-architecture
Deciding check: node scripts/validate-docs.mjs && node scripts/lint-no-content-duplication.mjs && node scripts/lint-provenance.mjs && node scripts/validate-scenarios.mjs
Delivers: an agent reading the skills learns when route-private code moves to a capability, which tests pin behaviour, and that a migration deletes a disposable test only after an interface test pins it

- [x] The route-private rule is stated once in the contract and applied in capability-granularity.md
- [x] testing-by-capability.md and component-testing.md name interface, domain and local-store tests as the lock, provider replacement at the package or a fake server, and a test-only identity factory
- [x] migrating-architecture lists check-module-depth.mjs among advisory scripts and gates deletion of a disposable test
- [x] Two new scenarios validate; no private provenance
Evidence: node scripts/validate-docs.mjs && node scripts/lint-no-content-duplication.mjs && node scripts/lint-provenance.mjs && node scripts/validate-scenarios.mjs → docs ok (22 files, 224 internal links, 24 diagrams) … scenarios ok (31, evidence counts match 23 architecture scenarios) @ d57731e

## Slice 4 — Mirror, evidence and adopter sample
Blocked by: 3
Owned paths: plugins/nextjs-clean-skills/rules, plugins/nextjs-clean-skills/docs, docs/evidence.md, scripts/sync-plugin-contract.mjs, scripts/validate-docs.mjs, rules/README.md
Deciding check: npm run validate
Delivers: the installed plugin carries the new rule and docs, evidence records the adopter run without its name, and the sample table is on clicktronix/personal-os#1

- [x] docs/task-plans/ stays out of the plugin mirror and validate-docs, as docs/plans/ does
- [x] sync-plugin-contract.mjs --check and validate-rules-install.mjs pass
- [x] docs/evidence.md records the adopter counts anonymously
- [x] The 10-name and 5-route sample holds no false positive, posted on the issue
- [x] npm run validate passes
Evidence: npm run validate → rules install ok (fresh install, resolvable links, AGENTS.md pointer, idempotent update, stale contract reported, lint and checker run) @ d57731e
Sample: clicktronix/personal-os#1 comment 7745469298 — 10 names and 5 routes, no false positive

## Slice 5 — Test coupling report
Blocked by: 4
Owned paths: rules/check-module-depth.mjs, scripts/validate-module-depth.mjs
Deciding check: node scripts/validate-module-depth.mjs
Delivers: the same run lists, per capability, test files that cross only root surfaces and test files that import private files, naming the latter

- [x] Section 3 counts test files per capability by what they import: only root surfaces vs private files of that capability
- [x] Private importers are listed; a test outside every capability is not counted
Evidence: node scripts/validate-module-depth.mjs → module depth tool ok (52 report cases, 3 configuration failures) @ c4cac86
Fixes: round 1 → a6d5831, 2c0aad5, c4cac86, 82ba13b..17632bd (cherry-picked) — walker scope and dev-directory depth, recursion, counts and output order, convention files and hoisting, identity fixture, deletion gate, restated rules, unshipped-doc predicate
Fixes: codex round 1 → 7aa2a2b..76559a6 and the shared requireTarget — namespace and dynamic-import binding reads, star re-export default, computed-import prefixes, declaration surfaces, test discovery and test-file definition, aliased markers, presentation ownership
Fixes: codex round 2 → 6d52a0f — export-specifier escapes, exact tsconfig aliases, shadowed marker aliases, one surface per implementation file, .well-known routes, name-less imports, CommonJS surface exports, tests with no capability import
Fixes: codex round 3 → d3d45bb — variable shadowing of markers, foreign private imports in test coupling, literal computed destructuring; CommonJS surfaces reported not measured (owner decision)

## Verify
- [ ] Full validation and the acceptance criteria of the spec

## Deliver
- [ ] PR opened, review approved on the exact SHA, CI green
