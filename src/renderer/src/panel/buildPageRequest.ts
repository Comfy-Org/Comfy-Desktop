import { resolvePickerTab, type PickerTab } from '../lib/pickerTabs'
import type { ManageOpenOptions } from '../composables/useInstallContextMenu'

export interface BuildPageRequest {
  initialTab: PickerTab
  tabNonce: number
  autoAction: string | null
  nonce: number
}

export const NO_BUILD_PAGE_REQUEST: BuildPageRequest = {
  initialTab: 'update',
  tabNonce: 0,
  autoAction: null,
  nonce: 0
}

export function nextBuildPageRequest(
  previous: BuildPageRequest,
  opts: ManageOpenOptions & { samePage?: boolean } = {}
): BuildPageRequest {
  const autoAction = opts.autoAction ?? null
  const keepsTab = opts.samePage === true && opts.initialTab === undefined && autoAction !== null
  return {
    initialTab: keepsTab ? previous.initialTab : resolvePickerTab(opts.initialTab, 'update'),
    tabNonce: keepsTab ? previous.tabNonce : previous.tabNonce + 1,
    autoAction,
    nonce: previous.nonce + 1
  }
}
