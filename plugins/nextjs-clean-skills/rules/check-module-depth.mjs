#!/usr/bin/env node
// Advisory report, not a gate: where route-private code carries behaviour that a capability
// would own, and which names of a capability surface nobody outside it reads. Sizes are
// context only; no count or line total is a threshold.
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

const ALL = 'all'
const union = (left, right) => (left === ALL || right === ALL ? ALL : new Set([...left, ...right]))

const OUTER = [ts.isParenthesizedExpression, ts.isAsExpression, ts.isNonNullExpression, ts.isSatisfiesExpression, ts.isTypeAssertionExpression]
const outermost = (node) => {
  let current = node
  while (current.parent && OUTER.some((is) => is(current.parent))) current = current.parent
  return current
}

// The names an object binding pattern reads; a rest element or a computed key reads any.
function patternReads(pattern) {
  if (!ts.isObjectBindingPattern(pattern)) return ALL
  const names = new Set()
  for (const element of pattern.elements) {
    const key = element.propertyName ?? element.name
    if (element.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteralLike(key))) return ALL
    names.add(key.text)
  }
  return names
}

// What a value that stands for a loaded module is read for: the names, or ALL once it escapes
// (passed on, spread, returned, stored). `promise` marks the bare result of `import()`.
function valueReads(start, promise = false) {
  const node = outermost(start)
  const parent = node.parent
  if (ts.isAwaitExpression(parent) && promise) return valueReads(parent)
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    if (!promise) return new Set([parent.name.text])
    const call = outermost(parent).parent
    if (parent.name.text !== 'then' || !ts.isCallExpression(call) || ts.skipOuterExpressions(call.expression) !== parent) return ALL
    const callback = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0])
    if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return ALL
    const [parameter] = callback.parameters
    if (!parameter) return new Set()
    return ts.isIdentifier(parameter.name) ? namespaceReads(parameter.name.text, parameter.name, callback) : patternReads(parameter.name)
  }
  if (promise) return ALL
  if (ts.isElementAccessExpression(parent) && parent.expression === node) {
    const key = ts.skipOuterExpressions(parent.argumentExpression)
    return ts.isStringLiteralLike(key) ? new Set([key.text]) : ALL
  }
  if (ts.isQualifiedName(parent) && parent.left === node) return new Set([parent.right.text])
  if (ts.isVariableDeclaration(parent) && parent.initializer && outermost(parent.initializer) === node) {
    return ts.isIdentifier(parent.name) ? namespaceReads(parent.name.text, parent.name, node.getSourceFile()) : patternReads(parent.name)
  }
  return ALL
}

