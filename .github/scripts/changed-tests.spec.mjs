import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { discover, playwrightRun, report, runnerFor, vitestBatches } from './changed-tests.mjs'
import { parseSpec } from './spec-cases.mjs'

const spec = 'src/main/a.test.ts'
let repo

function git(...args) {
  return execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: '1' }
  }).trim()
}

function write(files) {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(repo, path))
      continue
    }
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
}

function commit(files) {
  write(files)
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', 'change')
  return git('rev-parse', 'HEAD')
}

function mergePullRequest() {
  git('checkout', '-q', '--detach', 'main')
  git('merge', '-q', '--no-ff', '-m', 'merge', 'pr')
}

function pullRequest(before, after) {
  const baseSha = commit(before)
  git('checkout', '-q', '-b', 'pr')
  const headSha = commit(after)
  mergePullRequest()
  return discover(repo, { baseSha, headSha })
}

function labels(entries) {
  return entries.map(({ name }) => name.label)
}

function selectedIn(found, runner = 'vitest') {
  return Object.fromEntries(found[runner].map(({ path, selected }) => [path, labels(selected)]))
}

function runs(namePattern, name) {
  return new RegExp(namePattern).test(name)
}

const lockfile = (version, peers) => `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@comfyorg/shell-ui':
        specifier: ${version}
        version: ${version}(vue@${peers})

packages:

  '@comfyorg/shell-ui@${version}':
    resolution: {integrity: sha512-a}
`
const manifest = (version) => JSON.stringify({ dependencies: { '@comfyorg/shell-ui': version } })

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'changed-tests-'))
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
})

afterEach(() => rmSync(repo, { recursive: true, force: true }))

describe('case selection', () => {
  const two = `import { a } from './a'
describe('group', () => {
  it('first', () => {
    a(1)
  })
  it('second', () => {
    a(2)
  })
})
`

  it('selects every case of a new spec file', () => {
    const found = pullRequest({ 'README.md': 'x' }, { [spec]: two })
    assert.deepEqual(selectedIn(found), { [spec]: ['group > first', 'group > second'] })
    assert.deepEqual(vitestBatches(found.vitest), [{ files: [spec] }])
  })

  it('selects only a case added next to existing ones, even with a new import', () => {
    const added = two
      .replace("'./a'\n", "'./a'\nimport { b } from './b'\n")
      .replace("  it('second'", "  it('between', () => {\n    b(3)\n  })\n  it('second'")
    const found = pullRequest({ [spec]: two }, { [spec]: added })
    assert.deepEqual(selectedIn(found), { [spec]: ['group > between'] })
    const [{ namePattern }] = vitestBatches(found.vitest)
    assert.ok(runs(namePattern, 'group > between'))
    assert.ok(!runs(namePattern, 'group > first'))
    assert.ok(!runs(namePattern, 'group > between and more'))
  })

  it('selects a modified case and leaves its untouched sibling alone', () => {
    const found = pullRequest({ [spec]: two }, { [spec]: two.replace('a(2)', 'a(5)') })
    assert.deepEqual(selectedIn(found), { [spec]: ['group > second'] })
  })

  it('selects a case that only lost a line', () => {
    const before = two.replace('a(1)', 'a(1)\n    a(9)')
    const found = pullRequest({ [spec]: before }, { [spec]: two })
    assert.deepEqual(selectedIn(found), { [spec]: ['group > first'] })
  })

  it('selects nothing for formatting, comments, types or a deleted case', () => {
    const after = `import type { T } from './t'\n${two
      .replace('a(1)', '// why\n\n      a(1)')
      .replace(/ {2}it\('second'[\s\S]*?\n {2}\}\)\n/, '')}`
    const found = pullRequest({ [spec]: two }, { [spec]: after })
    assert.deepEqual(found.vitest, [])
    assert.deepEqual(found.untouched, [spec])
  })

  it('selects nothing for a deleted spec', () => {
    const found = pullRequest({ [spec]: two }, { [spec]: null })
    assert.deepEqual(found.vitest, [])
    assert.deepEqual(found.untouched, [])
  })

  it('follows a renamed spec and selects only the case edited on the way', () => {
    const cases = Array.from({ length: 9 }, (_, n) => `it('case ${n}', () => { run(${n}) })\n`)
    commit({ [spec]: cases.join('') })
    git('checkout', '-q', '-b', 'pr')
    renameSync(join(repo, spec), join(repo, 'src/main/b.test.ts'))
    commit({ 'src/main/b.test.ts': cases.join('').replace('run(4)', 'run(40)') })
    mergePullRequest()
    assert.deepEqual(selectedIn(discover(repo)), { 'src/main/b.test.ts': ['case 4'] })
  })

  it('selects every case of a file renamed into a spec path', () => {
    commit({ 'src/main/a.ts': two })
    git('checkout', '-q', '-b', 'pr')
    renameSync(join(repo, 'src/main/a.ts'), join(repo, spec))
    commit({})
    mergePullRequest()
    assert.equal(discover(repo).vitest[0].wholeFile, 'new spec file')
  })

  it('sees a moved statement boundary, but not a dropped optional semicolon', () => {
    const body = (text) => `it('x', () => { ${text} })\nit('y', () => {})\n`
    commit({ [spec]: body('return; check()') })
    const found = pullRequest({}, { [spec]: body('return check()') })
    assert.deepEqual(selectedIn(found), { [spec]: ['x'] })
    git('checkout', '-q', '-B', 'main')
    git('branch', '-D', 'pr')
    const styled = pullRequest({}, { [spec]: body('return check();') })
    assert.deepEqual(styled.vitest, [])
  })

  it('selects nothing when no spec changed', () => {
    const found = pullRequest({ [spec]: two, 'src/a.ts': '1' }, { 'src/a.ts': '2' })
    assert.deepEqual([found.vitest, found.playwright, found.shellUi.bumped], [[], [], false])
    assert.match(report(found), /No test case changed/)
  })
})

