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

// A surface's block of the consumption section: the indented lines under its header.
function surfaceBlock(output, header) {
  const lines = output.split('\n')
  const start = lines.findIndex((line) => line.startsWith(header + ':'))
  if (start === -1) return null
  const block = []
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith('  ')) break
    block.push(line.trim())
  }
  return block
}

const listedNames = (block, kind) => {
  const line = block.find((entry) => entry.startsWith(kind + ': '))
  return line ? line.slice(kind.length + 2).split(', ') : []
}

// `surfaces` maps a surface file (relative to src) to the names it must report in each class; a
// class not given must be empty, so a name landing in the wrong class fails as well.
function checkSurfaces(label, output, surfaces) {
  for (const [file, expected] of Object.entries(surfaces)) {
    const block = surfaceBlock(output, file)
    if (!block) {
      errors.push(label + ': ' + file + ' is not in the consumption report, received ' + output.trim())
      continue
    }
    const classes = [
      ['consumed outside', expected.outside ?? [], 'consumed outside'],
      ['only by ' + file.split('/')[1], expected.own ?? [], 'consumed only by its capability'],
      ['unconsumed', expected.unconsumed ?? [], 'unconsumed'],
    ]
    for (const [kind, names, said] of classes) {
      const actual = listedNames(block, kind)
      for (const name of names) {
        if (!actual.includes(name)) errors.push(label + ': ' + name + ' was not reported as ' + said + ' in ' + file + ', received ' + block.join(' | '))
      }
      for (const name of actual) {
        if (!names.includes(name)) errors.push(label + ': ' + name + ' was reported as ' + said + ' in ' + file + ', expected not')
      }
    }
  }
}

