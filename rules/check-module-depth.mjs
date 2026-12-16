#!/usr/bin/env node
// Advisory report, not a gate: where route-private code carries behaviour that a capability
// would own, which names of a capability surface nobody outside it reads, and which capability
// tests import private files. Sizes are context only; no count or line total is a threshold.
// See designing-architecture/references/placement/capability-granularity.md.
import fs from 'node:fs'
import { isBuiltin } from 'node:module'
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
  requireTarget,
} from './contract-paths.mjs'

const configurationError = (message) => {
  console.error('module depth: ' + message + ' — nothing was checked')
  process.exit(2)
}

let loaded
try {
  loaded = loadArchitecturePaths(import.meta.url, process.argv[2])
} catch (error) {
  configurationError(error.message)
}

for (const name of ['sourceRoot', 'moduleRoot', 'appRoot']) {
  const label = name + ' ' + path.relative(loaded.projectRoot, loaded[name])
  const stat = fs.statSync(loaded[name], { throwIfNoEntry: false })
  if (!stat) configurationError(label + ' does not exist')
  if (!stat.isDirectory()) configurationError(label + ' is not a directory')
}

// A path as the file system names it: a link spelled one way by the project root and another by a
// resolved import must find the same file. A path that does not exist keeps its tail; a trailing
// separator, which names a directory, is kept.
const realLocations = new Map()
function realpath(location) {
  if (!realLocations.has(location)) {
    const tail = []
    let existing = location
    let real = location
    while (true) {
      try {
        real = path.join(fs.realpathSync(existing), ...tail.reverse())
        break
      } catch {
        const parent = path.dirname(existing)
        if (parent === existing) break
        tail.push(path.basename(existing))
        existing = parent
      }
    }
    realLocations.set(location, real.endsWith(path.sep) || !location.endsWith(path.sep) ? real : real + path.sep)
  }
  return realLocations.get(location)
}

// Roots are real once, so every file the walk names and every target an import resolves to compare equal.
const paths = { ...loaded, sourceRoot: realpath(loaded.sourceRoot), moduleRoot: realpath(loaded.moduleRoot), appRoot: realpath(loaded.appRoot) }
const { appRoot, moduleRoot, sourceRoot } = paths

const posixOf = (absolute) => relativeParts(sourceRoot, absolute)?.join('/') ?? absolute
const compare = (left, right) => (left < right ? -1 : left > right ? 1 : 0)

// The file a resolved path names, as the file system names it.
function sourceTarget(candidate) {
  const target = sourceFileAt(candidate)
  return target && realpath(target)
}

const SOURCE_FILE = new RegExp('\\.(' + SOURCE_EXTENSIONS.join('|') + ')$')
// A declaration beside a JavaScript file names the same surface: `server.d.ts` is `server`, as in
// eslint-boundaries.mjs. Only a real declaration suffix does; `server.d.js` is a file called `server.d`.
const DECLARATION_FILE = /\.d\.[cm]?ts$/
const surfaceNameOf = (fileName) =>
  DECLARATION_FILE.test(fileName) ? fileName.replace(DECLARATION_FILE, '') : SOURCE_FILE.test(fileName) ? fileName.replace(SOURCE_FILE, '') : null
// Files Next.js reads by name; whatever else sits beside them in a segment is the route's own code.
const CONVENTION_FILE = new RegExp(
  '^(page|layout|template|loading|error|global-error|global-not-found|not-found|forbidden|unauthorized|default|route|' +
    '(opengraph-image|twitter-image|icon|apple-icon)\\d*|sitemap|robots|manifest)\\.(' +
    SOURCE_EXTENSIONS.join('|') +
    ')$'
)
const QUERY_HOOKS = new Set(['useQuery', 'useSuspenseQuery', 'useInfiniteQuery', 'useMutation'])
const FETCH_OWNERS = new Set(['globalThis', 'window', 'self'])
const MARKER_CALLEES = new Set(['createContext', 'fetch', ...QUERY_HOOKS])

// Directories no walk enters: dependencies, build output, caches. The set is the one of
// check-database-resources.mjs, which is its source of truth; `__tests__` is left out because a
// development directory is walked, as the tests of a capability.
const IGNORED_SOURCE_DIRECTORIES = new Set([
  '.git',
  '.cache',
  '.next',
  '.turbo',
  '.vercel',
  'coverage',
  'dist',
  'generated',
  'node_modules',
  'out',
])
const UNAMBIGUOUS_DEVELOPMENT_DIRECTORY = /^__.+__$/

// An immediate child of moduleRoot is a capability, and a segment of a route is a route, whatever
// the name: a capability or a route may be called `tests` or `out`. Inside a `_` folder a
// route has no segments.
function isRouteSegment(parent, name) {
  const parts = relativeParts(appRoot, path.join(parent, name))
  return parts !== null && parts.length > 0 && parts.every((part) => !part.startsWith('_'))
}

const isStructural = (parent, name) => parent === moduleRoot || isRouteSegment(parent, name)

// A dot-directory is tooling, a cache or build output, except where it is a route segment:
// `app/.well-known` is a route. The names above are skipped wherever they sit, a dot-name even
// as a segment; the others are skipped unless they name a capability or a route.
function isIgnoredDirectory(parent, name) {
  if (name === 'node_modules') return true
  if (name.startsWith('.')) return IGNORED_SOURCE_DIRECTORIES.has(name) || !isRouteSegment(parent, name)
  return IGNORED_SOURCE_DIRECTORIES.has(name) && !isStructural(parent, name)
}

// Only `__tests__`-like names are development directories everywhere; `tests`, `mocks` and
// `fixtures` are development directories unless they name a capability or a route.
function isDevelopmentDirectory(parent, name) {
  if (!isDevelopmentArtifactDirectory(name)) return false
  if (parent === moduleRoot) return false
  return UNAMBIGUOUS_DEVELOPMENT_DIRECTORY.test(name) || !isRouteSegment(parent, name)
}

