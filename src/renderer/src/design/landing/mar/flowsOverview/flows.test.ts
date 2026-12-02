import { describe, expect, it } from 'vitest'
import {
  OVERVIEW_FLOWS,
  OVERVIEW_GROUPS,
  flowFigmaUrl,
  flowLabel,
  flowsIn,
  stepFlow
} from './flows'

describe('flows overview', () => {
  it('lists the main journey and flows 1 to 5 under Journeys, in order', () => {
    expect(flowsIn('journeys').map(flowLabel)).toEqual([
      'Overview · Main journey',
      'Flow 1 · First launch',
      'Flow 2 · Start from an app',
      'Flow 3 · Start from a template',
      'Flow 4 · Create',
      'Flow 5 · Come back'
    ])
  })

  it('gives edge cases one card with its seven areas', () => {
    const edge = flowsIn('edge')
    expect(edge).toHaveLength(1)
    expect(edge[0]?.areas).toHaveLength(7)
  })

  it('has a group for every flow and unique ids', () => {
    const groups = new Set(OVERVIEW_GROUPS.map((g) => g.id))
    expect(OVERVIEW_FLOWS.every((f) => groups.has(f.group))).toBe(true)
    expect(new Set(OVERVIEW_FLOWS.map((f) => f.id)).size).toBe(OVERVIEW_FLOWS.length)
  })

  it('links every flow and area to its Figma node', () => {
    expect(flowFigmaUrl('107:2')).toBe(
      'https://www.figma.com/design/GYFWoHkvuxGpnLFsRUojOL/?node-id=107-2'
    )
    const nodes = OVERVIEW_FLOWS.flatMap((f) => [f.node, ...(f.areas ?? []).map((a) => a.node)])
    for (const n of nodes) expect(n).toMatch(/^\d+:\d+$/)
  })

  it('has an image and its size for every capture', () => {
    for (const f of OVERVIEW_FLOWS) {
      expect(f.img, f.id).toBeTruthy()
      expect(f.width).toBeGreaterThan(0)
      expect(f.height).toBeGreaterThan(0)
    }
  })

  it('moves between flows with wraparound', () => {
    const first = OVERVIEW_FLOWS[0]!.id
    const last = OVERVIEW_FLOWS[OVERVIEW_FLOWS.length - 1]!.id
    expect(stepFlow(first, -1)).toBe(last)
    expect(stepFlow(last, 1)).toBe(first)
    expect(stepFlow(first, 1)).toBe(OVERVIEW_FLOWS[1]!.id)
    expect(stepFlow('missing', 1)).toBe(first)
  })
})
