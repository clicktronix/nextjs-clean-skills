# Capability Granularity

**Scope: portable**

Name the capability before creating files. Start from the terms product docs, code, and the task
already use; if one term names different concepts, separate them by observable behavior first. Test
each candidate boundary with one concrete creation, change, deletion, authorization, or lifecycle
scenario before fixing the owner. Broad `lib`, `utils`, and `services` directories are migration
buckets, not destinations.

### Capability Boundary Gate

A capability serves a coherent product goal and owns its vocabulary, policy, and lifecycle. Do not
use tables or CRUD screens as the default module inventory. Related reference entities remain inside
the capability they support when they share the same actor goal, authorization policy, lifecycle,
and change authority.

Split a module only when at least one boundary is real now:

1. a distinct actor goal or business outcome;
2. independent business policy or authorization consequences;
3. an independent lifecycle or change owner;
4. a public contract narrower and more stable than shared internals.

CRUD operations, a dedicated table, route, provider, or repeated role check do not satisfy the gate
by themselves. Size and file count are warning signals, not boundary tests. For example, two reference-data
kinds edited by the same actor under one policy and lifecycle normally belong to one capability
unless the product gives them independent workflows or policy.

**Verification: review-only.** Name the actor goal, business outcome, policy, lifecycle, change
authority, and public contract used to keep or split the concepts. Reject a boundary justified only
by tables, CRUD, routes, providers, or file count. Path rules can protect the selected ownership
boundary; they cannot infer it from code.

### Route-Private Behaviour

Before code stays private to a route, apply
[Route-Private Code](../../../../docs/architecture-contract.md#route-private-code). Name the owner
with the gate above: behaviour goes to a capability, reached through its surface. Presentation that
belongs to one capability stays in that capability's `ui`, even when two routes render it.
Presentation two routes need that has no owning capability goes to `shared/ui` once
[shared admission](../../../../docs/architecture-contract.md#shared-admission) passes; do not leave
it in place with a second route importing it.

**Verification: review-only.** The route-private section of `rules/check-module-depth.mjs` lists
routes to examine; a flagged route is a question, not a defect, and its line counts are context.
