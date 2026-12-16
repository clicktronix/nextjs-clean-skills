---
name: designing-architecture
description: >-
  Use when deciding who owns Next.js 16 App Router behavior, where code belongs, or how
  modules communicate. Covers public APIs, data access, runtime channels, auth, caching
  and failures. Not for UI structure (use creating-react-components) or repository
  migration (use migrating-architecture).
---

# Designing Architecture

Use the project’s conventions. Apply the full contract only in adopted projects or
when the user requests migration. Check the installed Next.js version before relying on a framework API.
The [architecture contract](../../docs/architecture-contract.md) and
[runtime boundaries](../../docs/runtime-boundaries.md) take precedence over examples.

## Decision Gate

Find the owner, callers and runtime channels in the existing code. When the owner is clear,
work there. If it is unclear, trace one concrete change from a caller. Which module should
absorb it? A term can describe two different things if their permissions or lifecycles differ.

Only discuss choices that affect the change. For a proposed boundary, explain what it hides
from the caller and how to test that promise. Use [shared admission](../../docs/architecture-contract.md#shared-admission)
before introducing shared code.

## Place The Behavior

Keep presentation and framework wiring with the route. Follow
[Route-Private Code](../../docs/architecture-contract.md#route-private-code) for ownership.
In an adopted project, use only the segments the capability needs.

```text
domain/       pure invariants and calculations
application/  policy, orchestration, and owned ports
server/       persistence, providers, and server adapters
client/       browser-owned async lifecycle
ui/           reusable capability UI
```

Put helpers beside their consumers and row mapping beside its adapter. For placement questions,
see [imports](references/placement/modules-and-imports.md),
[granularity](references/placement/capability-granularity.md) or
[cohesion](references/placement/module-cohesion.md). The optional `rules/check-module-depth.mjs`
report identifies code to inspect. Findings alone require no move or deletion.

Expose a [public surface](../../docs/architecture-contract.md#public-surfaces) for a real caller.
Use `contracts.ts` for shared pure rules. Keep query keys private unless server hydration and a
browser query need the same key, in which case use `query-cache.ts`.

For simple CRUD, start with a channel calling a server service. Add an operation, port or
orchestrator when removing it would push policy or coordination into callers. A possible
future provider or a mock alone does not justify another layer.

For a non-obvious operation or dependency seam, read only the relevant reference:
[operation gate](references/use-cases/when-a-use-case-exists.md),
[validation](references/use-cases/validation-once.md),
[dependency category](references/seams/dependency-categories.md),
[port shape](references/seams/port-shape.md), or
[composition](references/seams/composition-without-di.md).

## Choose The Channel

- Server Component reads call server-owned capability code directly; do not fetch the app's own
  Route Handler.
- Server Actions are for UI mutations, not browser-owned reads.
- A capability's server code calls a neighbour through `server.ts`, never through its channel
  surfaces (`rsc.ts`, `actions.ts`, `stream.ts`, `job.ts`).
- Route Handlers own HTTP contracts, external callers, browser `GET` reads, callbacks, and streams.
- Streams own commit state, cancellation, timeout, resume, and post-commit failures.
- Jobs own retry, deadline, idempotency, and dead-letter behavior.

For an HTTP, stream, or failure boundary, read only the relevant reference:
[Route Handlers](references/inbound/route-handlers.md),
[streaming](references/inbound/streaming.md),
[capture ownership](references/errors/failure-at-the-boundary.md), or
[error taxonomy](references/errors/error-taxonomy.md).

On protected channels, authenticate before decoding input. Authorize the operation in policy
and scope store access to the permitted user or tenant. Validate untrusted input at entry and
check provider output before trusting it.

Return expected outcomes as typed values. Report unexpected failures once at the outer boundary.
Keep redirects and not-found responses outside generic catches. If a catch can intercept them,
call `unstable_rethrow(error)` first ([RSC Reads](../../docs/runtime-boundaries.md#rsc-reads)).

If a backend owns a rule, keep it there. A Next.js frontend can adapt the response without
rebuilding the backend’s domain model.

For data, provider, or security boundaries, read only the relevant reference:
[authority and transactions](references/outbound/authority-and-transactions.md),
[row mapping](references/outbound/row-vs-domain-types.md),
[schema kinds](references/outbound/schema-kinds.md),
[database resources](references/outbound/database-resource-ownership.md),
[service transport](references/outbound/service-transport.md), [auth](references/security/dal-and-auth.md),
[environment validation](references/security/env-validation.md), or
[RLS](references/outbound/supabase-rls.md).

## Verification

For code changes, run relevant project tests and static checks. Build for production when a
build-time boundary changes, such as the server/client split. Report what you verified.

For cache or verification details, read only the relevant reference:
[cache tiers](references/caching/cache-tiers.md),
[cache components](references/caching/cache-components.md),
[client cache](references/caching/client-cache.md),
[testing](references/quality/testing-by-capability.md),
[observability](references/quality/observability-and-sentry.md), or the
[glossary](references/glossary.md).
