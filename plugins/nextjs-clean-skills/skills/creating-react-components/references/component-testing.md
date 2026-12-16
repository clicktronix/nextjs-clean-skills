# Component Testing

**Scope: stack (Next.js + React)**

A UI test asserts what a user can perceive and do. If it breaks when internals are refactored
without changing behavior, it was testing internals.

| Subject | Test |
| --- | --- |
| formatter, reducer, validator, pure helper | plain unit test, no rendering |
| extracted View | rendered output and accessible names for given props |
| controller component | interaction, state transitions, and the states it can reach |
| capability browser lifecycle | the capability’s `client.ts` API with a fake transport |
| journey across pages with real data | end to end |

Prefer role and accessible name, label, or visible text. Use a test id when no stable user-facing
selector exists. Semantic queries exercise accessible output but do not replace accessibility
testing.

Test a public component or Hook through the same entry point as its callers, such as `ui.ts`
or `client.ts`. Cover the states and interactions affected by the change. A mock call alone
cannot prove what the user saw. Keep unique checks in private tests.
See [refactoring without losing coverage](../../designing-architecture/references/quality/testing-by-capability.md#refactoring-without-losing-coverage)
before removing one.

A synchronous Server Component can be unit-tested. Whether the installed test runner supports async
Server Components is version-specific; verify it against the installed versions, and where it does
not, cover them by E2E through the route. Test their capability logic directly.

Reference: [Testing with Vitest](https://nextjs.org/docs/app/guides/testing/vitest),
[Testing Library queries](https://testing-library.com/docs/queries/about/).
