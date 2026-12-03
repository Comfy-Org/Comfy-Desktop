import { computed, reactive } from 'vue'
import { can } from '../../milestones'
import { CATALOG_NAME } from '../shell/catalogNames'

export type HomeSectionId = 'search' | 'recents' | 'workflows' | 'apps' | 'builds'

export interface HomeSectionSlot {
  id: HomeSectionId
  shown: boolean
}

export const HOME_SECTIONS: { id: HomeSectionId; label: string }[] = [
  { id: 'search', label: 'Search' },
  { id: 'recents', label: 'Recently used' },
  { id: 'workflows', label: CATALOG_NAME },
  { id: 'apps', label: 'Apps' },
  { id: 'builds', label: 'Builds' }
]

export const hasHomeSections = (): boolean => can.value.library

const HIDDEN_MARK = '-'

export const encodeHomeSections = (slots: HomeSectionSlot[]): string =>
  slots.map((s) => (s.shown ? s.id : `${HIDDEN_MARK}${s.id}`)).join(',')

export const defaultHomeSections = (): string =>
  encodeHomeSections(HOME_SECTIONS.map((s) => ({ id: s.id, shown: true })))

export function decodeHomeSections(code: string): HomeSectionSlot[] {
  const known = HOME_SECTIONS.map((s) => s.id)
  const slots: HomeSectionSlot[] = []
  for (const token of code.split(',').map((t) => t.trim())) {
    const hidden = token.startsWith(HIDDEN_MARK)
    const id = (hidden ? token.slice(HIDDEN_MARK.length) : token) as HomeSectionId
    if (known.includes(id) && !slots.some((s) => s.id === id)) slots.push({ id, shown: !hidden })
  }
  for (const id of known) if (!slots.some((x) => x.id === id)) slots.push({ id, shown: true })
  return slots
}

export const normalizeHomeSections = (code: string): string =>
  encodeHomeSections(decodeHomeSections(code))

export const homeSections = reactive<{ id: string }>({ id: defaultHomeSections() })

export const homeSectionsAtDefault = (): boolean =>
  normalizeHomeSections(homeSections.id) === defaultHomeSections()

export const homeSectionSlots = computed(() => decodeHomeSections(homeSections.id))

export const shownHomeSections = computed(() =>
  homeSectionSlots.value.filter((s) => s.shown).map((s) => s.id)
)

export const homeSectionLabel = (id: HomeSectionId): string =>
  HOME_SECTIONS.find((s) => s.id === id)?.label ?? id

export function moveHomeSection(from: number, to: number): void {
  const slots = [...homeSectionSlots.value]
  if (from === to || to < 0 || to >= slots.length) return
  const [slot] = slots.splice(from, 1)
  if (!slot) return
  slots.splice(to, 0, slot)
  homeSections.id = encodeHomeSections(slots)
}

export function setHomeSectionShown(id: HomeSectionId, shown: boolean): void {
  homeSections.id = encodeHomeSections(
    homeSectionSlots.value.map((s) => (s.id === id ? { ...s, shown } : s))
  )
}
