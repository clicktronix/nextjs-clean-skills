# Architecture Rules

These files enforce the machine-observable floor of the capability-first contract. They do not
try to infer business meaning from path names.

| File | Purpose |
| --- | --- |
| `architecture-contract.json` | reserved surfaces, dependency classes, and database ownership |
| `contract-keys.mjs` | contract validation without dependencies, shared by the loader and the installer |
| `contract-paths.mjs` | validated source roots, aliases, and import resolution shared by every check |
| `eslint-boundaries.mjs` | capability ownership, purity, and server/client direction |
| `census-scope.mjs` | `censusScope(configs, blockingFiles)`: warn everywhere, error only under the listed globs |
| `eslint-boundaries-resolved.mjs` | unresolved-import, file-cycle and `server-only`/`client-only` marker canaries |
| `check-module-cycles.mjs` | capability-level cycle detection across all source files |
| `check-dependency-classification.mjs` | exhaustive direct dependency classification |
| `check-database-resources.mjs` | literal Supabase table/function ownership |
| `check-module-cohesion.mjs` | advisory directory observations under capabilities and shared roots; not an enforcement gate |
| `check-module-depth.mjs` | advisory report of route-private behaviour, surface consumption and test coupling; not an enforcement gate |

`generatedRoot` is optional; leave it out and the rule is inert.

- Effect: generated files may import one another, and external consumers may import them only from a
  capability's private `server/**` segment. Mapping provider values at the adapter boundary remains
  a review concern; the path rule does not infer which server file performs that mapping.
- Constraints: like every configured root, it is project-relative, inside `sourceRoot`, and
  disjoint from `moduleRoot`, `appRoot` and `sharedRoot`. A broad generated root would classify
  ordinary consumers as generated and silence the boundary it is meant to enforce.

## Install

The plugin installs these files into the project. A plugin lives in a cache keyed by its version,
which the project's lint and CI can neither import nor rely on, so the rules a project runs are
files in its own repository:

```bash
node "$PLUGIN/bin/migration.mjs" install-rules --repo .
```

`$PLUGIN` is the installed plugin root. The command writes the rule files and this README to
`rules/`, the contract documents to `rules/docs/` with their links re-pointed, the contract
template to `rules/architecture-contract.json` when the project has none, and a short pointer
block to `AGENTS.md` (`--instructions <file>` names another instruction file), so an agent that
does not have the plugin still learns that the contract exists, where its text is and how it is
checked. The same command is the update: it replaces everything it installed, keeps the project's
contract and stamps it with the installed release. A contract the new rules would refuse stops it
before anything is written: it exits non-zero naming what the contract lacks, and the project keeps
its working lint until the contract is completed. `rules/.installed.json` records what it wrote, so a file a later release drops is
removed and a file the project keeps under `rules/` is not.

Spread both configs after the base flat ESLint configs. The project is the nearest `package.json`
above `rules/` and the contract is `rules/architecture-contract.json`:

```js
import boundaries from './rules/eslint-boundaries.mjs'
import resolved from './rules/eslint-boundaries-resolved.mjs'

export default [
  // framework and TypeScript configs
  ...boundaries,
  ...resolved,
]
```

The resolved tier requires `eslint-plugin-import` and `eslint-import-resolver-typescript`. Run
ESLint from the project root so the contract aliases, TypeScript paths, and relative imports share
one root.

