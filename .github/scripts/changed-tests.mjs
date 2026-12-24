import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import { escapePattern, namePatterns, selectCases } from './spec-cases.mjs'

const shellUi = '@comfyorg/shell-ui'
const maxSpecs = { vitest: 20, playwright: 10 }

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function tryGit(cwd, ...args) {
  try {
    return git(cwd, ...args)
  } catch {
    return undefined
  }
}

export function runnerFor(path) {
  if (/^e2e\/(?!support\/).*\.test\.ts$/.test(path)) return 'playwright'
  return /\.test\.(ts|mjs)$/.test(path) ? 'vitest' : undefined
}

export function resolveRange(cwd, { baseSha, headSha }) {
  const [, first, second, ...rest] = git(cwd, 'rev-list', '--parents', '-n1', 'HEAD')
    .trim()
    .split(' ')
  const mergesPullRequest = second && !rest.length && (!headSha || second === headSha)
  if (mergesPullRequest) return { base: first, head: 'HEAD', source: 'merge commit' }
  if (!baseSha) throw new Error('HEAD is not the PR merge commit and BASE_SHA is not set')
  const head = headSha || 'HEAD'
  return {
    base: git(cwd, 'merge-base', baseSha, head).trim(),
    head,
    source: 'merge base, because HEAD is not the PR merge commit'
  }
}

function changedSpecs(cwd, { base, head }) {
  const fields = git(cwd, 'diff', '--name-status', '-z', '-M', '--diff-filter=AMR', base, head)
    .split('\0')
    .filter(Boolean)
  const specs = []
  while (fields.length) {
    const status = fields.shift()
    const oldPath = fields.shift()
    const path = status.startsWith('R') ? fields.shift() : oldPath
    const runner = runnerFor(path)
    const wasSpec = status !== 'A' && runnerFor(oldPath) === runner
    if (runner) specs.push({ path, runner, oldPath: wasSpec ? oldPath : undefined })
  }
  return specs
}

function shellUiVersion(cwd, ref) {
  const lockfile = tryGit(cwd, 'show', `${ref}:pnpm-lock.yaml`) ?? ''
  const importers = lockfile.split(/^packages:$/m)[0]
  const resolved = importers.match(
    /^ {6}'@comfyorg\/shell-ui':\n {8}specifier: .*\n {8}version: '?([^\s('"]+)/m
  )
  if (resolved) return resolved[1]
  const manifest = JSON.parse(tryGit(cwd, 'show', `${ref}:package.json`) ?? '{}')
  return manifest.dependencies?.[shellUi] ?? manifest.devDependencies?.[shellUi]
}

function matcher(patterns) {
  return new RegExp(`^(?:${patterns.join('|')})$`)
}

function collides(selection, other) {
  const wanted = matcher(namePatterns(selection))
  const wantedCases = [...selection.selected, ...selection.prerequisites]
  return other.unselected.some(({ name }) => {
    if (!name.determinable) return true
    if (name.text !== undefined) return wanted.test(name.text)
    const possible = matcher([name.pattern])
    return (
      selection.scopes.length > 0 ||
      wantedCases.some(({ name: { text } }) => text === undefined || possible.test(text))
    )
  })
}

export function vitestBatches(selections) {
  const whole = selections.filter(({ wholeFile }) => wholeFile)
  const groups = []
  for (const selection of selections.filter(({ wholeFile }) => !wholeFile)) {
    const group = groups.find((members) =>
      members.every((member) => !collides(member, selection) && !collides(selection, member))
    )
    if (group) group.push(selection)
    else groups.push([selection])
  }
  return [
    ...(whole.length ? [{ files: whole.map(({ path }) => path) }] : []),
    ...groups.map((members) => ({
      files: members.map(({ path }) => path),
      namePattern: `^(?:${[...new Set(members.flatMap(namePatterns))].join('|')})$`
    }))
  ]
}