// Every source file of the source root, with whether it is development support: a file with a
// development suffix, or one inside a development directory.
function walk(directory, insideDevelopment = false) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      if (isIgnoredDirectory(directory, entry.name)) return []
      return walk(absolute, insideDevelopment || isDevelopmentDirectory(directory, entry.name))
    }
    if (!SOURCE_FILE.test(entry.name)) return []
    return [{ file: absolute, development: insideDevelopment || isDevelopmentArtifactFile(entry.name) }]
  })
}

const inventory = walk(sourceRoot)

// Production source files under `root`. A file of a development directory or with a development
// suffix is not production, whatever it holds.
const listSources = (root) =>
  inventory.filter(({ file, development }) => !development && relativeParts(root, file) !== null).map(({ file }) => file)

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

const advisorEdges = (parsed) => moduleEdges(parsed, { ...paths, splitInlineTypes: true }, loadsCommonJs)

// On a CommonJS assignment TypeScript can bind the whole access to the exported property.
// Resolve the receiver in its lexical scope to distinguish Node's bindings from local values.
function commonJsBinding(identifier) {
  const source = identifier.getSourceFile()
  const flags = ts.SymbolFlags.Value | ts.SymbolFlags.Alias
  const symbol = checkerOf(source).resolveName(identifier.text, identifier, flags, false)
  // JavaScript also has a synthetic require with no lexical declaration.
  return !symbol?.declarations?.length || symbol.valueDeclaration === source || Boolean(symbol.flags & ts.SymbolFlags.ModuleExports)
}

function loadsCommonJs(expression, literal) {
  const callee = ts.skipOuterExpressions(expression)
  return requireTarget(callee, literal) && commonJsBinding(ts.isIdentifier(callee) ? callee : callee.expression)
}

function memberName(access) {
  if (ts.isPropertyAccessExpression(access)) return access.name.text
  if (!ts.isElementAccessExpression(access)) return null
  const key = ts.skipOuterExpressions(access.argumentExpression)
  return ts.isStringLiteralLike(key) ? key.text : null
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
  // A callee is matched through the binding it resolves to: the member an import or a destructuring
  // took (not the local spelling), no name when a parameter or a local function of the same spelling
  // shadows it, else its own spelling (a global, or a name bound whole from a module). Only a
  // spelling that a binding could rename to a marker, or that is a marker itself, asks the checker.
  const renameable = new Set()
  const collect = (node) => {
    if (ts.isImportSpecifier(node)) renameable.add(node.name.text)
    else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) renameable.add(node.name.text)
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const access = ts.skipOuterExpressions(node.initializer)
      if (ts.isIdentifier(access) || ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) renameable.add(node.name.text)
    }
    ts.forEachChild(node, collect)
  }
  collect(parsed)
  const declarationOf = (identifier) => checkerOf(parsed).getSymbolAtLocation(identifier)?.declarations?.[0]
  // A property key spelled out: `name`, `'name'` or `['name']`; a computed key that varies has none.
  const keyName = (key) => {
    const spelled = ts.isComputedPropertyName(key) ? ts.skipOuterExpressions(key.expression) : key
    const literal = ts.isStringLiteralLike(spelled) || (!ts.isComputedPropertyName(key) && ts.isIdentifier(spelled))
    return literal ? spelled.text : null
  }
  // A value that comes out of a module: a `require()` or `import()` call, a member of one, or of a
  // name bound that way (an import or a require-bound variable).
  const fromModule = (expression, depth = 0) => {
    const node = ts.skipOuterExpressions(expression)
    if (ts.isAwaitExpression(node)) return fromModule(node.expression, depth)
    if (ts.isCallExpression(node)) {
      const callee = ts.skipOuterExpressions(node.expression)
      const literal = (argument) => (argument && ts.isStringLiteralLike(ts.skipOuterExpressions(argument)) ? ts.skipOuterExpressions(argument).text : null)
      return callee.kind === ts.SyntaxKind.ImportKeyword || loadsCommonJs(callee, literal)
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return fromModule(node.expression, depth)
    if (!ts.isIdentifier(node) || depth > 8) return false
    let declaration = declarationOf(node)
    while (declaration && ts.isBindingElement(declaration)) declaration = declaration.parent.parent
    if (!declaration) return false
    if (ts.isVariableDeclaration(declaration)) return Boolean(declaration.initializer) && fromModule(declaration.initializer, depth + 1)
    return ts.isImportClause(declaration) || ts.isNamespaceImport(declaration) || ts.isImportSpecifier(declaration) || ts.isImportEqualsDeclaration(declaration)
  }
  // The global object: `globalThis`, `window` or `self` that no declaration of this file hides, or a
  // variable that holds one.
  const fromGlobal = (expression, depth = 0) => {
    const node = ts.skipOuterExpressions(expression)
    if (!ts.isIdentifier(node) || depth > 8) return false
    const declaration = declarationOf(node)
    if (!declaration) return FETCH_OWNERS.has(node.text)
    return ts.isVariableDeclaration(declaration) && Boolean(declaration.initializer) && fromGlobal(declaration.initializer, depth + 1)
  }
  const boundName = (identifier, seen = new Set()) => {
    if (!MARKER_CALLEES.has(identifier.text) && !renameable.has(identifier.text)) return identifier.text
    const declaration = declarationOf(identifier)
    if (!declaration) return identifier.text
    if (ts.isImportSpecifier(declaration)) return (declaration.propertyName ?? declaration.name).text
    // The member a local variable stands for, and the value it is read from. A binding that is not
    // a member of a value (an array element, a rest, a varying key) stands for no name.
    let member = null
    let source = null
    let owner = declaration
    if (ts.isBindingElement(declaration)) {
      const pattern = declaration.parent
      if (ts.isObjectBindingPattern(pattern) && !declaration.dotDotDotToken) member = keyName(declaration.propertyName ?? declaration.name)
      owner = pattern.parent
      source = ts.isVariableDeclaration(owner) ? owner.initializer : null
      while (ts.isBindingElement(owner)) owner = owner.parent.parent
    } else if (ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const access = ts.skipOuterExpressions(declaration.initializer)
      if (ts.isIdentifier(access)) {
        if (seen.has(declaration)) return null
        seen.add(declaration)
        return boundName(access, seen)
      }
      if (ts.isPropertyAccessExpression(access)) [member, source] = [access.name.text, access.expression]
      else if (ts.isElementAccessExpression(access) && ts.isStringLiteralLike(ts.skipOuterExpressions(access.argumentExpression))) {
        ;[member, source] = [ts.skipOuterExpressions(access.argumentExpression).text, access.expression]
      }
    }
    // A local of the same spelling hides the marker, whatever declares it, unless the variable
    // holds a member of a module or of the global object.
    if (ts.isVariableDeclaration(owner)) {
      if (!owner.initializer) return null
      if (ts.isBindingElement(declaration) && member === null) return null
      if (fromModule(owner.initializer)) return member ?? identifier.text
      return member !== null && source && fromGlobal(source) ? member : null
    }
    const shadowed =
      ts.isParameter(declaration) ||
      ts.isParameter(owner) ||
      ts.isFunctionDeclaration(declaration) ||
      ts.isFunctionExpression(declaration) ||
      ts.isClassDeclaration(declaration) ||
      ts.isClassExpression(declaration)
    return shadowed ? null : identifier.text
  }
  const calleeName = (callee) => {
    const bare = ts.skipOuterExpressions(callee)
    if (ts.isIdentifier(bare)) return boundName(bare)
    const name = memberName(bare)
    if (!MARKER_CALLEES.has(name)) return null
    const owner = ts.skipOuterExpressions(bare.expression)
    if (name === 'fetch') return fromGlobal(owner) ? name : null
    // An imported namespace (or a global such as React) can carry a marker. A local UI object cannot.
    return fromModule(owner) || (ts.isIdentifier(owner) && !declarationOf(owner)) ? name : null
  }
  prologue(parsed.statements)
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) prologue(node.body.statements)
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression)
      if (name === 'createContext') found.add('provider')
      else if (QUERY_HOOKS.has(name)) found.add('query-hook')
      else if (name === 'fetch') found.add('fetch')
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return found
}

