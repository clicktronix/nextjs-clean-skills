#!/usr/bin/env node
// Include the checker itself, generated copies and new files awaiting review.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const local = path.resolve(root, git('rev-parse', '--git-path', 'info/ncs-private-names').trim())
const names = fs.existsSync(local)
  ? fs.readFileSync(local, 'utf8').toLowerCase().split('\n').map((line) => line.trim()).filter(Boolean)
  : []
const unixHome = /(?:^|file:\/\/(?:localhost)?|[\s"'`(<>=:\[\]|])\/(?:Users\/[\p{L}\p{M}\p{N}_.-]+|home\/[\p{L}\p{M}\p{N}_.-]+\/)/u
const windowsHome = /(?:^|file:\/\/(?:\/|localhost\/)?|[\s"'`(<>=:\[\]|])[a-z]:[\\/]+users[\\/]+[\p{L}\p{M}\p{N}_.-]+/iu
const internal = /https?:\/\/(?:[\w.-]+\.(?:internal|corp|local)\.*(?![\w.-])|claude\.ai\/code\/session_)/i

function violation(text) {
  const lower = text.toLowerCase()
  if (names.some((name) => lower.includes(name))) return 'private name'
  if (unixHome.test(text) || windowsHome.test(text)) return 'home path'
  if (internal.test(text)) return 'internal link'
}

function decodeUnmarkedUtf16(bytes) {
  if (bytes.length % 2 !== 0) return null
  let evenNulls = 0
  let oddNulls = 0
  for (let index = 0; index < bytes.length; index += 2) {
    if (bytes[index] === 0) evenNulls++
    if (bytes[index + 1] === 0) oddNulls++
  }
  if (evenNulls === oddNulls) return null
  const encoding = evenNulls > oddNulls ? 'utf-16be' : 'utf-16le'
  try {
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
    return /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/u.test(text) ? null : text
  } catch {
    return null
  }
}

function decode(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  return bytes.includes(0) ? decodeUnmarkedUtf16(bytes) : bytes.toString('utf8')
}

function inspect(file, bytes) {
  const text = decode(bytes)
  if (text === null) return
  checked++
  for (const [index, line] of text.split('\n').entries()) {
    const issue = violation(line)
    if (issue) {
      console.error(file + ':' + (index + 1) + ': ' + issue)
      process.exitCode = 1
    }
  }
}

const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean)
const staged = new Set(git('diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z').split('\0'))
const modified = new Set(git('diff', '--name-only', '-z').split('\0'))
let checked = 0
for (const file of new Set(files)) {
  const problem = violation(file)
  if (problem) {
    console.error('[redacted filename]: ' + problem)
    process.exitCode = 1
    continue
  }
  // A partial add can leave a different version queued for publication.
  if (staged.has(file) && modified.has(file)) {
    inspect('index/' + file, execFileSync('git', ['show', ':' + file], { cwd: root, maxBuffer: 32 * 1024 * 1024 }))
  }
  const target = path.join(root, file)
  const stat = fs.lstatSync(target, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink()) inspect(file, fs.readlinkSync(target, { encoding: 'buffer' }))
  else if (stat?.isFile()) inspect(file, fs.readFileSync(target))
}
const coverage = names.length ? 'private names checked' : 'private names not checked'
console.log('provenance: ' + checked + ' text files, ' + coverage)
