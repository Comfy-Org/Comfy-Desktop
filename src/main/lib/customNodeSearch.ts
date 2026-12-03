import { net } from 'electron'
import { isRegistryNodeId } from '../../shared/customNodeChoices'
import {
  CUSTOM_NODE_QUERY_MAX_CHARS,
  CUSTOM_NODE_SEARCH_LIMIT,
  CUSTOM_NODE_SEARCH_MIN_CHARS,
  type CustomNodeSearchResult
} from '../../shared/customNodeSearch'

export interface AlgoliaConfig {
  appId: string
  apiKey: string
}

const SEARCH_TIMEOUT_MS = 8000
const REGISTRY_CANDIDATES = 50
const FLAGGED_STATUS = 'NodeVersionStatusFlagged'
const ALGOLIA_ATTRIBUTES = ['id', 'name', 'description', 'total_install', 'latest_version_status']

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
  status: unknown
): CustomNodeSearchResult | null {
  if (typeof id !== 'string' || !isRegistryNodeId(id)) return null
  return {
    id,
    name: text(name) || id,
    description: text(description),
    downloads: count(downloads),
    flagged: status === FLAGGED_STATUS
  }
}

function records(value: unknown, key: string): Record<string, unknown>[] {
  if (!value || typeof value !== 'object') return []
  const list = (value as Record<string, unknown>)[key]
  return Array.isArray(list)
    ? list.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    : []
}

function unique(results: (CustomNodeSearchResult | null)[]): CustomNodeSearchResult[] {
  const seen = new Set<string>()
  const kept: CustomNodeSearchResult[] = []
  for (const result of results) {
    if (!result || seen.has(result.id)) continue
    seen.add(result.id)
    kept.push(result)
  }
  return kept.slice(0, CUSTOM_NODE_SEARCH_LIMIT)
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(`Search failed (${response.status})`)
  return response.json()
}

async function searchAlgolia(
  query: string,
  config: AlgoliaConfig
): Promise<CustomNodeSearchResult[]> {
  const response = await net.fetch(
    `https://${config.appId}-dsn.algolia.net/1/indexes/nodes_index/query`,
    {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'X-Algolia-Application-Id': config.appId,
        'X-Algolia-API-Key': config.apiKey
      },
      body: JSON.stringify({
        query,
        hitsPerPage: CUSTOM_NODE_SEARCH_LIMIT,
        attributesToRetrieve: ALGOLIA_ATTRIBUTES,
        restrictSearchableAttributes: ['name', 'description']
      })
    }
  )
  const hits = records(await readJson(response), 'hits')
  return unique(
    hits.map((hit) =>
      toResult(hit.id, hit.name, hit.description, hit.total_install, hit.latest_version_status)
    )
  )
}

async function searchRegistry(query: string): Promise<CustomNodeSearchResult[]> {
  const url = new URL('https://api.comfy.org/nodes/search')
  url.searchParams.set('search', query)
  url.searchParams.set('limit', String(REGISTRY_CANDIDATES))
  const response = await net.fetch(url.toString(), {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS)
  })
  const nodes = records(await readJson(response), 'nodes')
  const results = nodes.map((node) => {
    const latest = node.latest_version as Record<string, unknown> | undefined
    return toResult(node.id, node.name, node.description, node.downloads, latest?.status)
  })
  return unique(
    results
      .filter((result): result is CustomNodeSearchResult => result !== null)
      .sort((a, b) => b.downloads - a.downloads)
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
