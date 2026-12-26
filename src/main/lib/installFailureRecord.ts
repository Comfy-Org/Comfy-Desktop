import fs from 'fs'
import path from 'path'
import { getAppLogDir } from './appLog'
import { readFileWithRetrySync, writeFileSafe } from './safe-file'
import type { InstallFailure, ProgressStep } from '@comfyorg/desktop-host-contract/src/types/ipc'

const FAILURES_DIR = 'install-failures'
export const INSTALL_FAILURE_LOG_TAIL_CHARS = 200_000

export interface InstallFailureTracker {
  sendProgress: (phase: string, detail: Record<string, unknown>) => void
  sendOutput: (text: string) => void
  failure: (message: string) => InstallFailure
}

function failureFile(installationId: string, dir: string): string {
  return path.join(dir, FAILURES_DIR, `${path.basename(installationId)}.json`)
}

export function trackInstallFailure(
  sendProgress: (phase: string, detail: Record<string, unknown>) => void,
  sendOutput: (text: string) => void,
  now: () => number = Date.now
): InstallFailureTracker {
  let steps: ProgressStep[] = []
  let failedPhase: string | null = null
  let log = ''
  return {
    sendProgress(phase, detail) {
      if (phase === 'steps' && Array.isArray(detail.steps)) {
        steps = detail.steps as ProgressStep[]
      } else if (steps.some((step) => step.phase === phase)) {
        failedPhase = phase
      }
      sendProgress(phase, detail)
    },
    sendOutput(text) {
      log += text
      if (log.length > INSTALL_FAILURE_LOG_TAIL_CHARS * 2) {
        log = log.slice(-INSTALL_FAILURE_LOG_TAIL_CHARS)
      }
      sendOutput(text)
    },
    failure(message) {
      return {
        message,
        steps,
        failedPhase,
        log: log.slice(-INSTALL_FAILURE_LOG_TAIL_CHARS),
        at: now()
      }
    }
  }
}

export function saveInstallFailure(
  installationId: string,
  failure: InstallFailure,
  dir?: string
): void {
  try {
    writeFileSafe(failureFile(installationId, dir ?? getAppLogDir()), JSON.stringify(failure))
  } catch (err) {
    console.warn('[install] could not save the failed install log', err)
  }
}

type InstallFailureOutcome =
  { kind: 'saved'; failure: InstallFailure } | { kind: 'absent' | 'unreadable' }

export function readInstallFailureOutcome(
  installationId: string,
  dir?: string
): InstallFailureOutcome {
  const file = readFileWithRetrySync(failureFile(installationId, dir ?? getAppLogDir()))
  if (file.kind !== 'data') return file
  try {
    const parsed = JSON.parse(file.data) as Partial<InstallFailure>
    if (typeof parsed.message !== 'string' || typeof parsed.log !== 'string')
      return { kind: 'absent' }
    return {
      kind: 'saved',
      failure: {
        message: parsed.message,
        steps: Array.isArray(parsed.steps) ? parsed.steps : [],
        failedPhase: typeof parsed.failedPhase === 'string' ? parsed.failedPhase : null,
        log: parsed.log,
        at: typeof parsed.at === 'number' ? parsed.at : 0,
        ...(parsed.interrupted === true ? { interrupted: true } : {})
      }
    }
  } catch {
    return { kind: 'absent' }
  }
}

export function readInstallFailure(installationId: string, dir?: string): InstallFailure | null {
  const result = readInstallFailureOutcome(installationId, dir)
  return result.kind === 'saved' ? result.failure : null
}

export function hasInstallFailure(installationId: string, dir?: string): boolean {
  return readInstallFailure(installationId, dir) !== null
}

export function clearInstallFailure(installationId: string, dir?: string): void {
  try {
    fs.rmSync(failureFile(installationId, dir ?? getAppLogDir()), { force: true })
  } catch {}
}
