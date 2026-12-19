import { expect, test } from '@playwright/test'
import type { Finding } from './realApp'
import { knownBug } from './realKnownBugs'

export function expectKnownBug(area: string, id: string): void {
  const bug = knownBug(area, id)
  if (!bug) throw new Error(`${area}/${id} is not in KNOWN_BUGS`)
  test.fail(true, `known bug ${area}/${id} (${bug.seen}): ${bug.summary}`)
}

export function expectNoBug(findings: Finding[], match: string | RegExp): void {
  const hit = (id: string): boolean => (typeof match === 'string' ? id === match : match.test(id))
  expect(
    findings.filter((f) => f.verdict === 'bug' && hit(f.id)).map((f) => `${f.id}: ${f.title}`)
  ).toEqual([])
}