Configure `sourceRoot`, `moduleRoot`, `appRoot`, `sharedRoot`, and `importAliases` in
`architecture-contract.json`. Alias targets are project-relative and must match `tsconfig.json`.
Alias prefixes must end with `/` (`"@/"`, not `"@"`): a separatorless prefix claims every package
whose name starts with the same characters, so the tools refuse it rather than resolve `@supabase/…`
to a project path.
Imports are resolved the way the project's TypeScript resolves them, with its `tsconfig.json`: a
`paths` mapping `importAliases` does not repeat, a bare specifier found through `baseUrl` and a
directory whose `package.json` names its entry all lead to the file that is loaded, and only what
TypeScript finds in `node_modules` is a package. A value edge is resolved to the
implementation the runtime loads, a type edge to the declaration. A package `imports` or `exports`
mapping may name one project file for `require` and another for `import`, and a directory's
manifest one file in `main` and another in `module` or `browser`, which a client build and a
server build order differently. The rules resolve every edge every way and refuse a specifier
whose answers differ (`ambiguousResolution`) instead of guessing which one loads: such an alias
or manifest points every condition and field at one file. What an edge loads from
`node_modules` is identified by the file the resolver selected, not by how the import spells it.
It is the package its own manifest names, and it is every contract entry under which that copy
of the package exports the loaded file, so `next/headers` in `serverPackages` is matched by
`next/headers.js`, by a `#` alias, by a `paths` mapping and by a link alike. Two packages, or
two entry points of one package, behind one alias are judged separately. What the project calls
a package is kept apart: the name it is installed under (`"db": "npm:pg@8"` is `pg`, called
`db`) and the spelling of the import. The restricting lists (`runtimePackages`,
`providerPackages`, `serverPackages`) match either, so an entry written against an alias holds;
`purePackages` admits a package only for what it is, so list a pure package by its manifest
name. A relative or absolute path into `node_modules` is refused (`packageByPath`): a package
is imported by name. A Node builtin is the same module with or without its `node:` prefix
and behind a `#` alias, whatever package is installed under its name. Every edge of a declaration file is a type edge. `importAliases` places what TypeScript cannot
resolve, such as an asset.
All ESLint globs, ownership checks, cycle checks, and database subjects derive from these fields.
`contractVersion` records the originating rules release and is maintained by `sync-version.mjs`.

Add the checkers to the same CI command:

```bash
node rules/check-module-cycles.mjs
node rules/check-dependency-classification.mjs
node rules/check-database-resources.mjs
```

For optional layout advice, run separately:

```bash
node rules/check-module-cohesion.mjs
```

The advisor walks capabilities under `moduleRoot` and admitted roots under `sharedRoot`.
It reports empty directories, apparently test-support-only directories, and adjacent `lib.ts`
/ `lib/`. These are naming heuristics: tests may belong to a neighbouring production file,
and source files in `fixtures/` may run in production. Only the deepest observation is reported.
Recommendations exit 0; configuration or execution errors (including a missing contract or
`moduleRoot`) are nonzero. A successful run does not prove semantic cohesion. Do not use these
observations as a migration acceptance gate; review consumers and responsibilities before changing
anything. See `designing-architecture/references/placement/module-cohesion.md`.

For the depth report, run separately:

```bash
node rules/check-module-depth.mjs
```

Findings return exit code 0. A configuration error returns 2. If an older profile lacks
`providerPackages`, `serverPackages` or `channelSurfaces`, run the installation command above
in a disposable project. Use the template to identify missing keys. Populate them from your
actual runtime dependencies and request channels. A project with no provider SDKs can set
`providerPackages` to `[]`.

Before updating, compare the generated files with your local rules. The installer replaces
managed files, including any edits to them. For customized rules, port the changes manually
and run your boundary tests. For unmodified rules, rerun the installer in your project.
Then run `node rules/check-dependency-classification.mjs` from the project root so the installed
checker can load the project's TypeScript dependency.

It prints three sections. Line counts are context; no count is a threshold.

- `route-private behaviour` walks every `_`-prefixed folder under `appRoot` and every non-convention
  file of a route segment. A route is listed when another route's subtree imports its private code
  (the primary marker, which no lint rule sees), or when that code calls `createContext`,
  `useQuery`, `useSuspenseQuery`, `useInfiniteQuery`, `useMutation` or `fetch`, or holds
  `'use server'` in a prologue or a function body. A call is matched by the member it reads, not by the
  local spelling: `const { createContext: make } = require('react')` makes `make()` a marker, and
  `const { format: createContext } = require('./format.cjs')` makes `createContext()` none; a
  `fetch` bound from `globalThis`, `window` or `self` is still `fetch`, a local one is not. Private code of an ancestor route (a root or
  group `_` folder) imported by two or more distinct child subtrees is marked `hoisted`: it is reuse
  kept above the routes. The same call markers inside convention files (`page.tsx`, `layout.tsx`,
  `route.ts`) are printed on an `in convention files` line of their own. A `@slot` segment and an
  intercepting segment (`(.)`, `(..)`, `(...)`) each count as a separate route.
