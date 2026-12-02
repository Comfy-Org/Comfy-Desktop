import type { Box, Size } from '../inspect/placement'

export type Corner =
  | 'bottom-right'
  | 'bottom-left'
  | 'top-right'
  | 'top-left'
  | 'bottom-center'
  | 'top-center'
  | 'middle-right'
  | 'middle-left'

export interface PanelSpot {
  left: number
  top: number
  corner: Corner
  covers: number
}

const ORDER: readonly Corner[] = [
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
  'bottom-center',
  'top-center',
  'middle-right',
  'middle-left'
]

const SCAN_STEP = 12

const overlap = (a: Box, b: Box): number => {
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

function spotAt(corner: Corner, panel: Size, view: Size, margin: number, topInset: number) {
  const right = view.width - panel.width - margin
  const bottom = view.height - panel.height - margin
  const centerX = Math.round((view.width - panel.width) / 2)
  const middleY = Math.max(topInset, Math.round((view.height - panel.height) / 2))
  const at: Record<Corner, [number, number]> = {
    'bottom-right': [right, bottom],
    'bottom-left': [margin, bottom],
    'top-right': [right, topInset],
    'top-left': [margin, topInset],
    'bottom-center': [centerX, bottom],
    'top-center': [centerX, topInset],
    'middle-right': [right, middleY],
    'middle-left': [margin, middleY]
  }
  const [left, top] = at[corner]
  return { left: Math.max(margin, left), top: Math.max(topInset, top) }
}

export function placePanel(
  targets: readonly Box[],
  panel: Size,
  view: Size,
  prefer?: Corner | { left: number; top: number; corner: Corner },
  margin = 16,
  topInset = 52,
  clearance = 10
): PanelSpot {
  const keep = targets.map((t) => grow(t, clearance))
  const coverOf = (left: number, top: number): number =>
    keep.reduce(
      (sum, t) => sum + overlap({ left, top, width: panel.width, height: panel.height }, t),
      0
    )
  if (typeof prefer === 'object') {
    const fits =
      prefer.left >= margin &&
      prefer.top >= topInset &&
      prefer.left + panel.width <= view.width - margin + 1 &&
      prefer.top + panel.height <= view.height - margin + 1
    if (fits && coverOf(prefer.left, prefer.top) === 0) return { ...prefer, covers: 0 }
  }
  const first = typeof prefer === 'object' ? prefer.corner : prefer
  const order = first ? [first, ...ORDER.filter((c) => c !== first)] : ORDER
  let best: PanelSpot | null = null
  for (const corner of order) {
    const { left, top } = spotAt(corner, panel, view, margin, topInset)
    const covers = coverOf(left, top)
    if (covers === 0) return { left, top, corner, covers }
    if (!best || covers < best.covers) best = { left, top, corner, covers }
  }
  const lefts: [Corner, number][] = [
    ['middle-right', view.width - panel.width - margin],
    ['middle-left', margin],
    ['bottom-center', Math.round((view.width - panel.width) / 2)]
  ]
  const lowest = Math.max(topInset, view.height - panel.height - margin)
  for (const [corner, left] of lefts)
    for (let top = lowest; top >= topInset; top -= SCAN_STEP) {
      const covers = coverOf(Math.max(margin, left), top)
      if (covers === 0) return { left: Math.max(margin, left), top, corner, covers }
    }
  return best ?? { left: margin, top: topInset, corner: 'top-left', covers: 0 }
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
