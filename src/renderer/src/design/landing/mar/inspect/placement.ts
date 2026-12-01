export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

export type Side = 'right' | 'left' | 'below' | 'above' | 'inside'

export interface Placement {
  left: number
  top: number
  side: Side
}

const clamp = (v: number, min: number, max: number): number =>
  Math.min(Math.max(v, min), Math.max(min, max))

export function placeCard(
  target: Box,
  card: Size,
  view: Size,
  gap = 12,
  margin = 12,
  topInset = margin
): Placement {
  const p = pick(target, card, view, gap, margin)
  return {
    side: p.side,
    left: clamp(p.left, margin, view.width - card.width - margin),
    top: clamp(p.top, topInset, view.height - card.height - margin)
  }
}

function pick(target: Box, card: Size, view: Size, gap: number, margin: number): Placement {
  const right = target.left + target.width
  const bottom = target.top + target.height
  const alongY = clamp(target.top, margin, view.height - card.height - margin)
  const alongX = clamp(target.left, margin, view.width - card.width - margin)
  const room = {
    right: view.width - margin - (right + gap),
    left: target.left - gap - margin,
    below: view.height - margin - (bottom + gap),
    above: target.top - gap - margin
  }
  if (room.right >= card.width) return { left: right + gap, top: alongY, side: 'right' }
  if (room.left >= card.width)
    return { left: target.left - gap - card.width, top: alongY, side: 'left' }
  if (room.below >= card.height) return { left: alongX, top: bottom + gap, side: 'below' }
  if (room.above >= card.height)
    return { left: alongX, top: target.top - gap - card.height, side: 'above' }
  return {
    left: clamp(view.width - card.width - margin, margin, view.width),
    top: clamp(target.top + margin, margin, view.height - card.height - margin),
    side: 'inside'
  }
}

export function chipPosition(
  target: Box,
  chip: Size,
  view: Size,
  offset = 4,
  topInset = 4
): { left: number; top: number } {
  const above = target.top - offset - chip.height - 2
  return {
    left: clamp(target.left - offset, 4, view.width - chip.width - 4),
    top: above >= topInset ? above : Math.max(target.top - offset + 2, topInset)
  }
}