// Runs the report over the files of one case, then clears what it wrote for the next. `present` and
// `absent` are fragments of the output; a route is flagged when its header line is printed.
function expectReport(label, files, present, absent = [], surfaces = {}) {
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
  checkSurfaces(label, output, surfaces)
  for (const relative of Object.keys(files)) {
    if (!relative.startsWith('src/app/')) remove(relative)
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

    // Surface consumption. Every case writes its own surface files, and the names say how each is read.
    const WORK = 'src/modules/work-items/'
    const SERVER = 'modules/work-items/server.ts'
    const alias = "'@/modules/work-items/server'"
    const relative = "'../../../modules/work-items/server'"
    expectReport(
      'import forms by alias',
      {
        [WORK + 'server.ts']:
          'export const named = 1\nexport type TypeOnly = string\nexport type Inline = number\nexport const renamed = 2\n' +
          'export const GET = () => null\nexport const unused = 3\nexport default function Def() {}\n',
        [ROUTE + 'a/page.tsx']:
          'import Def, { named, type Inline, renamed as other } from ' + alias + '\n' +
          'import type { TypeOnly } from ' + alias + '\n' +
          'export default () => [Def, named, other] as unknown as [Inline, TypeOnly]\n',
        [ROUTE + 'a/route.ts']: 'export { GET } from ' + alias + '\n',
      },
      ['== surface consumption =='],
      [],
      { [SERVER]: { outside: ['GET', 'Inline', 'TypeOnly', 'default', 'named', 'renamed'], unconsumed: ['unused'] } }
    )
    expectReport(
      'import forms by relative path',
      {
        [WORK + 'server.ts']:
          'export const rel = 1\nexport type RelType = string\nexport const GET = 1\nexport const lazyRel = 1\nexport const unusedRel = 1\n',
        [ROUTE + 'b/page.tsx']:
          'import { rel } from ' + relative + '\n' +
          'import type { RelType } from ' + relative + '\n' +
          'export { GET } from ' + relative + '\n' +
          'export const load = () => import(' + relative + ').then((m) => m.lazyRel)\n' +
          'export default () => [rel] as unknown as [RelType]\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['GET', 'RelType', 'lazyRel', 'rel'], unconsumed: ['unusedRel'] } }
    )
    expectReport(
      'dynamic imports read by name',
      {
        [WORK + 'server.ts']:
          'export const dynDestructured = 1\nexport const dynRenamed = 1\nexport const dynThen = 1\nexport const dynThenPattern = 1\n' +
          'export const dynMember = 1\nexport const dynElement = 1\nexport const dynTypeof = 1\nexport const unusedDyn = 1\n',
        [ROUTE + 'c/page.tsx']:
          'export async function load() {\n' +
          '  const { dynDestructured, dynRenamed: renamed } = await import(' + alias + ')\n' +
          '  const viaThen = await import(' + alias + ').then((m) => m.dynThen)\n' +
          '  const viaPattern = await import(' + alias + ').then(({ dynThenPattern }) => dynThenPattern)\n' +
          '  const member = (await import(' + alias + ')).dynMember\n' +
          "  const element = (await import(" + alias + "))['dynElement']\n" +
          '  return [dynDestructured, renamed, viaThen, viaPattern, member, element]\n' +
          '}\n' +
          'export type Shape = typeof import(' + alias + ').dynTypeof\n',
      },
      [],
      [],
      {
        [SERVER]: {
          outside: ['dynDestructured', 'dynElement', 'dynMember', 'dynRenamed', 'dynThen', 'dynThenPattern', 'dynTypeof'],
          unconsumed: ['unusedDyn'],
        },
      }
    )
    expectReport(
      'a namespace read as members consumes only those',
      {
        [WORK + 'server.ts']:
          'export const nsA = 1\nexport const nsB = () => 1\nexport const nsC = 1\nexport type NsType = string\nexport const unusedNs = 1\n',
        [ROUTE + 'd/page.tsx']:
          'import * as ns from ' + alias + '\n' +
          "export const used = [ns.nsA, ns.nsB(), ns['nsC']]\n" +
          'export type T = ns.NsType\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['NsType', 'nsA', 'nsB', 'nsC'], unconsumed: ['unusedNs'] } }
    )
    expectReport(
      'an escaping namespace or an unreadable dynamic import consumes every name',
      {
        [WORK + 'server.ts']: 'export const lazyOne = 1\nexport const lazyTwo = 1\n',
        'src/modules/billing/server.ts': 'export const awaitedOne = 1\nexport const awaitedTwo = 1\n',
        'src/modules/ledger/server.ts': 'export const spreadOne = 1\nexport const spreadTwo = 1\n',
        [ROUTE + 'e/page.tsx']:
          'export const load = () => import(' + alias + ')\n' +
          "export async function use() {\n  const mod = await import('@/modules/billing/server')\n  console.log(mod)\n}\n" +
          "import * as ledger from '@/modules/ledger/server'\nexport const all = { ...ledger }\n",
      },
      [],
      [],
      {
        [SERVER]: { outside: ['lazyOne', 'lazyTwo'] },
        'modules/billing/server.ts': { outside: ['awaitedOne', 'awaitedTwo'] },
        'modules/ledger/server.ts': { outside: ['spreadOne', 'spreadTwo'] },
      }
    )
    expectReport(
      'another capability and a source-root file consume outside',
      {
        [WORK + 'server.ts']: 'export const fromBilling = 1\nexport const fromProxy = 1\nexport const unusedF = 1\n',
        'src/modules/billing/server.ts': "import { fromBilling } from '../work-items/server'\nexport const billingThing = 1\n",
        'src/proxy.ts':
          "import { fromProxy } from '@/modules/work-items/server'\nimport { billingThing } from '@/modules/billing/server'\nexport default () => [fromProxy, billingThing]\n",
        [ROUTE + 'f/page.tsx']: 'export default () => null\n',
      },
      [],
      [],
      {
        [SERVER]: { outside: ['fromBilling', 'fromProxy'], unconsumed: ['unusedF'] },
        'modules/billing/server.ts': { outside: ['billingThing'] },
      }
    )
    expectReport(
      'a name imported only by a test',
      {
        [WORK + 'server.ts']: 'export const testOnly = 1\nexport const real = 1\n',
        [ROUTE + 'g/page.tsx']: 'import { real } from ' + alias + '\nexport default () => real\n',
        [ROUTE + 'g/page.test.tsx']: 'import { testOnly } from ' + alias + '\nexport const t = testOnly\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['real'], unconsumed: ['testOnly'] } }
    )
    expectReport(
      'story, mock, test-directory and out-of-source importers are not consumers',
      {
        [WORK + 'server.ts']:
          'export const storyOnly = 1\nexport const mockOnly = 1\nexport const dirOnly = 1\nexport const outsideRoot = 1\nexport const ownTested = 1\nexport const ownOnly = 1\n',
        [ROUTE + 'h/card.stories.tsx']: 'import { storyOnly } from ' + alias + '\nexport const s = storyOnly\n',
        [ROUTE + 'h/card.mock.ts']: 'import { mockOnly } from ' + alias + '\nexport const m = mockOnly\n',
        [ROUTE + 'h/__tests__/x.ts']: 'import { dirOnly } from ' + alias + '\nexport const d = dirOnly\n',
        'e2e/spec.ts': "import { outsideRoot } from '../src/modules/work-items/server'\nexport const o = outsideRoot\n",
        [WORK + 'server.test.ts']: "import { ownTested } from './server'\nexport const t = ownTested\n",
        [WORK + 'client.ts']: "import { ownOnly } from './server'\nexport const c = ownOnly\n",
        [WORK + 'helpers.ts']: 'export const helper = 1\n',
        [WORK + 'lib/server.ts']: 'export const nested = 1\n',
      },
      [],
      ['modules/work-items/helpers.ts', 'modules/work-items/lib/server.ts'],
      {
        [SERVER]: { own: ['ownOnly'], unconsumed: ['dirOnly', 'mockOnly', 'outsideRoot', 'ownTested', 'storyOnly'] },
        'modules/work-items/client.ts': { unconsumed: ['c'] },
      }
    )
    expectReport(
      'actions.ts and query-cache.ts names used only inside the capability are not flagged',
      {
        [WORK + 'actions.ts']: 'export async function save() {}\nexport const neverUsed = 1\n',
        [WORK + 'query-cache.ts']: 'export const keys = 1\n',
        [WORK + 'ui.ts']:
          "import { save } from './actions'\nimport { keys } from './query-cache'\nexport const Ui = [save, keys]\n",
        [ROUTE + 'i/page.tsx']: "import { Ui } from '@/modules/work-items/ui'\nexport default () => Ui\n",
      },
      [],
      [],
      {
        'modules/work-items/actions.ts': { unconsumed: ['neverUsed'] },
        'modules/work-items/query-cache.ts': {},
        'modules/work-items/ui.ts': { outside: ['Ui'] },
      }
    )
    expectReport(
      'an unresolvable import is unmeasured and leaves its target unflagged',
      {
        [WORK + 'server.ts']: 'export const maybe = 1\n',
        'src/modules/billing/server.ts': 'export const billingUnused = 1\n',
        [ROUTE + 'j/page.tsx']:
          "import { maybe } from '@/modules/work-items/missing'\nimport { zzz } from './nope'\nexport default () => [maybe, zzz]\n",
      },
      ['unmeasured: 2 imports', "app/(shell)/j/page.tsx: @/modules/work-items/missing", "app/(shell)/j/page.tsx: ./nope", 'not measured'],
      [],
      { [SERVER]: {}, 'modules/billing/server.ts': { unconsumed: ['billingUnused'] } }
    )
    expectReport(
      'export * expands a resolvable target and counts a package target as unmeasured',
      {
        [WORK + 'server.ts']: "export * from './names'\nexport * from 'typescript'\nexport const direct = 1\n",
        [WORK + 'names.ts']: 'export const starred = 1\nexport default 1\n',
        [ROUTE + 'k/page.tsx']: 'import { starred } from ' + alias + '\nexport default () => starred\n',
      },
      ['unmeasured: 1 imports', 'modules/work-items/server.ts: typescript'],
      [],
      { [SERVER]: { outside: ['starred'], unconsumed: ['direct'] } }
    )
    expectReport(
      'export forms name the surface',
      {
        [WORK + 'server.ts']:
          'const a = 1\nconst b = 2\nconst obj = { p: 1, q: 2 }\nexport { a as renamedLocal, b }\n' +
          "export { x as fromElsewhere } from './helpers'\nexport function fn() {}\nexport class K {}\nexport enum E { A }\n" +
          'export interface I {}\nexport const { p, q: r } = obj\nexport default function () {}\n',
        [WORK + 'helpers.ts']: 'export const x = 1\n',
        [ROUTE + 'l/page.tsx']: 'export default () => null\n',
      },
      [],
      [],
      { [SERVER]: { unconsumed: ['E', 'I', 'K', 'b', 'default', 'fn', 'fromElsewhere', 'p', 'r', 'renamedLocal'] } }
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
