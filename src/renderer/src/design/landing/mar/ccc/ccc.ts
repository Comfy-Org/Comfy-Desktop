import { reactive } from 'vue'
import { go, proto } from '../../useProto'
import { homeUser } from '../home/homeUser'
import type { CuratedRowId } from '../explore/hubCatalog'

export const ccc = reactive<{ open: boolean; row: CuratedRowId }>({ open: false, row: 'new' })

export const CCC_VIEW = 'ccc.workflows'

export function openCcc(): void {
  ccc.open = true
}

export function closeCcc(): void {
  ccc.open = false
}

export function previewHome(): void {
  ccc.open = false
  homeUser.id = 'new'
  proto.detail = null
  proto.activeTab = 'home'
  proto.mode = 'create'
  go('overview')
}
