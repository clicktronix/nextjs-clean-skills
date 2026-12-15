#!/usr/bin/env node
// Advisory report, not a gate: where route-private code carries behaviour that a capability
// would own. Sizes are context only; no count or line total is a threshold.
// See designing-architecture/references/capability-granularity.md.
import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

import {
  loadArchitecturePaths,
  relativeParts,
  resolveEdgeTargets,
  moduleEdges,
  sourceFileAt,
  isDevelopmentArtifactDirectory,
  isDevelopmentArtifactFile,
  SOURCE_EXTENSIONS,
} from './contract-paths.mjs'

const configurationError = (message) => {
  console.error('module depth: ' + message + ' — nothing was checked')
  process.exit(2)
}

let paths
try {
  paths = loadArchitecturePaths(import.meta.url, process.argv[2])
} catch (error) {
  configurationError(error.message)
}
const { appRoot, moduleRoot, sourceRoot } = paths

const posixOf = (absolute) => relativeParts(sourceRoot, absolute)?.join('/') ?? absolute

for (const [name, root] of [['moduleRoot', moduleRoot], ['appRoot', appRoot]]) {
  if (!fs.existsSync(root)) configurationError(name + ' ' + posixOf(root) + ' does not exist')
}

const SOURCE_FILE = new RegExp('\\.(' + SOURCE_EXTENSIONS.join('|') + ')$')
// Files Next.js reads by name; whatever else sits beside them in a segment is the route's own code.
const CONVENTION_FILE = new RegExp(
  '^(page|layout|template|loading|error|global-error|not-found|forbidden|unauthorized|default|route|middleware|' +
    'opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\\.(' +
    SOURCE_EXTENSIONS.join('|') +
    ')$'
)
const QUERY_HOOKS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useMutation'])
const FETCH_OWNERS = new Set(['globalThis', 'window', 'self'])

// Production source files of the app tree. A file of a development directory or with a
// development suffix is not production, whatever it holds.
function listSources(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) return isDevelopmentArtifactDirectory(entry.name) ? [] : listSources(absolute)
    return SOURCE_FILE.test(entry.name) && !isDevelopmentArtifactFile(entry.name) ? [absolute] : []
  })
}

// A route is the segment directory above the first _-prefixed folder; a file outside one belongs
// to its own directory. Route groups and dynamic segments are part of the path.
function routeOf(file) {
  const parts = relativeParts(appRoot, file)
  const directories = parts.slice(0, -1)
  const privateAt = directories.findIndex((name) => name.startsWith('_'))
  return {
    parts: privateAt === -1 ? directories : directories.slice(0, privateAt),
    private: privateAt !== -1 || !CONVENTION_FILE.test(parts.at(-1)),
  }
}

const related = (left, right) => {
  const shared = Math.min(left.length, right.length)
  return left.slice(0, shared).every((name, index) => name === right[index])
}

const routeLabel = (parts) => posixOf(path.join(appRoot, ...parts))

function parse(file) {
  return ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
}

// What a private file does: the markers that make it behaviour rather than presentation.
function markersOf(parsed) {
  const found = new Set()
  const prologue = (statements) => {
    for (const statement of statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
      if (statement.expression.text === 'use server') found.add('use-server')
    }
  }
  const calleeName = (callee) => {
    const bare = ts.skipOuterExpressions(callee)
    if (ts.isIdentifier(bare)) return { name: bare.text, owner: null }
    if (ts.isPropertyAccessExpression(bare)) {
      const owner = ts.skipOuterExpressions(bare.expression)
      return { name: bare.name.text, owner: ts.isIdentifier(owner) ? owner.text : undefined }
    }
    return { name: null, owner: null }
  }
  prologue(parsed.statements)
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) prologue(node.body.statements)
    if (ts.isCallExpression(node)) {
      const { name, owner } = calleeName(node.expression)
      if (name === 'createContext') found.add('provider')
      else if (QUERY_HOOKS.has(name)) found.add('query-hook')
      else if (name === 'fetch' && (owner === null || FETCH_OWNERS.has(owner))) found.add('fetch')
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return found
}

const lineCount = (text) => (text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0))

function routePrivateSection() {
  const sources = listSources(appRoot)
  const routes = new Map()
  const privateFiles = new Map()
  for (const file of sources) {
    const route = routeOf(file)
    if (!route.private) continue
    const key = route.parts.join('/')
    if (!routes.has(key)) routes.set(key, { parts: route.parts, files: [], lines: 0, markers: new Map() })
    const entry = routes.get(key)
    const parsed = parse(file)
    entry.files.push(file)
    entry.lines += lineCount(parsed.text)
    privateFiles.set(file, entry)
    for (const marker of markersOf(parsed)) {
      if (!entry.markers.has(marker)) entry.markers.set(marker, [])
      entry.markers.get(marker).push(file)
    }
  }

  // The primary marker: a file under another route's subtree reads this route's private code.
  // Same route, ancestors and descendants are not another route. A specifier the resolver
  // cannot settle names no file and marks nothing.
  for (const importer of sources) {
    const from = routeOf(importer).parts
    const parsed = parse(importer)
    for (const edge of moduleEdges(parsed, { ...paths, importer })) {
      for (const resolved of resolveEdgeTargets(paths, importer, edge.specifier, edge)) {
        for (const candidate of resolved.ambiguous ?? (resolved.file ? [resolved.file] : [])) {
          const target = sourceFileAt(candidate)
          const owner = target && privateFiles.get(target)
          if (!owner || related(from, owner.parts)) continue
          if (!owner.markers.has('cross-route')) owner.markers.set('cross-route', [])
          owner.markers.get('cross-route').push([target, importer])
        }
      }
    }
  }

  const flagged = [...routes.values()].filter((route) => route.markers.size > 0)
  const lines = []
  for (const route of flagged.sort((left, right) => routeLabel(left.parts).localeCompare(routeLabel(right.parts)))) {
    lines.push(
      routeLabel(route.parts) + ': ' + route.files.length + (route.files.length === 1 ? ' private file, ' : ' private files, ') + route.lines + ' lines'
    )
    for (const [marker, hits] of route.markers) {
      for (const hit of hits) {
        lines.push(
          Array.isArray(hit)
            ? '  ' + marker + ': ' + posixOf(hit[0]) + ' imported by ' + posixOf(hit[1])
            : '  ' + marker + ': ' + posixOf(hit)
        )
      }
    }
  }
  if (flagged.length === 0) lines.push('no route-private behaviour (' + routes.size + ' routes with private code walked)')
  else lines.push(flagged.length + ' of ' + routes.size + ' routes with private code carry behaviour')
  return lines
}

// Each section is an independent report; the surface-consumption section joins this list.
const sections = [{ title: 'route-private behaviour', lines: routePrivateSection() }]

console.log('module depth advice (sizes are context, never a threshold)')
for (const section of sections) {
  console.log('')
  console.log('== ' + section.title + ' ==')
  for (const line of section.lines) console.log(line)
}