describe('shared setup', () => {
  const shared = `const one = () => 1
const viaOne = () => one()
const two = () => 2
it('uses one', () => { viaOne() })
it('uses two', () => { two() })
describe('hooked', () => {
  beforeEach(() => { reset() })
  it('inner', () => {})
})
`
  const select = (from, to) => pullRequest({ [spec]: shared }, { [spec]: shared.replace(from, to) })

  it('selects the cases that reach a changed helper', () => {
    assert.deepEqual(selectedIn(select('=> 1', '=> 11')), { [spec]: ['uses one'] })
  })

  it('selects the whole file when a declared spy on a global changes', () => {
    const spy = (value) =>
      `const clock = vi.spyOn(Date, 'now').mockReturnValue(${value})\nit('reads', () => { Date.now() })\n`
    const found = pullRequest({ [spec]: spy(1) }, { [spec]: spy(2) })
    assert.match(found.vitest[0].wholeFile, /setup shared/)
  })

  it('selects the describe whose hook changed', () => {
    const found = select('reset()', 'reset(1)')
    assert.deepEqual(selectedIn(found), { [spec]: ['hooked > inner'] })
    assert.ok(runs(vitestBatches(found.vitest)[0].namePattern, 'hooked > inner'))
  })

  it('selects the whole file, and no other file, when a file-level hook is added', () => {
    commit({ 'src/main/other.test.ts': shared })
    const found = select('const one', 'beforeEach(() => {})\nconst one')
    assert.deepEqual(Object.keys(selectedIn(found)), [spec])
    assert.match(found.vitest[0].wholeFile, /setup shared/)
  })

  it('selects a loop of cases when the loop changes', () => {
    const loop = (values) =>
      `for (const n of [${values}]) {\n  it(\`loops \${n}\`, () => {})\n}\nit('still', () => {})\n`
    const found = pullRequest({ [spec]: loop('1') }, { [spec]: loop('1, 2') })
    assert.deepEqual(selectedIn(found), { [spec]: ['loops …'] })
  })
})

