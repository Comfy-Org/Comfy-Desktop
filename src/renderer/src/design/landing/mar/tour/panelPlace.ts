import type { Box, Size } from '../inspect/placement'

export type CoachSide = 'below' | 'above' | 'right' | 'left' | 'free'

export interface CoachSpot {
  left: number
  top: number
  side: CoachSide
  arrow: number | null
  covers: number
}

export interface CoachRoom {
  top: number
  bottom: number
  avoid: readonly Box[]
  soft?: readonly Box[]
  prefer?: CoachSide
  gap?: number
  margin?: number
}

const SIDES: readonly CoachSide[] = ['below', 'above', 'right', 'left']
const ARROW_INSET = 18

const clamp = (v: number, min: number, max: number): number =>
  Math.min(Math.max(v, min), Math.max(min, max))

export const overlap = (a: Box, b: Box): number => {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return w > 0 && h > 0 ? w * h : 0
}

export const grow = (b: Box, by: number): Box => ({
  left: b.left - by,
  top: b.top - by,
  width: b.width + by * 2,
  height: b.height + by * 2
})

interface Candidate {
  left: number
  top: number
  side: CoachSide
  fits: boolean
  arrow: number | null
}

function candidate(side: CoachSide, t: Box, card: Size, view: Size, room: CoachRoom): Candidate {
  const gap = room.gap ?? 12
  const m = room.margin ?? 12
  const minTop = room.top
  const maxTop = view.height - room.bottom - card.height
  const cx = t.left + t.width / 2
  const cy = t.top + t.height / 2
  const alongX = clamp(cx - card.width / 2, m, view.width - card.width - m)
  const alongY = clamp(cy - card.height / 2, minTop, maxTop)
  const arrowX = clamp(cx - alongX, ARROW_INSET, card.width - ARROW_INSET)
  const arrowY = clamp(cy - alongY, ARROW_INSET, card.height - ARROW_INSET)
  if (side === 'below') {
    const top = Math.max(t.top + t.height + gap, minTop)
    return { left: alongX, top, side, fits: top <= maxTop, arrow: arrowX }
  }
  if (side === 'above') {
    const top = t.top - gap - card.height
    return { left: alongX, top, side, fits: top >= minTop, arrow: arrowX }
  }
  if (side === 'right') {
    const left = t.left + t.width + gap
    return { left, top: alongY, side, fits: left + card.width <= view.width - m, arrow: arrowY }
  }
  const left = t.left - gap - card.width
  return { left, top: alongY, side, fits: left >= m, arrow: arrowY }
}

function corners(card: Size, view: Size, room: CoachRoom): Candidate[] {
  const m = room.margin ?? 12
  const right = view.width - card.width - m
  const bottom = view.height - room.bottom - card.height
  return [
    [right, bottom],
    [m, bottom],
    [right, room.top],
    [m, room.top],
    [Math.round((view.width - card.width) / 2), bottom],
    [Math.round((view.width - card.width) / 2), room.top]
  ].map(([left, top]) => ({
    left: left!,
    top: Math.max(room.top, top!),
    side: 'free',
    fits: true,
    arrow: null
  }))
}

export function placeCoach(target: Box | null, card: Size, view: Size, room: CoachRoom): CoachSpot {
  const boxOf = (c: Candidate): Box => ({ left: c.left, top: c.top, ...card })
  const hitsOf = (c: Candidate, list: readonly Box[]): number =>
    list.reduce((sum, a) => sum + overlap(boxOf(c), a), 0)
  const hits = (c: Candidate): number => hitsOf(c, room.avoid)
  const soft = (c: Candidate): number => hitsOf(c, room.soft ?? [])
  if (!target) {
    const top = corners(card, view, room)[5]!
    return { left: top.left, top: top.top, side: 'free', arrow: null, covers: 0 }
  }
  const keep = grow(target, 6)
  const covers = (c: Candidate): number => overlap(boxOf(c), keep)
  const order = room.prefer && room.prefer !== 'free' ? [room.prefer, ...SIDES] : SIDES
  const sides = order.map((s) => candidate(s, target, card, view, room)).filter((c) => c.fits)
  const least = (list: Candidate[], score: (c: Candidate) => number): Candidate | null =>
    list.reduce<Candidate | null>((best, c) => (!best || score(c) < score(best) ? c : best), null)
  const near = sides.filter((c) => covers(c) === 0 && hits(c) === 0)
  const pick =
    near.find((c) => soft(c) === 0) ??
    least(near, soft) ??
    least(
      [...sides, ...corners(card, view, room)],
      (c) => covers(c) * 1e6 + hits(c) * 1e3 + soft(c)
    )!
  return {
    left: Math.round(pick.left),
    top: Math.round(pick.top),
    side: pick.side,
    arrow: pick.arrow === null ? null : Math.round(pick.arrow),
    covers: covers(pick)
  }
}

export function badgeSpots(targets: readonly Box[], size: number, view: Size): Box[] {
  const placed: Box[] = []
  for (const t of targets) {
    let left = Math.min(Math.max(t.left - size / 2, 2), view.width - size - 2)
    const top = Math.min(Math.max(t.top - size / 2, 2), view.height - size - 2)
    let spot = { left, top, width: size, height: size }
    for (let i = 0; i < 6 && placed.some((p) => overlap(p, spot) > 0); i++) {
      left += size + 4
      spot = { left, top, width: size, height: size }
    }
    placed.push(spot)
  }
  return placed
}
