import { net } from 'electron'
import { isRegistryNodeId } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import {
  CUSTOM_NODE_QUERY_MAX_CHARS,
  CUSTOM_NODE_SEARCH_LIMIT,
  CUSTOM_NODE_SEARCH_MIN_CHARS,
  type CustomNodeSearchResult
} from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'
import { packSearchFallbacks } from './customNodeSearchFallbacks'

export interface AlgoliaConfig {
  appId: string
  apiKey: string
}

type JsonRecord = Record<string, unknown>

const SEARCH_TIMEOUT_MS = 8000
const MANAGER_PAGE_SIZE = 64
const REGISTRY_FLAGGED_STATUS = 'NodeVersionStatusFlagged'
const ALGOLIA_FLAGGED_STATUSES: ReadonlySet<unknown> = new Set(['flagged', REGISTRY_FLAGGED_STATUS])
const ALGOLIA_INDEX = 'nodes_index'
const ALGOLIA_ATTRIBUTES = ['id', 'name', 'description', 'total_install', 'latest_version_status']
const PACK_SEARCHABLE_ATTRIBUTES = ['name', 'description']

export function algoliaConfigFromBuild(): AlgoliaConfig | null {
  const appId = import.meta.env.MAIN_VITE_ALGOLIA_APP_ID
  const apiKey = import.meta.env.MAIN_VITE_ALGOLIA_API_KEY
  if (typeof appId !== 'string' || typeof apiKey !== 'string') return null
  if (!/^[A-Za-z0-9]+$/.test(appId) || !apiKey) return null
  return { appId, apiKey }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

function toResult(
  id: unknown,
  name: unknown,
  description: unknown,
  downloads: unknown,
  flagged: boolean
): CustomNodeSearchResult | null {
  if (typeof id !== 'string' || !isRegistryNodeId(id)) return null
  return {
    id,
    name: text(name) || id,
    description: text(description),
    downloads: count(downloads),
    flagged
  }
}

function records(value: unknown, key: string): JsonRecord[] {
  if (!value || typeof value !== 'object') return []
  const list = (value as JsonRecord)[key]
  return Array.isArray(list)
    ? list.filter((item): item is JsonRecord => !!item && typeof item === 'object')
    : []
}

function mostDownloadedFirst(results: (CustomNodeSearchResult | null)[]): CustomNodeSearchResult[] {
  const byId = new Map<string, CustomNodeSearchResult>()
  for (const result of results) {
    if (result && !byId.has(result.id)) byId.set(result.id, result)
  }
  return [...byId.values()]
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, CUSTOM_NODE_SEARCH_LIMIT)
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`Search failed (${response.status})`)
  return response.json()
}

function packSearchRequest(query: string): JsonRecord {
  return {
    indexName: ALGOLIA_INDEX,
    query,
    attributesToRetrieve: ALGOLIA_ATTRIBUTES,
    restrictSearchableAttributes: PACK_SEARCHABLE_ATTRIBUTES,
    hitsPerPage: MANAGER_PAGE_SIZE,
    page: 0
  }
}

async function queryAlgolia(queries: string[], config: AlgoliaConfig): Promise<JsonRecord[]> {
  const response = await net.fetch(`https://${config.appId}-dsn.algolia.net/1/indexes/*/queries`, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      'X-Algolia-Application-Id': config.appId,
      'X-Algolia-API-Key': config.apiKey
    },
    body: JSON.stringify({ requests: queries.map(packSearchRequest), strategy: 'none' })
  })
  return records(await readJson(response), 'results').flatMap((result) => records(result, 'hits'))
}

async function algoliaHits(query: string, config: AlgoliaConfig): Promise<JsonRecord[]> {
  const hits = await queryAlgolia([query], config)
  const fallbacks = packSearchFallbacks(query)
  if (hits.length > 0 || fallbacks.length === 0) return hits
  return queryAlgolia(fallbacks, config)
}

async function searchAlgolia(
  query: string,
  config: AlgoliaConfig
): Promise<CustomNodeSearchResult[]> {
  const hits = await algoliaHits(query, config)
  return mostDownloadedFirst(
    hits.map((hit) =>
      toResult(
        hit.id ?? hit.objectID,
        hit.name,
        hit.description,
        hit.total_install,
        ALGOLIA_FLAGGED_STATUSES.has(hit.latest_version_status)
      )
    )
  )
}

async function searchRegistry(query: string): Promise<CustomNodeSearchResult[]> {
  const url = new URL('https://api.comfy.org/nodes/search')
  url.searchParams.set('search', query)
  url.searchParams.set('limit', String(MANAGER_PAGE_SIZE))
  url.searchParams.set('page', '1')
  const response = await net.fetch(url.toString(), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  })
  const nodes = records(await readJson(response), 'nodes')
  return mostDownloadedFirst(
    nodes.map((node) => {
      const latest = node.latest_version as JsonRecord | undefined
      return toResult(
        node.id,
        node.name,
        node.description,
        node.downloads,
        latest?.status === REGISTRY_FLAGGED_STATUS
      )
    })
  )
}

export async function searchCustomNodes(
  rawQuery: unknown,
  config: AlgoliaConfig | null = algoliaConfigFromBuild()
): Promise<CustomNodeSearchResult[]> {
  const query =
    typeof rawQuery === 'string' ? rawQuery.trim().slice(0, CUSTOM_NODE_QUERY_MAX_CHARS) : ''
  if (query.length < CUSTOM_NODE_SEARCH_MIN_CHARS) return []
  if (config) {
    try {
      return await searchAlgolia(query, config)
    } catch {}
  }
  return searchRegistry(query)
}
