import { describe, expect, it } from 'vitest'
import { EDGE_CASES } from '../edge/edgeStore'
import { CONTEXT_CASES, CONTEXT_KEYS, PARTS, partKeys } from './registry'

describe('Inspect registry', () => {
  it('gives every part a unique id and a label', () => {
    const ids = PARTS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const p of PARTS) expect(p.label.length).toBeGreaterThan(0)
  })

  it('uses valid CSS selectors', () => {
    for (const p of PARTS) expect(() => document.querySelectorAll(p.target), p.id).not.toThrow()
  })

  it('maps every edge case to a part or to Context', () => {
    const mapped = new Set(
      [...PARTS.flatMap((p) => p.cases ?? []), ...CONTEXT_CASES]
        .filter((c) => c.kind === 'edge')
        .map((c) => c.id)
    )
    const missing = EDGE_CASES.filter((c) => c.value !== 'off' && !mapped.has(c.value))
    expect(missing.map((c) => c.value)).toEqual([])
  })

  it('lists each option once per part', () => {
    for (const p of PARTS) {
      const keys = partKeys(p)
      expect(new Set(keys).size, p.id).toBe(keys.length)
    }
    expect(new Set(CONTEXT_KEYS).size).toBe(CONTEXT_KEYS.length)
  })
})
