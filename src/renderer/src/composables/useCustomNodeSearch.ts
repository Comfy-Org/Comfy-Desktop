import { computed, ref } from 'vue'
import type { Ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import {
  CUSTOM_NODE_QUERY_MAX_CHARS,
  CUSTOM_NODE_SEARCH_MIN_CHARS
} from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'
import { hostCustomNodeSearch } from '../lib/customNodeSearch'
import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'

type CustomNodeSearchState = 'idle' | 'searching' | 'done' | 'failed'

const SEARCH_DEBOUNCE_MS = 250

async function askHost(query: string): Promise<CustomNodeSearchResult[]> {
  const search = hostCustomNodeSearch()
  if (!search) throw new Error('This host cannot search custom nodes')
  return search(query.slice(0, CUSTOM_NODE_QUERY_MAX_CHARS))
}

export function useCustomNodeSearch(query: Ref<string>) {
  const results = ref<CustomNodeSearchResult[]>([])
  const state = ref<CustomNodeSearchState>('idle')
  const trimmedQuery = computed(() => query.value.trim())
  const active = computed(() => trimmedQuery.value.length >= CUSTOM_NODE_SEARCH_MIN_CHARS)
  let run = 0

  function settle(thisRun: number, found: CustomNodeSearchResult[], next: CustomNodeSearchState) {
    if (thisRun !== run) return
    results.value = found
    state.value = next
  }

  watchDebounced(
    trimmedQuery,
    async (value) => {
      const thisRun = ++run
      if (value.length < CUSTOM_NODE_SEARCH_MIN_CHARS) {
        settle(thisRun, [], 'idle')
        return
      }
      state.value = 'searching'
      try {
        settle(thisRun, await askHost(value), 'done')
      } catch {
        settle(thisRun, [], 'failed')
      }
    },
    { debounce: SEARCH_DEBOUNCE_MS }
  )

  return { results, state, trimmedQuery, active }
}
