import { ref } from 'vue'

/** The tab Explore opens on, once: set when an older address (Workflows,
 *  Apps) lands in Explore at Milestone 3, read and cleared by Explore. */
export const exploreStart = ref<'apps' | 'templates' | 'models' | 'tutorials' | null>(null)

export const EXPLORE_TABS = ['templates', 'apps', 'models', 'tutorials'] as const
export type ExploreTab = (typeof EXPLORE_TABS)[number]
export const isExploreTab = (v: string): v is ExploreTab =>
  (EXPLORE_TABS as readonly string[]).includes(v)

export const exploreTab = ref<string | null>(null)

export const startQuery = ref('')

export function takeStartQuery(): string {
  const text = startQuery.value
  startQuery.value = ''
  return text
}
