import path from 'path'
import { configDir } from './paths'
import { isPidAlive } from './processIdentity'
import { readFileSafe, writeFileSafe } from './safe-file'
import { countCrashDumpsSince } from './crashDumps'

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

function previousRunWasUnclean(previous: RunMarker): boolean {
  if (previous.cleanExit) return false
  if (previous.pid === process.pid) return false
  return !isPidAlive(previous.pid)
}

export function beginRun(opts: {
  appVersion: string
  now?: number
  dir?: string
  crashDumpsDir?: string
}): PreviousRunHealth {
  markerDir = opts.dir ?? null
  const now = opts.now ?? Date.now()
  const previous = readMarker()
  const health: PreviousRunHealth = { uncleanExit: null, crashDumpCount: 0 }
  if (previous) {
    if (previousRunWasUnclean(previous)) {
      health.uncleanExit = {
        previousAppVersion: previous.appVersion || null,
        previousRunAgeS:
          previous.startedAt <= now ? Math.round((now - previous.startedAt) / 1000) : null
      }
    }
    try {
      health.crashDumpCount = countCrashDumpsSince(previous.startedAt, {
        dir: opts.crashDumpsDir
      })
    } catch {}
  }
  activeMarker = { pid: process.pid, appVersion: opts.appVersion, startedAt: now, cleanExit: false }
  writeMarker(activeMarker)
  return health
}

export interface PreviousRunEvent {
  event: 'comfy.desktop.app.unclean_exit' | 'comfy.desktop.app.crash_dumps_found'
  properties: Record<string, string | number | boolean | null>
}

export function previousRunEvents(
  health: PreviousRunHealth,
  priorComfyUIRunning: boolean
): PreviousRunEvent[] {
  const events: PreviousRunEvent[] = []
  if (health.uncleanExit) {
    events.push({
      event: 'comfy.desktop.app.unclean_exit',
      properties: {
        previous_app_version: health.uncleanExit.previousAppVersion,
        previous_run_age_s: health.uncleanExit.previousRunAgeS,
        prior_comfyui_running: priorComfyUIRunning
      }
    })
  }
  if (health.crashDumpCount > 0) {
    events.push({
      event: 'comfy.desktop.app.crash_dumps_found',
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