- `surface consumption` sorts every name a capability's root surface exports as consumed outside
  (by `app/**`, another capability or a root file such as `proxy.ts`), consumed only by the
  capability itself, or unconsumed. Named and type-only imports, re-exports, `import()` read by
  name, `typeof import('…').X` and namespace imports count, each followed through the binding that
  holds it (a name read from a parameter of the same spelling is not a read of the namespace; a
  namespace that is assigned, returned, exported or passed on is read as every name); `export *`
  carries every name but `default`; test, story, mock and fixture files and files outside
  `sourceRoot` do not. `import './x'` is a use that reads no name, like a bare `require()` or
  `import()` statement, and an unresolvable one is unmeasured; `export { api }` of a namespace or a
  pending `import()` lets it escape. A `server.d.ts` beside `server.js` is the same surface, its
  type exports included (`.d.mts` goes with `.mjs`, `.d.cts` with `.cjs`); two implementation files
  of one name, such as `server.mjs` and `server.ts`, are two surfaces. CommonJS surfaces are not measured: a `.cjs` surface, a TypeScript `export =`, or a file that assigns `exports` or
  `module.exports` without ES module syntax (`import x = require()` is not ES module syntax), is printed as `not measured: CommonJS surface`, none of its names is
  judged, and a default import or `require` of it changes no classification. Dot-directories are not walked, except a route segment under `appRoot` such
  as `app/.well-known`; build output and caches are skipped by name. Names of `actions.ts` and `query-cache.ts` consumed only by their
  own capability are not flagged, because the contract routes them inward; they are printed as a
  `routed inward` count. Those two surfaces are the built-in `ROUTED_INWARD` names, not a contract key.
