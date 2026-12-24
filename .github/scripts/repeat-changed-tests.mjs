import { spawnSync } from 'node:child_process'
import { log } from 'node:console'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'

import { escapePattern } from './spec-cases.mjs'

function pnpmExec(...args) {
  const { status, error } = spawnSync('pnpm', ['exec', ...args], { stdio: 'inherit' })
  if (error) throw error
  if (status !== 0) process.exit(status ?? 1)
}

function executedTests(resultsPath) {
  const { numPassedTests, numFailedTests } = JSON.parse(readFileSync(resultsPath, 'utf8'))
  return numPassedTests + numFailedTests
}

function repeatVitest(batches, repeats) {
  const resultsPath = join(mkdtempSync(join(tmpdir(), 'changed-tests-')), 'results.json')
  for (let iteration = 1; iteration <= repeats; iteration++) {
    for (const { files, namePattern } of batches) {
      log(`::group::Vitest iteration ${iteration}/${repeats}: ${files.join(' ')}`)
      pnpmExec(
        'vitest',
        'run',
        '--passWithNoTests',
        '--reporter=default',
        '--reporter=github-actions',
        '--reporter=json',
        `--outputFile.json=${resultsPath}`,
        ...(namePattern ? [`--testNamePattern=${namePattern}`] : []),
        ...files.map((file) => resolve(file))
      )
      log('::endgroup::')
      if (iteration === 1 && executedTests(resultsPath) === 0) {
        log(`::warning::No test ran for ${files.join(' ')}: skipped, or not in a Vitest project`)
      }
    }
  }
}

function repeatPlaywright({ files, grep }, repeats) {
  log(`Playwright --repeat-each=${repeats}: ${files.join(' ')}`)
  pnpmExec(
    'playwright',
    'test',
    '--project=linux',
    '--project=dev-server',
    '--pass-with-no-tests',
    `--repeat-each=${repeats}`,
    `--grep=${grep}`,
    ...files.map((file) => `${escapePattern(resolve(file))}$`)
  )
}

const [runner, planPath] = process.argv.slice(2)
const plan = JSON.parse(readFileSync(planPath, 'utf8'))
if (runner === 'vitest') repeatVitest(plan.vitest, Number(process.env.VITEST_REPEATS ?? 5))
else repeatPlaywright(plan.playwright, Number(process.env.PLAYWRIGHT_REPEATS ?? 5))
