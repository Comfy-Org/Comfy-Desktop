import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import path from 'path'
import { configDir } from './paths'
import { readFileSafe, writeFileSafe } from './safe-file'
import { countCrashDumpsBetween } from './crashDumps'

export const RUN_MARKER_FILE = 'run-marker.json'

interface RunMarker {
  pid: number
  appVersion: string
  startedAt: number
  cleanExit: boolean
}

export interface PreviousRunHealth {
  uncleanExit: { previousAppVersion: string | null; previousRunAgeS: number | null } | null
  crashDumpCount: number
}

let activeMarker: RunMarker | null = null
let markerDir: string | null = null

function markerPath(): string {
  return path.join(markerDir ?? configDir(), RUN_MARKER_FILE)
}

function parseMarker(data: string): RunMarker | null {
  try {
    const parsed: unknown = JSON.parse(data)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const candidate = parsed as Record<string, unknown>
    if (typeof candidate['pid'] !== 'number' || typeof candidate['startedAt'] !== 'number') {
      return null
    }
    return {
      pid: candidate['pid'],
      appVersion: typeof candidate['appVersion'] === 'string' ? candidate['appVersion'] : '',
      startedAt: candidate['startedAt'],
      cleanExit: candidate['cleanExit'] === true
    }
  } catch {
    return null
  }
}

function readMarker(): RunMarker | null {
  const outcome = readFileSafe(markerPath())
  return outcome.kind === 'data' ? parseMarker(outcome.data) : null
}

function writeMarker(marker: RunMarker): void {
  try {
    writeFileSafe(markerPath(), JSON.stringify(marker))
  } catch {}
}

export function beginRun(opts: {
  appVersion: string
  now?: number
  processStartedAt?: number
  dir?: string
  crashDumpsDir?: string
}): PreviousRunHealth {
  markerDir = opts.dir ?? null
  const now = opts.now ?? Date.now()
  const processStartedAt = opts.processStartedAt ?? now - Math.round(process.uptime() * 1000)
  const previous = readMarker()
  const health: PreviousRunHealth = { uncleanExit: null, crashDumpCount: 0 }
  if (previous) {
    if (!previous.cleanExit) {
      health.uncleanExit = {
        previousAppVersion: previous.appVersion || null,
        previousRunAgeS:
          previous.startedAt <= now ? Math.round((now - previous.startedAt) / 1000) : null
      }
    }
    try {
      health.crashDumpCount = countCrashDumpsBetween(previous.startedAt, processStartedAt, {
        dir: opts.crashDumpsDir
      })
    } catch {}
  }
  activeMarker = { pid: process.pid, appVersion: opts.appVersion, startedAt: now, cleanExit: false }
  writeMarker(activeMarker)
  return health
}

export interface PreviousRunEvent {
  event: typeof EVENTS.APP.UNCLEAN_EXIT | typeof EVENTS.APP.CRASH_DUMPS_FOUND
  properties: Record<string, string | number | boolean | null>
}

export function previousRunEvents(
  health: PreviousRunHealth,
  priorComfyUIRunning: boolean
): PreviousRunEvent[] {
  const events: PreviousRunEvent[] = []
  if (health.uncleanExit) {
    events.push({
      event: EVENTS.APP.UNCLEAN_EXIT,
      properties: {
        previous_app_version: health.uncleanExit.previousAppVersion,
        previous_run_age_s: health.uncleanExit.previousRunAgeS,
        prior_comfyui_running: priorComfyUIRunning
      }
    })
  }
  if (health.crashDumpCount > 0) {
    events.push({
      event: EVENTS.APP.CRASH_DUMPS_FOUND,
      properties: {
        crash_dump_count: health.crashDumpCount,
        unclean_exit: health.uncleanExit !== null
      }
    })
  }
  return events
}

export function endRunCleanly(): void {
  if (!activeMarker || activeMarker.cleanExit) return
  activeMarker = { ...activeMarker, cleanExit: true }
  writeMarker(activeMarker)
}

export function resumeRun(): void {
  if (!activeMarker || !activeMarker.cleanExit) return
  activeMarker = { ...activeMarker, cleanExit: false }
  writeMarker(activeMarker)
}

export function _resetRunMarkerForTest(): void {
  activeMarker = null
  markerDir = null
}