- `test coupling` (advisory) sorts, per capability, its test files (`*.test.*` and `*.spec.*` files
  anywhere inside it; stories, mocks, fixtures and helpers are test support, not tests, and are not
  counted, whatever they import) into four classes. `through surfaces` requires a direct import
  of this capability's own root surface and no private files. `without a direct import from their
  capability` includes tests importing only helpers or foreign public surfaces. Neither category
  proves runtime coverage. `domain` counts files under this capability's `domain/**` (with or without
  root surfaces). Domain tests are part of the lock. `private` takes precedence for any
  other private file, including internal files of another capability. Foreign private imports
  include their owner in the printed path. Only the `private` class is named by path. A local-store test on a real engine lands in `private`
  because the report cannot see the engine, so a reviewer reads each one before treating it as
  disposable. A test file outside every capability is not counted. A high share of private
  importers means internal refactors will rewrite tests; it is a prompt to read
  [Testing By Capability Surface](../plugins/nextjs-clean-skills/skills/designing-architecture/references/quality/testing-by-capability.md#the-lock-and-disposable-tests),
  not a threshold.

An import the resolver cannot settle is printed on the `unmeasured` line, and a capability it could
reach is marked `not measured`. For computed imports the report follows a fixed string prefix,
including a local `const` at the start of a template. An opaque expression such as a function parameter or a
call to `join()` is listed without guessing a target. Check these imports before removing
any name reported as unconsumed.

Code outside `sourceRoot` is not a consumer, because the contract lets nothing there import a source
file: a `job.ts` whose worker entry lives outside the source root reads as unconsumed, and the fix is
to move that entry under it.

Findings exit 0; a missing contract, `moduleRoot` or `appRoot` exits 2. The report is advice, not
an acceptance gate: review ownership and the public contract before moving anything
([Route-Private Code](../docs/architecture-contract.md#route-private-code)).

Before enabling the rules, classify every direct runtime dependency in
`architecture-contract.json` as `purePackages` or `runtimePackages`. Run
`check-dependency-classification.mjs`; a newly installed package fails closed until the product
decides which side it belongs to. Static analysis cannot infer package semantics from an npm name.
The pure zones (`domain/**`, `application/**`, `shared/kernel`, `contracts.ts`, `query-cache.ts`)
import only `purePackages`, so a package in no list — a devDependency, a hoisted transitive one —
is reported at the import (`unclassifiedPackage`).

List store and provider SDKs in `providerPackages`; each must also be a runtime package. They
are importable only from a capability's `server/**` or `client/**` and from `shared/server` or
`shared/client`, and from generated provider contracts under `generatedRoot`
(`providerOutsideAdapter`). `serverPackages` lists entry points only a server can load; browser
code and every `ui/**` file may not import them, nor a Node builtin. `channelSurfaces` names
the surfaces that own a request. `purePackages`, `runtimePackages`, `providerPackages`,
`serverPackages` and `channelSurfaces` are required: a contract written before a key existed stops every tool rather than leaving its rule
with nothing to match.

With no client identifier the database check scans nothing. It then prints that it is not
configured instead of `ok`, and fails when `package.json` depends on `@supabase/*`.
For Supabase projects, list the identifiers used for Supabase clients in
`databaseClientIdentifiers`, declare literal `.from()` and `.rpc()` resources in
`databaseResources`, and run `check-database-resources.mjs`. `consumers` is read-and-RPC
permission. A resource may also declare `writers`: with it present, an `insert`, `update`, `upsert`
or `delete` chained onto `.from(name)` is allowed only from a listed subject, and the owner is
always a writer. Without `writers`, `consumers` alone governs writes. A writer must already be a
consumer.

The checker catches undeclared and cross-capability string-level coupling that TypeScript import
rules cannot see. It sees a `.from()` or `.rpc()` call only when the receiver contains an
identifier from `databaseClientIdentifiers`, and ignores same-named methods on other receivers. It
tells a read from a write by the method chained onto `.from(name)`: syntax, not semantics, so a
write routed through a helper it cannot follow is not seen. It does not trace renamed clients or
aliases, parse raw SQL, ORM queries, views, migrations or dynamic provider abstractions, and it
does not replace RLS, grant, migration review or integration tests. Standard dependency,
build-output, coverage, test, and generated directories are excluded when `sourceRoot` is the
project root.

## Census Scope

Both configs set every rule to `error`. In a half-migrated repository that makes the target's own
lint red for code nobody has moved yet. `censusScope` returns the configs as two layers:

- every rule demoted to `warn` on the files each config already targets, so ESLint's JSON output
  counts the violations repo-wide;
- the original severities again on the files that match both the config's own `files` and
  `blockingFiles`, so test-file exemptions survive.

Each rule-bearing entry is followed by its restoring copy, in the original order. Every other entry
(global ignores, parser, settings, plugins) stays in place, so later overrides keep their meaning and
only severity changes. Edge cases:

- `blockingFiles` are repository-relative; an empty list keeps the census warn-only;
- for an entry with `basePath`, the restoring copy carries a positive bound on that directory and the
  entry's own `files` and `ignores` prefixed with it, so any blocking glob keeps its meaning;
- a `basePath` that is absolute, leaves the config directory or contains glob characters throws.

```js
import boundaries from './rules/eslint-boundaries.mjs'
import resolved from './rules/eslint-boundaries-resolved.mjs'
import { censusScope } from './rules/census-scope.mjs'

export default [
  // framework and TypeScript configs
  ...censusScope([...boundaries, ...resolved], ['src/modules/orders/**']),
]
```

Once every capability is migrated, spread `boundaries` and `resolved` directly.

## Contract Surfaces

`contracts` is listed in `contractSurfaces`, `publicSurfaces` and `neutralSurfaces` by default, so a
capability may publish `contracts.ts`: its types, the schemas that witness them, and the pure
functions of its `domain/**`. A project that does not want the surface removes it from all three
lists. A neighbour's `domain/**` and `application/**` may import from a foreign contract surface —
the one hole in their otherwise closed direction rules.

Purity is enforced by direction: `neutralDirection` admits only the surface's own `domain/**`,
`shared/kernel` and `purePackages`, and `domainDirection` holds the same line for the domain it
re-exports (rationale: [Public Surfaces](../docs/architecture-contract.md#public-surfaces)).

## Runtime Markers

`server-only` and `client-only` are the part of the floor that the bundler enforces rather than a
reviewer. The resolved tier requires the marker to be present in the surface it guards. Its
position does not matter: under the wrong runtime condition the package resolves to a module that
throws, so any bundle graph containing the surface fails. Putting it first is a readable
convention, not a check:

| Surface | Marker |
| --- | --- |
| every `serverSurfaces` entry (`server`, `rsc`, `stream`, `job`) | `import 'server-only'` |
| `client.ts` | `import 'client-only'` |

`actions.ts` is excluded by design: it is the one surface browser code is meant to import. Test
files are exempt. Install `server-only` and `client-only` (they ship with Next.js) or the resolver
tier will also report them unresolved.

## Type-Only Edges

Type-only edges (rule 14 of the [contract](../docs/architecture-contract.md#dependency-direction);
`import type`, `import { type X }`, `export type … from`, `import('…').X`, `typeof import('…')`)
skip the bundle rules: `browserServer`, `serverClient`, `clientBoundaryMissing`, `foreignChannel`.
The vocabulary rules — `domainDirection`, `applicationDirection`, `neutralDirection`,
`sharedKernelDirection`, `unclassifiedPackage` — admit a type from a capability's public root
surface and judge every other type as they judge a value. The ownership rules report a type
exactly as a value edge: `appInternal`, `crossCapabilityInternal`, `sharedImportsModule`,
`generatedProviderLeak`, `privateServerBackedge`, `providerOutsideAdapter`, `appIsLeaf`,
`toolingImport` and `outsideSourceRoot`. A partly type-only import (`import { type A, b }`) is a value edge. Under
`verbatimModuleSyntax` the compiler keeps `import { type A } from` as an empty import that still
loads the module, so there only a declaration-level `import type` or `export type` is type-only.

## Enforced Invariants

The seven properties of the [Enforcement Floor](../docs/adoption-and-enforcement.md#enforcement-floor),
with the rule codes and tool details that implement them:

1. **Ownership.** `app/**`, other capabilities and the files Next.js finds by name at the source
   root (`proxy`, `middleware`, `instrumentation`, `instrumentation-client`, `mdx-components`,
   `next.config`) use root public surfaces only (`appInternal`), so no file can launder a deep
   import for a route. Private server code points inward, and a private segment cannot shadow a
   same-named root surface. A file under `sourceRoot` outside the module, app, shared and generated
   roots is reported (`unknownRoot`), except those root files, declaration files, and development
   artifacts. With the project root as the source root, the installed `rules/` and the config files
   beside `package.json` are tooling: not reported, still read like a route, and not importable by product code
   (`toolingImport`). Nothing outside
   `app/**` imports from it (`appIsLeaf`), and a source file outside
   `sourceRoot` is not importable (`outsideSourceRoot`); data and declaration files are. A
   development artifact such as a story may import a fixture from outside the source root: no
   production file may import the artifact, so the edge carries nothing into the product. Code a
   framework root file loads runs in production, so it lives under a contract root: what
   `instrumentation.ts` loads belongs in `shared/server`, not in a config file beside
   `package.json`, where nobody lints it. Nothing imports a framework root file itself (`frameworkRootImport`).
2. **Acyclic resolution.** Literal imports resolve, a literal `new URL('./file', import.meta.url)`
   is read as the edge a bundler makes of it (a worker), computed targets and context loaders
   (`require.context`, `import.meta.webpackContext`) fail closed, and both file and
   capability graphs remain acyclic.
3. **Purity.** `domain/**` and `application/**` reject runtime packages, packages not classified
   as pure, and wrong-direction imports, as types and as values; domain admits only its own domain,
   `shared/kernel`, a neighbour's `contracts.ts`, and classified pure packages.
4. **Runtime separation.** Browser-safe code cannot import server surfaces and server code cannot
   import browser surfaces; `actions.ts` is the explicit browser-to-server mutation boundary; the
   runtime-bound surfaces carry their marker. No `ui/**` file imports server code, a Node
   builtin or a `serverPackages` entry; one without the `'use client'` directive imports no
   browser-only code either, the `client-only` marker included (`clientBoundaryMissing`). The directive is read from the prologue on
   both sides of an import: as a target a `ui/**` file is a Client Component only with it, so
   server code may render a view and never names a Client Component. A capability's server code does not
   import a neighbour's channel surface (`foreignChannel`).
5. **Surface contracts.** Module-root files use the admitted runtime vocabulary; named re-exports
   are allowed, `export *` is not. `actions.ts` opens with `'use server'`, re-exports no values, and
   exports nothing syntax proves is not an async function (`actionDirective`, `actionReexport`,
   `actionValueExport`; a wrapper call is left to Next.js's load-time check). `query-cache.ts`
   remains runtime-neutral, and a contract surface imports only pure code.
6. **Shared neutrality.** Shared code uses an admitted runtime-specific root and cannot depend on a
   product capability.
7. **Declared effects.** Every direct dependency is classified, provider packages are imported
   only by adapters, and configured Supabase client calls use resources with declared owners and
   consumers.

Tests and test fixtures may cross these boundaries deliberately. The capability rule ignores test
files; the strict tier disables only cycle checking for them.

## Deliberately Not Enforced

The properties static imports cannot prove are listed in
[What Static Rules Cannot Prove](../docs/adoption-and-enforcement.md#what-static-rules-cannot-prove).
Review them against the human contract and test them at runtime; a path rule that claims to prove one
would create a false guarantee. Tool-specific additions:

- whether a package is pure or runtime-bound, and so whether a value built by a call into it is
  really a schema rather than behaviour with a schema's shape;
- which of a table's writes preserve its invariants: `writers` says who may write, not whether a
  given write is correct;
- resource ownership hidden in raw SQL, ORM expressions, migrations, or provider wrappers;
- imports written in files the rules do not parse, such as an MDX page: what such a file loads
  is seen by no boundary rule.
