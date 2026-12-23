import fs from 'node:fs'
import path from 'node:path'
import { stateDir } from '../lib/paths'
import { readFileWithRetrySync, writeFileSafe } from '../lib/safe-file'
import type { ShareProgress } from './shareJob'

export interface SavedShare extends ShareProgress {
  workspaceId: string
  subject: string
}

const ID = /^[\w-]{1,128}$/
const MAX_NAME = 200

function isId(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value)
}

function isSavedShare(value: unknown): value is SavedShare {
  const share = value as Partial<SavedShare> | null
  const job = share?.job
  return (
    typeof share?.workspaceId === 'string' &&
    typeof share.subject === 'string' &&
    !!job &&
    [job.id, job.buildId, job.releaseId].every(isId) &&
    (job.deploymentId === undefined || isId(job.deploymentId)) &&
    typeof job.name === 'string' &&
    job.name.length <= MAX_NAME &&
    typeof job.installationId === 'string' &&
    typeof job.createdAt === 'string' &&
    Array.isArray(job.steps) &&
    job.steps.every((step) => typeof step?.id === 'string') &&
    Array.isArray(job.missingModels) &&
    job.missingModels.every((model) => typeof model?.name === 'string') &&
    (typeof share.publication?.windows === 'boolean' || Array.isArray(share.existingTargets))
  )
}

function parse(text: string): SavedShare[] {
  try {
    const shares: unknown = JSON.parse(text)
    if (!Array.isArray(shares)) return []
    return [...new Map(shares.filter(isSavedShare).map((share) => [share.job.id, share])).values()]
  } catch {
    return []
  }
}

export function savedShares() {
  const file = path.join(stateDir(), 'unfinished-shares.json')
  const stored = readFileWithRetrySync(file)
  let shares = stored.kind === 'data' ? parse(stored.data) : []

  function write(next: SavedShare[]): boolean {
    try {
      if (stored.kind === 'unreadable') throw new Error('The saved shares could not be read.')
      writeFileSafe(file, JSON.stringify(next, null, 2), { durable: true })
      return true
    } catch (error) {
      console.warn('Could not save the unfinished shares', error)
      return false
    }
  }

  function rewrite(next: SavedShare[]): boolean {
    try {
      fs.rmSync(file, { force: true })
    } catch (error) {
      console.warn('Could not remove the unfinished shares', error)
    }
    return write(next)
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
      if (!write(shares) && !rewrite(shares)) shares = []
    }
  }
}
