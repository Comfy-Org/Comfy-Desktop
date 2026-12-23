import path from 'node:path'
import { stateDir } from '../lib/paths'
import { readFileWithRetrySync, writeFileSafe } from '../lib/safe-file'
import type { ShareProgress } from './shareJob'

export interface SavedShare extends ShareProgress {
  workspaceId: string
  subject: string
}

const TEXT_FIELDS = ['id', 'name', 'installationId', 'createdAt', 'buildId', 'releaseId'] as const

function isSavedShare(value: unknown): value is SavedShare {
  const share = value as Partial<SavedShare> | null
  const job = share?.job
  return (
    typeof share?.workspaceId === 'string' &&
    typeof share.subject === 'string' &&
    !!job &&
    TEXT_FIELDS.every((field) => typeof job[field] === 'string') &&
    Array.isArray(job.steps) &&
    Array.isArray(job.missingModels) &&
    (typeof share.publication?.windows === 'boolean' || Array.isArray(share.existingTargets))
  )
}

function read(file: string): SavedShare[] {
  const stored = readFileWithRetrySync(file)
  if (stored.kind !== 'data') return []
  try {
    const shares: unknown = JSON.parse(stored.data)
    return Array.isArray(shares) ? shares.filter(isSavedShare) : []
  } catch {
    return []
  }
}

export function savedShares() {
  const file = path.join(stateDir(), 'unfinished-shares.json')
  let shares = read(file)

  function write(next: SavedShare[]): boolean {
    try {
      writeFileSafe(file, JSON.stringify(next, null, 2), { durable: true })
      return true
    } catch (error) {
      console.warn('Could not save the unfinished shares', error)
      return false
    }
  }

  return {
    has: (id: string) => shares.some(({ job }) => job.id === id),
    list: (workspaceId: string, subject: string) =>
      shares.filter((share) => share.workspaceId === workspaceId && share.subject === subject),
    save(share: SavedShare) {
      const others = shares.filter(({ job }) => job.id !== share.job.id)
      const before = shares.find(({ job }) => job.id === share.job.id)
      if (JSON.stringify(before) === JSON.stringify(share)) return
      const next = [...others, share]
      if (write(next)) shares = next
    },
    remove(id: string) {
      if (!shares.some(({ job }) => job.id === id)) return
      shares = shares.filter(({ job }) => job.id !== id)
      write(shares)
    }
  }
}
