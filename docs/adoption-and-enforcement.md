# Adoption And Enforcement

Architecture is a contract plus evidence that a project follows it. Human docs, skill guidance,
portable checks, enabled project configuration, production builds, and existing debt are separate
facts.

| Question | Section |
| --- | --- |
| which file wins | [Sources Of Truth](#sources-of-truth) |
| what tools enforce and what they cannot | [Enforcement Floor](#enforcement-floor), [What Static Rules Cannot Prove](#what-static-rules-cannot-prove), [Boundary Violations](#boundary-violations) |
| adopting or migrating a repository | [Adopt In An Existing Project](#adopt-in-an-existing-project), [Incremental Migration](#incremental-migration), [Product Profile](#product-profile) |
| reviewing or changing the architecture | [Review A Change](#review-a-change), [Architecture Change](#architecture-change) |

## Sources Of Truth

| Surface | Authority |
| --- | --- |
| `docs/architecture-contract.md` | human normative architecture |
| ADR 0001 | decision history, trade-offs, pilots, and acceptance |
| skill and references | agent procedure |
| `rules/` | executable portable invariants |
| `docs/evidence.md` | sources and measurements; does not create rules |
| target repository profile | concrete aliases, capabilities, stack, and stricter constraints |
| `plugins/nextjs-clean-skills/{docs,rules}/` | none — a generated mirror of the two rows above, so the migration workflows reach them from an installed plugin. Edit the source; `npm run validate` fails on a drifted copy |

A disagreement is a defect. Correct every affected surface rather than choosing the convenient one.

## Enforcement Floor

Portable tooling must protect seven named properties:

1. **Ownership:** cross-capability and route imports use public root surfaces; nothing depends
   back on a route, and no source file outside the source root is imported.
2. **Acyclic resolution:** imports resolve, hidden targets fail closed, and dependency graphs remain
   acyclic.
3. **Purity:** domain and application reject wrong-direction and runtime dependencies, as types
   and as values, and import only packages classified as pure.
4. **Runtime separation:** browser and server code cannot import across unsafe runtime boundaries,
   and a capability's server code does not import a neighbour's channel surface.
5. **Surface contracts:** public files use the admitted vocabulary and publish narrow contracts.
6. **Shared neutrality:** admitted shared roots are runtime-specific and capability-neutral.
7. **Declared effects:** direct packages and configured database resources have explicit
   classifications, owners, and consumers; store and provider packages are imported only by
   adapters.

Each invariant needs one mutation that fails for the intended reason. Assertion count is not a
quality metric.

```mermaid
flowchart TB
  accTitle: Architecture enforcement flow
  accDescr: Human design establishes ownership, static checks protect importable invariants, runtime tests protect channels, and production build proves server-client separation.
  Design["Architecture decision"]
  Static["Module and import checks"]
  Runtime["Channel and policy tests"]
  Build["Production build"]
  CI["Hosted CI"]

  Design --> Static
  Static --> Runtime
  Runtime --> Build
  Build --> CI
```

## What Static Rules Cannot Prove

Review and focused tests still decide:

- whether an operation passes the deletion test;
- whether a port speaks application language;
- whether a public surface actually narrows;
- whether shared code has at least two real capability consumers, identical semantics and
  lifecycle, no natural capability owner, a named maintainer, and a lower coordination cost than
  duplication;
- whether auth policy is correct;
- whether validation happens exactly once per trust transition;
- whether one failure is reported once;
- whether cache ownership is singular and a runtime-neutral query cache has both a server
  prefetch/hydration consumer and a browser query consumer;
- whether a stream handles commit, cancellation, and resume correctly;
- whether code admitted to `shared/**` should be demoted as its consumers diverge.

Do not add a syntactic proxy merely to claim these properties are linted.

Two advisory reports give evidence for some of these without gating anything and sit outside the
enforcement floor: `rules/check-module-cohesion.mjs` for directory shape and
`rules/check-module-depth.mjs` for route-private behaviour, surface consumption and test coupling
(which capability tests cross only root surfaces). Both exit 0 with
findings ([`rules/README.md`](../rules/README.md)).

## Boundary Violations

Do not escape a failed boundary with a deep relative import, barrel, re-export chain, duplicated
implementation, or broader shared folder.

Determine which statement is true:

1. the source belongs to another capability or role;
2. the target needs a narrow public surface;
3. the behavior names an orchestrating capability;
4. code is genuinely capability-neutral and passes shared admission;
5. the project profile needs a documented exception;
6. the architecture must intentionally change.

Move a file only when ownership changes. A re-export does not launder an illegal dependency.

## Adopt In An Existing Project

1. Inventory the current stack, routes, product capabilities, aliases, and server/client boundaries.
2. Preserve existing schema, form, UI, cache, and provider libraries.
3. Choose one complete capability as the pilot.
4. Record its current files and the touch set for one ordinary follow-up change.
5. Move product behavior under one module root; introduce only segments with actual responsibilities.
6. Publish only the runtime surfaces used by real consumers.
7. Install the rules with the plugin's `install-rules` command, which also leaves a pointer to the
   contract in the repository's instruction file, and enable module-boundary and server/client
   checks for the pilot. In a half-migrated repository,
   warn everywhere and error only on migrated roots ([`rules/README.md`](../rules/README.md#census-scope)).
8. Run the repository’s applicable checks (types, lint, tests, build) and the real workflow.
9. Compare change radius, forwarding wrappers, auth/reporting duplication, and runtime behavior.
10. Accept, revise, or reject the architecture before migrating another capability.

Do not combine adoption with an unrequested framework or library migration.

## Incremental Migration

Capability-first placement replaces a layer-first one. Plan it as a breaking topology change.

During migration:

- old and new capabilities may coexist behind an explicit boundary;
- one capability never uses both physical topologies internally;
- new capability code does not import old internals;
- adapters at the migration edge translate old public behavior to the new module surface;
- every migrated capability removes its obsolete old paths in the same change.

Do not create a permanent compatibility `lib` or `services` bucket.

## Product Profile

A consuming repository records:

- source roots and aliases;
- capability inventory;
- route-private and shared UI conventions;
- schema, form, cache, and notification libraries;
- store and remote-provider ownership;
- framework, database, telemetry, queue, and provider package roots used by import checks;
- auth and tenancy model;
- public surface and import-rule configuration;
- accepted migration debt with owner and removal condition.

The profile narrows portable guidance. It may be stricter but does not create a hidden second
architecture in agent-only instructions.

## Review A Change

Review in this order; the first "no" is the finding, and the later questions are moot until it is
fixed.

```mermaid
flowchart TB
  accTitle: Review an architecture change
  accDescr: Review ownership, module boundaries, semantic depth, runtime behavior, trust, shared admission, and verification in order.
  Start["Review change"]
  Owner{"One discoverable<br/>capability owner?"}
  Public{"Cross-module imports use<br/>narrow root surfaces?"}
  Depth{"Operations and ports pass<br/>their gates?"}
  Runtime{"Channel-native behavior<br/>preserved?"}
  Auth{"Auth at channel, policy,<br/>and store boundaries?"}
  Shared{"Shared code passes admission<br/>and has a demotion path?"}
  Tests{"Outcome tests and runtime<br/>poisoning checks pass?"}
  Accept["Architecture is coherent"]
  Block["Any No<br/>Request changes"]

  Start --> Owner
  Owner -->|Yes| Public
  Owner -->|No| Block
  Public -->|Yes| Depth
  Public -->|No| Block
  Depth -->|Yes| Runtime
  Depth -->|No| Block
  Runtime -->|Yes| Auth
  Runtime -->|No| Block
  Auth -->|Yes| Shared
  Auth -->|No| Block
  Shared -->|Yes| Tests
  Shared -->|No| Block
  Tests -->|Yes| Accept
  Tests -->|No| Block
```

Do not copy this map into `AGENTS.md`, `CLAUDE.md`, or a system prompt. Link this document; the
pointer block `install-rules` writes is that link.

## Architecture Change

For an intentional change:

1. state the observable failure;
2. update the ADR or add a new one;
3. change human docs and agent guidance;
4. update executable rules only for properties they can prove;
5. add a failing mutation for each new enforced invariant;
6. add or revise behavior scenarios;
7. run runtime pilots when channel behavior changes;
8. run comparative agent evaluation when the skill's decision model changes;
9. inspect rendered diagrams and the complete diff;
10. verify local checks and hosted CI independently.

Release history belongs in `CHANGELOG.md`; implementation procedure belongs in references; evidence
belongs in `docs/evidence.md`.
