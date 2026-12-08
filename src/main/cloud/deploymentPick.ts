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

export async function presetCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  deploymentId: string
): Promise<boolean> {
  if (!PLAIN_ID.test(workspaceId) || !PLAIN_ID.test(deploymentId)) return false
  if (!isTrustedCloudUrl(pageUrl)) return false
  try {
    const page = new URL(pageUrl)
    if (page.protocol !== 'https:') return false
    await session.fromPartition(expectedPartitionFor(installation)).cookies.set({
      url: page.origin,
      name: deploymentPickCookieName(workspaceId),
      value: `${workspaceId}|${deploymentId}`,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'strict',
      expirationDate: Math.floor(Date.now() / 1000) + PICK_COOKIE_MAX_AGE_SECONDS
    })
    return true
  } catch {
    return false
  }
}

export async function savedCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string
): Promise<string | null> {
  if (!PLAIN_ID.test(workspaceId) || !isTrustedCloudUrl(pageUrl)) return null
  try {
    const [cookie] = await session.fromPartition(expectedPartitionFor(installation)).cookies.get({
      url: new URL(pageUrl).origin,
      name: deploymentPickCookieName(workspaceId)
    })
    return cookie?.value ?? null
  } catch {
    return null
  }
}

export async function restoreCloudDeploymentPick(
  installation: InstallationRecord,
  pageUrl: string,
  workspaceId: string,
  saved: string | null
): Promise<void> {
  if (!PLAIN_ID.test(workspaceId) || !isTrustedCloudUrl(pageUrl)) return
  try {
    const origin = new URL(pageUrl).origin
    const cookies = session.fromPartition(expectedPartitionFor(installation)).cookies
    const [, deploymentId] = saved?.split('|') ?? []
    if (deploymentId) {
      await presetCloudDeploymentPick(installation, pageUrl, workspaceId, deploymentId)
      return
    }
    await cookies.remove(origin, deploymentPickCookieName(workspaceId))
  } catch {
    return
  }
}
