#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

import { fail, root } from './_lib.mjs'

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'module-depth-')))
const errors = []
let cases = 0
let errorRuns = 0

const ruleFile = path.join(sandbox, 'rules', 'check-module-depth.mjs')

function run(cwd = path.join(sandbox, 'src', 'modules', 'work-items')) {
  return spawnSync(process.execPath, [ruleFile], { cwd, encoding: 'utf8' })
}

const outputOf = (result) => `${result.stdout}${result.stderr}`

function write(relative, content) {
  const absolute = path.join(sandbox, relative)
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  fs.writeFileSync(absolute, content)
}
const remove = (relative) => fs.rmSync(path.join(sandbox, relative), { recursive: true, force: true })

// Runs the report over the files of one case, then clears the app tree for the next. `present` and
// `absent` are fragments of the output; a route is flagged when its header line is printed.
function expectReport(label, files, present, absent = []) {
  cases += 1
  for (const [relative, content] of Object.entries(files)) write(relative, content)
  const result = run()
  const output = outputOf(result)
  if (result.status !== 0) errors.push(label + ': expected exit 0, received ' + result.status + ' ' + output.trim())
  for (const text of present) {
    if (!output.includes(text)) errors.push(label + ': expected "' + text + '" in the report, received ' + output.trim())
  }
  for (const text of absent) {
    if (output.includes(text)) errors.push(label + ': "' + text + '" must not be reported, received ' + output.trim())
  }
  remove('src/app')
}

const ROUTE = 'src/app/(shell)/'
const presentation = 'export function Card() {\n  return <div />\n}\n'

