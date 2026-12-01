import type { TemplateSearchCandidate, TemplateSearchResult } from '../../types/ipc'

export type SearchRowKind = 'result' | 'also'

const WEAK_MATCH_FLOOR = 0.05
const STRONG_MATCH = 0.85

export type MatchLevel = 'strong' | 'good' | 'weak'

export type BadgeTone = 'partner' | 'best' | 'download' | 'size' | 'input' | 'terms' | MatchLevel

export interface SearchRow {
  key: string
  kind: SearchRowKind
  candidate: TemplateSearchCandidate
  showsFit: boolean
}

export function matchLevel(candidate: TemplateSearchCandidate): MatchLevel | null {
  if (candidate.fit === null || candidate.fit < WEAK_MATCH_FLOOR) return null
  if (candidate.nearMatch) return 'weak'
  return candidate.fit >= STRONG_MATCH ? 'strong' : 'good'
}

function shown(candidate: TemplateSearchCandidate): boolean {
  return !candidate.nearMatch || (candidate.fit ?? 0) >= WEAK_MATCH_FLOOR
}

function rowsOf(kind: SearchRowKind, candidates: TemplateSearchCandidate[]) {
  return candidates
    .filter(shown)
    .map((candidate) => ({ key: `${kind}:${candidate.templateId}`, kind, candidate }))
}

interface CardBox {
  left: number
  top: number
  width: number
}

function centre(box: CardBox): number {
  return box.left + box.width / 2
}

export function verticalNeighbour(boxes: CardBox[], active: number, step: 1 | -1): number | null {
  const from = boxes[active]
  if (!from) return null
  const tops = [...new Set(boxes.map((box) => Math.round(box.top)))].sort((a, b) => a - b)
  const row = tops.indexOf(Math.round(from.top))
  const target = tops[(row + step + tops.length) % tops.length]
  let nearest: number | null = null
  let nearestDistance = Infinity
  for (const [index, box] of boxes.entries()) {
    const distance = Math.abs(centre(box) - centre(from))
    if (Math.round(box.top) !== target || distance >= nearestDistance) continue
    nearest = index
    nearestDistance = distance
  }
  return nearest
}

export function searchRows(result: TemplateSearchResult): SearchRow[] {
  const rows = [...rowsOf('result', result.results), ...rowsOf('also', result.alsoTry)]
  return rows.map((row, index) => ({
    ...row,
    showsFit: row.candidate.fit !== rows[index - 1]?.candidate.fit
  }))
}
