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

let project = sandbox
let appDirectory = 'src/app'
const extraRoots = []

const homeOf = () => (project === sandbox ? path.join(sandbox, 'src', 'modules', 'work-items') : project)

function run(cwd = homeOf(), args = []) {
  return spawnSync(process.execPath, [path.join(project, 'rules', 'check-module-depth.mjs'), ...args], { cwd, encoding: 'utf8' })
}

const outputOf = (result) => `${result.stdout}${result.stderr}`

function write(relative, content) {
  const absolute = path.join(project, relative)
  fs.mkdirSync(path.dirname(absolute), { recursive: true })
  fs.writeFileSync(absolute, content)
}
const remove = (relative) => fs.rmSync(path.join(project, relative), { recursive: true, force: true })

function removeFile(relative) {
  remove(relative)
  for (let directory = path.dirname(path.join(project, relative)); directory !== project; directory = path.dirname(directory)) {
    if (fs.readdirSync(directory).length > 0) break
    fs.rmdirSync(directory)
  }
}

function setupProject(directory, overrides, linkModules) {
  fs.mkdirSync(path.join(directory, 'rules'), { recursive: true })
  for (const script of ['contract-paths.mjs', 'contract-keys.mjs', 'check-module-depth.mjs']) {
    fs.copyFileSync(path.join(root, 'rules', script), path.join(directory, 'rules', script))
  }
  fs.writeFileSync(
    path.join(directory, 'rules', 'architecture-contract.json'),
    JSON.stringify(
      {
        ...JSON.parse(fs.readFileSync(path.join(root, 'rules', 'architecture-contract.json'), 'utf8')),
        purePackages: [],
        runtimePackages: [],
        providerPackages: [],
        serverPackages: [],
        channelSurfaces: [],
        ...overrides.contract,
      },
      null,
      2
    ) + '\n'
  )
  fs.writeFileSync(path.join(directory, 'package.json'), '{"private":true,"type":"module"}\n')
  fs.writeFileSync(
    path.join(directory, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { jsx: 'preserve', baseUrl: '.', paths: { '@/*': [overrides.alias], ...overrides.extraPaths } } }) + '\n'
  )
  linkModules(directory)
}

// The summary line must be the sum of the names the report printed.
function checkSummary(label, output) {
  const lines = output.split('\n').map((line) => line.trim())
  const summary = lines.find((line) => /^\d+ consumed outside, /.test(line))
  if (!summary) {
    if (!output.includes('no capability surfaces')) errors.push(label + ': the consumption summary is missing, received ' + output.trim())
    return
  }
  const form = /^(\d+) consumed outside, (\d+) only by their capability, (\d+) routed inward, (\d+) unconsumed \(measured surfaces\)$/
  const parsed = form.exec(summary)
  if (!parsed) {
    errors.push(label + ': the summary has an unexpected form: ' + summary)
    return
  }
  const printed = [0, 0, 0, 0]
  const prefixes = [/^consumed outside: /, /^only by [^:]+: /, /^routed inward: /, /^unconsumed: /]
  for (const line of lines) {
    prefixes.forEach((prefix, index) => {
      if (prefix.test(line)) printed[index] += line.replace(prefix, '').split(', ').length
    })
  }
  ;['consumed outside', 'only by their capability', 'routed inward', 'unconsumed'].forEach((kind, index) => {
    if (Number(parsed[index + 1]) !== printed[index]) {
      errors.push(label + ': the summary counts ' + parsed[index + 1] + ' ' + kind + ' but ' + printed[index] + ' names are printed')
    }
  })
}

const positionOf = (output, text) => output.indexOf(text)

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
      ['routed inward', expected.routed ?? [], 'routed inward'],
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
function expectReport(label, files, present, absent = [], surfaces = {}, options = {}) {
  cases += 1
  for (const [relative, content] of Object.entries(files)) write(relative, content)
  const result = options.run ? options.run() : run()
  const output = outputOf(result)
  if (result.status !== 0) errors.push(label + ': expected exit 0, received ' + result.status + ' ' + output.trim())
  for (const text of present) {
    if (!output.includes(text)) errors.push(label + ': expected "' + text + '" in the report, received ' + output.trim())
  }
  for (const text of absent) {
    if (output.includes(text)) errors.push(label + ': "' + text + '" must not be reported, received ' + output.trim())
  }
  checkSurfaces(label, output, surfaces)
  checkSummary(label, output)
  for (const message of options.extra?.(output) ?? []) errors.push(label + ': ' + message)
  for (const relative of Object.keys(files)) {
    if (!relative.startsWith(appDirectory + '/')) removeFile(relative)
  }
  remove(appDirectory)
}

const ROUTE = 'src/app/(shell)/'
const presentation = 'export function Card() {\n  return <div />\n}\n'

