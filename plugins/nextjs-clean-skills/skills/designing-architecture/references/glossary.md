# Glossary

**Scope: stack (Next.js App Router)**

| Term | Meaning |
| --- | --- |
| Capability | Product behavior and vocabulary owned under one module root. |
| Module | Physical capability root at `<moduleRoot>/<capability>`. `moduleRoot` and `sharedRoot` come from `architecture-contract.json` (defaults `src/modules`, `src/shared`). |
| Segment | Optional internal role: domain, application, server, client, or UI. |
| Domain | Pure invariants, calculations, and product values. |
| Application operation | Framework-neutral policy or orchestration that passes the deletion test. File and directory names may still say `use-case`; the concept is an application operation. |
| Server service | Private `server/**` code that holds a capability's direct data flow and store access, called by the outer channel when no application operation is justified. |
| Deletion test | Remove the candidate operation or abstraction; keep it only when meaningful complexity moves into callers. |
| Public surface | Runtime-specific root file that narrows or translates module internals. |
| Port | Application-owned capability contract independent of its technology. |
| Adapter | Private translation from a runtime, store, or provider to a capability contract. |
| Outer channel | The RSC, Server Action, HTTP handler, stream, or job that owns a request and its one failure report. |
| Composition root | What an outer channel does: it establishes identity and supplies effects. |
| Request identity | Actor, tenant/ownership scope, request id, and trace id; roles are resolved per operation by the owning capability. |
| Effect | Database, provider, reporter, clock, cache, or other runtime dependency. |
| Channel | RSC, Server Action, HTTP, stream, job, or browser lifecycle. Its server-side entry is the outer channel. |
| Provider row | External stored or wire shape owned by a private adapter. |
| Client cache | Browser-owned keyed copy with explicit freshness and invalidation. |
| Authority | Store, owned service, or application policy that commits a rule. |
| Shared admission | Evidence required before capability-neutral code enters `shared/**`. |
| Route-private code | Code under a route's `_`-prefixed folders, or beside its convention files, that only that route and its descendants use: layout, page-only presentation and framework glue. It owns nothing that survives a redesign of the route. |
| Unconsumed export | A name a public surface publishes that no production file outside the capability imports. |
| Interface test | A test that crosses a public surface the way a production caller does, including a component or hook imported through `ui.ts` or `client.ts`. It replaces a provider at the package or a fake server, never at a private path. Interface tests, domain tests and local-store tests pin a capability's behaviour. |
| Disposable test | A test of an application operation over fakes, or of a private adapter, helper or sub-component. A change inside the capability may delete it once an interface test pins the same behaviour. |

**Direction is not depth.** Correct imports do not justify a forwarding operation.

**A public surface is not automatically an abstraction.** It may publish an explicit stable API.
Unsafe private shapes require translation; a re-export alone does not justify another abstraction.

**A seam is not a folder.** A port exists because application policy needs a capability, not because
a directory is named `ports`.
