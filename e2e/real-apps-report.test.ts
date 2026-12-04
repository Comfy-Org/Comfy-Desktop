import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Finding } from './support/realApp'
import { summarizeFindings, type AreaFindings } from './support/realSummary'

const EVIDENCE = path.resolve('real-evidence')

async function areas(): Promise<AreaFindings[]> {
  const names = await readdir(EVIDENCE).catch(() => [] as string[])
  const out: AreaFindings[] = []
  for (const name of names) {
    const text = await readFile(path.join(EVIDENCE, name, 'findings.json'), 'utf8').catch(
      () => null
    )
    if (text !== null) out.push({ area: name, findings: JSON.parse(text) as Finding[] })
  }
  return out
}

test('@real-apps-report the findings of this run, with bugs that are not known yet called out', async () => {
  const summary = summarizeFindings(await areas())
  await writeFile(path.join(EVIDENCE, 'summary.md'), summary.markdown).catch(() => {})
  const stepSummary = process.env['GITHUB_STEP_SUMMARY']
  if (stepSummary) await appendFile(stepSummary, summary.markdown)
  console.log(summary.markdown)
  expect(summary.newBugs, 'bugs found that are not in e2e/support/realKnownBugs.ts').toBe(0)
})