// Every use of a namespace binding inside `scope`. Shadowing is not modelled: a second binding of
// the same name in the scope is read as the namespace, which can only widen what is consumed.
function namespaceReads(name, declaration, scope) {
  let reads = new Set()
  const visit = (node) => {
    if (reads === ALL) return
    if (ts.isIdentifier(node) && node.text === name && node !== declaration) {
      const parent = node.parent
      if (ts.isShorthandPropertyAssignment(parent) || (ts.isExportSpecifier(parent) && (parent.propertyName ?? parent.name) === node)) {
        if (!(ts.isExportSpecifier(parent) && parent.parent.parent.moduleSpecifier)) reads = ALL
      } else if (parent.name !== node && parent.right !== node && parent.propertyName !== node) {
        reads = union(reads, valueReads(node))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(scope)
  return reads
}

// Every import form of a file with the names it reads: a name, a type, a re-export, a namespace,
// `import()` and `typeof import()`. A `require` is read like an awaited import.
function importsOf(parsed) {
  const uses = []
  const literal = (node) => {
    const bare = node && ts.skipOuterExpressions(node)
    return bare && ts.isStringLiteralLike(bare) ? bare.text : null
  }
  const push = (specifier, typeOnly, reads) => {
    if (specifier !== null) uses.push({ specifier, typeOnly, reads })
  }
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && node.importClause) {
      const clause = node.importClause
      const bindings = clause.namedBindings
      let reads = new Set(clause.name ? ['default'] : [])
      let typeOnly = clause.isTypeOnly
      if (bindings && ts.isNamespaceImport(bindings)) reads = union(reads, namespaceReads(bindings.name.text, bindings.name, parsed))
      else if (bindings) {
        reads = union(reads, new Set(bindings.elements.map((element) => (element.propertyName ?? element.name).text)))
        typeOnly ||= !clause.name && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly)
      }
      push(literal(node.moduleSpecifier), typeOnly, reads)
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const clause = node.exportClause
      const reads = clause && ts.isNamedExports(clause) ? new Set(clause.elements.map((element) => (element.propertyName ?? element.name).text)) : ALL
      push(literal(node.moduleSpecifier), node.isTypeOnly, reads)
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      push(literal(node.moduleReference.expression), node.isTypeOnly, namespaceReads(node.name.text, node.name, parsed))
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      let leftmost = node.qualifier
      while (leftmost && ts.isQualifiedName(leftmost)) leftmost = leftmost.left
      push(literal(node.argument.literal), true, leftmost ? new Set([leftmost.text]) : ALL)
    }
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const callee = ts.skipOuterExpressions(node.expression)
      if (callee.kind === ts.SyntaxKind.ImportKeyword) push(literal(node.arguments[0]), false, valueReads(node, true))
      else if (ts.isIdentifier(callee) && callee.text === 'require' && node.arguments.length === 1) {
        push(literal(node.arguments[0]), false, valueReads(node))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return uses
}

const exportModifier = (node, kind) => ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((modifier) => modifier.kind === kind)

function boundNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(element.name)))
}

// The names a file exports. `export * from` is expanded when its target is a project file;
// any other target is returned as unmeasured, since its names are not known.
function exportsOf(file, seen = new Set()) {
  const names = new Set()
  const unmeasured = []
  if (seen.has(file)) return { names, unmeasured }
  seen.add(file)
  const parsed = parse(file)
  for (const statement of parsed.statements) {
    if (ts.isExportAssignment(statement)) names.add('default')
    else if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause
      if (clause) {
        if (ts.isNamespaceExport(clause)) names.add(clause.name.text)
        else for (const element of clause.elements) names.add(element.name.text)
      } else if (ts.isStringLiteralLike(statement.moduleSpecifier)) {
        const specifier = statement.moduleSpecifier.text
        const targets = resolveEdgeTargets(paths, file, specifier, { typeOnly: statement.isTypeOnly })
        const target = targets.length === 1 && targets[0].file ? sourceFileAt(targets[0].file) : null
        if (!target) {
          unmeasured.push({ importer: file, specifier, reach: [] })
          continue
        }
        const inner = exportsOf(target, seen)
        for (const name of inner.names) if (name !== 'default') names.add(name)
        unmeasured.push(...inner.unmeasured)
      }
    } else if (exportModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      if (exportModifier(statement, ts.SyntaxKind.DefaultKeyword)) names.add('default')
      else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) boundNames(declaration.name).forEach((name) => names.add(name))
      } else if (statement.name && ts.isIdentifier(statement.name)) names.add(statement.name.text)
    }
  }
  return { names, unmeasured }
}

// Names the contract routes inward: an action or a query key used only by its own capability is
// the intended shape, not a finding.
const ROUTED_INWARD = new Set(['actions', 'query-cache'])

