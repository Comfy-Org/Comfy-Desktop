import type { ComfyWindowEntry } from './registry'

export function setTitleOverride(
  entry: ComfyWindowEntry,
  title: string | null,
  installationName: string
): void {
  entry.titleBarOverride = title
  const text = title ?? installationName
  if (text === entry.titleBarText) return
  entry.titleBarText = text
  const titleBar = entry.titleBarView.webContents
  if (!titleBar.isDestroyed()) titleBar.send('comfy-titlebar:title-changed', text)
}
