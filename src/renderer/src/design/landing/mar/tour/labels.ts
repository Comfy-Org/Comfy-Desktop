import { stepRef, trackById } from './tracks'
import type { Step, Track } from './types'

export const stepCount = (t: Track): string => {
  const n = t.steps.length
  const noun = t.noun === 'cases' ? 'case' : 'step'
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

export const trackName = (t: Track): string =>
  !t.kicker || t.title.startsWith(t.kicker) ? t.title : `${t.kicker} · ${t.title}`

export const shortName = (t: Track): string =>
  /^Flow \d/.test(t.kicker) ? t.kicker : t.group === 'edge' ? t.kicker : t.title

export const stepBadge = (s: Step): string => (s.kind === 'decision' ? 'Decision' : s.n)

export function refLabel(key: string): string {
  const ref = stepRef(key)
  if (!ref) return key
  const lead = ref.track.group === 'edge' ? '' : `${ref.track.kicker} · `
  const n = ref.step.kind === 'decision' ? '' : `${ref.step.n} `
  return `${lead}${n}${ref.step.title}`
}

export function areaTitle(t: Track, s: Step): string {
  if (!s.area) return ''
  return trackById(t.id)?.areas?.find((a) => a.id === s.area)?.title ?? s.area
}

export const overviewKicker = (t: Track): string =>
  t.group === 'main' ? 'Quick overview' : !t.kicker || t.title.startsWith(t.kicker) ? '' : t.kicker