function surfaceConsumptionSection() {
  const publicSurfaces = new Set(paths.contract.publicSurfaces)
  const capabilityOf = (file) => {
    const parts = relativeParts(moduleRoot, file)
    return parts && parts.length > 1 ? parts[0] : null
  }

  const unmeasured = []
  const surfaces = new Map()
  for (const directory of fs.readdirSync(moduleRoot, { withFileTypes: true })) {
    if (!directory.isDirectory()) continue
    for (const entry of fs.readdirSync(path.join(moduleRoot, directory.name), { withFileTypes: true })) {
      const surface = entry.name.replace(SOURCE_FILE, '')
      if (!entry.isFile() || surface === entry.name || !publicSurfaces.has(surface) || isDevelopmentArtifactFile(entry.name)) continue
      const file = path.join(moduleRoot, directory.name, entry.name)
      const found = exportsOf(file)
      unmeasured.push(...found.unmeasured)
      surfaces.set(file, { file, capability: directory.name, surface, names: found.names, outside: new Set(), own: new Set() })
    }
  }

  // Consumers are production files of the source root: an app route, another capability, a file
  // such as proxy.ts. Tests, stories and files outside the source root consume nothing.
  for (const importer of listSources(sourceRoot)) {
    const from = capabilityOf(importer)
    for (const use of importsOf(parse(importer))) {
      const targets = []
      const reach = []
      for (const resolved of resolveEdgeTargets(paths, importer, use.specifier, { typeOnly: use.typeOnly })) {
        if (resolved.ambiguous) reach.push(...resolved.ambiguous)
        else if (resolved.file) {
          const target = sourceFileAt(resolved.file)
          if (target) targets.push(target)
          else reach.push(resolved.file)
        }
      }
      if (reach.length > 0) {
        unmeasured.push({ importer, specifier: use.specifier, reach })
        continue
      }
      for (const target of targets) {
        const surface = surfaces.get(target)
        if (!surface) continue
        const consumed = capabilityOf(target) === from ? surface.own : surface.outside
        for (const name of use.reads === ALL ? surface.names : use.reads) consumed.add(name)
      }
    }
  }

  // A capability an unmeasured import could name is not judged: the import may be the consumer.
  const unjudged = new Set(
    [...surfaces.values()]
      .filter(({ capability }) => unmeasured.some(({ reach }) => reach.some((file) => relativeParts(path.join(moduleRoot, capability), file))))
      .map(({ capability }) => capability)
  )

  const lines = []
  const totals = { outside: 0, own: 0, unconsumed: 0 }
  for (const surface of [...surfaces.values()].sort((left, right) => left.file.localeCompare(right.file))) {
    const names = [...surface.names].sort()
    const outside = names.filter((name) => surface.outside.has(name))
    const own = names.filter((name) => !surface.outside.has(name) && surface.own.has(name))
    const unconsumed = names.filter((name) => !surface.outside.has(name) && !surface.own.has(name))
    lines.push(posixOf(surface.file) + ': ' + names.length + (names.length === 1 ? ' name' : ' names'))
    if (outside.length > 0) lines.push('  consumed outside: ' + outside.join(', '))
    totals.outside += outside.length
    if (unjudged.has(surface.capability)) {
      lines.push('  not measured: an unmeasured import could reach ' + surface.capability)
      continue
    }
    if (own.length > 0 && !ROUTED_INWARD.has(surface.surface)) lines.push('  only by ' + surface.capability + ': ' + own.join(', '))
    if (unconsumed.length > 0) lines.push('  unconsumed: ' + unconsumed.join(', '))
    totals.own += own.length
    totals.unconsumed += unconsumed.length
  }
  if (surfaces.size === 0) lines.push('no capability surfaces')
  else lines.push(totals.outside + ' consumed outside, ' + totals.own + ' only by their capability, ' + totals.unconsumed + ' unconsumed (measured surfaces)')
  lines.push('unmeasured: ' + unmeasured.length + ' imports')
  for (const { importer, specifier } of unmeasured.sort((left, right) => posixOf(left.importer).localeCompare(posixOf(right.importer)))) {
    lines.push('  ' + posixOf(importer) + ': ' + specifier)
  }
  return lines
}

const sections = [
  { title: 'route-private behaviour', lines: routePrivateSection() },
  { title: 'surface consumption', lines: surfaceConsumptionSection() },
]

console.log('module depth advice (sizes are context, never a threshold)')
for (const section of sections) {
  console.log('')
  console.log('== ' + section.title + ' ==')
  for (const line of section.lines) console.log(line)
}
