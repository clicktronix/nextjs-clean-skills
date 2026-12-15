# Testing By Capability Surface

**Scope: stack (Next.js App Router)**

Tests cross the same surface as production callers:

| Surface | Assert | Run against |
| --- | --- | --- |
| domain | pure invariants and calculations | no runtime |
| application operation | policy and projection outcomes | narrow dependency fakes |
| local private store | queries, policies, transactions, row mapping | real local engine |
| privileged cached read | a call with one scope returns no row of another | real local engine seeded with two scopes |
| remote adapter | timeout, retry, auth, mapping, cancellation | fake server/provider contract |
| trusted `server.ts` surface | explicit identity, policy, mapping, silent propagation | private collaborators |
| RSC, Route Handler, or action | channel decoding, native result, report once | capability surface |
| stream | commit, cancellation, idle timeout, resume | event generator |
| job | retry, deadline, idempotency, dead-letter | worker harness |
| client | keys, subscription, invalidation, browser contract | network boundary |
| UI | rendered behavior and accessibility | public data/action contract |
| e2e | route, auth, store, browser, build | real stack |

Assert outcomes, not incidental call mechanics. A call assertion is valid only when the call is the
rule: a dependent read must happen after IDs are derived, a non-idempotent request is not retried, or
one cache owner is invalidated.

Do not fake a local engine when its query, policy, or transaction is the behavior under test.

An operation with no observable policy to assert fails the deletion test. Test the private store or
public surface instead.

## The lock and disposable tests

Interface, domain and local-store tests pin a capability's behaviour
([glossary](../glossary.md)). A test through a surface the way a production caller crosses it is an
interface test, including a component or hook imported through `ui.ts` or `client.ts`. Tests of an
application operation over fakes and of a private adapter, helper or sub-component are disposable:
an internal change may delete one once an interface test pins the same behaviour.

Replace a provider at the package or with a fake server, never at a private path: a mock of an
adapter's file ties the test to the layout it should survive. A `RequestIdentity` in a test comes
from a test-only factory in `shared/server`, never from a test-only export of `server.ts`.

## Moving existing behaviour

Record the relevant existing tests on the source tree and rerun them after the move. Add negative
cases where the move risks changing policy, ordering, cancellation, mapping or runtime wiring.
Use a mutation when it proves an otherwise uncertain assertion; do not require a named mutation
for every moved test. Keep a Hook wiring test when behaviour moves out of React.
