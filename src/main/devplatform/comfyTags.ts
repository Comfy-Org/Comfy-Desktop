import { fetchJSON } from '../lib/fetch'

const COMFY_TAGS_URL = 'https://api.github.com/repos/Comfy-Org/ComfyUI/tags?per_page=100'
const VERSION_TAG = /^v?\d+\.\d+\.\d+$/
const TAGS_FRESH_MS = 3_600_000

export type ComfyTagLookup = (commit: string) => Promise<string | undefined>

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

export function comfyTagLookup(
  readTags: () => Promise<unknown> = () => fetchJSON(COMFY_TAGS_URL),
  now: () => number = Date.now
): ComfyTagLookup {
  let tags: Promise<Map<string, string>> | null = null
  let readAt = 0
  return async (commit) => {
    if (!tags || now() - readAt > TAGS_FRESH_MS) {
      readAt = now()
      tags = readTags().then(versionTagsByCommit)
    }
    try {
      return (await tags).get(commit.toLowerCase())
    } catch (err) {
      tags = null
      throw err
    }
  }
}

export const comfyTagOf: ComfyTagLookup = comfyTagLookup()
