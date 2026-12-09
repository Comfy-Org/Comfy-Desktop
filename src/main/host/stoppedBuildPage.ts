import { navigatorFor } from './buildNavigator'
import type { ComfyWindowEntry } from './registry'

export function forgetStoppedBuildPage(entry: ComfyWindowEntry): void {
  if (entry.window.isDestroyed() || entry.comfyUrl === '') return
  entry.comfyUrl = ''
  navigatorFor(entry).blank()
}
