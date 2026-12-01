import { ref } from 'vue'
import { CodeXml } from '@lucide/vue'
import { productLink } from '../../../../../shared/productLink'
import type { MenuAction } from '../../../views/comfyUISettings/MoreMenu.vue'
import { readUrlChoice, writeUrlChoice } from './surface'

export const BUILD_PAGE_OPTIONS = [
  { id: 'meta', label: 'D1 · Under the build name' },
  { id: 'menu', label: 'D2 · In the ⋯ menu' }
] as const

export const CONSOLE_NAME = 'Comfy Console'

export type BuildPageOption = (typeof BUILD_PAGE_OPTIONS)[number]['id']

export const buildPageVariant = ref<BuildPageOption>(
  readUrlChoice('variant', BUILD_PAGE_OPTIONS, 'meta')
)

export const buildPagesOpen = ref(0)

export function pickVariant(id: BuildPageOption): void {
  buildPageVariant.value = id
  writeUrlChoice('variant', id)
}

export function openPlatform(): void {
  void window.api.openExternal(productLink('https://platform.comfy.org', 'explore_platform_link'))
}

export function openPlatformBuilds(): void {
  void window.api.openExternal(
    productLink('https://platform.comfy.org/profile/builds', 'explore_platform_link_build')
  )
}

const PLATFORM_MENU_ID = 'explore-platform-deployments'

export function withPlatformMenuItem(actions: MenuAction[]): MenuAction[] {
  if (buildPageVariant.value !== 'menu' || actions.length === 0) return actions
  const item: MenuAction = {
    id: PLATFORM_MENU_ID,
    label: 'Deployments and usage',
    icon: CodeXml,
    separator: true
  }
  const groupEnd = actions.findIndex((action, index) => index > 0 && action.separator === true)
  const at = groupEnd < 0 ? actions.length : groupEnd
  return [...actions.slice(0, at), item, ...actions.slice(at)]
}

export function pickedPlatformMenuItem(id: string): boolean {
  if (id !== PLATFORM_MENU_ID) return false
  openPlatformBuilds()
  return true
}