describe('name filters', () => {
  const batch = (before, after) =>
    vitestBatches(pullRequest({ [spec]: before }, { [spec]: before + after }).vitest)

  it('escapes regex-special names and anchors them', () => {
    const [{ namePattern }] = batch(
      "it('a', () => {})\n",
      "it('costs $5 (a|b) [x] c:\\\\d /p? *.*', () => {})\n"
    )
    assert.ok(runs(namePattern, 'costs $5 (a|b) [x] c:\\d /p? *.*'))
    assert.ok(!runs(namePattern, 'a'))
    assert.ok(!runs(namePattern, 'costs $5 (a|b) [x] c:\\d /p? *.* too'))
  })

  it('matches titles joined the way Vitest and Playwright each join them', () => {
    const [{ namePattern }] = batch(
      "it('a', () => {})\n",
      "describe('outer', () => { describe('inner', () => { it('case', () => {}) }) })\n"
    )
    assert.ok(runs(namePattern, 'outer > inner > case'))
    assert.ok(runs(namePattern, 'outer inner case'))
    assert.ok(!runs(namePattern, 'other > inner > case'))
  })

  it('turns template and test.each placeholders into wildcards', () => {
    const [{ namePattern }] = batch(
      "it('a', () => {})\n",
      "it.each([[1, 2]])('adds %i to $name', () => {})\nit(`made by ${who}!`, () => {})\n"
    )
    assert.ok(runs(namePattern, 'adds 1 to bob'))
    assert.ok(runs(namePattern, 'made by me!'))
    assert.ok(!runs(namePattern, 'a'))
  })

  it('falls back to the whole file when a name cannot be determined', () => {
    const found = pullRequest(
      { [spec]: "it('a', () => {})\n" },
      { [spec]: "it('a', () => {})\nit(title, () => {})\n" }
    )
    assert.match(found.vitest[0].wholeFile, /cannot determine the name/)
    assert.deepEqual(vitestBatches(found.vitest), [{ files: [spec] }])
    assert.match(report(found), /whole file \(cannot determine the name/)
  })

  it('falls back to the whole file for a case registered by a wrapper function', () => {
    const wrapper = (value) =>
      `function check() { it('wrapped', () => { run(${value}) }) }\ndescribe('x', () => { check() })\n`
    const found = pullRequest({ [spec]: wrapper(1) }, { [spec]: wrapper(2) })
    assert.match(found.vitest[0].wholeFile, /cannot determine the name/)
  })

  it('never lets the filter of one file select an untouched case of another', () => {
    const other = 'src/main/b.test.ts'
    const third = 'src/main/c.test.ts'
    const found = pullRequest(
      { [spec]: "it('old', () => {})\n", [other]: "it('same', () => {})\n", [third]: 'x()\n' },
      {
        [spec]: "it('old', () => {})\nit('same', () => {})\n",
        [other]: "it('same', () => {})\nit('new', () => {})\n",
        [third]: "x()\nit('third', () => {})\n"
      }
    )
    assert.deepEqual(
      vitestBatches(found.vitest).map(({ files }) => files),
      [[spec, third], [other]]
    )
  })

  it('keeps files apart when a title spells out a nested name', () => {
    const other = 'src/main/b.test.ts'
    const nested = "describe('group', () => { it('case', () => {}) })\n"
    const found = pullRequest(
      { [spec]: 'x()\n', [other]: nested },
      { [spec]: "x()\nit('group > case', () => {})\n", [other]: `${nested}it('new', () => {})\n` }
    )
    assert.equal(vitestBatches(found.vitest).length, 2)
  })

  it('does not take conditions, hooks or steps for cases', () => {
    const { root } = parseSpec(
      'e2e/a.test.ts',
      `test.skip(process.platform === 'win32', 'why')
test.beforeAll('named', async () => {})
test.describe.configure({ mode: 'serial' })
const base = test.extend({})
base('aliased', async () => { await test.step('s', async () => {}) })
it.skipIf(slow)('curried', () => {})
test.skip('disabled', () => {})
`
    )
    assert.deepEqual(labels(root.children), ['aliased', 'curried', 'disabled'])
  })
})

describe('Playwright', () => {
  const e2e = 'e2e/flow.test.ts'
  const flow = (mode) => `${mode}test('opens @linux', async () => { open() })
test('confirms @linux', async () => { confirm(1) })
test('closes @linux', async () => { close() })
`
  const grepOf = (found) => {
    const [, source, flags] = playwrightRun(found.playwright).grep.match(/^\/(.*)\/([gi]*)$/)
    return new RegExp(source, flags)
  }

  it('selects the changed case of an E2E spec by file and name', () => {
    const found = pullRequest(
      { [e2e]: flow('') },
      { [e2e]: flow('').replace('confirm(1)', 'confirm(2)') }
    )
    assert.deepEqual(found.vitest, [])
    assert.deepEqual(selectedIn(found, 'playwright'), { [e2e]: ['confirms @linux'] })
    const grep = grepOf(found)
    assert.ok(grep.test('linux flow.test.ts confirms @linux'))
    assert.ok(grep.test('linux flow.test.ts confirms @linux @linux'))
    assert.ok(!grep.test('linux flow.test.ts opens @linux'))
    assert.ok(!grep.test('linux other.test.ts confirms @linux'))
  })

  it('keeps the earlier cases a serial case runs after, and not the later ones', () => {
    const serial = flow("test.describe.configure({ 'mode': 'serial' })\n")
    const found = pullRequest(
      { [e2e]: serial },
      { [e2e]: serial.replace('confirm(1)', 'confirm(2)') }
    )
    assert.deepEqual(selectedIn(found, 'playwright'), { [e2e]: ['confirms @linux'] })
    assert.deepEqual(labels(found.playwright[0].prerequisites), ['opens @linux'])
    assert.ok(grepOf(found).test('linux flow.test.ts opens @linux'))
    assert.ok(!grepOf(found).test('linux flow.test.ts closes @linux'))
    assert.match(report(found), /opens @linux` \(runs first/)
  })

  it('says when a changed case has no tag that runs here', () => {
    const found = pullRequest(
      {},
      { [e2e]: "test('a @macos', () => {})\ntest('b @linux', () => {})\n" }
    )
    assert.match(report(found), /a @macos` \(not repeated here/)
    assert.doesNotMatch(report(found), /b @linux` \(/)
  })

  it('runs e2e/support tests with Vitest', () => {
    assert.equal(runnerFor('e2e/support/clickAim.test.ts'), 'vitest')
    assert.equal(runnerFor('e2e/support/launch.ts'), undefined)
    assert.equal(runnerFor('e2e/nested/a.test.ts'), 'playwright')
    assert.equal(runnerFor('packages/host-contract/src/shared/a.test.ts'), 'vitest')
    assert.equal(runnerFor('scripts/preview/a.test.mjs'), 'vitest')
    assert.equal(runnerFor('scripts/starter-templates.spec.mjs'), undefined)
  })
})

describe('shell-ui', () => {
  const at = (version, peers) => ({
    'package.json': manifest(version),
    'pnpm-lock.yaml': lockfile(version, peers)
  })

  it('counts a new resolved version as a bump', () => {
    const { shellUi } = pullRequest(at('0.6.0', '3.5.45'), at('0.7.0', '3.5.45'))
    assert.deepEqual(shellUi, { before: '0.6.0', after: '0.7.0', bumped: true })
  })

  it('does not count a peer-only lockfile change as a bump', () => {
    const { shellUi } = pullRequest(at('0.6.0', '3.5.45'), at('0.6.0', '3.5.48'))
    assert.deepEqual(shellUi, { before: '0.6.0', after: '0.6.0', bumped: false })
  })
})

describe('caps and range', () => {
  it('stops at 20 Vitest and 10 Playwright specs and names the skipped ones', () => {
    const files = {}
    for (let n = 10; n < 31; n++) files[`src/s${n}.test.ts`] = "it('x', () => {})\n"
    for (let n = 10; n < 21; n++) files[`e2e/p${n}.test.ts`] = "test('x', () => {})\n"
    const found = pullRequest({ 'README.md': 'x' }, files)
    assert.deepEqual([found.vitest.length, found.playwright.length], [20, 10])
    assert.deepEqual(found.skipped, ['src/s30.test.ts', 'e2e/p20.test.ts'])
    assert.match(report(found), /Skipped over the cap: `src\/s30\.test\.ts`/)
  })

  const drift = () => {
    const baseSha = commit({ 'README.md': 'x' })
    git('checkout', '-q', '-b', 'pr')
    const headSha = commit({ [spec]: "it('mine', () => {})\n" })
    git('checkout', '-q', 'main')
    commit({ 'src/main/theirs.test.ts': "it('theirs', () => {})\n" })
    return { baseSha, headSha }
  }

  it('ignores what main gained after base.sha, using the merge commit', () => {
    const shas = drift()
    mergePullRequest()
    const found = discover(repo, shas)
    assert.equal(found.range.source, 'merge commit')
    assert.deepEqual(selectedIn(found), { [spec]: ['mine'] })
  })

  it('falls back to the merge base when HEAD is not the PR merge commit', () => {
    const shas = drift()
    git('checkout', '-q', '--detach', 'pr')
    const found = discover(repo, shas)
    assert.match(found.range.source, /merge base/)
    assert.deepEqual(selectedIn(found), { [spec]: ['mine'] })
  })

  it('does not mistake a merge of main into the PR branch for the PR merge commit', () => {
    drift()
    git('checkout', '-q', 'pr')
    git('merge', '-q', '--no-ff', '-m', 'sync', 'main')
    const headSha = git('rev-parse', 'HEAD')
    const found = discover(repo, { baseSha: git('rev-parse', 'main'), headSha })
    assert.match(found.range.source, /merge base/)
    assert.deepEqual(selectedIn(found), { [spec]: ['mine'] })
  })
})
