import type { InstallationRecord } from '../../installations'

const runningInstalls = new Map<string, number>()

export function markInstallRunning(installationId: string): void {
  runningInstalls.set(installationId, (runningInstalls.get(installationId) ?? 0) + 1)
}

export function markInstallSettled(installationId: string): void {
  const remaining = (runningInstalls.get(installationId) ?? 0) - 1
  if (remaining > 0) runningInstalls.set(installationId, remaining)
  else runningInstalls.delete(installationId)
}

export function isInstallationVisibleToRenderer(installation: InstallationRecord): boolean {
  return installation.status !== 'installing' || runningInstalls.has(installation.id)
}

export function isInstallRunning(installationId: string): boolean {
  return runningInstalls.has(installationId)
}

export function runningInstallIds(): string[] {
  return [...runningInstalls.keys()]
}

export function hasRunningInstall(): boolean {
  return runningInstalls.size > 0
}
