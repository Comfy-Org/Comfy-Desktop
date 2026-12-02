const isCount = (v: string | null): v is string => v !== null && /^\d+$/.test(v)

export interface TourLink {
  index: boolean
  track: string
  step: number
  card: boolean
}

const INDEX: TourLink = { index: true, track: '', step: 0, card: false }

const stepLink = (track: string, n: string | null): TourLink => ({
  index: false,
  track,
  step: isCount(n) ? Math.max(0, Number(n) - 1) : 0,
  card: !isCount(n)
})

export function readTourLink(
  q: URLSearchParams,
  isTrack: (id: string) => boolean,
  isHomeTourMode: (v: string) => boolean
): TourLink | null {
  const flows = q.get('flows')
  if (flows !== null) {
    if (!flows || !isTrack(flows)) return INDEX
    return stepLink(flows, q.get('flowStep'))
  }
  const tour = q.get('tour')
  if (tour === null || isHomeTourMode(tour)) return null
  if (!tour || tour === 'flows' || !isTrack(tour)) return INDEX
  return stepLink(tour, q.get('step'))
}

export const TOUR_KEYS = ['flows', 'flowStep'] as const

const DEFAULT_TOUR_MILESTONE = '8.6'
const MILESTONE_IN_QUERY = /&m=([\d.]+)/

export function stepQuery(track: string, step: number, q: string, theme: string): string {
  const m = MILESTONE_IN_QUERY.exec(q)?.[1] ?? DEFAULT_TOUR_MILESTONE
  const base = `share=1&m=${m}&theme=${theme}&tour=off`
  return `${base}${q.replace(MILESTONE_IN_QUERY, '')}&flows=${track}&flowStep=${step + 1}`
}

export function withoutTourKeys(search: string): string {
  const q = new URLSearchParams(search)
  for (const k of TOUR_KEYS) q.delete(k)
  const tour = q.get('tour')
  if (tour !== null && tour !== 'auto' && tour !== 'off') {
    q.delete('tour')
    q.delete('step')
  }
  return q.toString()
}
