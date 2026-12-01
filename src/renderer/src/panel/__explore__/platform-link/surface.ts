import { computed, ref } from 'vue'

export function readUrlChoice<T extends string>(
  name: string,
  choices: readonly { id: T }[],
  fallback: T
): T {
  const wanted = new URLSearchParams(window.location.search).get(name)
  return choices.find((choice) => choice.id === wanted)?.id ?? fallback
}

export function writeUrlChoice(name: string, value: string): void {
  const url = new URL(window.location.href)
  url.searchParams.set(name, value)
  window.history.replaceState(window.history.state, '', url)
}

export const SURFACES = [
  { id: 'desktop', label: 'Desktop' },
  { id: 'browser', label: 'Browser · app.comfy.org' }
] as const

export type Surface = (typeof SURFACES)[number]['id']

export const surface = ref<Surface>(readUrlChoice('surface', SURFACES, 'desktop'))

export const onDesktop = computed(() => surface.value === 'desktop')

export function pickSurface(id: Surface): void {
  surface.value = id
  writeUrlChoice('surface', id)
}

export const cloudBuildDialogOpen = ref(false)

export function openedCloudBuildDialog(): boolean {
  if (onDesktop.value) return false
  cloudBuildDialogOpen.value = true
  return true
}

export function shownOnSurface(installation: { sourceCategory?: string }): boolean {
  return onDesktop.value || installation.sourceCategory === 'cloud'
}
