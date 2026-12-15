# Testing By Capability Surface

**Scope: stack (Next.js App Router)**

Tests cross the same surface as production callers:

| Surface | Assert | Run against |
| --- | --- | --- |
| domain | pure invariants, calculations | no runtime |
| application operation (disposable, see below) | policy and projection outcomes | dependency fakes |
| local private store | queries, policies, transactions, row mapping | real local engine, never faked |
| privileged cached read | a scope never returns another scope's rows | real local engine seeded with two scopes |
| remote adapter (disposable, see below) | timeout, retry, auth, mapping, cancellation | fake server/provider contract |
| trusted `server.ts` surface | explicit identity, policy, mapping, silent propagation | the surface; provider faked at the package |
| RSC, Route Handler, or action | channel decoding, native result, report once | capability surface |
| stream | commit, cancellation, idle timeout, resume | event generator |
| job | retry, deadline, idempotency, dead-letter | worker harness |
| client | keys, subscription, invalidation, browser contract | network boundary |
| UI | rendered behavior and accessibility | public data/action contract |
| e2e | route, auth, store, browser, build | real stack |

Assert outcomes, not call mechanics, unless the call is the rule: a dependent read after derived
IDs, no retry of a non-idempotent request, one cache invalidated.

An operation with no observable policy fails the deletion test; test the store or surface instead.

## The lock and disposable tests

Interface tests (through a surface, including `ui.ts` and `client.ts`), domain and local-store tests
pin behaviour and stay. Operation tests over fakes and private adapter, helper or sub-component
tests are disposable: one may go once an interface test passes on the source tree and after the
change and fails when one named mutation breaks the pinned behaviour. Replace a provider at the
package or a fake server, never a private path. Issue `RequestIdentity` in a development artifact
such as `shared/server/request-identity.fixture.ts`, through the reason-taking factory so a
trusted `server.ts` accepts it; production never imports it and no surface exports a minting helper.

## Moving existing behaviour

Record the relevant tests on the source tree; rerun them after the move. Add negative
cases where the move risks changing policy, ordering, cancellation, mapping or runtime wiring.
A mutation proves an uncertain assertion; only a deletion requires one.
Keep a Hook wiring test when behaviour moves out of React.
