---
name: creating-react-components
description: >-
  Use when building or refactoring Next.js 16 App Router components, pages or forms.
  Covers Server and Client Components, Hooks, UI state, actions, feedback, styling,
  accessibility and tests. Not for deciding product ownership (use designing-architecture)
  or migrating a repository (use migrating-architecture).
---

# Creating React Components

Follow the project's UI stack, file layout and data APIs. Check the installed React and Next.js
versions for exact APIs. [Runtime boundaries](../../docs/runtime-boundaries.md) and
[frontend composition](../../docs/frontend-composition.md) take precedence over examples.

## Decision Gate

Start with a Server Component. Move interactive parts to the client when they need state,
effects or browser APIs. For a small edit, check only the boundary or interaction it changes.

In projects using the capability-first contract, follow
[Route-Private Code](../../docs/architecture-contract.md#route-private-code) and
[Component Ownership](../../docs/frontend-composition.md#component-ownership).
The paths below apply to those projects. Elsewhere, use the local equivalents.

For props and imports, see
[Server/Client Boundary](references/server-client-boundary.md). For a non-obvious view/controller
split, read [Component Structure](references/component-structure.md).

## State Placement

[Frontend Composition § State Placement](../../docs/frontend-composition.md#state-placement) owns the
table of state kinds and their owners. Do not use a client cache in a Server Component.

For state or browser cache ownership, read [State Placement](references/state-placement.md) or
[Client Cache Lifecycle](../designing-architecture/references/caching/client-cache.md).

## Component Structure

Extract a presentational view from its client controller when independent rendering tests or server
reuse justify it. The view shares the controller's `'use client'` file only while that stays
readable and no Server Component reuses it; otherwise give it a file without the directive.

Do not add `memo`, `useMemo`, or `useCallback` by default. Keep them for a measured identity or
rerender requirement.

## Data And Mutations

- RSC reads call the capability's `rsc.ts` or trusted server surface directly.
- Browser-owned reads call the capability's `client.ts`, backed by `GET` or a stream.
- Client reads do not use Server Actions.
- Import UI commands by name from a dedicated `actions.ts` with top-level `'use server'`.
- Every action re-derives applicable identity, role, and tenant on the server, then validates its
  input.
- Successful writes update or invalidate affected read owners.

For mutation mechanics, read [Forms And Actions](references/forms-and-actions.md). For failure
ownership, read [Failure Ownership](../designing-architecture/references/errors/failure-at-the-boundary.md)
or [Error Taxonomy](../designing-architecture/references/errors/error-taxonomy.md).

## Pending And Failure Surfaces

- A segment's `loading.tsx` streams a fallback for its page and children. A root-level one is coarse:
  without nested boundaries, the covered content reveals as one unit.
- Use inline `<Suspense>` around a region that is genuinely slower than its siblings, not around
  every read.
- A retry that must refetch RSC data calls `retry()` (`unstable_retry()` before Next.js 16.3), not
  `reset()`; `catchError` is in the reference below.
- Render expected outcomes as states or deliberate framework control flow. Generic error boundaries
  are for unexpected exceptions.
- Match a placeholder to the final layout's main geometry when that shape is known.

For boundary details, read [Loading And Errors](references/loading-and-errors.md).

## Forms And Feedback

- Action props manage their transition. Wrap a manual `useActionState` dispatch in `startTransition`.
- Expected validation and conflict outcomes remain serializable action state.
- Field errors stay associated with their controls.
- Non-field action feedback uses the product's semantic inline or notification surface.
- Raw provider messages never become user copy.
- Unexpected failures have one capture owner; see
  [Runtime Boundaries § Failures And Reporting](../../docs/runtime-boundaries.md#failures-and-reporting).

For presentation details, read [Styling, Text, And Accessibility](references/styling-and-i18n.md) or
[Notifications And Feedback](references/notifications-and-feedback.md).

## Verification

Check the affected states, including keyboard or error paths when relevant.
See [Component Testing](references/component-testing.md) for test choices.
