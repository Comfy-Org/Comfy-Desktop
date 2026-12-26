import type { InstallationRecord } from '../../installations'

const runningInstalls = new Map<string, number>()
const cancelledInstalls = new Set<string>()

export function markInstallRunning(installationId: string): void {
  runningInstalls.set(installationId, (runningInstalls.get(installationId) ?? 0) + 1)
}

export function markInstallSettled(installationId: string): void {
  const remaining = (runningInstalls.get(installationId) ?? 0) - 1
  if (remaining > 0) runningInstalls.set(installationId, remaining)
  else {
    runningInstalls.delete(installationId)
    cancelledInstalls.delete(installationId)
  }
}

export function markInstallCancelled(installationId: string): void {
  if (runningInstalls.has(installationId)) cancelledInstalls.add(installationId)
}

export function isInstallationVisibleToRenderer(installation: InstallationRecord): boolean {
  return installation.status !== 'installing' || runningInstalls.has(installation.id)
}

export function isInstallRunning(installationId: string): boolean {
  return runningInstalls.has(installationId)
}

export function runningInstallIds(): string[] {
  return [...runningInstalls.keys()].filter((id) => !cancelledInstalls.has(id))
}

export function hasRunningInstall(): boolean {
  return runningInstalls.size > 0
}