try {
  if (!fs.existsSync(path.join(root, 'rules', 'check-module-depth.mjs'))) {
    errors.push('rules/check-module-depth.mjs does not exist')
  } else {
    fs.mkdirSync(path.join(sandbox, 'rules'), { recursive: true })
    fs.mkdirSync(path.join(sandbox, 'src', 'modules', 'work-items'), { recursive: true })
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(sandbox, 'node_modules'), 'dir')
    for (const script of ['contract-paths.mjs', 'contract-keys.mjs', 'check-module-depth.mjs']) {
      fs.copyFileSync(path.join(root, 'rules', script), path.join(sandbox, 'rules', script))
    }
    fs.writeFileSync(
      path.join(sandbox, 'rules', 'architecture-contract.json'),
      JSON.stringify(
        {
          ...JSON.parse(fs.readFileSync(path.join(root, 'rules', 'architecture-contract.json'), 'utf8')),
          sourceRoot: 'src',
          moduleRoot: 'src/modules',
          appRoot: 'src/app',
          sharedRoot: 'src/shared',
          importAliases: { '@/': 'src/' },
          purePackages: [],
          runtimePackages: [],
          providerPackages: [],
          serverPackages: [],
          channelSurfaces: [],
        },
        null,
        2
      ) + '\n'
    )
    fs.writeFileSync(path.join(sandbox, 'package.json'), '{"private":true,"type":"module"}\n')
    fs.writeFileSync(
      path.join(sandbox, 'tsconfig.json'),
      '{"compilerOptions":{"jsx":"preserve","baseUrl":".","paths":{"@/*":["src/*"]}}}\n'
    )
    write('src/modules/work-items/index.ts', 'export const workItems = []\n')

    // A presentation-only route, with a test beside it that holds every marker: not flagged.
    expectReport(
      'presentation-only route',
      {
        [ROUTE + 'board/page.tsx']: "import { Card } from './_components/card'\nexport default () => <Card />\n",
        [ROUTE + 'board/_components/card.tsx']: presentation,
        [ROUTE + 'board/_components/card.test.tsx']:
          "import { createContext } from 'react'\nexport const C = createContext(null)\nfetch('/x')\n",
        [ROUTE + 'board/_components/__tests__/query.tsx']: 'useQuery({})\n',
      },
      ['no route-private behaviour'],
      ['(shell)/board']
    )

    // The primary marker: a sibling route imports private code, by alias and by relative path.
    const work = ROUTE + 'work/_components/work-card.tsx'
    expectReport(
      'cross-route import by alias',
      {
        [work]: presentation,
        [ROUTE + 'work/page.tsx']: "import { Card } from './_components/work-card'\nexport default () => <Card />\n",
        [ROUTE + 'other/page.tsx']:
          "import { Card } from '@/app/(shell)/work/_components/work-card'\nexport default () => <Card />\n",
      },
      ['app/(shell)/work', 'cross-route', '_components/work-card.tsx', 'app/(shell)/other/page.tsx'],
      ['app/(shell)/other:']
    )
    expectReport(
      'cross-route import by relative path',
      {
        [work]: presentation,
        [ROUTE + 'other/_components/panel.tsx']:
          "import { Card } from '../../work/_components/work-card'\nexport const Panel = Card\n",
      },
      ['app/(shell)/work', 'cross-route', 'app/(shell)/other/_components/panel.tsx']
    )
    expectReport(
      'cross-route import through a type-only import',
      {
        [work]: 'export type Props = { id: string }\n',
        [ROUTE + 'other/page.tsx']: "import type { Props } from '@/app/(shell)/work/_components/work-card'\nexport type P = Props\n",
      },
      ['app/(shell)/work', 'cross-route']
    )

    // The same route, its descendants and its ancestors reach private code without a marker.
    expectReport(
      'same route, descendant and ancestor imports',
      {
        [work]: presentation,
        [ROUTE + 'work/page.tsx']: "import { Card } from './_components/work-card'\nexport default () => <Card />\n",
        [ROUTE + 'work/[id]/page.tsx']: "import { Card } from '../_components/work-card'\nexport default () => <Card />\n",
        [ROUTE + 'work/[id]/_components/detail.tsx']:
          "import { Card } from '@/app/(shell)/work/_components/work-card'\nexport const Detail = Card\n",
        [ROUTE + 'layout.tsx']: "import { Card } from './work/_components/work-card'\nexport default () => <Card />\n",
      },
      ['no route-private behaviour'],
      ['cross-route']
    )

    // An import that is not private code is not a marker: a convention file of another route,
    // and a capability surface.
    expectReport(
      'imports of convention files and capabilities',
      {
        [ROUTE + 'work/page.tsx']: 'export default () => null\n',
        [ROUTE + 'work/loading.tsx']: 'export default () => null\n',
        [ROUTE + 'other/page.tsx']:
          "import Loading from '../work/loading'\nimport { workItems } from '@/modules/work-items'\nexport default () => <Loading />\n",
      },
      ['no route-private behaviour']
    )

    // Behaviour markers in a _components, an _internal and a non-convention file beside page.tsx.
    expectReport(
      'provider in _components',
      { [ROUTE + 'work/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n" },
      ['app/(shell)/work', 'provider', '_components/ctx.tsx'],
      ['cross-route']
    )
    expectReport(
      'namespaced provider',
      { [ROUTE + 'work/_components/ctx.tsx']: "import * as React from 'react'\nexport const Ctx = React.createContext(null)\n" },
      ['provider']
    )
    for (const hook of ['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useMutation']) {
      expectReport(
        hook + ' in _internal',
        { [ROUTE + 'work/_internal/data.ts']: "import { " + hook + " } from '@tanstack/react-query'\nexport const useData = () => " + hook + "({})\n" },
        ['app/(shell)/work', 'query-hook', '_internal/data.ts']
      )
    }
    expectReport(
      'fetch in a non-convention file beside page.tsx',
      {
        [ROUTE + 'inbox/page.tsx']: "import { load } from './load-items'\nexport default async () => load()\n",
        [ROUTE + 'inbox/load-items.ts']: "export const load = () => fetch('/api/items')\n",
      },
      ['app/(shell)/inbox', 'fetch', 'load-items.ts'],
      ['inbox/page.tsx']
    )
    expectReport(
      'global fetch',
      { [ROUTE + 'inbox/_internal/load.ts']: "export const load = () => globalThis.fetch('/api/items')\n" },
      ['fetch', '_internal/load.ts']
    )
    expectReport(
      "'use server' in a prologue",
      { [ROUTE + 'work/_actions/save.ts']: "'use server'\nexport async function save() {}\n" },
      ['app/(shell)/work', 'use-server', '_actions/save.ts']
    )
    expectReport(
      "'use server' in a function body",
      { [ROUTE + 'work/_actions/save.ts']: "export async function save() {\n  'use server'\n}\n" },
      ['use-server']
    )
    expectReport(
      "'use server' in an arrow body",
      { [ROUTE + 'work/helpers.ts']: "export const save = async () => {\n  'use server'\n}\n" },
      ['use-server', 'helpers.ts']
    )
    expectReport(
      "a string that is not a prologue",
      { [ROUTE + 'work/_components/text.ts']: "export const note = () => {\n  const x = 1\n  'use server'\n  return x\n}\n" },
      ['no route-private behaviour']
    )
    expectReport(
      'convention files are not private code',
      {
        [ROUTE + 'work/page.tsx']: "import { useQuery } from '@tanstack/react-query'\nexport default () => { useQuery({}); fetch('/x') }\n",
        [ROUTE + 'work/route.ts']: "export const GET = () => fetch('/x')\n",
        [ROUTE + 'work/layout.tsx']: "'use server'\nexport default () => null\n",
      },
      ['no route-private behaviour']
    )
    expectReport(
      'a route group and a dynamic segment are part of the path',
      { [ROUTE + 'work/[id]/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n" },
      ['app/(shell)/work/[id]', 'provider'],
      ['app/(shell)/work:']
    )

    // Lines and files are printed as context.
    expectReport(
      'lines and files',
      {
        [ROUTE + 'work/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n",
        [ROUTE + 'work/_components/card.tsx']: 'export const a = 1\nexport const b = 2\nexport const c = 3\n',
        [ROUTE + 'work/_components/card.test.tsx']: 'export const a = 1\n'.repeat(40),
      },
      ['app/(shell)/work: 2 private files, 5 lines']
    )

    // A walk over nothing is not a pass.
    const noApp = run()
    errorRuns += 1
    if (noApp.status === 0 || !outputOf(noApp).includes('appRoot')) {
      errors.push('missing appRoot: expected a failure naming the root, received ' + outputOf(noApp).trim())
    }
    write('src/app/page.tsx', 'export default () => null\n')
    fs.renameSync(path.join(sandbox, 'src/modules'), path.join(sandbox, 'src/modules-moved'))
    const missing = run(sandbox)
    errorRuns += 1
    if (missing.status === 0 || !outputOf(missing).includes('moduleRoot') || !outputOf(missing).includes('does not exist')) {
      errors.push('missing moduleRoot: expected a failure naming the root, received ' + outputOf(missing).trim())
    }
    fs.renameSync(path.join(sandbox, 'src/modules-moved'), path.join(sandbox, 'src/modules'))
    remove('rules/architecture-contract.json')
    const missingContract = run()
    errorRuns += 1
    if (missingContract.status === 0 || !outputOf(missingContract).includes('architecture-contract.json')) {
      errors.push('missing contract: expected configuration failure, received ' + outputOf(missingContract).trim())
    }
  }
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true })
}

fail(errors)
console.log('module depth tool ok (' + cases + ' report cases, ' + errorRuns + ' configuration failures)')
