import { session } from 'electron'

import { expectedPartitionFor } from '../host/partition'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'

const PICK_COOKIE_PREFIX = 'comfy_deployment_'
const PICK_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/
const DESKTOP_PICKS_KEY = 'desktopDeploymentPicks'

export function deploymentPickCookieName(workspaceId: string): string {
  return `${PICK_COOKIE_PREFIX}${workspaceId}`
}

export interface SavedDeploymentPick {
  value: string
  expirationDate?: number
}

export const UNREADABLE_PICK = 'unreadable'

export type EarlierDeploymentPick = SavedDeploymentPick | null | typeof UNREADABLE_PICK

function pickCookie(pageUrl: string, workspaceId: string, value: string, expirationDate: number) {
  return {
    url: new URL(pageUrl).origin,
    name: deploymentPickCookieName(workspaceId),
    value,
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'strict' as const,
    expirationDate
  }
}

function isPickPage(pageUrl: string): boolean {
  if (!isTrustedCloudUrl(pageUrl)) return false
  try {
    return new URL(pageUrl).protocol === 'https:'
  } catch {
    return false
  }
}

function freshExpiry(): number {
  return Math.floor(Date.now() / 1000) + PICK_COOKIE_MAX_AGE_SECONDS
}

export async function presetCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string
): Promise<boolean> {
  if (!PLAIN_ID.test(workspaceId) || !PLAIN_ID.test(deploymentId)) return false
  if (!isPickPage(pageUrl)) return false
  try {
    await session
      .fromPartition(expectedPartitionFor(installation))
      .cookies.set(
        pickCookie(pageUrl, workspaceId, `${workspaceId}|${deploymentId}`, freshExpiry())
      )
    return true
  } catch {
    return false
  }
}

export async function savedCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string
): Promise<EarlierDeploymentPick> {
  if (!PLAIN_ID.test(workspaceId) || !isPickPage(pageUrl)) return null
  try {
    const [cookie] = await session.fromPartition(expectedPartitionFor(installation)).cookies.get({
      url: new URL(pageUrl).origin,
      name: deploymentPickCookieName(workspaceId)
    })
    if (!cookie) return null
    return cookie.expirationDate === undefined
      ? { value: cookie.value }
      : { value: cookie.value, expirationDate: cookie.expirationDate }
  } catch {
    return UNREADABLE_PICK
  }
}

export async function restoreCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  saved: EarlierDeploymentPick
): Promise<void> {
  if (saved === UNREADABLE_PICK) return
  if (!PLAIN_ID.test(workspaceId) || !isPickPage(pageUrl)) return
  try {
    const cookies = session.fromPartition(expectedPartitionFor(installation)).cookies
    if (saved) {
      await cookies.set(
        pickCookie(pageUrl, workspaceId, saved.value, saved.expirationDate ?? freshExpiry())
      )
      return
    }
    await cookies.remove(new URL(pageUrl).origin, deploymentPickCookieName(workspaceId))
  } catch {
    return
  }
}

export type LaunchPick = 'picked' | 'unreadable' | 'abandoned'

export async function pickDeploymentForLaunch(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string,
  stillWanted: () => boolean
): Promise<LaunchPick> {
  const earlier = await savedCloudDeploymentPick(installation, pageUrl, workspaceId)
  if (earlier === UNREADABLE_PICK) return 'unreadable'
  if (!stillWanted()) return 'abandoned'
  const preset = await presetCloudDeploymentPick(installation, pageUrl, workspaceId, deploymentId)
  if (stillWanted()) {
    if (preset)
      await rememberDesktopDeploymentPick(installation, pageUrl, workspaceId, deploymentId, earlier)
    return 'picked'
  }
  await restoreCloudDeploymentPick(installation, pageUrl, workspaceId, earlier)
  return 'abandoned'
}

interface DesktopDeploymentPick {
  origin: string
  value: string
  earlier: SavedDeploymentPick | null
}

type DesktopDeploymentPicks = Record<string, DesktopDeploymentPick>

function isSavedPick(value: unknown): value is SavedDeploymentPick {
  if (typeof value !== 'object' || value === null) return false
  const { value: cookieValue, expirationDate } = value as Record<string, unknown>
  return (
    typeof cookieValue === 'string' &&
    (expirationDate === undefined || typeof expirationDate === 'number')
  )
}

function isDesktopPick(value: unknown): value is DesktopDeploymentPick {
  if (typeof value !== 'object' || value === null) return false
  const pick = value as Record<string, unknown>
  return (
    typeof pick['origin'] === 'string' &&
    typeof pick['value'] === 'string' &&
    (pick['earlier'] === null || isSavedPick(pick['earlier']))
  )
}

function desktopPicksOf(installation: InstallationRecord | null): DesktopDeploymentPicks {
  const stored = installation?.[DESKTOP_PICKS_KEY]
  if (typeof stored !== 'object' || stored === null) return {}
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([workspaceId, pick]) => PLAIN_ID.test(workspaceId) && isDesktopPick(pick)
    )
  )
}

async function saveDesktopPicks(
  installationId: string,
  picks: DesktopDeploymentPicks
): Promise<void> {
  await installations.update(installationId, {
    [DESKTOP_PICKS_KEY]: Object.keys(picks).length > 0 ? picks : undefined
  })
}

let desktopPickQueue: Promise<unknown> = Promise.resolve()

function oneAtATime<T>(otherwise: T, task: () => Promise<T>): Promise<T> {
  const next = desktopPickQueue.then(task).catch(() => otherwise)
  desktopPickQueue = next
  return next
}

export function rememberDesktopDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string,
  earlier: EarlierDeploymentPick
): Promise<void> {
  if (earlier === UNREADABLE_PICK || !PLAIN_ID.test(workspaceId) || !isPickPage(pageUrl)) {
    return Promise.resolve()
  }
  const earlierPick: SavedDeploymentPick | null = earlier
  return oneAtATime<void>(undefined, async () => {
    const picks = desktopPicksOf(await installations.get(installation.id))
    const before = picks[workspaceId]
    await saveDesktopPicks(installation.id, {
      ...picks,
      [workspaceId]: {
        origin: new URL(pageUrl).origin,
        value: `${workspaceId}|${deploymentId}`,
        earlier: before && earlierPick?.value === before.value ? before.earlier : earlierPick
      }
    })
  })
}

export function undoDesktopDeploymentPicks(installation: InstallationRecord): Promise<boolean> {
  return oneAtATime(false, async () => {
    const stored = await installations.get(installation.id)
    const picks = desktopPicksOf(stored)
    if (!stored || Object.keys(picks).length === 0) return false
    const unreadable: DesktopDeploymentPicks = {}
    let undone = false
    for (const [workspaceId, pick] of Object.entries(picks)) {
      const current = await savedCloudDeploymentPick(stored, pick.origin, workspaceId)
      if (current === UNREADABLE_PICK) {
        unreadable[workspaceId] = pick
        continue
      }
      if (current?.value !== pick.value) continue
      await restoreCloudDeploymentPick(stored, pick.origin, workspaceId, pick.earlier)
      undone = true
    }
    await saveDesktopPicks(installation.id, unreadable)
    return undone
  })
}
