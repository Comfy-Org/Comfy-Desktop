export interface CustomNodeSearchResult {
  id: string
  name: string
  description: string
  downloads: number
  flagged: boolean
}

export const CUSTOM_NODE_SEARCH_MIN_CHARS = 2
export const CUSTOM_NODE_SEARCH_LIMIT = 20
export const CUSTOM_NODE_QUERY_MAX_CHARS = 100
