import { log } from 'node:console'
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import process from 'node:process'

const shellUi = '@comfyorg/shell-ui'
const maxVitestSpecs = 20
const maxPlaywrightSpecs = 10

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
}

function isPlaywrightSpec(path) {
  return /^e2e\/(?!support\/).*\.test\.ts$/.test(path)
}

function isVitestSpec(path) {
  return /\.test\.(ts|mjs)$/.test(path) && !isPlaywrightSpec(path)
}

function bumpsShellUi(diff) {
  return diff.split('\n').some((line) => /^[+-](?![+-])/.test(line) && line.includes(shellUi))
}

export function classify({ files, manifestDiff }) {
  return {
    vitest: files.filter(isVitestSpec),
    playwright: files.filter(isPlaywrightSpec),
    shellUi: bumpsShellUi(manifestDiff)
  }
}

function main() {
  const [base, head] = process.argv.slice(2)
  const range = `${base}...${head}`
  const files = git('diff', '--name-only', '--diff-filter=d', range).split('\n').filter(Boolean)
  const manifestDiff = git('diff', '-U0', range, '--', 'package.json', 'pnpm-lock.yaml')
  const { vitest, playwright, shellUi: bumped } = classify({ files, manifestDiff })

  const selected = {
    vitest: vitest.slice(0, maxVitestSpecs),
    playwright: playwright.slice(0, maxPlaywrightSpecs)
  }
  for (const [kind, all] of [
    ['Vitest', vitest],
    ['Playwright', playwright]
  ]) {
    const kept = selected[kind.toLowerCase()]
    log(`${kind} specs changed: ${all.length}`)
    for (const path of kept) log(`  ${path}`)
    if (all.length > kept.length) log(`  skipped ${all.length - kept.length} over the cap`)
  }
  log(`${shellUi} bumped: ${bumped}`)

  const outputs = {
    vitest: selected.vitest.join(' '),
    playwright: selected.playwright.join(' '),
    shell_ui: String(bumped)
  }
  if (process.env.GITHUB_OUTPUT) {
    for (const [key, value] of Object.entries(outputs)) {
      appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`)
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main()
