import { computed, reactive, watch } from 'vue'
import { can } from '../../milestones'
import { proto, type Page } from '../../useProto'
import { exploreStart, exploreTab } from '../explore/exploreStart'

export type TplNav = 'explore' | 'separate'

export const TPL_NAVS: { value: TplNav; label: string }[] = [
  { value: 'separate', label: 'Separate' },
  { value: 'explore', label: 'Explore' }
]

export const tplNav = reactive<{ id: TplNav }>({ id: 'separate' })

export const tplNavSeparate = computed(() => can.value.library && tplNav.id === 'separate')

export const HUB_PAGES = {
  templates: 'hub-workflows',
  apps: 'hub-apps'
} as const satisfies Record<'templates' | 'apps', Page>

const hubOf = (page: string): 'templates' | 'apps' | null =>
  page === HUB_PAGES.templates ? 'templates' : page === HUB_PAGES.apps ? 'apps' : null

export function useTplNavPages(): void {
  watch(
    [() => proto.page, tplNavSeparate],
    ([page, separate]) => {
      if (separate && page === 'explore') {
        const start = exploreStart.value ?? exploreTab.value
        exploreStart.value = null
        proto.page = HUB_PAGES[start === 'apps' ? 'apps' : 'templates']
        return
      }
      const hub = hubOf(page)
      if (separate || !hub) return
      exploreStart.value = hub
      proto.page = 'explore'
    },
    { immediate: true }
  )
}