const lineCount = (text) => (text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0))

const isGroup = (name) => /^\(.+\)$/.test(name)

// The child subtree an importer sits in, below the route that owns the private code it reads: the
// path down to the first segment that is a URL segment, since a route group is not one.
function subtreeOf(below) {
  const named = below.findIndex((name) => !isGroup(name))
  return below.slice(0, named === -1 ? below.length : named + 1).join('/')
}

function routePrivateSection() {
  const sources = listSources(appRoot)
  const routes = new Map()
  const privateFiles = new Map()
  const routeAt = (parts) => {
    const key = parts.join('/')
    if (!routes.has(key)) routes.set(key, { parts, files: [], lines: 0, markers: new Map(), convention: new Map() })
    return routes.get(key)
  }
  const note = (markers, marker, hit) => {
    if (!markers.has(marker)) markers.set(marker, new Map())
    markers.get(marker).set(hit.text, hit)
  }
  for (const file of sources) {
    const route = routeOf(file)
    const entry = routeAt(route.parts)
    const parsed = parse(file)
    if (route.private) {
      entry.files.push(file)
      entry.lines += lineCount(parsed.text)
      privateFiles.set(realpath(file), entry)
      for (const marker of markersOf(parsed)) note(entry.markers, marker, { text: posixOf(file) })
    } else {
      const found = markersOf(parsed)
      if (found.size > 0) entry.convention.set(path.basename(file), found)
    }
  }

  // The primary marker: a file under another route's subtree reads this route's private code.
  // Same route and ancestors are not another route. A descendant is the route's own subtree, unless
  // two or more child subtrees read private code of their ancestor: that code is hoisted reuse.
  // A specifier the resolver cannot settle names no file and marks nothing.
  const readers = new Map()
  for (const importer of sources) {
    const from = routeOf(importer).parts
    const parsed = parse(importer)
    for (const edge of advisorEdges(parsed)) {
      for (const resolved of resolveEdgeTargets(paths, importer, edge.specifier, edge)) {
        for (const candidate of resolved.ambiguous ?? (resolved.file ? [resolved.file] : [])) {
          const target = sourceTarget(candidate)
          const owner = target && privateFiles.get(target)
          if (!owner) continue
          if (!related(from, owner.parts)) {
            note(owner.markers, 'cross-route', { text: posixOf(target) + ' imported by ' + posixOf(importer) })
          } else if (from.length > owner.parts.length) {
            if (!readers.has(target)) readers.set(target, { owner, subtrees: new Map() })
            const subtree = subtreeOf(from.slice(owner.parts.length))
            const importers = readers.get(target).subtrees
            if (!importers.has(subtree)) importers.set(subtree, new Set())
            importers.get(subtree).add(posixOf(importer))
          }
        }
      }
    }
  }
  for (const [target, { owner, subtrees }] of readers) {
    if (subtrees.size < 2) continue
    const importers = [...subtrees.values()].flatMap((files) => [...files]).sort(compare)
    note(owner.markers, 'hoisted', { text: posixOf(target) + ' imported by ' + importers.join(', ') })
  }

  const withPrivateCode = [...routes.values()].filter((route) => route.files.length > 0)
  const withBehaviour = withPrivateCode.filter((route) => route.markers.size > 0)
  const withConvention = [...routes.values()].filter((route) => route.convention.size > 0)
  const lines = []
  const flagged = [...routes.values()].filter((route) => route.markers.size > 0 || route.convention.size > 0)
  for (const route of flagged.sort((left, right) => compare(routeLabel(left.parts), routeLabel(right.parts)))) {
    lines.push(
      routeLabel(route.parts) + ': ' + route.files.length + (route.files.length === 1 ? ' private file, ' : ' private files, ') + route.lines + ' lines'
    )
    for (const marker of [...route.markers.keys()].sort(compare)) {
      for (const text of [...route.markers.get(marker).keys()].sort(compare)) lines.push('  ' + marker + ': ' + text)
    }
    if (route.convention.size > 0) {
      const files = [...route.convention.entries()]
        .sort(([left], [right]) => compare(left, right))
        .map(([file, markers]) => file + ' (' + [...markers].sort(compare).join(', ') + ')')
      lines.push('  in convention files: ' + files.join(', '))
    }
  }
  if (withBehaviour.length === 0) lines.push('no route-private behaviour (' + withPrivateCode.length + ' routes with private code walked)')
  else lines.push(withBehaviour.length + ' of ' + withPrivateCode.length + ' routes with private code carry behaviour')
  if (withConvention.length > 0) {
    lines.push(withConvention.length + (withConvention.length === 1 ? ' route carries' : ' routes carry') + ' markers in convention files')
  }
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

// The names an object binding pattern reads; a rest element or a computed key reads any, unless the
// key is a string literal: `{ ['used']: x }` reads `used`, as `ns['used']` does.
function patternReads(pattern) {
  // An assignment has an object literal on the left, a declaration has a binding pattern.
  const elements = ts.isObjectBindingPattern(pattern) ? pattern.elements : ts.isObjectLiteralExpression(pattern) ? pattern.properties : null
  if (!elements) return ALL
  const names = new Set()
  for (const element of elements) {
    if (ts.isSpreadAssignment(element) || element.dotDotDotToken) return ALL
    const key = element.propertyName ?? element.name
    const computed = ts.isComputedPropertyName(key)
    const spelled = computed ? ts.skipOuterExpressions(key.expression) : key
    if (!(computed ? ts.isStringLiteralLike(spelled) : ts.isIdentifier(spelled) || ts.isStringLiteralLike(spelled))) return ALL
    names.add(spelled.text)
  }
  return names
}

// One checker per file, over that file alone: it binds the names of the file and resolves nothing
// else, so two identifiers are one binding exactly when TypeScript's own scoping says so.
const checkers = new WeakMap()
function checkerOf(sourceFile) {
  if (!checkers.has(sourceFile)) {
    const host = {
      getSourceFile: (name) => (name === sourceFile.fileName ? sourceFile : undefined),
      getDefaultLibFileName: () => 'lib.d.ts',
      writeFile() {},
      getCurrentDirectory: () => path.dirname(sourceFile.fileName),
      getCanonicalFileName: (name) => name,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      fileExists: (name) => name === sourceFile.fileName,
      readFile: () => undefined,
    }
    const options = { noLib: true, noResolve: true, types: [], allowJs: true }
    checkers.set(sourceFile, ts.createProgram({ rootNames: [sourceFile.fileName], options, host }).getTypeChecker())
  }
  return checkers.get(sourceFile)
}

const isExportedVariable = (declaration) =>
  ts.isVariableDeclarationList(declaration.parent) &&
  ts.isVariableStatement(declaration.parent.parent) &&
  exportModifier(declaration.parent.parent, ts.SyntaxKind.ExportKeyword)

// Both a namespace query and an import type can select a single exported key.
function indexedTypeReads(type) {
  while (ts.isParenthesizedTypeNode(type.parent)) type = type.parent
  const parent = type.parent
  if (!ts.isIndexedAccessTypeNode(parent) || parent.objectType !== type) return ALL
  const names = new Set()
  const collect = (key) => {
    if (ts.isParenthesizedTypeNode(key)) return collect(key.type)
    if (ts.isUnionTypeNode(key)) return key.types.every(collect)
    if (!ts.isLiteralTypeNode(key) || !ts.isStringLiteralLike(key.literal)) return false
    names.add(key.literal.text)
    return true
  }
  return collect(parent.indexType) ? names : ALL
}

function discardsResult(expression) {
  const node = outermost(expression)
  const parent = node.parent
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    return parent.left === node || discardsResult(parent)
  }
  if (ts.isForStatement(parent)) return parent.initializer === node || parent.incrementor === node
  return ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)
}

