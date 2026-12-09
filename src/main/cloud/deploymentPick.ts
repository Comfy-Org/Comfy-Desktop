import { session } from 'electron'

import { expectedPartitionFor } from '../host/partition'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'

const PICK_COOKIE_PREFIX = 'comfy_deployment_'
const PICK_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/
const DESKTOP_PICKS_KEY = 'desktopDeploymentPicks'

export function isPlainCloudId(id: string): boolean {
  return PLAIN_ID.test(id)
}

export function deploymentPickCookieName(workspaceId: string): string {
  return `${PICK_COOKIE_PREFIX}${workspaceId}`
}

export interface SavedDeploymentPick {
  value: string
  expirationDate?: number
}

export const UNREADABLE_PICK = 'unreadable'

export type EarlierDeploymentPick = SavedDeploymentPick | null | typeof UNREADABLE_PICK

function pickValue(workspaceId: string, deploymentId: string): string {
  return `${workspaceId}|${deploymentId}`
}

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

export function presetCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string
): Promise<boolean> {
  return presetDeploymentPickInPartition(
    expectedPartitionFor(installation),
    pageUrl,
    workspaceId,
    deploymentId
  )
}

export async function presetDeploymentPickInPartition(
  partition: string,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string
): Promise<boolean> {
  if (!PLAIN_ID.test(workspaceId) || !PLAIN_ID.test(deploymentId)) return false
  if (!isPickPage(pageUrl)) return false
  try {
    await session
      .fromPartition(partition)
      .cookies.set(
        pickCookie(pageUrl, workspaceId, pickValue(workspaceId, deploymentId), freshExpiry())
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
): Promise<boolean> {
  if (saved === UNREADABLE_PICK) return false
  if (!PLAIN_ID.test(workspaceId) || !isPickPage(pageUrl)) return false
  try {
    const cookies = session.fromPartition(expectedPartitionFor(installation)).cookies
    if (saved) {
      await cookies.set(
        pickCookie(pageUrl, workspaceId, saved.value, saved.expirationDate ?? freshExpiry())
      )
      return true
    }
    await cookies.remove(new URL(pageUrl).origin, deploymentPickCookieName(workspaceId))
    return true
  } catch {
    return false
  }
}

async function restoreUnlessReplaced(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  desktopValue: string,
  earlier: EarlierDeploymentPick
): Promise<void> {
  const current = await savedCloudDeploymentPick(installation, pageUrl, workspaceId)
  if (current === UNREADABLE_PICK || current?.value !== desktopValue) return
  await restoreCloudDeploymentPick(installation, pageUrl, workspaceId, earlier)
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
  const desktopValue = pickValue(workspaceId, deploymentId)
  if (!stillWanted()) {
    await restoreUnlessReplaced(installation, pageUrl, workspaceId, desktopValue, earlier)
    return 'abandoned'
  }
  if (!preset) return 'picked'
  const change = await recordDesktopPick(installation, pageUrl, workspaceId, deploymentId, earlier)
  if (stillWanted()) return 'picked'
  await restoreUnlessReplaced(installation, pageUrl, workspaceId, desktopValue, earlier)
  if (change) await forgetDesktopPick(installation, workspaceId, deploymentId, change)
  return 'abandoned'
}

interface DesktopDeploymentPick {
  origin: string
  value: string
  earlier: SavedDeploymentPick | null
}

export type DesktopDeploymentPicks = Record<string, DesktopDeploymentPick>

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

function sameDesktopPick(a: DesktopDeploymentPick, b: DesktopDeploymentPick): boolean {
  return (
    a.origin === b.origin &&
    a.value === b.value &&
    a.earlier?.value === b.earlier?.value &&
    a.earlier?.expirationDate === b.earlier?.expirationDate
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

interface DesktopPickChange {
  before: DesktopDeploymentPick | undefined
}

function changeDesktopPick(
  installationId: string,
  workspaceId: string,
  next: (current: DesktopDeploymentPick | undefined) => DesktopDeploymentPick | undefined
): Promise<DesktopPickChange | null> {
  return oneAtATime<DesktopPickChange | null>(null, async () => {
    const picks = desktopPicksOf(await installations.get(installationId))
    const before = picks[workspaceId]
    const others = Object.fromEntries(Object.entries(picks).filter(([id]) => id !== workspaceId))
    const after = next(before)
    await saveDesktopPicks(installationId, after ? { ...others, [workspaceId]: after } : others)
    return { before }
  })
}

function recordDesktopPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string,
  earlier: EarlierDeploymentPick
): Promise<DesktopPickChange | null> {
  if (earlier === UNREADABLE_PICK || !PLAIN_ID.test(workspaceId) || !isPickPage(pageUrl)) {
    return Promise.resolve(null)
  }
  const earlierPick: SavedDeploymentPick | null = earlier
  return changeDesktopPick(installation.id, workspaceId, (before) => ({
    origin: new URL(pageUrl).origin,
    value: pickValue(workspaceId, deploymentId),
    earlier: before && earlierPick?.value === before.value ? before.earlier : earlierPick
  }))
}

function forgetDesktopPick(
  installation: InstallationRecord,
  workspaceId: string,
  deploymentId: string,
  recorded: DesktopPickChange
): Promise<DesktopPickChange | null> {
  const value = pickValue(workspaceId, deploymentId)
  return changeDesktopPick(installation.id, workspaceId, (current) =>
    current?.value === value ? recorded.before : current
  )
}

export async function rememberDesktopDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string,
  earlier: EarlierDeploymentPick
): Promise<void> {
  await recordDesktopPick(installation, pageUrl, workspaceId, deploymentId, earlier)
}

export function undoDesktopDeploymentPicks(
  installation: InstallationRecord
): Promise<DesktopDeploymentPicks> {
  return oneAtATime<DesktopDeploymentPicks>({}, async () => {
    const stored = await installations.get(installation.id)
    const picks = desktopPicksOf(stored)
    if (!stored || Object.keys(picks).length === 0) return {}
    const kept: DesktopDeploymentPicks = {}
    const undone: DesktopDeploymentPicks = {}
    for (const [workspaceId, pick] of Object.entries(picks)) {
      const current = await savedCloudDeploymentPick(stored, pick.origin, workspaceId)
      if (current === UNREADABLE_PICK) {
        kept[workspaceId] = pick
        continue
      }
      if (current?.value !== pick.value) continue
      if (await restoreCloudDeploymentPick(stored, pick.origin, workspaceId, pick.earlier)) {
        undone[workspaceId] = pick
      } else {
        kept[workspaceId] = pick
      }
    }
    await saveDesktopPicks(installation.id, kept).catch(() => {})
    return undone
  })
}

export function reapplyDesktopDeploymentPicks(
  installation: InstallationRecord,
  undone: DesktopDeploymentPicks
): Promise<void> {
  return oneAtATime<void>(undefined, async () => {
    const stored = await installations.get(installation.id)
    if (!stored) return
    const picks = desktopPicksOf(stored)
    const reapplied: DesktopDeploymentPicks = {}
    for (const [workspaceId, pick] of Object.entries(undone)) {
      const recorded = picks[workspaceId]
      if (recorded && !sameDesktopPick(recorded, pick)) continue
      const current = await savedCloudDeploymentPick(stored, pick.origin, workspaceId)
      if (current === UNREADABLE_PICK || current?.value !== pick.earlier?.value) continue
      reapplied[workspaceId] = pick
    }
    if (Object.keys(reapplied).length === 0) return
    const saved = { ...picks, ...reapplied }
    await saveDesktopPicks(installation.id, saved)
    let replaced = false
    for (const [workspaceId, pick] of Object.entries(reapplied)) {
      const current = await savedCloudDeploymentPick(stored, pick.origin, workspaceId)
      if (current === UNREADABLE_PICK || current?.value !== pick.earlier?.value) {
        delete saved[workspaceId]
        replaced = true
        continue
      }
      await restoreCloudDeploymentPick(stored, pick.origin, workspaceId, { value: pick.value })
    }
    if (replaced) await saveDesktopPicks(installation.id, saved)
  })
}
