import type { EventEmitter } from 'events'
import { navigatorFor } from './buildNavigator'
import type { ComfyWindowEntry } from './registry'

export function forgetStoppedBuildPage(entry: ComfyWindowEntry): void {
  if (entry.window.isDestroyed() || entry.comfyUrl === '') return
  entry.comfyUrl = ''
  navigatorFor(entry).blank()
}

export function forgetPagesOfStoppedBuilds(
  events: EventEmitter,
  stoppedEvent: string,
  hostOf: (installationId: string) => ComfyWindowEntry | undefined
): () => void {
  const forget = (installationId: string): void => {
    const entry = hostOf(installationId)
    if (entry) forgetStoppedBuildPage(entry)
  }
  events.on(stoppedEvent, forget)
  return () => events.off(stoppedEvent, forget)
}
