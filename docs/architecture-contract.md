# Architecture Contract

This is the human-readable architecture behind `designing-architecture` and
`creating-react-components`. It defines ownership, placement, dependency direction, and public
surfaces. Runtime behavior is specified in [Runtime Boundaries](./runtime-boundaries.md).

The default profile is Next.js App Router with TypeScript. Existing projects keep equivalent
libraries and names unless a migration is explicitly requested.

| Decision | Section |
| --- | --- |
| which capability owns behavior; how big a capability is | [Physical Model](#physical-model), [Capability Granularity](#capability-granularity) |
| folders inside a capability | [Optional Internal Segments](#optional-internal-segments), [Internal Cohesion](#internal-cohesion) |
| what a capability publishes; who may import what | [Public Surfaces](#public-surfaces), [Dependency Direction](#dependency-direction) |
| `'use cache'`, tags, invalidation | [Cache Components](#cache-components) |
| whether an operation or port is warranted | [Application Operations](#application-operations), [Ports](#ports) |
| work spanning capabilities; what may enter `shared/**` | [Cross-Capability Workflows](#cross-capability-workflows), [Shared Admission](#shared-admission) |

## Quality Goals

| Goal | Architectural response |
| --- | --- |
| local reasoning | keep one product capability under one discoverable root |
| change isolation | forbid imports of another capability's internals |
| semantic depth | add application operations and ports only when they own real behavior |
| runtime safety | separate server, browser, and framework entry surfaces |
| security | enforce identity, policy, and store predicates at their own boundaries |
| evolvability | keep framework and provider details outside domain and application policy |

Two rules are verified by review rather than by machine: the capability boundary and public API
admission. Machine checks enforce a boundary once chosen; they cannot discover the right capability
or public contract.

## Physical Model

Product behavior lives under one capability root:

```text
src/modules/<capability>/
```

Framework routes, metadata, layouts, and route-private presentation remain under `src/app/**`
([Route-Private Code](#route-private-code)).
Capability-neutral code must pass the shared-admission gate before entering `src/shared/**`.
Nothing else lives under `src/` except the files Next.js finds there by name (`proxy.ts`,
`instrumentation.ts` and their kin), which compose capabilities the way `app/**` does. Source
code outside the source root is read by no rule, so nothing under it imports a source file from
there; data and declaration files are not code and may be imported from anywhere.
These are default paths, not hidden assumptions in the tooling. A product records `sourceRoot`,
`moduleRoot`, `appRoot`, `sharedRoot`, and `importAliases` in
`rules/architecture-contract.json`; aliases also remain configured in `tsconfig.json`. Alias
prefixes must end with `/` — `"@"` would claim every package name starting with `@`, and the tools
refuse that shape instead of resolving it. Imports are resolved the way the project's TypeScript
resolves them, so a `paths` mapping the contract does not repeat or a bare specifier found through
`baseUrl` is a project import all the same, and an undeclared alias cannot carry an import past
the rules.

```mermaid
flowchart TB
  accTitle: Primary placement decision
  accDescr: Product behavior goes to an owning capability, route-only composition stays under app, and proven capability-neutral code may enter an admitted shared root.
  Change["New behavior"]
  Owner{"One capability<br/>owns it?"}
  Module["modules/capability"]
  Route{"Only route-specific<br/>framework or UI glue?"}
  App["app/route"]
  Shared{"Proven capability-neutral<br/>contract?"}
  SharedRoot["shared/runtime-scope"]
  Stop["Resolve ownership"]

  Change --> Owner
  Owner -->|Yes| Module
  Owner -->|No| Route
  Route -->|Yes| App
  Route -->|No| Shared
  Shared -->|Yes| SharedRoot
  Shared -->|No| Stop
```

Do not create a module for a page, table, transport, or provider. Name the product capability whose
policy and vocabulary the code serves.

### Capability Granularity

A capability is a coherent product goal with its own vocabulary, policy, and lifecycle. The module
boundary follows a present product distinction, not a storage or screen boundary.

| Keep together when | Split when |
| --- | --- |
| concepts serve the same actor goal and business outcome | actor goals or business outcomes differ |
| authorization consequences and lifecycle are shared | policy, authorization consequences, or lifecycle diverge |
| the same owner changes the concepts together | change authority is independent |
| consumers need one capability contract | a narrower stable contract can hide the other capability's internals |

A table, CRUD screen, route, provider, dedicated role check, file count, or size threshold is not a
boundary by itself. Related lookup entities should remain in their owning taxonomy or workflow
capability until the product supplies an independent goal, policy, lifecycle, or contract.

This is a review-only decision. Reviewers name the actor goal, outcome, policy, lifecycle, change
authority, and public contract that justify keeping or splitting the concepts. Path rules enforce
the resulting ownership boundary; they cannot discover that boundary.

### Route-Private Code

Route-private code is every `_`-prefixed folder under `app/**` and every non-convention file of a
route segment. Layout, temporary display state and framework glue stay here. Product state, providers,
mutations, data reads and server actions that survive a redesign belong to a capability, reached
through its surface. A hook or provider is a reason to inspect the decisions it contains. Reuse follows [rule 18](#dependency-direction):
private code an ancestor route keeps for two or more child subtrees is reuse too (hoisted).

This is a review-only decision. `rules/check-module-depth.mjs` is evidence: it lists the routes whose
private code another route imports, or holds a context provider, a TanStack Query hook, `fetch` or
`'use server'`, and reports the same markers in convention files (`page.tsx`, `layout.tsx`) on a line
of their own. No path rule can tell glue from behaviour, and size never decides it.

## Optional Internal Segments

A capability may use these reserved segments:

| Segment | Owns | Create when |
| --- | --- | --- |
| `domain/` | pure invariants, calculations, and domain values | a rule exists independently of framework and I/O |
| `application/` | policy, orchestration, projection, and owned ports | behavior passes the deletion test |
| `server/` | private server adapters, persistence modules, providers, and cache wiring | the capability performs server I/O |
| `client/` | browser async lifecycle, realtime, polling, and optimistic state | the browser owns that lifecycle |
| `ui/` | reusable capability presentation and interaction | more than route-private rendering is required |

Segments are optional; create them for actual responsibilities, not to fill a template. The smallest
valid module may be one private server file plus one public server surface. Roles are architectural
even when a tiny module keeps several roles in one file.

## Internal Cohesion

Organize a segment around the operation or lifecycle it implements. Use a file or a folder according
to locality and reasons to change, not a minimum file count. Private `tests/`, `__tests__/`, mocks,
and fixtures may live beside their owner, including in a directory next to a same-named production
file. A support directory is not an additional product boundary.

Prefer names that make the responsibility clear. Scenario verbs and role names are examples, not a
fixed vocabulary; neither a filename nor a folder establishes authorization. Avoid redundant
prefixes when the parent path already supplies the context, but do not rename files without a
navigation or responsibility benefit.

Keep helpers beside their consumers. Presentation-only formatting belongs with its UI; browser
lifecycle helpers with client code; provider mapping with its private server adapter. `lib.ts` or
`lib/` is optional when it improves navigation. Move code to `domain/` for a pure product rule,
not merely because it has no I/O. Add `application/` and ports only for substantive policy,
orchestration, or dependency inversion; a short CRUD path does not need those layers.

Test-only probes, fixtures, and mocks are not exported from production surfaces. Runtime fixtures
are different: inspect their consumers, not just their names. A production file that imports a
fixture, mock or story file by name or directory is reported, since a development artifact it reaches
is runtime code. When a runtime schema witnesses a
TypeScript value, derive the type from that schema; a manual type may express a deliberately
different contract.

`rules/check-module-cohesion.mjs` offers advisory directory observations only; they never block
migration acceptance (see [module cohesion](../plugins/nextjs-clean-skills/skills/designing-architecture/references/placement/module-cohesion.md)).
Import and runtime boundaries remain enforced separately.

## Public Surfaces

Try deleting the public entry point. Which decisions would the consumer have to reconstruct?
If callers already select a provider factory, sequence requests and translate provider fields,
offer the product action they need and move those decisions behind it. Keep an explicit export
when it already expresses the action. A forwarding wrapper saves no caller work.

Other capabilities and `app/**` import runtime-specific root files, never internal directories:

```text
src/modules/work-items/
├── domain/            # optional, private
├── application/       # optional, private
├── server/            # optional, private
├── client/            # optional, private
├── ui/                # optional, private
├── server.ts          # silent trusted composition API with explicit identity
├── rsc.ts             # current-request RSC reads and the Server Components that make them
├── actions.ts         # top-level 'use server'; UI commands
├── client.ts          # browser-safe read or subscription surface
├── ui.ts              # reusable capability UI, safe for a browser importer
├── contracts.ts       # runtime-neutral: types, schemas and pure domain functions
├── query-cache.ts     # shared serializable query-key identity for prefetch and hydration
├── stream.ts          # stream-channel contract
└── job.ts             # worker contract
```

This is a vocabulary, not a required tree. Create only surfaces with real consumers.

Keep a root surface as a small explicit export manifest when implementation grows: split private
implementation under its segment and publish named contracts from the root. Do not split a
capability merely to reduce file size. If one runtime surface develops independently meaningful
contract groups, record an architecture change before introducing public subpaths; deep imports are
not an accidental scaling mechanism.

A public surface is valid only when it does at least one of these:

1. publishes an explicit stable API for named consumers;
2. strengthens or translates a contract;
3. establishes a runtime boundary.

Keep product policy, provider IO and substantial channel implementations in private segments.
A root surface normally publishes named re-exports. It may own the small translation or composition
needed to establish its public contract or runtime boundary; keep that behavior at one owner.
Runtime-neutral surfaces may define their admitted contract behavior, such as serializable key
factories in `query-cache.ts`; they must not import browser or server implementations to do so.
`actions.ts` retains its compiler-constrained local async wrappers described below.

A root public surface may use named re-exports when its exported contracts are already stable, safe
for that surface's own runtime, free of provider shapes, and explicit about their identity
requirements. `export *` is not a public contract. When private exports carry provider shapes,
values bound to a runtime other than the surface's own, implicit identity requirements, or unstable
implementation details, the surface defines and translates to a public contract rather than
re-exporting them.

Public API admission is review-only. Reviewers name the consumers and explain why each exported
concept or contract group belongs to the public contract. `rules/check-module-depth.mjs` sorts each
exported name as consumed outside the capability, consumed only by the capability itself, or
unconsumed: advice, not a gate.

A one-to-one rename or re-export does not justify a new facade, operation, or wrapper. A one-to-one
channel wrapper is valid only when it establishes real runtime behavior such as authentication,
validation, failure translation, or telemetry ownership.

`actions.ts` is a compiler-constrained exception. With top-level `'use server'`, every value export
must be an async function when the module loads — declared in the file or produced there by a
wrapper such as `withAuth(async (input) => …)`. Import the private implementation and call it from
the local action; do not value-re-export it. Type-only re-exports remain allowed. The base rule tier
checks all three: the directive, the absence of value re-exports, and every value export that syntax
proves is not an async function (a literal, object, array, class or synchronous function), and a
binding imported from elsewhere and exported unchanged counts as a value re-export. Next.js checks a
wrapper's result at load time.

`contracts.ts` publishes what other code may depend on without depending on how the capability
works: its types, the schemas that witness them, and the pure functions of its `domain/**` — a price
rule, a status-transition check. When the browser reads the capability over HTTP, the path and the
response schema belong here too: the handler under `app/**` builds its body from them and
`client.ts` parses with them, so the path and the envelope have one owner. A neighbour's `domain/**` and `application/**`, a server operation
and browser code may all import it, so one rule has one owner instead of a copy per runtime. It
imports only its own `domain/**`, admitted `shared/kernel`, and packages the contract classifies as
pure; everything it publishes is therefore pure by what it can import, and the direction rules
check that rather than reading each declaration. IO, provider calls and runtime state never belong
there: they come from the owner's `server.ts` or `client.ts`, or are restated as a port. Time,
randomness and other changing inputs arrive as arguments, and nothing keeps module-level state. A
result the browser computes with these functions is a preview: the server recomputes it before it
acts on a command. A global such as `fetch` or `Date.now()` is invisible to import rules; review
keeps it out of `contracts.ts` as it does out of `domain/**`.

`query-cache.ts` is the one runtime-neutral exception to the channel-specific vocabulary. It exists
only when the same serializable TanStack Query key identity has both a server prefetch/hydration
consumer and a browser query consumer. It imports only its own `domain/**` or `shared/kernel`.
Next.js cache tags, invalidation, fetchers, providers, and one-runtime-only keys stay private in
`server/**` or `client/**`.

## Dependency Direction

The module is the unit of ownership. Segments express dependency direction inside that unit.

```mermaid
flowchart TB
  accTitle: Capability dependency direction
  accDescr: Framework entrypoints consume public capability surfaces; private server and client adapters depend inward on application and domain policy, and server code may render a view.
  App["app route"]
  Public["module root surfaces"]
  Server["server adapters"]
  Client["client lifecycle"]
  UI["capability UI"]
  Application["application policy"]
  Domain["domain rules"]
  External["store or provider"]

  App --> Public
  Public --> Server
  Public --> Client
  Public --> UI
  Server --> Application
  Server --> Domain
  Server -->|"view without use client"| UI
  Server --> External
  Client --> Domain
  UI --> Client
  UI --> Domain
  Application --> Domain
```

Normative rules:

1. `app/**` imports module root surfaces, not module internals.
2. A capability imports another capability only through its root public surface.
3. Module dependencies are acyclic.
4. `domain/**` is pure and imports only its own domain, admitted `shared/kernel`, a neighbour's
   `contracts.ts`, or dependencies explicitly classified by the product as pure.
5. `application/**` imports its domain, pure helpers, capability-owned port types, and a neighbour's
   `contracts.ts`. It imports no Next.js, React, database SDK, provider SDK, or concrete adapter,
   as a value or as a type (rule 14).
6. `server/**` implements server-side driving and driven adapters for its capability.
   It does not import its own root public surfaces; `server.ts`, `rsc.ts`, and `actions.ts` depend
   inward on private server implementation.
7. `client/**` imports only browser-safe values and the exact `actions.ts` mutations it needs.
8. `ui/**` holds views, and no file there imports what only a server can load: not `server.ts`,
   `rsc.ts`, `server/**` or `shared/server`, not a Node builtin, not an entry point the
   contract lists in `serverPackages` — with or without the `'use client'` directive. A file
   **with** the directive in its prologue is a Client Component; it imports its own domain/client
   values and, when required, an exact action. A file **without** it is a view that takes props and
   renders in either runtime, so it imports no browser-only code either (`client.ts`, `client/**`,
   `shared/client`): a view that needs it is a Client Component and says so. What `ui.ts` publishes
   is thereby safe for a browser importer as far as imports can show; a package outside those
   lists that only one runtime can load is caught by the production build (rule 11).
   A Server Component that reads is server code: it lives in `server/**`, reads through the
   capability's private composition, renders a `ui/**` view, and is published by `rsc.ts`. Server
   code may import a view without the directive and never names a Client Component; the view
   imports the client island it needs. A neighbour does not import that component (rule 16): the
   route composes it, passing the element as `children` or a prop.
9. Both server and browser paths may import `query-cache.ts`; it cannot import runtime code and is
   invalid with consumers on only one side.
10. Runtime surfaces carry a `server-only` / `client-only` marker in addition to path rules;
    `actions.ts` is excluded. Mechanics: [Runtime Markers](../rules/README.md#runtime-markers).
11. A production build must fail when a Client Component imports a server surface.
12. Every direct runtime dependency is classified as pure or runtime-bound. The pure zones —
    `domain/**`, `application/**`, `shared/kernel`, `contracts.ts`, `query-cache.ts` — import only
    packages classified as pure, so an unclassified one fails at the import, whichever dependency
    list it came from.
13. Literal database resources are declared with an owner. Undeclared, dynamic, or unauthorized
    `.from()`/`.rpc()` calls fail the portable Supabase ownership canary; what it sees and misses is
    in [`rules/README.md`](../rules/README.md). RLS, grants, migration review and integration tests
    remain separate guarantees.
14. A type-only edge — `import type`, `import { type X }`, `export type … from`, or `import(…)` in a
    type position — is erased by the compiler, so it carries nothing into a bundle: the
    browser/server rules do not apply to it. It still carries vocabulary and ownership. Importing a
    neighbour's private file as a type is the same coupling as importing it as a value, and fails
    the same way. In the pure zones of rule 12 a type is admitted from where a value is, and
    additionally from a capability's public root surface, which is what lets an orchestrating
    operation name a sibling's `server.ts` contract. A type from a framework or provider package,
    or from the capability's own `server/**` or `client/**`, is that technology's vocabulary inside
    policy and fails as the value would. Under `verbatimModuleSyntax` only a declaration-level
    `import type` or `export type` is a type-only edge: `import { type X } from` is kept as an
    empty import and still loads the module.
15. A table's *writes* belong to the owner of its invariants. `consumers` admits reads and the
    owner's public RPCs; an optional `writers` list narrows `insert`/`update`/`upsert`/`delete` to
    the subjects that may decide what the table contains. A writer must already be a consumer.
16. `rsc.ts`, `actions.ts`, `stream.ts` and `job.ts` are channel surfaces: each resolves identity
    and reports for the request it owns. Composition (`app/**` and the framework root files)
    imports them, and browser code imports an action. A capability's server code never imports a
    neighbour's channel surface — nested under another channel it would resolve identity and
    report a second time — and calls the neighbour's `server.ts` with explicit identity.
17. A store or provider package is named only by an adapter, as a type or as a value: a
    capability's private `server/**` or `client/**`, `shared/server` and `shared/client`, and
    generated provider contracts under `generatedRoot`. A route, a view or a root surface reaches
    the store through the capability, and a root surface does not re-export a provider's type.
18. Nothing outside `app/**` imports from it. What two routes or a capability reuse belongs to a
    capability or an admitted shared root.

Within one capability, channel roots such as `rsc.ts` and `actions.ts` may call its trusted
`server.ts` surface or the same private composition. This is inward reuse, not a license for
`app/**` or another capability to import `server/**`. An orchestrating operation may take a
sibling's public `server.ts` contract as a type; a port in its own vocabulary with a private mapping
adapter is required only when the mapping carries policy (see Cross-Capability Workflows).

The `actions.ts` import from browser code is a deliberate framework boundary, not permission to
import arbitrary server modules.

## Cache Components

With `cacheComponents: true`, caching is a property of a function. A `'use cache'` function runs
outside the request: it cannot read `cookies()`, `headers()` or a request-scoped client, and every
argument becomes part of the cache key, so every argument must be serializable. The contract already
keeps identity and effects out of policy; this section fixes where the cache directive may sit
relative to them.

```mermaid
flowchart TB
  accTitle: Cache boundary below the identity boundary
  accDescr: A channel root resolves identity and effects, then passes only serializable scope into a cached server function, which tags itself and reads the store.
  Channel["rsc.ts, route, action: request scope"]
  Resolved["identity and client resolved"]
  Cached["server/** function with use cache"]
  Store["store or provider"]

  Channel --> Resolved
  Resolved -->|"ids, tenant, filters"| Cached
  Cached -->|"cacheTag, cacheLife inside"| Store
```

Normative rules:

1. `'use cache'` sits in `server/**`, below the identity boundary. The channel root resolves identity
   and effects first and passes the cached function serializable arguments only: ids, tenant,
   filters. A request-scoped client, a reporter or an identity object never crosses into a cached
   function. It cannot be a key, and a cookie-scoped client cached once would serve one user's rows
   to the next. The cached function obtains its store from the capability's own composition, not
   from an argument.
   Without cookies there is no user session, so row-level security cannot see the user. Prefer, in
   this order:
   - no shared server cache for identity or tenant data: an uncached read, or
     `'use cache: private'` (rule 3), keeps the user-scoped client and its policies;
   - an anonymous store, which stays under row-level security as the `anon` role and serves only
     data its policies make public;
   - a privileged store, for a tenant-private read whose measured cost justifies a shared cache.
     It bypasses row-level security: the channel authorizes first, and every scope argument,
     applied as a query predicate, is the only isolation left. Each such read has a named owner
     and an isolation test against the real engine: seeded with two scopes, a call with one scope
     returns no row of the other.
2. Every input that changes the result is an argument. A read whose result depends on tenant or user
   takes that scope as a parameter, so the scope enters the key by construction.
3. Plain `'use cache'` is shared across callers; its arguments are the only isolation. Identity or
   tenant data enters it only after the channel authorized the caller and only when every scope
   that changes what is visible is an argument (rules 1 and 2). Other identity or tenant data, and
   data the product must not store on the server, uses `'use cache: private'` or no cache.
   `'use cache: private'` may read `cookies()` and `headers()` and is not stored on the server
   across requests — only in browser memory — so it is request-time work, not a server cache.
   Verify its availability and limits against the installed Next.js version.
4. `cacheTag` and `cacheLife` are called inside the cached function. The tag vocabulary is a private
   `server/**` module; nothing outside the capability learns how its cache is keyed.
   `query-cache.ts` carries TanStack Query keys and never a Next.js tag.
5. Invalidation belongs to the channel that wrote, and the operation decides how fresh the next
   read must be:
   - an `actions.ts` action over a tagged cache calls `updateTag(tag)`, so the request that wrote
     reads its own write;
   - an action writing data that no server cache holds (no `'use cache'`, no `force-cache`,
     `next.revalidate` or `next.tags` fetch, no `unstable_cache`) has no tag to expire: it calls
     `refresh()` from `next/cache` to rerender the current route, or `revalidatePath(path)` when the
     data shows on another route. `refresh()` does not expire the server cache, so a tagged cached
     read keeps its tag invalidation, with or without `cacheComponents`;
   - a Route Handler or another Server Function calls `revalidateTag(tag, profile)`: `'max'` when
     serving the previous result while it refreshes is acceptable, `{ expire: 0 }` when it is not
     (an unpublish, a revoked grant). Those are the only contexts Next.js supports for it;
   - a background job outside them (a separate worker, or a task in the same Next.js process that
     no Server Function or Route Handler is serving) calls an authenticated Route Handler of the
     owning app that invalidates, or the cached read carries a `cacheLife` short enough to bound the
     staleness.

   Tags stay private to their owner, and a write operation returns the affected scope. Inside the
   capability the channel takes the tag from `server/**`. Only when a neighbour or orchestrator
   writes through the owner's operation does the owner's `server.ts` publish an invalidator for
   that write, `expire<Subject>(scope, expire)`, where `expire` is the caller's primitive —
   `updateTag` in an action, `(tag) => revalidateTag(tag, profile)` in a handler — so the caller
   invalidates without learning how the cache is keyed. `application/**` and `domain/**` import
   nothing from `next/cache`.
6. A current-request read reached from `rsc.ts` or a page — `cookies()`, `headers()`,
   `searchParams`, an uncached store read — renders under a Suspense boundary: the segment's
   `loading.tsx` or an inline `<Suspense>` around the region. The build fails otherwise. The route
   owns the boundary; the capability owns which of its reads are current-request.

The `work-items` fixture shows the invalidation half: `server/cache-tags.ts` owns the tag and the
invalidator, and `actions.ts` passes the request scope's primitive to it after a successful create
([fixture](../tests/architecture-pilots/fixtures/work-items/src/modules/work-items/actions.ts)).

## Application Operations

Create an application operation only when deleting it moves meaningful complexity into callers.
Qualifying behavior includes:

- policy or branching not owned by a store;
- orchestration across effects or capabilities;
- a projection that combines sources;
- transaction intent;
- behavior shared by multiple runtime channels.

Simple store-backed CRUD may be:

```text
channel boundary -> capability server service -> private store
```

Real application behavior is:

```text
channel boundary -> application operation -> explicit dependencies
```

An operation is framework-neutral, reports nothing, and receives the smallest dependency object it
uses. Input validation, row mapping, cache invalidation, telemetry, or an ordinary uniqueness
conflict do not by themselves justify a forwarding operation.

Do not invent persistence, alternate providers, coordination, or reuse to make an operation look
necessary.

## Ports

A port belongs to the application behavior that needs it:

```text
modules/<owner>/application/ports/<capability>.ts
```

Create one only when all are true:

1. application behavior must name a capability independently of technology;
2. the contract is written in application language, not CRUD or SDK vocabulary;
3. inversion protects real volatility, ownership, or isolation;
4. a production consumer exists now.

Adapter count, locality, and test doubles are evidence, not gates. A local store can remain a
private driven adapter without a mirrored repository interface. A remote provider can warrant a
port with one implementation when the application must speak its capability independently.

## Cross-Capability Workflows

An outer route may wire existing behavior but may not own meaningful product policy.

Create an orchestrating capability when deleting cross-capability code would move filtering,
grouping, authorization consequences, projection, transaction intent, or coordination into a
route or sibling capability. One current route consumer is enough when the policy is real.

```mermaid
flowchart TB
  accTitle: Cross-capability orchestration
  accDescr: A board capability owns board policy, names what it needs from work-items and labels as types taken from their public server surfaces, and receives the concrete servers from its own composition.
  Route["app/board"]
  BoardSurface["board/rsc.ts"]
  BoardComposition["board/server.ts composition"]
  BoardOperation["board application"]
  WorkPublic["work-items/server.ts"]
  LabelPublic["labels/server.ts"]

  Route --> BoardSurface
  BoardSurface --> BoardComposition
  BoardComposition --> BoardOperation
  BoardOperation -.->|"type only"| WorkPublic
  BoardOperation -.->|"type only"| LabelPublic
  BoardComposition --> WorkPublic
  BoardComposition --> LabelPublic
```

The orchestrator names what it needs from each source capability. It may take that contract as a
**type** from the sibling's public `server.ts` (`import type { WorkItemsServer }`, or a `Pick` of
it): the compiler erases the edge, and the public surface is already the ownership boundary
(rule 14). The concrete servers arrive through the orchestrator's own composition. A port in the
orchestrator's vocabulary plus a private mapping adapter is required only when the deletion test
names policy in the mapping — a rename the callers depend on, a reshaped value, a decision about
the sibling's data. An adapter whose body is `(t) => source.listForBoard(t)` is the forwarding
wrapper ADR 0001 rejects.

Source capabilities do not import the orchestrator or one another. Their trusted `server.ts`
surfaces accept explicit identity, enforce their own policy, and remain silent so the outer runtime
channel owns the one unexpected-error report.

A write another capability must react to — a notification, an audit entry, a search index — has
the same shape. The reaction is the orchestrator's policy: the UI command belongs to the
orchestrating capability, whose operation performs the write through the source's `server.ts` and
then the reaction. The source does not import the reacting capability to call it after its own
write. When the reaction must survive a crash between the two, the write and an outbox record
commit in one stored function, and the reacting capability's `job.ts` consumes the record.

Sequence dependent calls. If label IDs come from work-items, load work-items before labels.
Authorization-sensitive joins follow [Runtime Boundaries § Validation](./runtime-boundaries.md#validation).

## Shared Admission

Allowed shared roots are runtime-specific:

```text
shared/kernel
shared/server
shared/client
shared/ui
```

Admission requires:

1. at least two real capability consumers;
2. identical meaning and lifecycle;
3. no natural capability owner;
4. a named maintainer and narrow contract;
5. copying is now more expensive than coordinating the shared contract.

`shared/kernel` is stricter: terminology, invariants, and change cadence must also be identical.
Similar names such as `Email`, `TenantId`, or `Money` are insufficient.

Admitted infrastructure is the exception to the first requirement, because the contract itself names
it: `RequestIdentity` in `shared/kernel` — actor, tenant, request and trace identifiers, nothing
provider-shaped — and single-consumer server plumbing that binds a provider or the framework to the
runtime, such as `shared/server/<provider>.ts`, a request-scope resolver, or the reporter. Each still
carries a named maintainer and a narrow contract, and is demoted the day a capability becomes its
natural owner. A capability's domain identity — its ids and its role vocabulary — is not
`RequestIdentity` and is never lent to a neighbour.

`RequestIdentity` is nominal. The kernel declares it with a private member, which an object
literal cannot write and a spread drops, so neither a look-alike nor a copy of a real identity
with another tenant is one. `shared/server` constructs it: the
request-scope resolver from a verified session, and, where a job or privileged task needs one, a
separately named factory that takes the reason. The type stops a look-alike written by accident, not a deliberate copy made with
a cast or `Object.assign`, so the constructors also freeze the identity and remember the ones
they issued, and a trusted `server.ts` checks that the identity it was handed is one of them. It
therefore received it from a channel, and the callers of those constructors are every place trust
enters. A test takes one from a development artifact named as such, for example
`shared/server/request-identity.fixture.ts`, that calls the reason-taking factory; production never
imports it, and no other minting helper is exported.

Demote shared code when consumers diverge or one capability becomes the natural owner. Broad
`utils`, `services`, or migration buckets are invalid.

## Reference Capability

This example shows ownership, not mandatory files:

```text
src/
├── app/work-items/
│   ├── page.tsx
│   └── _components/
├── modules/work-items/
│   ├── domain/
│   ├── application/
│   ├── server/
│   ├── client/
│   ├── ui/
│   ├── server.ts
│   ├── rsc.ts
│   ├── actions.ts
│   ├── client.ts
│   └── ui.ts
└── shared/
    ├── kernel/
    ├── server/
    ├── client/
    └── ui/
```

A simple CRUD capability omits `application/`. An RSC-only capability omits `client/`,
`client.ts`, and `actions.ts`. Route-private UI remains under `app/**`.

## Non-Goals

This architecture does not require:

- a DI container;
- a port per table;
- a use-case per endpoint;
- every optional segment;
- TanStack Query for every read;
- a universal result wrapper;
- a generic shared library.

Continue with [Runtime Boundaries](./runtime-boundaries.md) for channels, trust, failures, cache,
transactions, and testing. Use [Frontend Composition](./frontend-composition.md) for RSC, Client
Components, forms, state, and UI ownership.