try {
  if (!fs.existsSync(path.join(root, 'rules', 'check-module-depth.mjs'))) {
    errors.push('rules/check-module-depth.mjs does not exist')
  } else {
    const header = fs.readFileSync(path.join(root, 'rules', 'check-module-depth.mjs'), 'utf8').split('\n').slice(0, 8).join(' ')
    const referenced = /See (\S+\.md)/.exec(header.replace(/\s*\/\/\s*/g, ' '))?.[1]
    if (!referenced || !fs.existsSync(path.join(root, 'plugins', 'nextjs-clean-skills', 'skills', referenced))) {
      errors.push('the header of rules/check-module-depth.mjs must name an existing reference, received ' + referenced)
    }
    fs.mkdirSync(path.join(sandbox, 'src', 'modules', 'work-items'), { recursive: true })
    setupProject(
      sandbox,
      {
        alias: 'src/*',
        extraPaths: {
          '~feature/*': ['src/modules/mapped/*'],
          '~short/*': ['src/modules/shorter/*'],
          '~exact/server': ['src/modules/exact/server.ts'],
          '~exact2/server': ['src/modules/exact2/server.ts'],
          '~missing/exact': ['src/modules/exact-miss/missing.ts'],
          '~missing/*': ['src/modules/prefix-miss/*'],
          '~find/*/catalog': ['src/modules/*/missing.ts'],
          '~api/*-server': ['src/modules/*/server.ts'],
          '~api/*-client': ['src/modules/*/client.ts'],
        },
        contract: {
          sourceRoot: 'src',
          moduleRoot: 'src/modules',
          appRoot: 'src/app',
          sharedRoot: 'src/shared',
          importAliases: { '@/': 'src/', '@contract/': 'src/' },
        },
      },
      (directory) => fs.symlinkSync(path.join(root, 'node_modules'), path.join(directory, 'node_modules'), 'dir')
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
      ['no route-private behaviour markers', 'app/(shell)/work', 'cross-route', '_components/work-card.tsx', 'app/(shell)/other/page.tsx'],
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
      'an aliased provider or query hook is still a marker, and a marker name bound to something else is not',
      {
        [ROUTE + 'work/_components/aliased.tsx']:
          "import { createContext as make } from 'react'\nimport { useQuery as useData } from '@tanstack/react-query'\n" +
          'export const Ctx = make(null)\nexport const useItems = () => useData({})\n',
        [ROUTE + 'plain/_components/renamed.tsx']:
          "import { helper as useQuery, other as createContext } from './helpers'\nexport const a = () => [useQuery(), createContext()]\n",
      },
      ['app/(shell)/work', 'provider: app/(shell)/work/_components/aliased.tsx', 'query-hook: app/(shell)/work/_components/aliased.tsx'],
      ['app/(shell)/plain:']
    )
    expectReport(
      'a parameter or a local function of a marker name shadows the import and is not a marker; the import is one where nothing shadows it',
      {
        [ROUTE + 'shadow-a/_components/typed.tsx']:
          "import { createContext as make } from 'react'\nexport type Maker = typeof make\nexport const run = (make: () => void) => make()\n",
        [ROUTE + 'shadow-b/_components/hook.tsx']:
          "import { useQuery } from '@tanstack/react-query'\nexport type Q = typeof useQuery\nexport const f = (useQuery: () => void) => useQuery()\n",
        [ROUTE + 'shadow-c/_components/local.tsx']:
          "import { createContext } from 'react'\nexport type C = typeof createContext\nexport function g() {\n  function createContext() {}\n  return createContext()\n}\n",
        [ROUTE + 'shadow-d/_components/destructured.tsx']: 'export const h = ({ fetch }: { fetch: () => void }) => fetch()\n',
        [ROUTE + 'shadow-e/_components/mixed.tsx']:
          "import { createContext as make } from 'react'\nexport const real = make(null)\nexport const other = (make: () => void) => make()\n",
      },
      ['app/(shell)/shadow-e', 'provider: app/(shell)/shadow-e/_components/mixed.tsx'],
      ['app/(shell)/shadow-a', 'app/(shell)/shadow-b', 'app/(shell)/shadow-c', 'app/(shell)/shadow-d']
    )
    expectReport(
      'a local variable of a marker name shadows the import whatever its kind, and a binding obtained through a module is a marker',
      {
        [ROUTE + 'var-a/_components/caption.tsx']:
          "const createContext = () => 'caption'\nexport const Card = () => <div>{createContext()}</div>\n",
        [ROUTE + 'var-b/_components/nested.tsx']:
          "import { createContext } from 'react'\nexport type C = typeof createContext\nexport function g() {\n  const createContext = () => 'caption'\n  return createContext()\n}\n",
        [ROUTE + 'var-c/_components/props.tsx']:
          "export const Card = (props: { fetch: () => void }) => {\n  const { fetch } = props\n  return fetch()\n}\n",
        [ROUTE + 'var-d/_components/loops.tsx']:
          "export function run(hooks: Array<() => void>) {\n  for (const useQuery of hooks) useQuery()\n  try {\n    hooks[0]()\n  } catch (fetch) {\n    ;(fetch as () => void)()\n  }\n}\n",
        [ROUTE + 'var-e/_components/named.tsx']:
          "export const walk = function useMutation(depth: number): number {\n  return depth > 0 ? useMutation(depth - 1) : 0\n}\n",
        [ROUTE + 'var-f/_components/aliased.tsx']:
          "import { createContext as make } from 'react'\nexport type M = typeof make\nexport function h() {\n  let make = () => 1\n  return make()\n}\n",
        [ROUTE + 'req-a/_components/required.tsx']:
          "const { createContext } = require('react')\nexport const Ctx = createContext(null)\n",
        [ROUTE + 'req-b/_components/member.tsx']:
          "const react = require('react')\nconst { useQuery } = react\nconst { useMutation } = require('@tanstack/react-query')\nexport const q = () => [useQuery({}), useMutation({})]\n",
        [ROUTE + 'req-c/_components/awaited.tsx']:
          "export const load = async () => {\n  const { createContext } = await import('react')\n  return createContext(null)\n}\n",
      },
      [
        'provider: app/(shell)/req-a/_components/required.tsx',
        'query-hook: app/(shell)/req-b/_components/member.tsx',
        'provider: app/(shell)/req-c/_components/awaited.tsx',
      ],
      ['app/(shell)/var-a', 'app/(shell)/var-b', 'app/(shell)/var-c', 'app/(shell)/var-d', 'app/(shell)/var-e', 'app/(shell)/var-f']
    )
    expectReport(
      'a destructured binding is matched by the member it reads, not by its local spelling',
      {
        [ROUTE + 'ren-a/_components/renamed.tsx']: "const { createContext: make } = require('react')\nexport const Ctx = make(null)\n",
        [ROUTE + 'ren-b/_components/format.tsx']:
          "const { format: createContext } = require('./format.cjs')\nexport const out = (value: number) => createContext(value)\n",
        [ROUTE + 'ren-c/_components/awaited.tsx']:
          "export const load = async () => {\n  const { createContext: make } = await import('react')\n  return make(null)\n}\n",
        [ROUTE + 'ren-d/_components/nested.tsx']:
          "const { hooks: { useQuery: query } } = require('lib')\nexport const q = () => query({})\n",
        [ROUTE + 'ren-e/_components/defaulted.tsx']:
          "const { createContext: make = () => 0 } = require('react')\nexport const Ctx = make(null)\n",
        [ROUTE + 'ren-f/_components/namespace.tsx']:
          "import * as React from 'react'\nconst { createContext: make } = React\nexport const Ctx = make(null)\n",
        [ROUTE + 'ren-g/_components/member.tsx']: "const make = require('react').createContext\nexport const Ctx = make(null)\n",
        [ROUTE + 'ren-h/_components/tuple.tsx']:
          "const [createContext] = require('./tuple.cjs')\nexport const out = () => createContext(1)\n",
        [ROUTE + 'ren-i/_components/computed.tsx']:
          "const key = 'format'\nconst { [key]: createContext } = require('./format.cjs')\nexport const out = () => createContext(1)\n",
        [ROUTE + 'ren-j/_components/member-other.tsx']:
          "const createContext = require('./format.cjs').format\nexport const out = () => createContext(1)\n",
      },
      [
        'provider: app/(shell)/ren-a/_components/renamed.tsx',
        'provider: app/(shell)/ren-c/_components/awaited.tsx',
        'query-hook: app/(shell)/ren-d/_components/nested.tsx',
        'provider: app/(shell)/ren-e/_components/defaulted.tsx',
        'provider: app/(shell)/ren-f/_components/namespace.tsx',
        'provider: app/(shell)/ren-g/_components/member.tsx',
      ],
      ['app/(shell)/ren-b:', 'app/(shell)/ren-h:', 'app/(shell)/ren-i:', 'app/(shell)/ren-j:']
    )
    expectReport(
      'a binding of the global fetch stays a fetch call, a local one of the same spelling does not',
      {
        [ROUTE + 'glob-a/_components/destructured.tsx']: "const { fetch } = globalThis\nexport const load = () => fetch('/records')\n",
        [ROUTE + 'glob-b/_components/member.tsx']: "const fetch = globalThis.fetch\nexport const load = () => fetch('/records')\n",
        [ROUTE + 'glob-c/_components/renamed.tsx']: "const { fetch: get } = window\nexport const load = () => get('/records')\n",
        [ROUTE + 'glob-d/_components/aliased.tsx']:
          "const root = self\nexport const load = () => root.fetch('/records')\nexport const get = root.fetch\n",
        [ROUTE + 'glob-e/_components/local.tsx']:
          "export const load = (window: { fetch: (url: string) => void }) => window.fetch('/records')\n",
        [ROUTE + 'glob-f/_components/props.tsx']:
          "export const load = (props: { fetch: (url: string) => void }) => {\n  const { fetch } = props\n  const get = props.fetch\n  return [fetch('/a'), get('/b')]\n}\n",
        [ROUTE + 'glob-g/_components/client.tsx']:
          "const client = { fetch: (url: string) => url }\nexport const load = () => client.fetch('/records')\n",
      },
      [
        'fetch: app/(shell)/glob-a/_components/destructured.tsx',
        'fetch: app/(shell)/glob-b/_components/member.tsx',
        'fetch: app/(shell)/glob-c/_components/renamed.tsx',
        'fetch: app/(shell)/glob-d/_components/aliased.tsx',
      ],
      ['app/(shell)/glob-e:', 'app/(shell)/glob-f:', 'app/(shell)/glob-g:']
    )
    expectReport(
      'literal keys on globals and modules count, local methods and shadowed loaders do not',
      {
        [ROUTE + 'remote/_internal/data.ts']: "export const load = () => globalThis['fetch']('/x')\n",
        [ROUTE + 'context/_internal/context.ts']: "import * as React from 'react'\nexport const ctx = React[`createContext`](null)\n",
        [ROUTE + 'local/_internal/ui.ts']:
          "const ui = { useQuery: () => 'Sidebar', createContext: () => 1 }\n" +
          "export const view = () => [ui.useQuery(), ui['createContext']()]\n" +
          "export const draw = (require) => require('lib').createContext()\n",
      },
      ['fetch: app/(shell)/remote/_internal/data.ts', 'provider: app/(shell)/context/_internal/context.ts'],
      ['app/(shell)/local:', 'query-hook']
    )
    expectReport(
      'direct aliases preserve the callee binding through chains and stop on cycles',
      {
        [ROUTE + 'provider/_internal/ctx.ts']:
          "import { createContext } from 'react'\nconst make = createContext\nconst alias = make\nexport const ctx = alias(null)\n",
        [ROUTE + 'remote/_internal/data.ts']: "const request = fetch\nexport const load = () => request('/x')\n",
        [ROUTE + 'local/_internal/view.ts']:
          "import { format } from './format'\nconst createContext = format\nconst a = b, b = a\nexport const view = () => [createContext(), a()]\n",
      },
      ['provider: app/(shell)/provider/_internal/ctx.ts', 'fetch: app/(shell)/remote/_internal/data.ts'],
      ['app/(shell)/local:']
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
      'convention files are not private code, their markers are reported on their own line',
      {
        [ROUTE + 'work/page.tsx']: "import { useQuery } from '@tanstack/react-query'\nexport default () => { useQuery({}); fetch('/x') }\n",
        [ROUTE + 'work/route.ts']: "export const GET = () => fetch('/x')\n",
        [ROUTE + 'work/layout.tsx']: "'use server'\nexport default () => null\n",
        [ROUTE + 'work/[id]/page.tsx']: "export default () => { async function save() {\n  'use server'\n}\n  return save }\n",
        [ROUTE + 'work/[id]/template.tsx']: "import { createContext } from 'react'\nexport const C = createContext(null)\nexport default () => null\n",
      },
      [
        'no route-private behaviour',
        'app/(shell)/work: 0 private files, 0 lines',
        '  in convention files: layout.tsx (use-server), page.tsx (fetch, query-hook), route.ts (fetch)',
        'app/(shell)/work/[id]: 0 private files, 0 lines',
        '  in convention files: page.tsx (use-server), template.tsx (provider)',
        '2 routes carry markers in convention files',
      ],
      ['cross-route', 'hoisted']
    )
    expectReport(
      'a route with private behaviour and convention markers prints both',
      {
        [ROUTE + 'work/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n",
        [ROUTE + 'work/page.tsx']: "export default () => fetch('/x')\n",
      },
      ['app/(shell)/work: 1 private file, 2 lines', '  provider: app/(shell)/work/_components/ctx.tsx', '  in convention files: page.tsx (fetch)', 'routes with behaviour markers in private code: 1 of 1']
    )
    expectReport(
      'framework files by name are not private code',
      {
        [ROUTE + 'work/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n",
        [ROUTE + 'work/middleware.ts']: 'export const middleware = 1\n',
        [ROUTE + 'work/icon1.tsx']: 'export default () => null\n',
        [ROUTE + 'work/apple-icon2.tsx']: 'export default () => null\n',
        [ROUTE + 'work/opengraph-image3.tsx']: 'export default () => null\n',
        [ROUTE + 'work/twitter-image4.tsx']: 'export default () => null\n',
        [ROUTE + 'work/global-not-found.tsx']: 'export default () => null\n',
      },
      ['app/(shell)/work: 2 private files, ']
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
    {
      const packageFile = path.join(sandbox, 'package.json')
      const tsconfigFile = path.join(sandbox, 'tsconfig.json')
      const originalPackage = fs.readFileSync(packageFile, 'utf8')
      const originalConfig = fs.readFileSync(tsconfigFile, 'utf8')
      const config = JSON.parse(originalConfig)
      try {
        write('package.json', JSON.stringify({
          ...JSON.parse(originalPackage),
          imports: {
            '#catalog': {
              types: './src/modules/types/server.d.mts',
              default: './src/modules/runtime/server.mjs',
            },
            '#with-effects': {
              types: './src/modules/types/effects.d.mts',
              import: './src/modules/effects/esm.mjs',
              require: './src/modules/effects/cjs.cjs',
            },
            '#orders': {
              types: './src/modules/orders/lib/model.d.mts',
              default: './src/modules/orders/server.mjs',
            },
            '#route-view': {
              types: './src/app/(shell)/view-owner/_internal/model.d.mts',
              default: './src/app/(shell)/view-owner/page.mjs',
            },
          },
        }))
        write('tsconfig.json', JSON.stringify({
          ...config,
          compilerOptions: { ...config.compilerOptions, module: 'NodeNext', moduleResolution: 'NodeNext' },
        }))
        expectReport(
          'inline type re-exports and declaration files read the type target rather than the runtime target',
          {
            'src/modules/types/server.d.mts':
              'export type Inline = string\nexport interface Declared {}\nexport type Imported = number\n',
            'src/modules/runtime/server.mjs': 'export const runtime = 1\n',
            [ROUTE + 'types/page.ts']: "export { type Inline as SiteType } from '#catalog'\n",
            [ROUTE + 'types/contracts.d.ts']:
              "export { Declared } from '#catalog'\nimport { Imported } from '#catalog'\nexport type Inside = Imported\n",
          },
          ['unmeasured: 0 imports'],
          [],
          {
            'modules/types/server.d.mts': { outside: ['Declared', 'Imported', 'Inline'] },
            'modules/runtime/server.mjs': { unconsumed: ['runtime'] },
          }
        )
        write('tsconfig.json', JSON.stringify({
          ...config,
          compilerOptions: { ...config.compilerOptions, module: 'NodeNext', moduleResolution: 'NodeNext', verbatimModuleSyntax: true },
        }))
        expectReport(
          'explicit type names resolve separately from mixed value bindings and verbatim side effects',
          {
            'src/modules/types/server.d.mts':
              'export type Inline = string\nexport type ImportType = number\nexport type ExportType = number\n',
            'src/modules/types/effects.d.mts': 'export type Effect = number\n',
            'src/modules/runtime/server.mjs': 'export const imported = 1\nexport const exported = 1\nexport const untouched = 1\n',
            'src/modules/effects/esm.mjs': 'console.log("esm")\n',
            'src/modules/effects/cjs.cjs': 'console.log("cjs")\n',
            [ROUTE + 'verbatim/page.ts']:
              "export { type Inline as SiteType } from '#catalog'\n" +
              "import { imported, type ImportType as Input } from '#catalog'\n" +
              "export { exported, type ExportType as Output } from '#catalog'\n" +
              "export { type Effect as PreservedEffect } from '#with-effects'\n" +
              'export const model: Input = imported\n',
          },
          ['unmeasured: 1 imports', 'app/(shell)/verbatim/page.ts: #with-effects'],
          [],
          {
            'modules/types/server.d.mts': { outside: ['Inline', 'ImportType', 'ExportType'] },
            'modules/runtime/server.mjs': { outside: ['imported', 'exported'], unconsumed: ['untouched'] },
          }
        )
        expectReport(
          'route and test coupling follow private types alongside public runtime bindings',
          {
            'src/modules/orders/lib/model.d.mts': 'export type Model = number\n',
            'src/modules/orders/server.mjs': 'export const read = 1\n',
            'src/modules/orders/mixed.test.ts': "import { read, type Model } from '#orders'\nexport const example: Model = read\n",
            'src/modules/orders/value.test.ts': "import { read } from '#orders'\nexport const example = read\n",
            [ROUTE + 'view-owner/_internal/model.d.mts']: 'export type ViewModel = string\n',
            [ROUTE + 'view-owner/page.mjs']: "export const render = 'view'\n",
            [ROUTE + 'view-consumer/page.ts']: "export { render, type ViewModel } from '#route-view'\n",
          },
          [
            'cross-route: app/(shell)/view-owner/_internal/model.d.mts imported by app/(shell)/view-consumer/page.ts',
            'modules/orders: 2 test files, 1 through surfaces, 0 domain, 1 private',
            'imports private files: modules/orders/mixed.test.ts (lib/model.d.mts)',
          ],
          ['imports private files: modules/orders/value.test.ts']
        )
      } finally {
        write('package.json', originalPackage)
        write('tsconfig.json', originalConfig)
      }
    }
    expectReport(
      'each unresolved mixed declaration counts once, even when the same spelling occurs twice',
      {
        [WORK + 'server.ts']: 'export const maybe = 1\n',
        [ROUTE + 'mixed/page.ts']:
          "import { type Model, show } from '@/modules/work-items/missing'\n" +
          "export { type Row, read } from '@/modules/work-items/missing'\n",
      },
      ['unmeasured: 2 imports', 'not measured: an unmeasured import could reach work-items'],
      [],
      { [SERVER]: {} }
    )
    expectReport(
      'an exported import-equals escapes its namespace without a local use',
      {
        'src/modules/escaped/server.ts': 'export const first = 1\nexport const second = 2\n',
        [ROUTE + 'import-equals/load.cts']: "export import api = require('@/modules/escaped/server')\n",
      },
      [],
      [],
      { 'modules/escaped/server.ts': { outside: ['first', 'second'] } }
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
      'comma expressions discard earlier loads and preserve the last value only when used',
      {
        [WORK + 'server.ts']: 'export const first = 1\n',
        [WORK + 'client.ts']: 'export const second = 1\n',
        [WORK + 'ui.ts']: 'export const third = 1\n',
        [WORK + 'rsc.ts']: 'export const read = 1, unused = 2\n',
        [ROUTE + 'viewer/page.ts']:
          "require('@/modules/work-items/server'), require('@/modules/work-items/client')\n" +
          "void (import('@/modules/work-items/ui'), otherCall())\n" +
          "export const selected = (otherCall(), require('@/modules/work-items/rsc')).read\n",
      },
      [],
      [],
      {
        [SERVER]: { unconsumed: ['first'] },
        'modules/work-items/client.ts': { unconsumed: ['second'] },
        'modules/work-items/ui.ts': { unconsumed: ['third'] },
        'modules/work-items/rsc.ts': { outside: ['read'], unconsumed: ['unused'] },
      }
    )
    expectReport(
      'discarded destructuring assignments select only the named exports',
      {
        [WORK + 'server.ts']: 'export const used = 1, other = 2, third = 3, unused = 4\n',
        [ROUTE + 'viewer/page.ts']:
          "import * as api from '@/modules/work-items/server'\n" +
          "let current, other\n({ used: current } = api)\n" +
          "export async function load() { ({ other } = await import('@/modules/work-items/server')); void ({ ['third']: current } = api) }\n",
      },
      [],
      [],
      { [SERVER]: { outside: ['used', 'other', 'third'], unconsumed: ['unused'] } }
    )
    expectReport(
      'escaping destructuring and rest still consume the whole namespace',
      {
        [WORK + 'server.ts']: 'export const used = 1, escaped = 2\n',
        [WORK + 'client.ts']: 'export const used = 1, rest = 2\n',
        [ROUTE + 'viewer/page.ts']:
          "import * as api from '@/modules/work-items/server'\nimport * as client from '@/modules/work-items/client'\n" +
          "let current, rest\nexport const copy = ({used: current} = api)\n;({used: current, ...rest} = client)\n",
      },
      [],
      [],
      { [SERVER]: { outside: ['used', 'escaped'] }, 'modules/work-items/client.ts': { outside: ['used', 'rest'] } }
    )
    expectReport(
      'literal then calls follow both the callback parameter and its destructured keys',
      {
        [WORK + 'server.ts']: 'export const used = 1, extra = 2, unused = 3\n',
        [ROUTE + 'viewer/page.ts']:
          "export const a = import('@/modules/work-items/server')['then'](m => m.used)\n" +
          "export const b = import('@/modules/work-items/server')[`then`](({ extra }) => extra)\n",
      },
      [],
      [],
      { [SERVER]: { outside: ['used', 'extra'], unconsumed: ['unused'] } }
    )
    expectReport(
      'a literal computed property name in a destructuring pattern reads just that name, a variable one reads every name',
      {
        [WORK + 'server.ts']: 'export const used = 1\nexport const unused = 1\nexport default 3\n',
        'src/modules/billing/server.ts': 'export const awaitedUsed = 1\nexport const awaitedUnused = 1\n',
        'src/modules/ledger/server.ts': 'export const thenUsed = 1\nexport const thenUnused = 1\n',
        'src/modules/audit/server.ts': 'export const keyedOne = 1\nexport const keyedTwo = 1\n',
        [ROUTE + 'f/page.tsx']:
          "import * as members from '@/modules/work-items/server'\nconst { ['used']: picked } = members\n" +
          "export const load = async () => {\n  const { ['awaitedUsed']: awaited } = await import('@/modules/billing/server')\n  return awaited\n}\n" +
          "export const chained = import('@/modules/ledger/server').then(({ [`thenUsed`]: t }) => t)\n" +
          "import * as audit from '@/modules/audit/server'\nconst key = 'keyedOne'\nconst { [key]: keyed } = audit\n" +
          'export default () => [picked, keyed]\n',
      },
      [],
      [],
      {
        [SERVER]: { outside: ['used'], unconsumed: ['default', 'unused'] },
        'modules/billing/server.ts': { outside: ['awaitedUsed'], unconsumed: ['awaitedUnused'] },
        'modules/ledger/server.ts': { outside: ['thenUsed'], unconsumed: ['thenUnused'] },
        'modules/audit/server.ts': { outside: ['keyedOne', 'keyedTwo'] },
      }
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
      'a namespace or a dynamic import forwarded by an export or an assignment consumes every name',
      {
        'src/modules/billing/server.ts': 'export const fwdOne = 1\nexport const fwdTwo = 1\n',
        'src/modules/ledger/server.ts': 'export const asgOne = 1\nexport const asgTwo = 1\n',
        'src/modules/orders/server.ts': 'export const lazyOne = 1\nexport const lazyTwo = 1\n',
        [ROUTE + 'e2/page.tsx']:
          "import * as billing from '@/modules/billing/server'\nexport const forwarded = billing\n" +
          "import * as ledger from '@/modules/ledger/server'\nlet current: unknown\ncurrent = ledger\nexport const read = () => current\n" +
          "export const lazy = import('@/modules/orders/server')\n",
      },
      [],
      [],
      {
        'modules/billing/server.ts': { outside: ['fwdOne', 'fwdTwo'] },
        'modules/ledger/server.ts': { outside: ['asgOne', 'asgTwo'] },
        'modules/orders/server.ts': { outside: ['lazyOne', 'lazyTwo'] },
      }
    )
    expectReport(
      'a name read in another scope under the same binding name is not a read of the namespace',
      {
        [WORK + 'server.ts']: 'export const nsUsed = 1\nexport const nsUnused = 1\nexport const awaitedUsed = 1\nexport const awaitedUnused = 1\n',
        [ROUTE + 'e3/page.tsx']:
          'import * as api from ' + alias + '\n' +
          'export const a = api.nsUsed\n' +
          'export function b(api: { nsUnused: number }) {\n  return api.nsUnused\n}\n' +
          'export async function c() {\n  const mod = await import(' + alias + ')\n  return mod.awaitedUsed\n}\n' +
          'export function d(mod: { awaitedUnused: number }) {\n  return mod.awaitedUnused\n}\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['awaitedUsed', 'nsUsed'], unconsumed: ['awaitedUnused', 'nsUnused'] } }
    )
    expectReport(
      'a dynamic import held in a local promise is read through its await and then',
      {
        [WORK + 'server.ts']: 'export const deferUsed = 1\nexport const deferThen = 1\nexport const deferUnused = 1\nexport default 1\n',
        [ROUTE + 'e4/page.tsx']:
          'export async function load() {\n' +
          '  const p = import(' + alias + ')\n' +
          '  const { deferUsed } = await p\n' +
          '  const q = import(' + alias + ')\n' +
          '  const thenUsed = q.then((m) => m.deferThen)\n' +
          '  return [deferUsed, thenUsed]\n' +
          '}\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['deferThen', 'deferUsed'], unconsumed: ['default', 'deferUnused'] } }
    )
    expectReport(
      'export * re-exports every name but the default',
      {
        [WORK + 'server.ts']: 'export const starOne = 1\nexport const starTwo = 1\nexport default 1\n',
        [ROUTE + 'e5/route.ts']: 'export * from ' + alias + '\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['starOne', 'starTwo'], unconsumed: ['default'] } }
    )
    expectReport(
      'synthetic loaders in JavaScript count across sections and lexical parameters stay local',
      {
        [WORK + 'server.ts']: 'export const first = 1, second = 2, ignored = 3, third = 4\n',
        [ROUTE + 'viewer/plain.js']: 'module.exports = require(' + alias + ').third\n',
        [WORK + 'read.test.cjs']: "const value = require('./server').first\n",
        [ROUTE + 'owner/_internal/view.js']: 'exports.label = 1\n',
        [ROUTE + 'viewer/page.cjs']:
          "require('../owner/_internal/view')\n" +
          'module.exports = [require(' + alias + ').first, module.require(' + alias + ').second]\n' +
          'function local(require) { return require(' + alias + ').ignored }\n',
      },
      ['cross-route:', '1 test file, 1 through surfaces'],
      [],
      { [SERVER]: { outside: ['first', 'second', 'third'], unconsumed: ['ignored'] } }
    )
    expectReport(
      'wildcard suffix overlaps the known prefix without claiming unrelated capabilities',
      {
        'src/modules/sales/server.ts': 'export const read = 1\n',
        'src/modules/sales/client.ts': 'export const show = 1\n',
        'src/modules/billing/server.ts': 'export const unrelated = 1\n',
        [ROUTE + 'buyer/page.ts']: 'export const load = target => import(`~api/sales-${target}`)\n',
      },
      ['not measured: an unmeasured import could reach sales', 'unmeasured: 1 import'],
      [],
      { 'modules/sales/server.ts': {}, 'modules/sales/client.ts': {}, 'modules/billing/server.ts': { unconsumed: ['unrelated'] } }
    )
    expectReport(
      'grouped literal keys select only the indexed names, including nested union members',
      {
        [WORK + 'server.ts']: 'export const used = 1, unused = 2\n',
        [WORK + 'client.ts']: 'export const used = 1, alt = 2, unused = 3\n',
        [ROUTE + 'viewer/page.ts']:
          "import * as api from '@/modules/work-items/server'\n" +
          "export type X = (typeof api)[('used')]\n" +
          "export type Y = (typeof import('@/modules/work-items/client'))[('used' | ('alt'))]\n",
      },
      [],
      [],
      {
        [SERVER]: { outside: ['used'], unconsumed: ['unused'] },
        'modules/work-items/client.ts': { outside: ['used', 'alt'], unconsumed: ['unused'] },
      }
    )
    expectReport(
      'export object writes and export-equals declarations identify CommonJS surfaces',
      {
        [WORK + 'server.js']: 'Object.assign(module.exports, { read: () => 1 })\n',
        [WORK + 'client.js']: "Object.defineProperties(exports, { title: { value: 'Hi' } })\n",
        [WORK + 'client.d.ts']: 'export declare const title: string\n',
        [WORK + 'ui.js']: 'const data = 1\n',
        [WORK + 'ui.d.ts']: 'declare const data: number\nexport = data\n',
        [ROUTE + 'viewer/page.ts']: 'export default () => null\n',
      },
      ['server.js: not measured: CommonJS surface', 'client.js: not measured: CommonJS surface', 'ui.js: not measured: CommonJS surface']
    )
    expectReport(
      'module.require is read like require, by member and by destructuring',
      {
        [WORK + 'server.ts']: 'export const modMember = 1\nexport const modBracket = 1\nexport const modUnused = 1\n',
        [ROUTE + 'e6/page.tsx']:
          'export const a = module.require(' + alias + ').modMember\n' +
          'export const { modBracket } = module["require"](' + alias + ')\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['modBracket', 'modMember'], unconsumed: ['modUnused'] } }
    )
    expectReport(
      'a non-literal import with a static prefix through a compiler mapping or baseUrl leaves that capability unjudged',
      {
        'src/modules/mapped/server.ts': 'export const mappedStill = 1\n',
        'src/modules/shorter/server.ts': 'export const shorterStill = 1\n',
        'src/modules/orders/server.ts': 'export const ordersStill = 1\n',
        'src/modules/billing/server.ts': 'export const billingStays = 1\n',
        [ROUTE + 'e7/page.tsx']:
          'export const a = (surface: string) => import(`~feature/${surface}`)\n' +
          'export const b = (surface: string) => import(`~sho${surface}`)\n' +
          'export const c = (surface: string) => import(`src/modules/orders/${surface}`)\n',
      },
      [
        'unmeasured: 3 imports',
        'not measured: an unmeasured import could reach mapped',
        'not measured: an unmeasured import could reach shorter',
        'not measured: an unmeasured import could reach orders',
      ],
      [],
      {
        'modules/mapped/server.ts': {},
        'modules/shorter/server.ts': {},
        'modules/orders/server.ts': {},
        'modules/billing/server.ts': { unconsumed: ['billingStays'] },
      }
    )
    expectReport(
      'complete constant specifiers use an exact wildcard match and still report unmeasured imports',
      {
        'src/modules/ledger/server.ts': 'export const ledgerMaybe = 1\n',
        'src/modules/ledger-server/server.ts': 'export const suffixedUnused = 1\n',
        'src/modules/ledger-server-backup/server.ts': 'export const backupUnused = 1\n',
        'src/modules/contracts-only/server.ts': 'export const contractMaybe = 1\n',
        'src/modules/relative-only/server.ts': 'export const relativeMaybe = 1\n',
        'src/modules/relative-only-extra/server.ts': 'export const unrelated = 1\n',
        [ROUTE + 'constant-specifier/page.tsx']:
          "const key = '~api/ledger' + '-server'\n" +
          "const backup = '~api/ledger-server-backup'\n" +
          "const contract = '@contract/modules/contracts-only/server'\n" +
          "const relative = '../../../modules/relative-only'\n" +
          'export const calls = () => [import(key), import(backup), import(contract), import(relative)]\n',
      },
      [
        'unmeasured: 4 imports',
        'not measured: an unmeasured import could reach ledger\n',
        'not measured: an unmeasured import could reach contracts-only',
        'not measured: an unmeasured import could reach relative-only\n',
      ],
      [],
      {
        'modules/ledger/server.ts': {},
        'modules/ledger-server/server.ts': { unconsumed: ['suffixedUnused'] },
        'modules/ledger-server-backup/server.ts': { unconsumed: ['backupUnused'] },
        'modules/contracts-only/server.ts': {},
        'modules/relative-only/server.ts': {},
        'modules/relative-only-extra/server.ts': { unconsumed: ['unrelated'] },
      }
    )
    expectReport(
      'a declaration beside a JavaScript surface is the same surface',
      {
        [WORK + 'server.js']: 'export const jsValue = 1\nexport const jsUnused = 1\n',
        [WORK + 'server.d.ts']: 'export declare const jsValue: number\nexport declare const jsUnused: number\nexport type DeclType = string\n',
        [ROUTE + 'e8/page.tsx']:
          'import type { DeclType } from ' + alias + '\nimport { jsValue } from ' + alias + '\nexport default () => [jsValue] as unknown as DeclType\n',
        [WORK + 'server.test.ts']: "import type { DeclType } from './server'\nexport type T = DeclType\n",
      },
      ['modules/work-items: 1 test file, 1 through surfaces, 0 domain, 0 private'],
      ['imports private files', 'server.d.ts'],
      { 'modules/work-items/server.js': { outside: ['DeclType', 'jsValue'], unconsumed: ['jsUnused'] } }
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
      ['routed inward: save', ', 2 routed inward, '],
      [],
      {
        'modules/work-items/actions.ts': { routed: ['save'], unconsumed: ['neverUsed'] },
        'modules/work-items/query-cache.ts': { routed: ['keys'] },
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
      'unresolvable compiler-only aliases keep the capabilities their exact or wildcard mappings reach unjudged',
      {
        'src/modules/exact-miss/server.ts': 'export const exactMaybe = 1\n',
        'src/modules/wild-miss/server.ts': 'export const wildMaybe = 1\n',
        'src/modules/prefix-miss/server.ts': 'export const outsideExact = 1\n',
        [ROUTE + 'j2/page.tsx']:
          "import { exactMaybe } from '~missing/exact'\nexport { wildMaybe } from '~find/wild-miss/catalog'\nexport default exactMaybe\n",
      },
      [
        'unmeasured: 2 imports',
        'app/(shell)/j2/page.tsx: ~missing/exact',
        'app/(shell)/j2/page.tsx: ~find/wild-miss/catalog',
        'not measured: an unmeasured import could reach exact-miss',
        'not measured: an unmeasured import could reach wild-miss',
      ],
      ['not measured: an unmeasured import could reach prefix-miss'],
      {
        'modules/exact-miss/server.ts': {},
        'modules/wild-miss/server.ts': {},
        'modules/prefix-miss/server.ts': { unconsumed: ['outsideExact'] },
      }
    )
    {
      const tsconfigFile = path.join(sandbox, 'tsconfig.json')
      const originalConfig = fs.readFileSync(tsconfigFile, 'utf8')
      const config = JSON.parse(originalConfig)
      try {
        write('tsconfig.json', JSON.stringify({
          ...config,
          compilerOptions: {
            ...config.compilerOptions,
            baseUrl: 'src',
            paths: {
              '@/*': ['*'],
              '@/feature/*': ['modules/compiler-only/*'],
              typescript: ['modules/installed/missing'],
            },
          },
        }))
        expectReport(
          'missing contract aliases preserve compiler paths and baseUrl without treating an installed package as missing',
          {
            'src/modules/compiler-only/server.ts': 'export const moreSpecific = 1\n',
            'src/modules/base/server.ts': 'export const foundThroughBase = 1\n',
            'src/modules/installed/server.ts': 'export const actuallyUnused = 1\n',
            [ROUTE + 'j3/page.tsx']:
              "import '@/feature/missing'\nimport 'modules/base/missing'\nimport 'typescript'\nexport default null\n",
          },
          [
            'unmeasured: 2 imports',
            'app/(shell)/j3/page.tsx: @/feature/missing',
            'app/(shell)/j3/page.tsx: modules/base/missing',
            'not measured: an unmeasured import could reach compiler-only',
            'not measured: an unmeasured import could reach base',
          ],
          ['not measured: an unmeasured import could reach installed'],
          {
            'modules/compiler-only/server.ts': {},
            'modules/base/server.ts': {},
            'modules/installed/server.ts': { unconsumed: ['actuallyUnused'] },
          }
        )
      } finally {
        write('tsconfig.json', originalConfig)
      }
    }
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
      'unresolved stars count once per statement even when two surfaces re-export the same file',
      {
        [ROUTE + 'stars/page.tsx']: 'export default () => null\n',
        [WORK + 'server.ts']: "export * from './missing'\nexport * from './names'\n",
        [WORK + 'client.ts']: "export * from './names'\n",
        [WORK + 'names.ts']: "export * from './missing'\nexport * from './missing'\n",
      },
      [
        'unmeasured: 3 imports',
        'work-items/server.ts: ./missing',
        'work-items/names.ts: ./missing',
        'not measured: an unmeasured import could reach work-items',
      ]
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


    // Development-directory names are walked where they name a capability or a route.
    expectReport(
      'a capability named tests consumes outside',
      {
        [WORK + 'server.ts']: 'export const fromTests = 1\nexport const unusedT = 1\n',
        'src/modules/tests/ui.ts': "import { fromTests } from '../work-items/server'\nexport const T = fromTests\n",
        'src/modules/tests/helpers/__tests__/spec.ts': "import { unusedT } from '../../../work-items/server'\nexport const u = unusedT\n",
        [ROUTE + 't/page.tsx']: 'export default () => null\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['fromTests'], unconsumed: ['unusedT'] } }
    )
    expectReport(
      'a route named tests consumes outside and is walked for private code',
      {
        [WORK + 'server.ts']: 'export const fromRoute = 1\nexport const fromHelper = 1\nexport const fromPrivateTests = 1\n',
        [ROUTE + 'tests/page.tsx']: 'import { fromRoute } from ' + alias + '\nexport default () => fromRoute\n',
        [ROUTE + 'tests/_components/ctx.tsx']: "import { createContext } from 'react'\nexport const Ctx = createContext(null)\n",
        [ROUTE + 'tests/_components/tests/helper.ts']: 'import { fromPrivateTests } from ' + alias + '\nexport const h = fromPrivateTests\n',
        [ROUTE + '__tests__/page.tsx']: 'import { fromHelper } from ' + alias + '\nexport default () => fromHelper\n',
      },
      ['app/(shell)/tests: 1 private file, ', 'provider'],
      [],
      { [SERVER]: { outside: ['fromRoute'], unconsumed: ['fromHelper', 'fromPrivateTests'] } }
    )

    // A namespace bound to locals that nothing reads is read by nothing, and a chain of bindings ends.
    expectReport(
      'a namespace bound to locals that are never read consumes nothing',
      {
        [WORK + 'server.ts']: 'export const cycleOne = 1\nexport const cycleTwo = 1\n',
        [ROUTE + 'm/page.tsx']:
          'import * as api from ' + alias + '\n' +
          'const a = api\n' +
          'function f() {\n  const b = a\n}\n' +
          'function g() {\n  const a = b\n}\n' +
          'export default () => [f, g]\n',
      },
      [],
      [],
      { [SERVER]: { unconsumed: ['cycleOne', 'cycleTwo'] } }
    )

    expectReport(
      'shadowed require and module in routes, tests and imported aliases do not load files',
      {
        [WORK + 'server.ts']: 'export const collision = 1\n',
        [WORK + 'private.ts']: 'export const hidden = 1\n',
        [WORK + 'unit.test.ts']: "export const run = (module) => module.require('./private')\n",
        [ROUTE + 'item/_internal/label.ts']: "export const label = 'Label'\n",
        [ROUTE + 'other/page.tsx']: "export const render = (require) => require('../item/_internal/label')\n",
        [ROUTE + 'other/helper.ts']: "import { format as require } from './format.js'\nexport const view = require(" + alias + ")\n",
      },
      ['1 test file, 0 through surfaces, 0 domain, 0 private, 1 without a direct import from their capability'],
      ['cross-route'],
      { [SERVER]: { unconsumed: ['collision'] } }
    )
    expectReport(
      'a constant first interpolation restricts the unmeasured target and cycles stop',
      {
        [WORK + 'server.ts']: 'export const maybe = 1\n',
        'src/modules/billing/server.ts': 'export const unused = 1\n',
        [ROUTE + 'consumer/page.tsx']:
          "const link = '@/modules/' + 'work-items'\nconst a = b, b = a\n" +
          'export const load = name => import(`${link}/${name}`)\nexport const other = () => import(a)\n',
      },
      ['unmeasured: 2 imports', 'not measured: an unmeasured import could reach work-items'],
      [],
      { [SERVER]: {}, 'modules/billing/server.ts': { unconsumed: ['unused'] } }
    )
    expectReport(
      'module.require is available beside module.exports, but not through a parameter',
      {
        [WORK + 'server.ts']: 'export const read = 1\nexport const shadowed = 2\n',
        [ROUTE + 'loader/page.cjs']:
          'module.exports = module.require(' + alias + ').read\n' +
          'function local(module) { return module.require(' + alias + ').shadowed }\n',
      },
      [],
      [],
      { [SERVER]: { outside: ['read'], unconsumed: ['shadowed'] } }
    )
    expectReport(
      'literal indexed access to a namespace type or import type only reads the selected name',
      {
        [WORK + 'server.ts']: 'export const used = 1\nexport const unused = 2\n',
        [WORK + 'client.ts']: 'export const selected = 1\nexport const other = 2\n',
        [ROUTE + 'types/index.ts']:
          "import * as api from '@/modules/work-items/server'\n" +
          "export type Value = ((typeof api))['used']\n" +
          "export type Item = (typeof import('@/modules/work-items/client'))['selected']\n",
      },
      [],
      [],
      {
        [SERVER]: { outside: ['used'], unconsumed: ['unused'] },
        'modules/work-items/client.ts': { outside: ['selected'], unconsumed: ['other'] },
      }
    )
    expectReport(
      'local writes through module and exports are ordinary properties, a CommonJS property definition is not',
      {
        [ROUTE + 'side/page.ts']: 'export default () => null\n',
        [WORK + 'server.js']: 'function format(module) { module.exports = 1 }\n',
        [WORK + 'server.d.ts']: 'export type Server = string\n',
        [WORK + 'client.js']: 'function format(exports) { exports.label = 1 }\n',
        [WORK + 'client.d.ts']: 'export type Client = number\n',
        [WORK + 'ui.js']: "Object.defineProperty(exports, 'draw', { value: 1 })\n",
      },
      ['modules/work-items/ui.js: not measured: CommonJS surface'],
      [],
      { 'modules/work-items/server.js': { unconsumed: ['Server'] }, 'modules/work-items/client.js': { unconsumed: ['Client'] } }
    )
    expectReport(
      'object keys named module and exports do not turn a module and its declarations into CommonJS',
      {
        [WORK + 'server.mjs']: "console.log({ module: 'side', exports: [], url: import.meta.url })\n",
        [WORK + 'server.d.mts']: 'export type Model = string\nexport type Unused = number\n',
        [WORK + 'client.js']: "module['exports'].draw = 1\n",
        [WORK + 'ui.js']: 'exports.label = 1\n',
        [ROUTE + 'types/page.ts']: "import type { Model } from '@/modules/work-items/server.mjs'\n",
      },
      ['modules/work-items/client.js: not measured: CommonJS surface', 'modules/work-items/ui.js: not measured: CommonJS surface'],
      ['modules/work-items/server.mjs: not measured'],
      { 'modules/work-items/server.mjs': { outside: ['Model'], unconsumed: ['Unused'] } }
    )
    expectReport(
      'a parameter named require or module is not a CommonJS loader',
      {
        [WORK + 'server.ts']: 'export const collision = 1\n',
        [ROUTE + 'loader/page.tsx']:
          'export const a = (require) => require(' + alias + ').collision\n' +
          'export const b = (module) => module.require(' + alias + ').collision\n',
      },
      [],
      [],
      { [SERVER]: { unconsumed: ['collision'] } }
    )
    expectReport(
      'a computed import follows a fixed prefix held by a const in the same scope',
      {
        [WORK + 'server.ts']: 'export const maybe = 1\n',
        'src/modules/billing/server.ts': 'export const unused = 1\n',
        [ROUTE + 'consumer/page.tsx']:
          "const target = '@/modules/billing/server'\n" +
          "export function load() { const target = '@/modules/work-items/server'; return import(target) }\n",
      },
      ['unmeasured: 1 import', 'not measured: an unmeasured import could reach work-items'],
      [],
      { [SERVER]: {}, 'modules/billing/server.ts': { unconsumed: ['unused'] } }
    )
    // A specifier that is not a string literal names no file; only a static prefix can point into moduleRoot.
    expectReport(
      'a non-literal import or require is unmeasured and reaches nothing',
      {
        [WORK + 'server.ts']: 'export const maybeA = 1\n',
        'src/modules/billing/server.ts': 'export const billingUnused = 1\n',
        [ROUTE + 'n/page.tsx']:
          'export const load = (name: string) => import(name)\n' +
          'export const locale = (lang: string) => import(`./locales/${lang}`)\n' +
          "export const legacy = (name: string) => require('./x' + name)\n",
      },
      ['unmeasured: 3 imports', 'app/(shell)/n/page.tsx: import(name)', 'app/(shell)/n/page.tsx: require('],
      ['not measured'],
      { [SERVER]: { unconsumed: ['maybeA'] }, 'modules/billing/server.ts': { unconsumed: ['billingUnused'] } }
    )
    expectReport(
      'a non-literal import with a static prefix inside moduleRoot leaves that capability unjudged',
      {
        [WORK + 'server.ts']: 'export const maybeB = 1\n',
        'src/modules/billing/server.ts': 'export const billingStill = 1\n',
        'src/modules/ledger/server.ts': 'export const ledgerStill = 1\n',
        [ROUTE + 'o/page.tsx']:
          'export const a = (name: string) => import(`@/modules/work-items/${name}`)\n' +
          "export const b = (name: string) => require('../../../modules/ledger/' + name)\n",
      },
      ['unmeasured: 2 imports', 'not measured: an unmeasured import could reach work-items', 'not measured: an unmeasured import could reach ledger'],
      [],
      { [SERVER]: {}, 'modules/billing/server.ts': { unconsumed: ['billingStill'] }, 'modules/ledger/server.ts': {} }
    )

    // A local export list carries a namespace or a pending import out: the names escape, resolved through the specifier.
    expectReport(
      'a namespace or a pending import exported by a local list escapes; an exported spelling is not a use',
      {
        [WORK + 'server.ts']: 'export const nsOne = 1\nexport const nsTwo = 1\n',
        [WORK + 'ui.ts']: 'export const uiOne = 1\n',
        [WORK + 'rsc.ts']: 'export const rscOne = 1\n',
        [WORK + 'client.ts']: 'export const clientOne = 1\n',
        [WORK + 'stream.ts']: 'export const streamOne = 1\n',
        [ROUTE + 'x1/page.tsx']:
          "import * as nsApi from '@/modules/work-items/server'\n" +
          "import * as renamedApi from '@/modules/work-items/ui'\n" +
          "import * as unrelated from '@/modules/work-items/stream'\n" +
          "import reqApi = require('@/modules/work-items/rsc')\n" +
          "const pending = import('@/modules/work-items/client')\n" +
          'const other = 1\n' +
          'export { nsApi, renamedApi as ns, reqApi, pending, other as unrelated }\n',
      },
      [],
      [],
      {
        [SERVER]: { outside: ['nsOne', 'nsTwo'] },
        'modules/work-items/ui.ts': { outside: ['uiOne'] },
        'modules/work-items/rsc.ts': { outside: ['rscOne'] },
        'modules/work-items/client.ts': { outside: ['clientOne'] },
        'modules/work-items/stream.ts': { unconsumed: ['streamOne'] },
      }
    )

    // An exact compiler alias names one specifier; a prefix that can grow into it reaches its target, a longer one cannot.
    expectReport(
      'a non-literal import with a static prefix through an exact compiler mapping leaves that capability unjudged',
      {
        'src/modules/exact/server.ts': 'export const exactStill = 1\n',
        'src/modules/exact2/server.ts': 'export const exact2Stays = 1\n',
        [ROUTE + 'x2/page.tsx']:
          'export const a = (surface: string) => import(`~exact/$' + '{surface}`)\n' +
          'export const b = (surface: string) => import(`~exact/s$' + '{surface}`)\n' +
          'export const c = (surface: string) => import(`~exact2/server/deep/$' + '{surface}`)\n',
      },
      ['unmeasured: 3 imports', 'not measured: an unmeasured import could reach exact'],
      [],
      { 'modules/exact/server.ts': {}, 'modules/exact2/server.ts': { unconsumed: ['exact2Stays'] } }
    )

    // Every import form is a use, even one that names nothing.
    expectReport(
      'a side-effect import that cannot be resolved is unmeasured and leaves its capability unjudged',
      {
        [WORK + 'server.ts']: 'export const sideNamed = 1\n',
        'src/modules/sidefx/server.ts': 'export const sidefxUnused = 1\n',
        [ROUTE + 'x3/page.tsx']:
          "import '@/modules/sidefx/missing'\nimport '@/modules/work-items/server'\nexport default () => null\n",
      },
      ['unmeasured: 1 imports', 'app/(shell)/x3/page.tsx: @/modules/sidefx/missing', 'not measured: an unmeasured import could reach sidefx'],
      [],
      { [SERVER]: { unconsumed: ['sideNamed'] }, 'modules/sidefx/server.ts': {} }
    )
    expectReport(
      'a bare require or import statement reads no name',
      {
        [WORK + 'server.ts']: 'export const bareOne = 1\n',
        [ROUTE + 'x4/page.tsx']:
          "require('@/modules/work-items/server')\nimport('@/modules/work-items/server')\nvoid import('@/modules/work-items/server')\n" +
          "export const f = async () => {\n  await import('@/modules/work-items/server')\n}\nexport default () => null\n",
      },
      [],
      [],
      { [SERVER]: { unconsumed: ['bareOne'] } }
    )

    // Independent implementation files of one surface name are separate entries, each with only its own declaration.
    expectReport(
      'two implementation files of one surface name are two surfaces, each with its own declaration',
      {
        [WORK + 'server.mjs']: 'export const ESM = 1\n',
        [WORK + 'server.d.mts']: 'export declare const ESM: number\nexport type EsmType = string\n',
        [WORK + 'server.ts']: 'export const other = 1\n',
        [WORK + 'server.d.ts']: 'export declare const other: number\nexport type TsType = string\n',
        [ROUTE + 'x5/page.tsx']: "import * as api from '@/modules/work-items/server.mjs'\nexport { api }\n",
      },
      [],
      [],
      {
        'modules/work-items/server.mjs': { outside: ['ESM', 'EsmType'] },
        [SERVER]: { unconsumed: ['TsType', 'other'] },
      }
    )

    // A dot-directory is not a route-less tool folder under appRoot: .well-known is a route; caches and other dot-directories are not walked.
    expectReport(
      'a .well-known route is walked and a dot-directory of tools or caches is not',
      {
        [WORK + 'server.ts']: 'export const wellKnown = 1\nexport const fromCache = 1\nexport const fromHidden = 1\n',
        'src/app/.well-known/metadata/route.ts':
          "import { load } from './_internal/read'\nimport { wellKnown } from '@/modules/work-items/server'\nexport const GET = () => [wellKnown, load()]\n",
        'src/app/.well-known/metadata/_internal/read.ts': "export const load = () => fetch('/meta')\n",
        'src/app/.cache/leak.ts': "import { fromCache } from '@/modules/work-items/server'\nexport const c = fromCache\n",
        'src/.hidden/leak.ts': "import { fromHidden } from '@/modules/work-items/server'\nexport const h = fromHidden\n",
      },
      ['app/.well-known/metadata: 1 private file', 'fetch: app/.well-known/metadata/_internal/read.ts'],
      [],
      { [SERVER]: { outside: ['wellKnown'], unconsumed: ['fromCache', 'fromHidden'] } }
    )

    // CommonJS surfaces are outside the measured scope: printed as not measured, no name judged.
    expectReport(
      'TypeScript CommonJS forms are CommonJS surfaces: export =, import = require() with module.exports, and a .cts file',
      {
        [WORK + 'ui.cts']: 'const render = () => 1\nexport = { render }\n',
        [WORK + 'rsc.cts']: "import lib = require('./client.cjs')\nmodule.exports = lib\n",
        [WORK + 'client.cjs']: 'module.exports = { draw: 1 }\n',
        [WORK + 'actions.ts']: 'const api = { call: 1 }\nexport = api\n',
        [WORK + 'query-cache.ts']: "import lib = require('./client.cjs')\nexport const wrapped = lib\n",
        [ROUTE + 'x7/page.tsx']: "import { wrapped } from '@/modules/work-items/query-cache'\nexport default () => wrapped\n",
      },
      [
        'modules/work-items/ui.cts: not measured: CommonJS surface',
        'modules/work-items/rsc.cts: not measured: CommonJS surface',
        'modules/work-items/actions.ts: not measured: CommonJS surface',
        'modules/work-items/client.cjs: not measured: CommonJS surface',
        'unmeasured: 0 imports',
      ],
      ['unconsumed: default', 'unmeasured: 1', 'unmeasured: 2'],
      {
        'modules/work-items/ui.cts': {},
        'modules/work-items/rsc.cts': {},
        'modules/work-items/actions.ts': {},
        'modules/work-items/client.cjs': {},
        'modules/work-items/query-cache.ts': { outside: ['wrapped'] },
      }
    )
    expectReport(
      'a CommonJS surface is not measured and none of its names is judged, an ESM surface beside it is',
      {
        [WORK + 'server.cjs']:
          "const key = 'load'\nexports.used = 1\nexports.unused = 2\nexports[key] = 3\nmodule.exports = { current: 4 }\nexports.detached = 5\n",
        [WORK + 'client.js']: 'function Client() {}\nmodule.exports = { draw: Client, unusedDraw: Client }\n',
        [WORK + 'ui.ts']:
          "export function format(exports: { title: string }) {\n  exports.title = 'abc'\n}\nexport const lonely = 1\nexport const read = 1\n",
        [ROUTE + 'x6/page.tsx']:
          "import client from '@/modules/work-items/client'\nimport { read } from '@/modules/work-items/ui'\n" +
          "const { used } = require('@/modules/work-items/server.cjs')\nexport default () => [client.draw(), used, read]\n",
      },
      [
        'modules/work-items/server.cjs: not measured: CommonJS surface',
        'modules/work-items/client.js: not measured: CommonJS surface',
        'unmeasured: 0 imports',
      ],
      ['unconsumed: detached', 'unconsumed: draw', 'unconsumed: key', 'title'],
      {
        'modules/work-items/server.cjs': {},
        'modules/work-items/client.js': {},
        'modules/work-items/ui.ts': { outside: ['read'], unconsumed: ['format', 'lonely'] },
      }
    )

    // Output order is a function of the contents, not of the directory listing.
    expectReport(
      'unmeasured imports of one file and hits of one route print in a fixed order',
      {
        [ROUTE + 'p/page.tsx']: "import { z } from './zzz'\nimport { m } from './mmm'\nimport { a } from './aaa'\nexport default () => [z, m, a]\n",
        [ROUTE + 'q/_components/b.tsx']: "export const b = () => fetch('/b')\n",
        [ROUTE + 'q/_components/a.tsx']: "import { createContext } from 'react'\nexport const A = createContext(null)\nexport const a = () => fetch('/a')\n",
        [ROUTE + 'q/_components/c.tsx']: "export const c = () => fetch('/c')\n",
      },
      [],
      [],
      {},
      {
        extra: (output) => {
          const problems = []
          const inOrder = (texts) => {
            const at = texts.map((text) => positionOf(output, text))
            if (at.some((index) => index === -1) || at.some((index, position) => position > 0 && index < at[position - 1])) {
              problems.push('expected ' + texts.join(' before ') + ', received ' + output.trim())
            }
          }
          inOrder(['p/page.tsx: ./aaa', 'p/page.tsx: ./mmm', 'p/page.tsx: ./zzz'])
          inOrder(['  fetch: app/(shell)/q/_components/a.tsx', '  fetch: app/(shell)/q/_components/b.tsx', '  fetch: app/(shell)/q/_components/c.tsx', '  provider: '])
          return problems
        },
      }
    )

    // Hoisted reuse: private code of an ancestor read by two or more child subtrees.
    const chip = ROUTE + '_ui/chip.tsx'
    expectReport(
      'a group private folder read by two child routes is hoisted reuse',
      {
        [chip]: presentation,
        [ROUTE + 'work/page.tsx']: "import { Card } from '../_ui/chip'\nexport default () => <Card />\n",
        [ROUTE + 'other/page.tsx']: "import { Card } from '@/app/(shell)/_ui/chip'\nexport default () => <Card />\n",
      },
      [
        'app/(shell): 1 private file, 3 lines',
        '  hoisted: app/(shell)/_ui/chip.tsx imported by app/(shell)/other/page.tsx, app/(shell)/work/page.tsx',
        'no route-private behaviour markers',
      ],
      ['cross-route']
    )
    expectReport(
      'reuse and behaviour are independent signals on the same route',
      {
        [chip]: presentation,
        [ROUTE + '_ui/load.ts']: "export const read = () => fetch('/api')\n",
        [ROUTE + 'work/page.tsx']: "import { Card } from '../_ui/chip'\n",
        [ROUTE + 'other/page.tsx']: "import { Card } from '../_ui/chip'\n",
      },
      ['  hoisted: ', '  fetch: ', 'routes with behaviour markers in private code: 1 of 1']
    )
    expectReport(
      'a group private folder read by one child subtree is not flagged',
      {
        [chip]: presentation,
        [ROUTE + 'work/page.tsx']: "import { Card } from '../_ui/chip'\nexport default () => <Card />\n",
        [ROUTE + 'work/[id]/page.tsx']: "import { Card } from '../../_ui/chip'\nexport default () => <Card />\n",
        [ROUTE + 'work/[id]/_components/detail.tsx']: "import { Card } from '../../../_ui/chip'\nexport const D = Card\n",
        [ROUTE + 'layout.tsx']: "import { Card } from './_ui/chip'\nexport default () => <Card />\n",
      },
      ['no route-private behaviour'],
      ['hoisted', 'cross-route']
    )
    expectReport(
      'root private code read by two groups is hoisted reuse',
      {
        'src/app/_shared/chip.tsx': presentation,
        'src/app/(shell)/work/page.tsx': "import { Card } from '../../_shared/chip'\nexport default () => <Card />\n",
        'src/app/(marketing)/home/page.tsx': "import { Card } from '@/app/_shared/chip'\nexport default () => <Card />\n",
      },
      ['app: 1 private file, 3 lines', '  hoisted: app/_shared/chip.tsx imported by app/(marketing)/home/page.tsx, app/(shell)/work/page.tsx']
    )
    expectReport(
      'route groups are not subtrees: two routes of one group still reuse root private code',
      {
        'src/app/_shared/chip.tsx': presentation,
        'src/app/(shell)/work/page.tsx': "import { Card } from '../../_shared/chip'\nexport default () => <Card />\n",
        'src/app/(shell)/other/page.tsx': "import { Card } from '../../_shared/chip'\nexport default () => <Card />\n",
      },
      ['app: 1 private file, 3 lines', '  hoisted: app/_shared/chip.tsx imported by app/(shell)/other/page.tsx, app/(shell)/work/page.tsx']
    )
    expectReport(
      'root private code read by the root layout and one group is not flagged',
      {
        'src/app/_shared/chip.tsx': presentation,
        'src/app/layout.tsx': "import { Card } from './_shared/chip'\nexport default () => <Card />\n",
        'src/app/(shell)/work/page.tsx': "import { Card } from '../../_shared/chip'\nexport default () => <Card />\n",
      },
      ['no route-private behaviour'],
      ['hoisted']
    )

    // A symlinked project root: the walk and the resolved targets name the same files.
    const linkParent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'module-depth-link-')))
    extraRoots.push(linkParent)
    fs.symlinkSync(sandbox, path.join(linkParent, 'linked'), 'dir')
    expectReport(
      'a symlinked project root',
      {
        [WORK + 'server.ts']: 'export const viaLink = 1\nexport const unusedLink = 1\n',
        [ROUTE + 'r/page.tsx']: 'import { viaLink } from ' + alias + "\nimport { other } from '../../../modules/work-items/server'\nexport default () => [viaLink, other]\n",
      },
      [],
      [],
      { [SERVER]: { outside: ['viaLink'], unconsumed: ['unusedLink'] } },
      { run: () => run(linkParent, [path.join(linkParent, 'linked')]) }
    )

    fs.symlinkSync(path.join(sandbox, 'src', 'modules', 'work-items'), path.join(sandbox, 'src', 'shortcut'), 'dir')
    expectReport(
      'a target reached through a symlinked directory is the file it links to',
      {
        [WORK + 'server.ts']: 'export const viaShortcut = 1\nexport const unusedShortcut = 1\n',
        [ROUTE + 's/page.tsx']: "import { viaShortcut } from '@/shortcut/server'\nexport default () => viaShortcut\n",
      },
      [],
      [],
      { [SERVER]: { outside: ['viaShortcut'], unconsumed: ['unusedShortcut'] } }
    )
    fs.rmSync(path.join(sandbox, 'src', 'shortcut'))

    // sourceRoot "." walks the project: dependencies, build output and dot-directories are not consumers.
    const dotRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'module-depth-dot-')))
    extraRoots.push(dotRoot)
    project = dotRoot
    appDirectory = 'app'
    setupProject(
      dotRoot,
      { alias: './*', contract: { sourceRoot: '.', moduleRoot: 'modules', appRoot: 'app', sharedRoot: 'shared', importAliases: { '@/': './' } } },
      (directory) => {
        fs.mkdirSync(path.join(directory, 'node_modules'))
        fs.symlinkSync(path.join(root, 'node_modules', 'typescript'), path.join(directory, 'node_modules', 'typescript'), 'dir')
      }
    )
    const dotSurface = "export const real = 1\nexport const fromPackage = 1\nexport const fromNext = 1\nexport const fromDist = 1\nexport const fromCoverage = 1\nexport const fromGit = 1\n"
    expectReport(
      'sourceRoot "." skips node_modules, build output and dot-directories',
      {
        'modules/work-items/server.ts': dotSurface,
        'node_modules/pkg/index.js': "import { fromPackage } from '@/modules/work-items/server'\nimport './nope'\nexport const p = fromPackage\n",
        '.next/server/page.js': "import { fromNext } from '@/modules/work-items/server'\nimport './nope'\nexport const n = fromNext\n",
        'dist/bundle.ts': "import { fromDist } from '@/modules/work-items/server'\nimport './nope'\nexport const d = fromDist\n",
        'coverage/report.ts': "import { fromCoverage } from '@/modules/work-items/server'\nimport './nope'\nexport const c = fromCoverage\n",
        '.git/hook.ts': "import { fromGit } from '@/modules/work-items/server'\nimport './nope'\nexport const g = fromGit\n",
        'app/page.tsx': "import { real } from '@/modules/work-items/server'\nexport default () => real\n",
      },
      [],
      ['node_modules/pkg', '.next/server', 'dist/bundle', 'coverage/report', '.git/hook'],
      { 'modules/work-items/server.ts': { outside: ['real'], unconsumed: ['fromPackage', 'fromNext', 'fromDist', 'fromCoverage', 'fromGit'] } }
    )
    expectReport(
      'a capability and a route named like build output are walked',
      {
        'modules/dist/server.ts': "export const distName = 1\n",
        'modules/work-items/server.ts': "export const real = 1\nexport const fromOut = 1\n",
        'app/out/page.tsx': "import { fromOut } from '@/modules/work-items/server'\nexport default () => fromOut\n",
        'modules/dist/ui.ts': "import { real } from '../work-items/server'\nexport const D = real\n",
      },
      [],
      [],
      { 'modules/work-items/server.ts': { outside: ['fromOut', 'real'] }, 'modules/dist/server.ts': { unconsumed: ['distName'] } }
    )
    project = sandbox
    appDirectory = 'src/app'


    // Test coupling: per capability, test files through root surfaces, domain tests and test files that import other private files.
    // A test file is a .test. or .spec. file; stories, mocks, fixtures and helpers are test support and count for nothing.
    expectReport(
      'test files through surfaces, domain tests, and those that import other private files',
      {
        [WORK + 'server.ts']: 'export const a = 1\n',
        [WORK + 'ui.ts']: 'export type U = string\n',
        [WORK + 'actions.ts']: 'export const save = 1\n',
        [WORK + 'lib/helper.ts']: 'export const helper = 1\n',
        [WORK + 'lib/shape.ts']: 'export type Shape = string\n',
        [WORK + 'domain/rules.ts']: 'export const rule = 1\n',
        [WORK + 'server/load.ts']: 'export const load = 1\n',
        [WORK + 'server/register.ts']: 'export {}\n',
        [WORK + 'server/helper.cjs']: 'exports.helper = 1\n',
        'src/modules/catalog/Card.stories.tsx': "import { helper } from './lib/helper'\nexport const story = helper\n",
        'src/modules/catalog/lib/helper.ts': 'export const helper = 1\n',
        'src/modules/catalog/user.fixture.ts': "import { helper } from './lib/helper'\nexport const user = helper\n",
        'src/modules/billing/server.ts': 'export const b = 1\n',
        'src/modules/billing/lib/secret.ts': 'export const secret = 1\n',
        [WORK + 'server.test.ts']: "import { a } from './server'\nimport { b } from '@/modules/billing/server'\nexport const t = [a, b]\n",
        [WORK + 'ui.test.tsx']: "import type { U } from '@/modules/work-items/ui'\nexport type T = U\n",
        [WORK + '__tests__/mixed.test.ts']: "import { a } from '../server'\nimport { support } from './support'\nexport const m = [a, support]\n",
        [WORK + '__tests__/support.ts']: 'export const support = 1\n',
        [WORK + 'lib/helper.test.ts']: "import { helper } from './helper'\nexport const h = helper\n",
        [WORK + 'actions.test.ts']: "import { save } from './actions'\nimport { helper } from './lib/helper'\nexport const s = [save, helper]\n",
        [WORK + '__tests__/by-alias.test.ts']:
          "import type { Shape } from '@/modules/work-items/lib/shape'\nimport { secret } from '@/modules/billing/lib/secret'\nexport type X = [Shape, typeof secret]\n",
        [WORK + 'tests/flow.test.ts']: "import { helper } from '../lib/helper'\nexport const f = helper\n",
        [WORK + 'tests/flow-support.ts']: "import { helper } from '../lib/helper'\nexport const fs = helper\n",
        [WORK + '__mocks__/api.ts']: "import { helper } from '../lib/helper'\nexport const mock = helper\n",
        [WORK + '__tests__/side-effect.test.ts']: "import '../server'\nimport '../server/register'\n",
        [WORK + '__tests__/cjs.test.ts']: "import { a } from '../server'\nexport const h = [a, module.require('../server/helper.cjs')]\n",
        [WORK + 'domain/rules.test.ts']: "import { rule } from './rules'\nexport const r = rule\n",
        [WORK + '__tests__/domain-surface.test.ts']: "import { a } from '../server'\nimport { rule } from '../domain/rules'\nexport const ds = [a, rule]\n",
        [WORK + '__tests__/domain-private.test.ts']: "import { rule } from '../domain/rules'\nimport { helper } from '../lib/helper'\nexport const dp = [rule, helper]\n",
        [WORK + 'server/load.test.ts']: "import { a } from '../server'\nimport { load } from './load'\nexport const l = [a, load]\n",
        'src/modules/billing/server.test.ts': "import { b } from './server'\nexport const bt = b\n",
        'src/modules/billing/lib/secret.test.ts': "import { secret } from './secret'\nexport const st = secret\n",
        [ROUTE + 'x/page.tsx']: 'export default () => null\n',
        [ROUTE + 'x/page.test.tsx']: "import { helper } from '@/modules/work-items/lib/helper'\nexport const p = helper\n",
        'src/shared/thing.test.ts': "import { helper } from '@/modules/work-items/lib/helper'\nexport const th = helper\n",
      },
      [
        '== test coupling ==',
        'modules/catalog: 0 test files, 0 through surfaces, 0 domain, 0 private, 0 without a direct import from their capability',
        'modules/work-items: 13 test files, 3 through surfaces, 2 domain, 8 private, 0 without a direct import from their capability',
        '  imports private files: modules/work-items/__tests__/by-alias.test.ts (../billing/lib/secret.ts, lib/shape.ts)',
        '  imports private files: modules/work-items/__tests__/cjs.test.ts (server/helper.cjs)',
        '  imports private files: modules/work-items/__tests__/domain-private.test.ts (lib/helper.ts)',
        '  imports private files: modules/work-items/__tests__/side-effect.test.ts (server/register.ts)',
        '  imports private files: modules/work-items/actions.test.ts (lib/helper.ts)',
        '  imports private files: modules/work-items/lib/helper.test.ts (lib/helper.ts)',
        '  imports private files: modules/work-items/server/load.test.ts (server/load.ts)',
        '  imports private files: modules/work-items/tests/flow.test.ts (lib/helper.ts)',
        'modules/billing: 2 test files, 1 through surfaces, 0 domain, 1 private, 0 without a direct import from their capability',
        '  imports private files: modules/billing/lib/secret.test.ts (lib/secret.ts)',
        '15 test files: 4 through surfaces, 2 domain, 9 private, 0 without a direct import from their capability',
      ],
      [
        'imports private files: modules/work-items/server.test.ts',
        'imports private files: modules/work-items/ui.test.tsx',
        'imports private files: modules/work-items/__tests__/mixed.test.ts',
        'imports private files: modules/work-items/__tests__/support.ts',
        'imports private files: modules/work-items/tests/flow-support.ts',
        'imports private files: modules/work-items/__mocks__',
        'Card.stories.tsx',
        'user.fixture.ts',
        'imports private files: modules/work-items/domain/rules.test.ts',
        'imports private files: modules/work-items/__tests__/domain-surface.test.ts',
        'domain/rules.ts',
        'imports private files: modules/billing/server.test.ts',
        'page.test.tsx (',
        'thing.test.ts (',
      ]
    )
    expectReport(
      'a test that imports private code of another capability is private, with that capability named in the path',
      {
        [WORK + 'server.ts']: 'export const a = 1\n',
        'src/modules/billing/server.ts': 'export const b = 1\n',
        'src/modules/billing/server/helper.ts': 'export const helper = 1\n',
        'src/modules/billing/domain/rules.ts': 'export const rule = 1\n',
        [WORK + '__tests__/foreign-only.test.ts']: "import { helper } from '../../billing/server/helper'\nexport const f = helper\n",
        [WORK + '__tests__/foreign-and-surface.test.ts']:
          "import { a } from '../server'\nimport { helper } from '@/modules/billing/server/helper'\nexport const fs = [a, helper]\n",
        [WORK + '__tests__/foreign-domain.test.ts']: "import { rule } from '../../billing/domain/rules'\nexport const fd = rule\n",
        [WORK + '__tests__/foreign-surface.test.ts']: "import { b } from '../../billing/server'\nexport const fb = b\n",
        [ROUTE + 'w/page.tsx']: 'export default () => null\n',
      },
      [
        'modules/work-items: 4 test files, 0 through surfaces, 0 domain, 3 private, 1 without a direct import from their capability',
        '  imports private files: modules/work-items/__tests__/foreign-only.test.ts (../billing/server/helper.ts)',
        '  imports private files: modules/work-items/__tests__/foreign-and-surface.test.ts (../billing/server/helper.ts)',
        '  imports private files: modules/work-items/__tests__/foreign-domain.test.ts (../billing/domain/rules.ts)',
        'modules/billing: 0 test files, 0 through surfaces, 0 domain, 0 private, 0 without a direct import from their capability',
        '4 test files: 0 through surfaces, 0 domain, 3 private, 1 without a direct import from their capability',
      ],
      ['imports private files: modules/work-items/__tests__/foreign-surface.test.ts']
    )
    expectReport(
      'only a direct import of the tested capability counts toward its surfaces',
      {
        [WORK + 'server.ts']: 'export const a = 1\n',
        'src/modules/billing/server.ts': 'export const b = 1\n',
        [WORK + '__tests__/no-import.test.ts']: "import { test } from 'node:test'\ntest('x', () => {})\n",
        [WORK + '__tests__/helper-only.test.ts']: "import { fake } from './support'\nexport const f = fake\n",
        [WORK + '__tests__/support.ts']: 'export const fake = 1\n',
        [WORK + '__tests__/own.test.ts']: "import { a } from '../server'\nexport const t = a\n",
        [WORK + '__tests__/other-capability.test.ts']: "import { b } from '../../billing/server'\nexport const o = b\n",
        [ROUTE + 'z/page.tsx']: 'export default () => null\n',
      },
      [
        'modules/work-items: 4 test files, 1 through surfaces, 0 domain, 0 private, 3 without a direct import from their capability',
        'modules/billing: 0 test files, 0 through surfaces, 0 domain, 0 private, 0 without a direct import from their capability',
        '4 test files: 1 through surfaces, 0 domain, 0 private, 3 without a direct import from their capability',
      ]
    )
    expectReport(
      'a capability without tests',
      {
        [WORK + 'server.ts']: 'export const a = 1\n',
        [ROUTE + 'y/page.tsx']: 'export default () => null\n',
      },
      ['modules/work-items: 0 test files, 0 through surfaces, 0 domain, 0 private, 0 without a direct import from their capability', '0 test files: 0 through surfaces, 0 domain, 0 private, 0 without a direct import from their capability']
    )
    const profile = 'rules/architecture-contract.json'
    const current = fs.readFileSync(path.join(project, profile), 'utf8')
    const legacy = JSON.parse(current)
    const missingLists = ['providerPackages', 'serverPackages', 'channelSurfaces']
    for (const key of missingLists) delete legacy[key]
    const before = JSON.stringify(legacy)
    write(profile, before)
    const outdated = run()
    errorRuns += 1
    if (outdated.status !== 2 || !missingLists.every((key) => outdated.stderr.includes(key)) ||
        !outdated.stderr.includes('install-rules') || fs.readFileSync(path.join(project, profile), 'utf8') !== before) {
      errors.push('expected upgrade guidance and an unchanged older contract, received ' + outputOf(outdated))
    }
    write(profile, current)

    for (const [key, folder] of [['appRoot', 'src/app'], ['moduleRoot', 'src/modules'], ['sourceRoot', 'src']]) {
      const target = path.join(sandbox, folder)
      const exists = fs.existsSync(target)
      if (exists) fs.renameSync(target, target + '-saved')
      write(folder, 'regular file')
      const invalid = run(sandbox)
      errorRuns += 1
      if (invalid.status !== 2 || !invalid.stderr.includes(key) || !invalid.stderr.includes('not a directory')) {
        errors.push(key + ' as a file: expected a configuration error, received ' + outputOf(invalid))
      }
      remove(folder)
      if (exists) fs.renameSync(target + '-saved', target)
    }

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
  for (const directory of [sandbox, ...extraRoots]) fs.rmSync(directory, { recursive: true, force: true })
}

fail(errors)
console.log('module depth tool ok (' + cases + ' report cases, ' + errorRuns + ' configuration failures)')
