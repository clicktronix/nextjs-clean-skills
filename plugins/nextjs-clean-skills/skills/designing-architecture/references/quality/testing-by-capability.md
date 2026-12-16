# Testing By Capability Surface

**Scope: stack (Next.js App Router)**

Test a public API as its callers use it. Choose the narrowest test that can catch the failure.

| Surface | Assert | Run against |
| --- | --- | --- |
| domain | pure invariants, calculations | no runtime |
| application operation | policy and projection outcomes | dependency fakes |
| local private store | queries, policies, transactions, row mapping | real local engine, never faked |
| privileged cached read | a scope never returns another scope's rows | real local engine seeded with two scopes |
| remote adapter | timeout, retry, auth, mapping, cancellation | fake server/provider contract |
| trusted `server.ts` surface | explicit identity, policy, mapping, silent propagation | public API with a fake provider |
| RSC, Route Handler, or action | channel decoding, native result, report once | capability surface |
| stream | commit, cancellation, idle timeout, resume | event generator |
| job | retry, deadline, idempotency, dead-letter | worker harness |
| client | keys, subscription, invalidation, browser contract | network boundary |
| UI | rendered behavior and accessibility | public data/action contract |
| e2e | route, auth, store, browser, build | real stack |

Check call counts or order only when required, e.g. charge once.

Use a fake server, replace the provider package or inject an adapter at an existing boundary.
Mocking private paths couples tests to file layout. For trusted calls, use the project's
[identity fixture](../../../../docs/architecture-contract.md#shared-admission).

## Refactoring without losing coverage

Cover untested outcomes at risk before moving code, including cancellation or denied access
where relevant. Run tests before and after. Preserve interface, domain and local-store coverage.
Keep private tests for failures the public tests miss.

Before removing a redundant private test during migration:

1. Match each outcome to a retained caller test. An existing route, action or public function
   works before a new capability API exists.
2. Run it before and after the move with the same consumer assertions.
3. Temporarily break the rule. Confirm the test fails for that reason, restore and rerun.
   Each failure proves only the outcome it exercised.

Routine edits need no mutation. Update tests for intentional rule changes or removals.
Keep a wiring test when a Hook still connects the UI to extracted logic.
