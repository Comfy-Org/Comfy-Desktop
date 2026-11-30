import { ref } from 'vue'
import { productLink } from '../../../../../shared/productLink'

export const PLATFORM_OPTIONS = [
  { id: 'sidebar', label: 'A · Sidebar row' },
  { id: 'account', label: 'B · Account menu' },
  { id: 'builds', label: 'C · Builds page' }
] as const

export type PlatformOption = (typeof PLATFORM_OPTIONS)[number]['id']

function readVariant(): PlatformOption {
  const wanted = new URLSearchParams(window.location.search).get('variant')
  return PLATFORM_OPTIONS.find((option) => option.id === wanted)?.id ?? 'sidebar'
}

export const platformVariant = ref<PlatformOption>(readVariant())

export function pickVariant(id: PlatformOption): void {
  platformVariant.value = id
  const url = new URL(window.location.href)
  url.searchParams.set('variant', id)
  window.history.replaceState(window.history.state, '', url)
}

export function openPlatform(): void {
  void window.api.openExternal(productLink('https://platform.comfy.org', 'explore_platform_link'))
}
