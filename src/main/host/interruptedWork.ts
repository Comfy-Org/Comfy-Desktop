import { runningAppsOnQuit } from '../apps/appPageView'
import { sharesStoppedByClosing, type NamedShare } from '../devplatform/unfinishedShares'
import { interruptedDownloads, type DownloadInterruption } from '../lib/comfyDownloadManager'
import { activeTemplateDownloadIds } from '../sources/standalone/templateDownloadTask'
import type { WebContents } from 'electron'

export type InterruptedWork =
  | ({ kind: 'share'; id: string } & NamedShare)
  | { kind: 'download'; id: string; name: string }
  | { kind: 'app'; id: string; name: string }
  | { kind: 'template'; id: string }

const agreedToStop = new Set<string>()

function key(work: InterruptedWork): string {
  return `${work.kind}:${work.id}`
}

interface ClosingWindow extends DownloadInterruption {
  panel?: WebContents
}

export function workStoppedBy(action: 'quit' | ClosingWindow): InterruptedWork[] {
  const scope: ClosingWindow = action === 'quit' ? { quitsDesktop: true } : action
  const work: InterruptedWork[] = []
  if (action === 'quit') {
    for (const { id, title } of runningAppsOnQuit()) work.push({ kind: 'app', id, name: title })
  }
  for (const { id, name, continuesNextStart } of sharesStoppedByClosing(
    scope.panel,
    scope.quitsDesktop
  )) {
    work.push({ kind: 'share', id, name, continuesNextStart })
  }
  for (const download of interruptedDownloads(scope)) {
    work.push({ kind: 'download', ...download })
  }
  if (scope.quitsDesktop) {
    for (const id of activeTemplateDownloadIds()) work.push({ kind: 'template', id })
  }
  return work.filter((item) => !agreedToStop.has(key(item)))
}

export function agreeToStopWork(
  named: readonly InterruptedWork[],
  stillAffected: readonly InterruptedWork[]
): InterruptedWork[] {
  const namedKeys = new Set(named.map(key))
  for (const item of stillAffected) {
    if (namedKeys.has(key(item))) agreedToStop.add(key(item))
  }
  return stillAffected.filter((item) => !agreedToStop.has(key(item)))
}

export function forgetAgreedWork(): void {
  agreedToStop.clear()
}
