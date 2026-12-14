import { fetchJSON } from '../lib/fetch'

const COMFY_TAGS_URL = 'https://api.github.com/repos/Comfy-Org/ComfyUI/tags'
const TAGS_PER_PAGE = 100
const MAX_TAG_PAGES = 5
const TAG_READ_TIMEOUT_MS = 10_000
const TAGS_FRESH_MS = 3_600_000
const RETRY_AFTER_FAILURE_MS = 300_000
const VERSION_TAG = /^v?\d+\.\d+\.\d+$/

export type ComfyTagLookup = (commit: string) => Promise<string | undefined>
export type ComfyTagPageReader = (page: number) => Promise<unknown>

export function versionTagsByCommit(tags: unknown): Map<string, string> {
  const byCommit = new Map<string, string>()
  if (!Array.isArray(tags)) return byCommit
  for (const tag of tags) {
    if (typeof tag !== 'object' || tag === null) continue
    const { name, commit } = tag as { name?: unknown; commit?: { sha?: unknown } }
    const sha = commit?.sha
    if (typeof name !== 'string' || !VERSION_TAG.test(name) || typeof sha !== 'string') continue
    const key = sha.toLowerCase()
    if (!byCommit.has(key)) byCommit.set(key, name)
  }
  return byCommit
}

export async function readAllVersionTags(
  readPage: ComfyTagPageReader
): Promise<Map<string, string>> {
  const byCommit = new Map<string, string>()
  for (let page = 1; page <= MAX_TAG_PAGES; page++) {
    const tags = await readPage(page)
    if (!Array.isArray(tags)) throw new Error('GitHub tags answer was not a list')
    for (const [commit, name] of versionTagsByCommit(tags)) {
      if (!byCommit.has(commit)) byCommit.set(commit, name)
    }
    if (tags.length < TAGS_PER_PAGE) break
  }
  return byCommit
}

function readGithubTagPage(page: number): Promise<unknown> {
  return fetchJSON(`${COMFY_TAGS_URL}?per_page=${TAGS_PER_PAGE}&page=${page}`, {
    refresh: true,
    signal: AbortSignal.timeout(TAG_READ_TIMEOUT_MS)
  })
}

export function comfyTagLookup(
  readPage: ComfyTagPageReader = readGithubTagPage,
  now: () => number = Date.now
): ComfyTagLookup {
  let known = new Map<string, string>()
  let nextReadAt = 0
  let reading: Promise<void> | null = null

  function refresh(): Promise<void> {
    reading ??= readAllVersionTags(readPage)
      .then((tags) => {
        known = tags
        nextReadAt = now() + TAGS_FRESH_MS
      })
      .catch(() => {
        nextReadAt = now() + RETRY_AFTER_FAILURE_MS
      })
      .finally(() => {
        reading = null
      })
    return reading
  }

  return async (commit) => {
    if (now() >= nextReadAt) await refresh()
    return known.get(commit.toLowerCase())
  }
}

export const comfyTagOf: ComfyTagLookup = comfyTagLookup()
