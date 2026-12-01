import { describe, expect, it } from 'vitest'
import { chipPosition, placeCard } from './placement'

const VIEW = { width: 1440, height: 900 }
const CARD = { width: 340, height: 400 }

describe('placeCard', () => {
  it('sits to the right of a part on the left of the screen', () => {
    const p = placeCard({ left: 20, top: 100, width: 220, height: 32 }, CARD, VIEW)
    expect(p.side).toBe('right')
    expect(p.left).toBe(252)
  })

  it('flips to the left when the right side has no room', () => {
    const p = placeCard({ left: 1100, top: 100, width: 300, height: 200 }, CARD, VIEW)
    expect(p.side).toBe('left')
    expect(p.left + CARD.width).toBeLessThanOrEqual(1100)
  })

  it('goes below a wide part, then above it', () => {
    const below = placeCard({ left: 100, top: 40, width: 1240, height: 60 }, CARD, VIEW)
    expect(below.side).toBe('below')
    const above = placeCard({ left: 100, top: 700, width: 1240, height: 120 }, CARD, VIEW)
    expect(above.side).toBe('above')
  })

  it('stays inside the viewport when the part fills it', () => {
    const p = placeCard({ left: 0, top: 0, width: 1440, height: 900 }, CARD, VIEW)
    expect(p.side).toBe('inside')
    expect(p.left + CARD.width).toBeLessThanOrEqual(VIEW.width)
    expect(p.top + CARD.height).toBeLessThanOrEqual(VIEW.height)
    expect(p.top).toBeGreaterThanOrEqual(0)
  })

  it('stays on screen when the part has scrolled out of view', () => {
    const p = placeCard({ left: 300, top: 1200, width: 1000, height: 200 }, CARD, VIEW)
    expect(p.top + CARD.height).toBeLessThanOrEqual(VIEW.height)
    expect(p.top).toBeGreaterThanOrEqual(0)
  })

  it('keeps clear of the Inspect bar at the top', () => {
    const p = placeCard({ left: 1100, top: 10, width: 300, height: 880 }, CARD, VIEW, 12, 12, 48)
    expect(p.top).toBeGreaterThanOrEqual(48)
  })

  it('never covers the part when any side fits', () => {
    const target = { left: 500, top: 300, width: 300, height: 200 }
    const p = placeCard(target, CARD, VIEW)
    const overlaps =
      p.left < target.left + target.width &&
      p.left + CARD.width > target.left &&
      p.top < target.top + target.height &&
      p.top + CARD.height > target.top
    expect(overlaps).toBe(false)
  })
})

describe('chipPosition', () => {
  it('sits above the outline', () => {
    const c = chipPosition(
      { left: 100, top: 100, width: 200, height: 50 },
      { width: 120, height: 22 },
      VIEW
    )
    expect(c.top).toBeLessThan(100)
    expect(c.left).toBe(96)
  })

  it('moves inside the outline at the top of the screen', () => {
    const c = chipPosition(
      { left: 0, top: 2, width: 200, height: 50 },
      { width: 120, height: 22 },
      VIEW
    )
    expect(c.top).toBeGreaterThanOrEqual(0)
    expect(c.left).toBeGreaterThanOrEqual(4)
  })
})
