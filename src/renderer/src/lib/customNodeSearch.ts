import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'

type SearchCustomNodes = (query: string) => Promise<CustomNodeSearchResult[]>

export function hostCustomNodeSearch(): SearchCustomNodes | null {
  const api = window.api as Partial<typeof window.api> | undefined
  const search = api?.searchCustomNodes
  return typeof search === 'function' ? (query) => search.call(api, query) : null
}