// What a value that stands for a loaded module is read for: the names, or ALL once it escapes
// (passed on, spread, returned, stored, assigned, exported). `promise` marks the bare result of
// `import()`, which is read through `await`, `.then()` or a local it is bound to.
function valueReads(start, promise = false) {
  const node = outermost(start)
  const parent = node.parent
  if (discardsResult(node)) return new Set()
  // Only the last operand of a sequence can supply a value to its enclosing expression.
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.CommaToken) return valueReads(parent, promise)
  if (ts.isAwaitExpression(parent) && promise) return valueReads(parent)
  if ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && parent.expression === node) {
    const name = memberName(parent)
    if (!promise) return name === null ? ALL : new Set([name])
    const call = outermost(parent).parent
    if (name !== 'then' || !ts.isCallExpression(call) || ts.skipOuterExpressions(call.expression) !== parent) return ALL
    const callback = call.arguments[0] && ts.skipOuterExpressions(call.arguments[0])
    if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return ALL
    const [parameter] = callback.parameters
    if (!parameter) return new Set()
    return ts.isIdentifier(parameter.name) ? bindingReads(parameter.name, callback) : patternReads(parameter.name)
  }
  const bound = ts.isVariableDeclaration(parent) && parent.initializer && outermost(parent.initializer) === node
  if (bound && ts.isIdentifier(parent.name) && !isExportedVariable(parent)) {
    return bindingReads(parent.name, node.getSourceFile(), promise)
  }
  if (promise) return ALL
  if (ts.isBinaryExpression(parent) && parent.right === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && discardsResult(parent)) {
    return patternReads(ts.skipOuterExpressions(parent.left))
  }
  if (ts.isTypeQueryNode(parent) && parent.exprName === node) return indexedTypeReads(parent)
  if (ts.isQualifiedName(parent) && parent.left === node) return new Set([parent.right.text])
  if (bound && !ts.isIdentifier(parent.name)) return patternReads(parent.name)
  return ALL
}

// Declarations whose reads are being worked out: a declaration met again while it is open refers
// back to itself, and what it reads cannot be bounded.
const reading = new Set()

