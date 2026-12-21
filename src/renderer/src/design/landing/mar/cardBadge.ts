import { reactive, watch } from 'vue'

/** Tweak: the badges on a card's picture, as Desktop draws them, and how tall they are. */
export type CardBadgeSize = 'off' | '24' | '20'

export const CARD_BADGE_SIZES: { value: CardBadgeSize; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: '24', label: '24px' },
  { value: '20', label: '20px' }
]

const KEY = 'comfy.design.mar.cardBadge'

function stored(): CardBadgeSize {
  try {
    const v = localStorage.getItem(KEY)
    return CARD_BADGE_SIZES.some((s) => s.value === v) ? (v as CardBadgeSize) : 'off'
  } catch {
    return 'off'
  }
}

export const cardBadge = reactive<{ id: CardBadgeSize }>({ id: stored() })

watch(
  () => cardBadge.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)

const SAMPLES: string[][] = [['crown', 'BETA'], ['Try HappyWan'], [], ['crown']]

/** Sample badges by place in the grid: the prototype's catalog has none of its own. */
export const sampleBadges = (index: number): string[] => SAMPLES[index % SAMPLES.length] ?? []
