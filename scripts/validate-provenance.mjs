// Exercise the publication check from a clean contributor checkout and a maintainer checkout.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { root } from './_lib.mjs'

const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'publication-'))
const check = 'scripts/lint-provenance.mjs'
const name = 'private-example-product'
function write(file, text) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
  fs.writeFileSync(path.join(repo, file), text)
}
function run(status) {
  const result = spawnSync(process.execPath, [check], { cwd: repo, encoding: 'utf8' })
  const output = result.stdout + result.stderr
  assert.ok(!output.toLowerCase().includes(name), 'leaked a private name in diagnostics')
  assert.equal(result.status, status, output)
  return output
}
try {
  execFileSync('git', ['init', '--quiet'], { cwd: repo })
  const source = fs.readFileSync(path.join(root, check), 'utf8')
  write(check, source)
  write('README.md', 'Project guide')
  execFileSync('git', ['add', 'README.md'], { cwd: repo })
  write('.gitignore', 'README.md\n')
  assert.match(run(0), /private names not checked/)
  write('.git/info/ncs-private-names', name + '\n')
  assert.match(run(0), /private names checked/)
  for (const file of ['README.md', check, 'docs/plans/plan.md', 'plugins/example/docs/guide.md',
    '.agents/plugins/marketplace.json', 'CHANGELOG.md', name + '.md']) {
    const content = file === check ? source : ''
    write(file, file.startsWith(name) ? 'clean' : content + '\n// ' + name.toUpperCase())
    assert.match(run(1), /private name/)
    if (file === check) write(file, source)
    else fs.unlinkSync(path.join(repo, file))
  }
  for (const example of ['/Users', '/home', 'file:///Users', 'file://localhost/home', 'C:\\Users']) {
    write('guide.md', example + '/example-user/work')
    assert.match(run(1), /home path/)
    write('guide.md', `[Guide](<${example}/example-user/work>)`)
    assert.match(run(1), /home path/)
    write('guide.md', `[${example}/example-user/app.tsx:12:3]`)
    assert.match(run(1), /home path/)
    write('guide.md', `|${example}/example-user/app|`)
    assert.match(run(1), /home path/)
  }
  write('guide.md', ['C:', 'Users', 'example-user', 'work'].join('\\'))
  assert.match(run(1), /home path/)
  write('guide.md', '<code>' + '/home' + '/example/app</code>')
  assert.match(run(1), /home path/)
  write('guide.md', '/Users' + '/Иван/docs')
  assert.match(run(1), /home path/)
  write('guide.md', '/users/me\n/users/42\n/users/settings\n/home/feed')
  run(0)

  for (const url of ['https://example' + '.internal/path', 'https://claude.ai/code/' + 'session_example']) {
    write('guide.md', url)
    assert.match(run(1), /internal link/)
  }
  const internalHost = 'https://docs.example' + '.internal'
  for (const url of [internalHost + './info', `See ${internalHost}.`, `(${internalHost}), please.`]) {
    write('guide.md', url)
    assert.match(run(1), /internal link/)
  }
  write('guide.md', internalHost + '.example.org/info')
  run(0)

  write('guide.md', Buffer.from('\ufeff' + name, 'utf16le'))
  assert.match(run(1), /private name/)
  write('guide.md', Buffer.from('\ufeff' + name, 'utf16le').swap16())
  assert.match(run(1), /private name/)
  const utf16 = Buffer.from(name, 'utf16le')
  write('guide.md', utf16)
  assert.match(run(1), /private name/)
  write('guide.md', utf16.swap16())
  assert.match(run(1), /private name/)
  write('guide.md', Buffer.concat([Buffer.from([1, 0]), Buffer.from(name, 'utf16le')]))
  run(0)
  write('guide.md', 'clean')
  const link = path.join(repo, 'reference')
  fs.symlinkSync(name, link)
  assert.match(run(1), /private name/)
  fs.unlinkSync(link)
  write('guide.md', name)
  execFileSync('git', ['add', 'guide.md'], { cwd: repo })
  write('guide.md', 'clean')
  assert.match(run(1), /private name/)
} finally {
  fs.rmSync(repo, { recursive: true, force: true })
}
console.log('publication checks ok')
