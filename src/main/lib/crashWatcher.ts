import { app } from 'electron'
import { fork, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import type { CrashWatch } from './crashReport'

let watch: CrashWatch | undefined
let watcher: ChildProcess | undefined
let consent = false
let ending = false
let retried = false

function refreshWatcher(): void {
  if (!watch || !consent || ending) {
    const child = watcher
    watcher = undefined
    child?.kill()
    return
  }
  try {
    if (!watcher) {
      const child = fork(path.join(app.getAppPath(), 'out', 'main', 'crashReporter.js'), [], {
        detached: true,
        env: { ELECTRON_RUN_AS_NODE: '1' },
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      })
      child.on('error', () => console.warn('Desktop crash reporter unavailable'))
      child.once('close', () => {
        if (watcher !== child) return
        watcher = undefined
        if (retried) return
        retried = true
        refreshWatcher()
      })
      child.unref()
      child.channel?.unref()
      watcher = child
    }
    watcher.send(watch)
  } catch {
    console.warn('Could not start Desktop crash reporting')
  }
}

export function configureCrashWatcher(config: CrashWatch): void {
  watch = config
  refreshWatcher()
}

export function setCrashInstallationId(id: string): void {
  if (!watch) return
  watch.properties.installation_id = id
  refreshWatcher()
}

export function setCrashReportingConsent(granted: boolean): void {
  consent = granted
  refreshWatcher()
}

export function endRunCleanly(): void {
  ending = true
  refreshWatcher()
}

export function resumeRun(): void {
  ending = false
  refreshWatcher()
}
