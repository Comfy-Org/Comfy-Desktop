import { watch } from 'vue'
import { can } from '../../milestones'
import { go, proto, type Page } from '../../useProto'
import { exploreStart } from './exploreStart'

export type Catalog = 'apps' | 'templates'

const catalogPage = (on: Catalog): Page => {
  if (on === 'apps') return 'apps'
  return can.value.release ? 'overview' : 'workflows'
}

export function openCatalog(on: Catalog): void {
  if (can.value.catalogPages) return go(catalogPage(on))
  exploreStart.value = on
  go('explore')
}

export function useCatalogPagesForExplore(): void {
  watch(
    [() => proto.page, () => can.value.catalogPages],
    ([page, split]) => {
      if (!split || page !== 'explore') return
      proto.page = catalogPage(exploreStart.value === 'apps' ? 'apps' : 'templates')
    },
    { immediate: true }
  )
}
