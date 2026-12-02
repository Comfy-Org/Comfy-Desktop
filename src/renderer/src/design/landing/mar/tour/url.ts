export interface TourLink {
  index: boolean
  track: string
  step: number
}

const isCount = (v: string | null): v is string => v !== null && /^\d+$/.test(v)

export function readTourLink(
  q: URLSearchParams,
  isTrack: (id: string) => boolean,
  isHomeTourMode: (v: string) => boolean
): TourLink | null {
  const flows = q.get('flows')
  if (flows !== null) {
    if (!flows || !isTrack(flows)) return { index: true, track: '', step: 0 }
    const n = q.get('flowStep')
    return { index: false, track: flows, step: isCount(n) ? Math.max(0, Number(n) - 1) : 0 }
  }
  const tour = q.get('tour')
  if (tour === null || isHomeTourMode(tour)) return null
  if (!tour || tour === 'flows' || !isTrack(tour)) return { index: true, track: '', step: 0 }
  const n = q.get('step')
  return { index: false, track: tour, step: isCount(n) ? Math.max(0, Number(n) - 1) : 0 }
}

export const TOUR_KEYS = ['flows', 'flowStep'] as const

export function stepQuery(track: string, step: number, q: string, theme: string): string {
  const base = `share=1&m=8.6&theme=${theme}&tour=off`
  return `${base}${q}&flows=${track}&flowStep=${step + 1}`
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