// Every use of the binding `declaration` names, found inside `scope`: an identifier is a use only
// when it resolves to the same binding, so a parameter or a local of the same name in another
// scope, and a property of that name, are not. `promise` marks a binding that holds the bare
// result of `import()`.
function bindingReads(declaration, scope, promise = false) {
  if (reading.has(declaration)) return ALL
  reading.add(declaration)
  try {
    const checker = checkerOf(declaration.getSourceFile())
    const symbol = checker.getSymbolAtLocation(declaration)
    // The name of an export specifier is the exported spelling, not a use; its local name, when the
    // list has no `from`, resolves through the specifier to the binding it exports.
    const refersTo = (node) => {
      const parent = node.parent
      if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) return checker.getShorthandAssignmentValueSymbol(parent) === symbol
      if (ts.isExportSpecifier(parent)) {
        return !parent.parent.parent.moduleSpecifier && (parent.propertyName ?? parent.name) === node && checker.getExportSpecifierLocalTargetSymbol(parent) === symbol
      }
      return checker.getSymbolAtLocation(node) === symbol
    }
    let reads = new Set()
    const visit = (node) => {
      if (reads === ALL) return
      if (ts.isIdentifier(node) && node.text === declaration.text && node !== declaration && refersTo(node)) {
        const parent = node.parent
        if (ts.isShorthandPropertyAssignment(parent) || ts.isExportSpecifier(parent)) reads = ALL
        else reads = union(reads, valueReads(node, promise))
      }
      ts.forEachChild(node, visit)
    }
    visit(scope)
    return reads
  } finally {
    reading.delete(declaration)
  }
}

