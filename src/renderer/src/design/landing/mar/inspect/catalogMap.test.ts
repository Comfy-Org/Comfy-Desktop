import '../templateOpen/prepTabs'
import { describe, expect, it } from 'vitest'
import { ENTRIES } from '../tuner/catalog'
import { ACCESSORS } from './accessors'
import { CONTEXT_KEYS, PARTS, claimedKeys, partKeys } from './registry'

const COMPOUND = ['homeSections', 'ports', 'ccc', 'tplCases', 'edgeCase']

describe('Inspect and the Playground catalog', () => {
  const keys = new Set(ENTRIES.map((e) => e.key))

  it('only names options the catalog has', () => {
    for (const k of [...PARTS.flatMap(partKeys), ...CONTEXT_KEYS]) expect(keys.has(k), k).toBe(true)
  })

  it('can read and write every option it shows as choices', () => {
    for (const e of ENTRIES) {
      if (COMPOUND.includes(e.key)) continue
      expect(ACCESSORS[e.key], e.key).toBeDefined()
    }
  })

  it('shows cases as edge cases, not as option rows', () => {
    const claimed = claimedKeys()
    expect(claimed.has('edgeCase')).toBe(false)
    expect(claimed.has('tplCases')).toBe(false)
  })

  it('leaves no catalog entry without a home: a part, Context, or a case list', () => {
    const claimed = claimedKeys()
    const homeless = ENTRIES.map((e) => e.key).filter(
      (k) => !claimed.has(k) && !ACCESSORS[k] && !COMPOUND.includes(k)
    )
    expect(homeless).toEqual([])
  })
})
