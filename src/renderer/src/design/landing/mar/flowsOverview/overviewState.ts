import { reactive } from 'vue'
import { setInspect } from '../inspect/inspectState'
import { tuner } from '../uiTuner'
import { withoutTourKeys } from '../tour/url'

export const overview = reactive({ open: false, shown: '' })

export function openOverview(): void {
  setInspect(false)
  tuner.open = false
  overview.shown = ''
  overview.open = true
}

export function closeOverview(): void {
  overview.open = false
  overview.shown = ''
  const q = withoutTourKeys(location.search)
  if (q === new URLSearchParams(location.search).toString()) return
  history.replaceState(history.state, '', `${location.pathname}${q ? `?${q}` : ''}`)
}

export function showFlow(id: string): void {
  overview.shown = id
}

export function hideFlow(): void {
  overview.shown = ''
}
