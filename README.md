# nextjs-clean-skills

Portable Claude Code and Codex plugin marketplace for applying a capability-first Next.js 16
architecture and React Server/Client Component rules.

## Plugin

| Plugin | Skills | Purpose |
| --- | --- | --- |
| `nextjs-clean-skills` | `designing-architecture`, `creating-react-components`, `migrating-architecture` | Design full-stack Next.js capability modules and React components with explicit architecture and rendering boundaries; migrate an existing repository to them one capability at a time. |

All three skills are model-invoked: Claude Code and Codex can select them automatically when a task matches the skill frontmatter `description`.

## Claude Code Install

Add to `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "nextjs-clean-skills": {
      "source": { "source": "github", "repo": "clicktronix/nextjs-clean-skills" }
    }
  },
  "enabledPlugins": {
    "nextjs-clean-skills@nextjs-clean-skills": true
  }
}
```

Interactive install:

```shell
/plugin marketplace add clicktronix/nextjs-clean-skills
/plugin install nextjs-clean-skills@nextjs-clean-skills
```

After install, run `/reload-plugins`. Invoke directly with:

```shell
/nextjs-clean-skills:designing-architecture
/nextjs-clean-skills:creating-react-components
/nextjs-clean-skills:migrating-architecture
```

## Codex Install

This repository contains a Codex marketplace at `.agents/plugins/marketplace.json` and a Codex plugin manifest at `plugins/nextjs-clean-skills/.codex-plugin/plugin.json`.

Interactive install:

```shell
codex plugin marketplace add clicktronix/nextjs-clean-skills --ref main
codex plugin add nextjs-clean-skills@nextjs-clean-skills
```

Alternatively, open `/plugins`, select the `nextjs-clean-skills` marketplace, and install `nextjs-clean-skills`.

For a consuming repository, prefer a repo marketplace entry instead of copying the skill files:

```json
{
  "name": "project-plugins",
  "plugins": [
    {
      "name": "nextjs-clean-skills",
      "source": {
        "source": "git-subdir",
        "url": "https://github.com/clicktronix/nextjs-clean-skills.git",
        "path": "./plugins/nextjs-clean-skills",
        "ref": "main"
      },
      "policy": {
        "installation": "AVAILABLE",
        "authentication": "ON_INSTALL"
      },
      "category": "Productivity"
    }
  ]
}
```

Put that file at `$REPO_ROOT/.agents/plugins/marketplace.json`. Codex installs plugins into its plugin cache; do not vendor-copy `plugins/nextjs-clean-skills/skills/*` into a consuming repository's `.agents/skills/`.

Installed skills:

```text
$designing-architecture
$creating-react-components
$migrating-architecture
```

## Optional Greenfield Profile

This is a fallback for greenfield or explicitly opted-in repositories. Existing projects keep
their local equivalents unless the task requests a migration.

- **Framework**: Next.js 16 App Router, React 19, TypeScript.
- **Rules**: [`rules/`](./rules/) ships an executable ESLint boundaries config and checkers for the
  capability contract, installed into the project by the plugin's `install-rules` command, plus a note on the depth failures no lint rule can catch.
- **Architecture**: Product capabilities under `src/modules/<capability>`, optional
  domain/application/server/client/UI segments, narrow runtime-specific public surfaces, and
  route-private framework composition under `app/**`.
- **Validation**: The project's existing schema and form libraries; validate at each trust entry.
- **Reads**: Server Components call capability RSC/server surfaces directly. Browser-owned reads use
  `GET` or streams, never Server Actions.
- **Client cache**: TanStack Query when the browser owns realtime, polling, optimistic, infinite, or
  shared async lifecycle; do not migrate an existing cache library implicitly.
- **Cache**: Cache Components with `'use cache'`, `cacheLife`, `cacheTag`, `updateTag`, and `revalidateTag(tag, 'max')`.
- **Actions**: Thin validated Server Actions, using the project's existing action wrapper when it
  has one.
- **Components**: Server Components by default; Client Components call named Hooks directly.

## Human Architecture Docs

The skills are intentionally concise and operational. For team onboarding, rationale, and visual
maps, use the human-facing docs. Start at the [documentation index](docs/README.md): Architecture Contract, Runtime Boundaries,
Frontend Composition, and Adoption And Enforcement.

These docs are not loaded by Claude Code or Codex automatically; they exist to explain the
contract behind the skills without bloating skill context.

## Compatibility

These skills assume the target app uses the current Next.js 16 App Router model:

| Target stack | Support level | Notes |
| --- | --- | --- |
| Next.js 16 + React 19 | Primary | Assumes `cacheComponents: true`, `proxy.ts`, async request APIs, Server Components by default, and RSC-first reads. |
| Next.js 15 | Migration only | Use the architecture guidance selectively; Cache Components and proxy naming may need migration work first. |
| Next.js 14 or older | Not a default target | Treat these skills as conceptual guidance, not copy-ready implementation rules. |
| Non-Next React | Component-only | `creating-react-components` state/styling guidance can apply, but RSC, Server Actions, proxy, and cache rules do not. |

Minimum framework versions for copy-ready guidance:

| Package | Minimum |
| --- | --- |
| Next.js | 16.2 |
| React | 19.2 |

The optional TanStack Query and Supabase references assume TanStack Query 5.90 and Supabase SSR
0.8 or newer. Other schema, form, action, and UI libraries remain product-profile decisions.

If the target repo has stricter local architecture docs, follow the target repo first.

## Repository Checks

Run the local checks:

```bash
npm run validate
```

The publication check scans tracked and non-ignored new text files, staged changes and symbolic
link targets for home paths and known internal links. It recognizes UTF-8 and UTF-16 text, including
UTF-16 without a byte-order mark when the NUL bytes distinguish the byte order. Home path patterns
cover macOS `/Users`, Windows `Users` directories and Linux `/home/<account>/…`.

To check private project names locally, put one literal per line in the file returned by
`git rev-parse --git-path info/ncs-private-names`. Keep this file outside version control. Matching
is case-insensitive. A run without a list reports `private names not checked`.

## Migrating An Existing Repository

The `migrating-architecture` skill runs the adoption procedure in
[`docs/adoption-and-enforcement.md`](docs/adoption-and-enforcement.md) inside your session: it
lists files and writes manifests with `plugins/nextjs-clean-skills/bin/migration.mjs`, runs the
target's own checks as its own child processes, dispatches subagents only for judgement and
per-slice moves when useful, and asks you once after the pilot. The owner can execute the whole
procedure sequentially in Codex. Optional [`inventory` and `verify` adapters](plugins/nextjs-clean-skills/workflows/README.md)
require a client exposing `Workflow`; they are not a prerequisite for migration.

```text
/nextjs-clean-skills:migrating-architecture
```

Enabling the rules writes into the target, so run it on a branch you can throw away. The skill
reports agents by role and records taken; cost is bounded by the number of lenses and slices,
never by the number of files.

## Versioning

`version.json` is the single source of truth for the release version. The plugin name and folder are intentionally fixed as `nextjs-clean-skills`. Releases are cut by release-please: a merged `feat`, `fix` or `docs` commit opens a release PR that bumps `version.json`, `package.json`, both plugin manifests, the marketplace and both contract copies together. `npm run sync-version` repairs any drift by hand.

Semver:
- major for breaking skill names, plugin names, or behavior expectations
- minor for new references or substantial guidance changes
- patch for wording fixes

## License

MIT — see [LICENSE](./LICENSE).