export function playwrightRun(selections) {
  if (!selections.length) return undefined
  const files = selections.map((selection) => {
    const file = escapePattern(selection.path.replace(/^e2e\//, ''))
    const names = selection.wholeFile ? '[\\s\\S]*' : `(?:${namePatterns(selection).join('|')})`
    return `${file} ${names}`
  })
  return {
    files: selections.map(({ path }) => path),
    grep: `/^(?:\\S+ )?(?:${files.join('|')})(?: @\\S+)*$/`
  }
}

export function discover(cwd, shas = {}) {
  const range = resolveRange(cwd, shas)
  const specs = { vitest: [], playwright: [] }
  const untouched = []
  for (const { path, runner, oldPath } of changedSpecs(cwd, range)) {
    const baseText = oldPath && git(cwd, 'show', `${range.base}:${oldPath}`)
    const selection = selectCases(path, baseText, git(cwd, 'show', `${range.head}:${path}`))
    if (selection) specs[runner].push(selection)
    else untouched.push(path)
  }
  const versions = {
    before: shellUiVersion(cwd, range.base),
    after: shellUiVersion(cwd, range.head)
  }
  const kept = Object.fromEntries(
    Object.entries(specs).map(([runner, all]) => [runner, all.slice(0, maxSpecs[runner])])
  )
  return {
    range,
    ...kept,
    skipped: Object.entries(specs).flatMap(([runner, all]) =>
      all.slice(maxSpecs[runner]).map(({ path }) => path)
    ),
    untouched,
    shellUi: {
      ...versions,
      bumped: versions.after !== undefined && versions.before !== versions.after
    }
  }
}

function oneLine(text) {
  return text.replace(/\s+/g, ' ').replaceAll('`', "'")
}

export function report(found) {
  const lines = ['### Changed tests repeated for flakes', '']
  for (const [title, selections] of [
    ['Vitest', found.vitest],
    ['Playwright', found.playwright]
  ]) {
    for (const { path, wholeFile, selected, prerequisites } of selections) {
      const count = `${selected.length} ${selected.length === 1 ? 'case' : 'cases'}`
      lines.push(
        `- ${title} \`${path}\`: ${wholeFile ? `whole file (${oneLine(wholeFile)})` : count}`
      )
      for (const { name } of selected) {
        const elsewhere = title === 'Playwright' && !/@(linux|dev-server)\b/.test(name.label)
        const note = elsewhere ? ' (not repeated here: no @linux or @dev-server tag)' : ''
        lines.push(`  - \`${oneLine(name.label)}\`${note}`)
      }
      for (const { name } of prerequisites) {
        lines.push(`  - \`${oneLine(name.label)}\` (runs first: earlier case of a serial group)`)
      }
    }
  }
  const { before, after, bumped } = found.shellUi
  if (bumped) lines.push(`- ${shellUi} ${before ?? 'none'} -> ${after}: its whole renderer suite`)
  if (lines.length === 2) lines.push('No test case changed and shell-ui did not move.')
  for (const path of found.skipped) lines.push(`- Skipped over the cap: \`${path}\``)
  for (const path of found.untouched) lines.push(`- No test case changed in \`${path}\``)
  return lines.join('\n')
}

function main() {
  const found = discover(process.cwd(), {
    baseSha: process.env.BASE_SHA,
    headSha: process.env.HEAD_SHA
  })
  const summary = report(found)
  log(`Compared ${found.range.base} with ${found.range.head} (${found.range.source})`)
  log(summary)
  if (found.skipped.length) {
    log(
      `::warning::${found.skipped.length} changed spec files are over the cap and were not repeated`
    )
  }

  const [planPath] = process.argv.slice(2)
  if (planPath) {
    const plan = {
      vitest: vitestBatches(found.vitest),
      playwright: playwrightRun(found.playwright)
    }
    writeFileSync(planPath, JSON.stringify(plan, null, 2))
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.slice(0, 500_000)}\n`)
  }
  if (process.env.GITHUB_OUTPUT) {
    const outputs = {
      vitest: found.vitest.length > 0,
      playwright: found.playwright.length > 0,
      shell_ui: found.shellUi.bumped
    }
    for (const [key, value] of Object.entries({
      ...outputs,
      any: Object.values(outputs).some(Boolean)
    })) {
      appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
    }
  }
}

if (process.argv[1] && join(process.argv[1]) === fileURLToPath(import.meta.url)) main()
