import type { Verdict } from './realApp'
import { knownBug } from './realKnownBugs'

export interface AreaFindings {
  area: string
  findings: { id: string; verdict: Verdict; title: string }[]
}

export interface Summary {
  newBugs: number
  markdown: string
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 300)

export function summarizeFindings(areas: AreaFindings[]): Summary {
  const rows: string[] = []
  const counts: Record<Verdict, number> = { pass: 0, bug: 0, odd: 0, info: 0 }
  let newBugs = 0
  for (const { area, findings } of [...areas].sort((a, b) => a.area.localeCompare(b.area))) {
    for (const f of findings) {
      counts[f.verdict]++
      if (f.verdict !== 'bug' && f.verdict !== 'odd') continue
      const known = f.verdict === 'bug' && knownBug(area, f.id) !== undefined
      if (f.verdict === 'bug' && !known) newBugs++
      const label = f.verdict === 'odd' ? 'odd' : known ? 'known bug' : '**new bug**'
      rows.push(`| ${label} | ${area} | ${f.id} | ${cell(f.title)} |`)
    }
  }
  const head = `Real apps: ${counts.pass} pass, ${counts.bug} bug (${newBugs} new), ${counts.odd} odd, ${counts.info} info`
  const table = rows.length
    ? ['', '| Verdict | Area | Check | What was seen |', '| --- | --- | --- | --- |', ...rows]
    : []
  return { newBugs, markdown: [`### ${head}`, ...table, ''].join('\n') }
}
