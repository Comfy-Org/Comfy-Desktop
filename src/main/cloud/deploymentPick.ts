import { session } from 'electron'

import { expectedPartitionFor } from '../host/partition'
import type { InstallationRecord } from '../installations'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'

const PICK_COOKIE_PREFIX = 'comfy_deployment_'
const PICK_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/

export function deploymentPickCookieName(workspaceId: string): string {
  return `${PICK_COOKIE_PREFIX}${workspaceId}`
}

export interface SavedDeploymentPick {
  value: string
  expirationDate?: number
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
): Promise<SavedDeploymentPick | null> {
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
    return null
  }
}

export async function restoreCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  saved: SavedDeploymentPick | null
): Promise<void> {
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
