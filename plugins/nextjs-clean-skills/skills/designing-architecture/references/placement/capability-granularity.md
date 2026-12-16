# Capability Granularity

**Scope: portable**

Use the product’s vocabulary. If a term has two meanings, compare one real case where their
lifecycles or permissions differ.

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

For a disputed boundary, explain which decision would change independently. Static checks
can enforce the chosen boundary, but only a reviewer can assess ownership.

### Route-Private Behaviour

Apply [Route-Private Code](../../../../docs/architecture-contract.md#route-private-code).
Shared navigation can stay in the common layout. A purchase limit belongs to the ordering
capability even if only one screen checks it. Reusable UI owned by a capability goes through
`ui.ts`. Use [shared admission](../../../../docs/architecture-contract.md#shared-admission)
for capability-neutral UI.
