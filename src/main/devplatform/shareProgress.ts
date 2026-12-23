import type { DeployProgress } from '../comfydeploy/client'

export type BuildOs = 'linux' | 'windows'

export type BuildReport = {
  artifacts?: { id?: string; os: string; gpu: string; status: string }[]
  timeline?: { phase: string; artifactId?: string }[]
}

const PHASES: Record<BuildOs, readonly string[]> = {
  linux: ['start', 'freeze', 'assemble', 'validate', 'hash', 'bake'],
  windows: ['start', 'freeze', 'assemble', 'validate', 'hash']
}
export const TYPICAL_BUILD_MS: Record<BuildOs, number> = { linux: 5 * 60_000, windows: 12 * 60_000 }
const UNFINISHED_BUILD_LIMIT = 0.95
const STAGING_SHARE = 0.7
const WAITING_FOR_WORKER = 0.85

function phaseProgress(os: BuildOs, artifactId: string | undefined, report: BuildReport): number {
  const reached = (report.timeline ?? [])
    .filter((entry) => !entry.artifactId || entry.artifactId === artifactId)
    .map((entry) => PHASES[os].indexOf(entry.phase))
  return (Math.max(-1, ...reached) + 1) / (PHASES[os].length + 1)
}

function targetProgress(os: BuildOs, report: BuildReport, elapsedMs: number): number {
  const artifact = report.artifacts?.find((a) => a.os === os && a.gpu === 'nvidia')
  if (artifact?.status === 'ready') return UNFINISHED_BUILD_LIMIT
  const timeProgress = 1 - Math.exp(-elapsedMs / TYPICAL_BUILD_MS[os])
  return Math.min(
    UNFINISHED_BUILD_LIMIT,
    Math.max(phaseProgress(os, artifact?.id, report), timeProgress)
  )
}

export function buildProgress(
  targets: readonly BuildOs[],
  report: BuildReport,
  elapsedMs: number
): number {
  return Math.min(...targets.map((os) => targetProgress(os, report, elapsedMs)))
}

export function deployProgress(progress: DeployProgress | null | undefined): number {
  if (!progress) return 0
  if (progress.step === 'creating_endpoint') return STAGING_SHARE
  if (progress.step === 'waiting_for_worker') return WAITING_FOR_WORKER
  const { bytesDone = 0, bytesTotal } = progress
  return bytesTotal ? STAGING_SHARE * Math.min(1, bytesDone / bytesTotal) : 0
}
