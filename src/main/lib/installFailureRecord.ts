import fs from 'fs'
import path from 'path'
import { getAppLogDir } from './appLog'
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
    const file = failureFile(installationId, dir ?? getAppLogDir())
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(failure))
  } catch (err) {
    console.warn('[install] could not save the failed install log', err)
  }
}

export function readInstallFailure(installationId: string, dir?: string): InstallFailure | null {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(failureFile(installationId, dir ?? getAppLogDir()), 'utf-8')
    ) as Partial<InstallFailure>
    if (typeof parsed.message !== 'string' || typeof parsed.log !== 'string') return null
    return {
      message: parsed.message,
      steps: Array.isArray(parsed.steps) ? parsed.steps : [],
      failedPhase: typeof parsed.failedPhase === 'string' ? parsed.failedPhase : null,
      log: parsed.log,
      at: typeof parsed.at === 'number' ? parsed.at : 0
    }
  } catch {
    return null
  }
}

export function hasInstallFailure(installationId: string, dir?: string): boolean {
  try {
    return fs.existsSync(failureFile(installationId, dir ?? getAppLogDir()))
  } catch {
    return false
  }
}

export function clearInstallFailure(installationId: string, dir?: string): void {
  try {
    fs.rmSync(failureFile(installationId, dir ?? getAppLogDir()), { force: true })
  } catch {}
}