// Every import form of a file with the names it reads: a name, a type, a re-export, a namespace,
// `import()` and `typeof import()`. A `require` is read like an awaited import.
function importsOf(parsed) {
  const uses = []
  const literal = (node) => {
    const bare = node && ts.skipOuterExpressions(node)
    return bare && ts.isStringLiteralLike(bare) ? bare.text : null
  }
  const push = (specifier, typeOnly, reads, star = false, declaration) => {
    if (specifier !== null) uses.push({ specifier, typeOnly: typeOnly || parsed.isDeclarationFile, reads, star, declaration })
  }
  const pushNamed = (specifier, clause, declarationTypeOnly, hasDefault = false) => {
    const typeOnly = declarationTypeOnly || parsed.isDeclarationFile
    const types = new Set()
    const values = new Set()
    if (hasDefault) (typeOnly ? types : values).add('default')
    for (const element of clause.elements) {
      (typeOnly || element.isTypeOnly ? types : values).add((element.propertyName ?? element.name).text)
    }
    if (typeOnly || types.size > 0) push(specifier, true, types, false, clause)
    if (!typeOnly && (values.size > 0 || types.size === 0 || paths.verbatimModuleSyntax)) push(specifier, false, values, false, clause)
  }
  const visit = (node) => {
    // Every import form is a use, even one that names nothing: `import './x'` loads the module.
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const bindings = clause?.namedBindings
      const specifier = literal(node.moduleSpecifier)
      if (bindings && ts.isNamedImports(bindings)) pushNamed(specifier, bindings, clause.isTypeOnly, Boolean(clause.name))
      else {
        const direct = new Set(clause?.name ? ['default'] : [])
        const reads = bindings ? union(direct, bindingReads(bindings.name, parsed)) : direct
        push(specifier, Boolean(clause?.isTypeOnly), reads)
      }
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const clause = node.exportClause
      const specifier = literal(node.moduleSpecifier)
      if (clause && ts.isNamedExports(clause)) pushNamed(specifier, clause, node.isTypeOnly)
      else push(specifier, node.isTypeOnly, ALL, !clause)
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const reads = exportModifier(node, ts.SyntaxKind.ExportKeyword) ? ALL : bindingReads(node.name, parsed)
      push(literal(node.moduleReference.expression), node.isTypeOnly, reads)
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      let leftmost = node.qualifier
      while (leftmost && ts.isQualifiedName(leftmost)) leftmost = leftmost.left
      push(literal(node.argument.literal), true, leftmost ? new Set([leftmost.text]) : indexedTypeReads(node))
    }
    if (ts.isCallExpression(node) && node.arguments.length >= 1) {
      const callee = ts.skipOuterExpressions(node.expression)
      const loadsImport = callee.kind === ts.SyntaxKind.ImportKeyword
      if (loadsImport || (loadsCommonJs(callee, literal) && node.arguments.length === 1)) {
        const specifier = literal(node.arguments[0])
        if (specifier === null) uses.push({ computed: { call: loadsImport ? 'import' : 'require', argument: node.arguments[0] } })
        else push(specifier, false, loadsImport ? valueReads(node, true) : valueReads(node))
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

// A CommonJS file: a `.cjs` file, a TypeScript `export =`, or one with no ES module syntax that
// assigns `exports` or `module.exports`. `import x = require()` is CommonJS too, not ES module syntax.
// Its names are not extracted: the report measures ES module surfaces only.
function isCommonJs(file) {
  if (path.extname(file) === '.cjs') return true
  const parsed = parse(file)
  if (parsed.statements.some((statement) => ts.isExportAssignment(statement) && statement.isExportEquals)) return true
  const esm = parsed.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.isImportEqualsDeclaration(statement) && !ts.isExternalModuleReference(statement.moduleReference)) ||
      exportModifier(statement, ts.SyntaxKind.ExportKeyword)
  )
  if (esm) return false
  // Only a write to the export object counts. A property label or module.require() does not.
  const exportTarget = (expression) => {
    let node = ts.skipOuterExpressions(expression)
    let key
    while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      key = memberName(node)
      node = ts.skipOuterExpressions(node.expression)
    }
    if (!ts.isIdentifier(node) || !(node.text === 'exports' || (node.text === 'module' && key === 'exports'))) return false
    return commonJsBinding(node)
  }
  const writesExportObject = (call) => {
    const callee = ts.skipOuterExpressions(call.expression)
    const method = memberName(callee)
    if (!['assign', 'defineProperties', 'defineProperty'].includes(method)) return false
    if (call.arguments.length < (method === 'defineProperty' ? 3 : 2)) return false
    const owner = ts.skipOuterExpressions(callee.expression)
    if (!ts.isIdentifier(owner) || owner.text !== 'Object' || !exportTarget(call.arguments[0])) return false
    return !checkerOf(parsed).resolveName('Object', owner, ts.SymbolFlags.Value | ts.SymbolFlags.Alias, false)
  }
  const assigns = (node) => {
    if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind) && exportTarget(node.left)) return true
    if (ts.isCallExpression(node) && writesExportObject(node)) return true
    return Boolean(ts.forEachChild(node, assigns))
  }
  return assigns(parsed)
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
        const target = targets.length === 1 && targets[0].file ? sourceTarget(targets[0].file) : null
        if (!target) {
          unmeasured.push({ importer: file, specifier, reach: [], prefixes: [] })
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

// Read until the first dynamic part. A bounded walk stops cyclic or exponentially repeated
// bindings without evaluating arbitrary application code.
function fixedPrefix(argument) {
  let prefix = ''
  let budget = 128
  const append = (expression) => {
    if (--budget < 0) return false
    const node = ts.skipOuterExpressions(expression)
    if (ts.isStringLiteralLike(node)) {
      prefix += node.text
      return true
    }
    if (ts.isTemplateExpression(node)) {
      prefix += node.head.text
      for (const { expression, literal } of node.templateSpans) {
        if (!append(expression)) return false
        prefix += literal.text
      }
      return true
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return append(node.left) && append(node.right)
    }
    if (!ts.isIdentifier(node)) return false
    const binding = checkerOf(node.getSourceFile()).getSymbolAtLocation(node)?.valueDeclaration
    if (!binding || !ts.isVariableDeclaration(binding) || !binding.initializer || !(binding.parent.flags & ts.NodeFlags.Const)) return false
    return append(binding.initializer)
  }
  const complete = append(argument)
  return { prefix, complete }
}

// Place the fixed part of a computed import that can still vary as a specifier would be placed:
// relative to the importer, absolute, through a contract alias, through a `paths` mapping of the
// project's compiler options, or through its `baseUrl`. A mapping gives one place per target. A
// prefix shorter than a mapping's fixed part could still grow into it, and leads to its target.
// Nothing when nothing is fixed or the prefix names a package, which no capability can be.
function staticPrefixes(prefix, importer) {
  if (prefix === '') return []
  const place = (base, text, directory = text.endsWith('/')) => realpath(path.resolve(base, text) + (directory ? path.sep : ''))
  if (prefix.startsWith('.')) return [place(path.dirname(importer), prefix, prefix.endsWith('/'))]
  if (path.isAbsolute(prefix)) return [place(prefix, '', prefix.endsWith('/'))]
  const { baseUrl, pathsBasePath, paths: mappings = {} } = paths.compilerOptions
  const base = baseUrl ?? pathsBasePath ?? paths.projectRoot
  // Every spelling that maps a name to a place, as one list. A contract alias and a `paths` pattern
  // with a star carry what follows their fixed part into the target; an exact `paths` key matches
  // that one specifier and nothing longer.
  const expansions = [
    ...paths.importAliases.map(([name, target]) => ({ fixed: name, exact: false, base: target, head: '', star: true })),
    ...Object.entries(mappings).flatMap(([pattern, targets]) => {
      const at = pattern.indexOf('*')
      return targets.map((target) => {
        const targetStar = target.indexOf('*')
        return {
          fixed: at === -1 ? pattern : pattern.slice(0, at),
          suffix: at === -1 ? '' : pattern.slice(at + 1),
          exact: at === -1,
          base,
          head: targetStar === -1 ? target : target.slice(0, targetStar),
          tail: targetStar === -1 ? '' : target.slice(targetStar + 1),
          star: targetStar !== -1,
        }
      })
    }),
  ]
  const places = []
  for (const expansion of expansions) {
    const { fixed, exact, head, star, suffix = '', tail = '' } = expansion
    if (exact ? prefix === fixed : prefix.startsWith(fixed)) {
      const capture = prefix.slice(fixed.length)
      // The fixed text may already include part of a wildcard's suffix. For sales- plus
      // a variable matching *-server, both sales and a longer sales-* name are possible.
      for (let size = 1; star && size <= Math.min(capture.length, suffix.length); size++) {
        if (capture.endsWith(suffix.slice(0, size))) {
          places.push(place(expansion.base, head + capture.slice(0, -size) + tail))
        }
      }
      const text = star ? head + capture : head
      places.push(place(expansion.base, text, text.endsWith('/') || (star && prefix.endsWith('/'))))
    } else if (fixed.startsWith(prefix)) places.push(place(expansion.base, head, star && (head === '' || head.endsWith('/'))))
  }
  if (baseUrl) places.push(place(baseUrl, prefix))
  return places
}

// A bare spelling the resolver could not settle can still reach the paths and baseUrl destinations.
// TypeScript uses the exact mapping first, otherwise the matching pattern with the longest prefix.
function unresolvedCompilerTargets(specifier) {
  if (specifier.startsWith('.') || path.isAbsolute(specifier) || isBuiltin(specifier)) return []
  const { baseUrl, pathsBasePath, paths: mappings = {} } = paths.compilerOptions
  const base = baseUrl ?? pathsBasePath ?? paths.projectRoot
  let destinations = Object.hasOwn(mappings, specifier) ? mappings[specifier] : undefined
  let captured = null
  if (!destinations) {
    let longest = -1
    for (const [pattern, targets] of Object.entries(mappings)) {
      const star = pattern.indexOf('*')
      if (star <= longest || pattern.indexOf('*', star + 1) !== -1) continue
      const prefix = pattern.slice(0, star)
      const suffix = pattern.slice(star + 1)
      if (specifier.length < prefix.length + suffix.length || !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue
      longest = star
      destinations = targets
      captured = specifier.slice(prefix.length, specifier.length - suffix.length)
    }
  }
  const candidates = (destinations ?? []).map((target) =>
    realpath(path.resolve(base, captured === null ? target : target.replace('*', () => captured)))
  )
  if (baseUrl) {
    const candidate = realpath(path.resolve(baseUrl, specifier))
    if (relativeParts(sourceRoot, candidate) !== null) candidates.push(candidate)
  }
  return candidates
}

function locateImport(importer, specifier, typeOnly = false) {
  const targets = []
  const reach = []
  for (const resolved of resolveEdgeTargets(paths, importer, specifier, { typeOnly })) {
    if (resolved.ambiguous) reach.push(...resolved.ambiguous.map(realpath))
    else if (resolved.file) {
      const target = sourceTarget(resolved.file)
      if (target) targets.push(target)
      else reach.push(realpath(resolved.file), ...unresolvedCompilerTargets(specifier))
    } else if (!resolved.aliases && resolved.names.size === 1) {
      reach.push(...unresolvedCompilerTargets(specifier))
    }
  }
  return { targets, reach }
}

function computedReach(argument, importer) {
  const { prefix, complete } = fixedPrefix(argument)
  if (!complete || prefix === '') return { reach: [], prefixes: staticPrefixes(prefix, importer) }
  const { targets, reach } = locateImport(importer, prefix)
  return { reach: [...targets, ...reach], prefixes: [] }
}

// Declarations describe the implementation they sit beside: `.d.ts` the JavaScript and TypeScript
// of the default module kind, `.d.mts` the ES modules, `.d.cts` the CommonJS ones. A declaration
// goes to the implementation the resolver would pick among them; one with none is its own entry.
const DECLARATION_FAMILIES = { ts: ['js', 'jsx', 'ts', 'tsx'], mts: ['mjs', 'mts'], cts: ['cjs', 'cts'] }
function implementationGroups(files) {
  const extensionOf = (file) => path.extname(file).slice(1)
  const rank = (file) => SOURCE_EXTENSIONS.indexOf(extensionOf(file))
  const implementations = files.filter((file) => !DECLARATION_FILE.test(file)).sort((left, right) => rank(left) - rank(right) || compare(left, right))
  const groups = new Map(implementations.map((file) => [file, [file]]))
  for (const declaration of files.filter((file) => DECLARATION_FILE.test(file)).sort(compare)) {
    const family = DECLARATION_FAMILIES[/\.d\.([cm]?ts)$/.exec(declaration)[1]]
    const owner = implementations.find((file) => family.includes(extensionOf(file)))
    if (owner) groups.get(owner).push(declaration)
    else groups.set(declaration, [declaration])
  }
  return groups
}

const describeComputed = ({ call, argument }) => call + '(' + argument.getText().replace(/\s+/g, ' ').slice(0, 60) + ')'

function surfaceConsumptionSection() {
  const publicSurfaces = new Set(paths.contract.publicSurfaces)
  const capabilityOf = (file) => {
    const parts = relativeParts(moduleRoot, file)
    return parts && parts.length > 1 ? parts[0] : null
  }

  const unmeasured = []
  // A surface entry is one implementation file of a capability root and the declaration files that
  // describe it; two implementation files of one name are two entries, each with its own names.
  const surfaces = new Map()
  const entries = []
  for (const directory of fs.readdirSync(moduleRoot, { withFileTypes: true })) {
    if (!directory.isDirectory() || isIgnoredDirectory(moduleRoot, directory.name)) continue
    const named = new Map()
    for (const entry of fs.readdirSync(path.join(moduleRoot, directory.name), { withFileTypes: true })) {
      const surface = surfaceNameOf(entry.name)
      if (!entry.isFile() || !publicSurfaces.has(surface) || isDevelopmentArtifactFile(entry.name)) continue
      named.set(surface, [...(named.get(surface) ?? []), path.join(moduleRoot, directory.name, entry.name)])
    }
    for (const [surface, files] of named) {
      for (const [file, members] of implementationGroups(files)) {
        const entry = { file, capability: directory.name, surface, names: new Set(), outside: new Set(), own: new Set(), commonjs: members.some(isCommonJs) }
        for (const member of entry.commonjs ? [] : members) {
          const found = exportsOf(member)
          unmeasured.push(...found.unmeasured)
          for (const name of found.names) entry.names.add(name)
          surfaces.set(realpath(member), entry)
        }
        entries.push(entry)
      }
    }
  }

  // Consumers are production files of the source root: an app route, another capability, a file
  // such as proxy.ts. Tests, stories and files outside the source root consume nothing.
  for (const importer of listSources(sourceRoot)) {
    const from = capabilityOf(importer)
    const unresolved = new Map()
    for (const use of importsOf(parse(importer))) {
      if (use.computed) {
        unmeasured.push({ importer, specifier: describeComputed(use.computed), ...computedReach(use.computed.argument, importer) })
        continue
      }
      const { targets, reach } = locateImport(importer, use.specifier, use.typeOnly)
      if (reach.length > 0) {
        // A mixed declaration can fail resolution for both types and values. Count it once
        // and preserve all destinations that either edge could reach.
        const key = use.declaration ?? use
        const previous = unresolved.get(key)
        if (previous) previous.reach.push(...reach)
        else unresolved.set(key, { importer, specifier: use.specifier, reach, prefixes: [] })
        continue
      }
      for (const target of targets) {
        const surface = surfaces.get(target)
        if (!surface) continue
        const consumed = capabilityOf(target) === from ? surface.own : surface.outside
        // A star re-export carries every name but the default.
        for (const name of use.reads === ALL ? surface.names : use.reads) if (!(use.star && name === 'default')) consumed.add(name)
      }
    }
    unmeasured.push(...unresolved.values())
  }

  // A capability an unmeasured import could name is not judged: the import may be the consumer. A
  // computed specifier could name it only through a fixed prefix that leads into it or towards it.
  const reaches = (directory, { reach, prefixes }) =>
    reach.some((file) => relativeParts(directory, file)) ||
    prefixes.some((prefix) => relativeParts(directory, prefix) !== null || (directory + path.sep).startsWith(prefix))
  const unjudged = new Set(
    entries
      .filter(({ capability }) => unmeasured.some((entry) => reaches(path.join(moduleRoot, capability), entry)))
      .map(({ capability }) => capability)
  )

  const lines = []
  const totals = { outside: 0, own: 0, routed: 0, unconsumed: 0 }
  for (const surface of entries.sort((left, right) => compare(left.file, right.file))) {
    if (surface.commonjs) {
      lines.push(posixOf(surface.file) + ': not measured: CommonJS surface')
      continue
    }
    const names = [...surface.names].sort(compare)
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
    if (own.length > 0) {
      const routed = ROUTED_INWARD.has(surface.surface)
      lines.push('  ' + (routed ? 'routed inward: ' : 'only by ' + surface.capability + ': ') + own.join(', '))
      totals[routed ? 'routed' : 'own'] += own.length
    }
    if (unconsumed.length > 0) lines.push('  unconsumed: ' + unconsumed.join(', '))
    totals.unconsumed += unconsumed.length
  }
  if (entries.length === 0) lines.push('no capability surfaces')
  else {
    lines.push(
      totals.outside + ' consumed outside, ' + totals.own + ' only by their capability, ' + totals.routed + ' routed inward, ' + totals.unconsumed + ' unconsumed (measured surfaces)'
    )
  }
  lines.push('unmeasured: ' + unmeasured.length + ' imports')
  const key = ({ importer, specifier, reach }) => [posixOf(importer), specifier, ...reach.map(posixOf)].join('\0')
  for (const { importer, specifier } of unmeasured.sort((left, right) => compare(key(left), key(right)))) {
    lines.push('  ' + posixOf(importer) + ': ' + specifier)
  }
  return lines
}

// A test file is a `.test.` or `.spec.` file; stories, mocks, fixtures and helpers are test support,
// whatever directory they sit in, and are not counted.
const TEST_FILE = new RegExp('\\.(test|spec)\\.(' + SOURCE_EXTENSIONS.join('|') + ')$')

// A test of a capability is a test file inside it, classed by the production code of any capability it
// imports: "private" when a production file is neither a root surface nor, in its own capability,
// under domain/** (another capability's private file is named `../capability/path`), "domain"
// when it reaches its own domain/** files (with or without root surfaces), "through surfaces"
// when it imports its own root surface. Helpers and foreign public surfaces alone
// do not establish a direct import of the capability under test.
function testCouplingSection() {
  const publicSurfaces = new Set(paths.contract.publicSurfaces)
  const capabilities = fs
    .readdirSync(moduleRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !isIgnoredDirectory(moduleRoot, entry.name))
    .map((entry) => entry.name)
    .sort(compare)
  const tests = new Map(capabilities.map((name) => [name, []]))
  for (const { file } of inventory) {
    const parts = TEST_FILE.test(path.basename(file)) ? relativeParts(moduleRoot, file) : null
    if (parts && parts.length > 1 && tests.has(parts[0])) tests.get(parts[0]).push(file)
  }

  const importedFilesOf = (test, own) => {
    const found = new Set()
    let surface = false
    for (const edge of advisorEdges(parse(test))) {
      for (const resolved of resolveEdgeTargets(paths, test, edge.specifier, edge)) {
        for (const candidate of resolved.ambiguous ?? (resolved.file ? [resolved.file] : [])) {
          const target = sourceTarget(candidate)
          const inModules = target && relativeParts(moduleRoot, target)
          if (!inModules || inModules.length < 2) continue
          const [owner, ...parts] = inModules
          if (parts.length === 1 && publicSurfaces.has(surfaceNameOf(parts[0]))) {
            surface ||= owner === own
            continue
          }
          const development = isDevelopmentArtifactFile(parts.at(-1)) || parts.slice(0, -1).some(isDevelopmentArtifactDirectory)
          if (!development) found.add(owner === own ? parts.join('/') : '../' + owner + '/' + parts.join('/'))
        }
      }
    }
    return { files: [...found].sort(compare), surface }
  }

  const lines = []
  const totals = { tests: 0, through: 0, domain: 0, private: 0, unlinked: 0 }
  const countsOf = (through, domain, coupled, unlinked) =>
    through + ' through surfaces, ' + domain + ' domain, ' + coupled + ' private, ' + unlinked + ' without a direct import from their capability'
  for (const name of capabilities) {
    const directory = path.join(moduleRoot, name)
    const classed = tests
      .get(name)
      .sort(compare)
      .map((test) => {
        const { files, surface } = importedFilesOf(test, name)
        const isDomain = (file) => file.startsWith('domain/')
        return { test, files: files.filter((file) => !isDomain(file)), domain: files.some(isDomain), surface }
      })
    const coupled = classed.filter(({ files }) => files.length > 0)
    const free = classed.filter(({ files }) => files.length === 0)
    const domain = free.filter(({ domain }) => domain).length
    const through = free.filter(({ domain, surface }) => !domain && surface).length
    const count = classed.length
    const unlinked = count - domain - through - coupled.length
    lines.push(posixOf(directory) + ': ' + count + (count === 1 ? ' test file, ' : ' test files, ') + countsOf(through, domain, coupled.length, unlinked))
    for (const { test, files } of coupled) lines.push('  imports private files: ' + posixOf(test) + ' (' + files.join(', ') + ')')
    totals.tests += count
    totals.through += through
    totals.domain += domain
    totals.private += coupled.length
    totals.unlinked += unlinked
  }
  lines.push(totals.tests + (totals.tests === 1 ? ' test file: ' : ' test files: ') + countsOf(totals.through, totals.domain, totals.private, totals.unlinked))
  return lines
}

const sections = [
  { title: 'route-private behaviour', lines: routePrivateSection() },
  { title: 'surface consumption', lines: surfaceConsumptionSection() },
  { title: 'test coupling', lines: testCouplingSection() },
]

console.log('module depth advice (sizes are context, never a threshold)')
for (const section of sections) {
  console.log('')
  console.log('== ' + section.title + ' ==')
  for (const line of section.lines) console.log(line)
}
