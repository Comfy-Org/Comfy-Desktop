import { describe, expect, it } from 'vitest'

import { badgesFrom } from './catalogBadges'

const CROWN = {
  id: 'uses-credits',
  style: 'crown',
  text: { en: 'Uses credits', 'zh-CN': '使用积分' },
  description: {
    en: 'Runs a paid partner model on Comfy Cloud',
    'zh-CN': '在 Comfy Cloud 上运行付费合作模型'
  }
}
const NEW_CHIP = { id: 'new', style: 'chip', text: { en: 'New' } }

function badge(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...NEW_CHIP, ...over }
}

describe('the badges a catalog card carries', () => {
  it('keep the badges in the order given, with only the English and Chinese words', () => {
    const badges = badgesFrom([
      { ...CROWN, text: { ...CROWN.text, ja: 'クレジット' }, tone: 'gold' },
      badge({ id: 'video', style: 'label', text: { en: ' Video ' } })
    ])

    expect(badges).toEqual([CROWN, { id: 'video', style: 'label', text: { en: 'Video' } }])
  })

  it('are missing when the value is not a list, and an empty list when the list is empty', () => {
    expect(badgesFrom(undefined)).toBeNull()
    expect(badgesFrom('crown')).toBeNull()
    expect(badgesFrom({ 0: CROWN })).toBeNull()
    expect(badgesFrom([])).toEqual([])
  })

  it.each([
    ['no English text', badge({ text: { 'zh-CN': '新' } })],
    ['English text that is blank', badge({ text: { en: '   ' } })],
    ['English text over 24 characters', badge({ text: { en: 'x'.repeat(25) } })],
    ['text that is not an object', badge({ text: 'New' })],
    ['a style Desktop does not draw', badge({ style: 'ribbon' })],
    ['no style', badge({ style: undefined })],
    ['no id', badge({ id: undefined })],
    ['an id with a space', badge({ id: 'new badge' })],
    ['an entry that is not an object', 'new']
  ])('drop a badge with %s', (_case, dropped) => {
    expect(badgesFrom([dropped, CROWN])).toEqual([CROWN])
  })

  it('keep the first of two badges with the same id', () => {
    const badges = badgesFrom([badge(), badge({ style: 'label', text: { en: 'Fresh' } })])

    expect(badges).toEqual([NEW_CHIP])
  })

  it('keep at most four badges, counting only the ones they keep', () => {
    const badges = badgesFrom([
      badge({ id: 'one' }),
      badge({ id: 'bad', style: 'ribbon' }),
      badge({ id: 'two' }),
      badge({ id: 'three' }),
      badge({ id: 'four' }),
      badge({ id: 'five' })
    ])

    expect(badges?.map((kept) => kept.id)).toEqual(['one', 'two', 'three', 'four'])
  })

  it('keep the English words when the Chinese ones are missing, blank or too long', () => {
    const badges = badgesFrom([
      badge({ id: 'one', text: { en: 'New', 'zh-CN': '' } }),
      badge({ id: 'two', text: { en: 'New', 'zh-CN': '新'.repeat(25) } }),
      badge({ id: 'three', text: { en: 'New', 'zh-CN': 7 } })
    ])

    expect(badges?.map((kept) => kept.text)).toEqual([{ en: 'New' }, { en: 'New' }, { en: 'New' }])
  })

  it('keep a badge without its description when the description has no English or runs over 160 characters', () => {
    const badges = badgesFrom([
      badge({ id: 'one', description: { 'zh-CN': '新应用' } }),
      badge({ id: 'two', description: { en: 'x'.repeat(161) } }),
      badge({ id: 'three', description: 'Just added' }),
      badge({ id: 'four', description: { en: 'x'.repeat(160) } })
    ])

    expect(badges).toEqual([
      { ...NEW_CHIP, id: 'one' },
      { ...NEW_CHIP, id: 'two' },
      { ...NEW_CHIP, id: 'three' },
      { ...NEW_CHIP, id: 'four', description: { en: 'x'.repeat(160) } }
    ])
  })
})
