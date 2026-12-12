import path from 'node:path'
import type { WebContents } from 'electron'

import type { ShellRendererEntry } from './localBuild'
type Query = Record<string, string>

let preview: { directory: string; fallback: () => Promise<void> } | undefined
const views = new Map<WebContents, { entry: ShellRendererEntry; query?: Query }>()

export async function changeShellRenderer(
  directory: string | undefined,
  fallback?: () => Promise<void>
): Promise<void> {
  preview = directory && fallback ? { directory, fallback } : undefined
  await Promise.allSettled(
    Array.from(views, ([contents, { entry, query }]) => loadShellRenderer(contents, entry, query))
  )
}

export function loadShellRenderer(
  contents: WebContents,
  entry: ShellRendererEntry,
  query?: Query
): Promise<void> {
  if (contents.isDestroyed()) return Promise.resolve()
  if (!views.has(contents)) {
    contents.once('destroyed', () => views.delete(contents))
    contents.on('render-process-gone', () => {
      if (preview) void preview.fallback().catch(() => {})
    })
  }
  views.set(contents, { entry, query })
  const selected = preview
  const file = path.join(
    selected?.directory ?? path.join(__dirname, '../renderer'),
    `${entry}.html`
  )
  const load = query ? contents.loadFile(file, { query }) : contents.loadFile(file)
  return load.catch(async (error) => {
    if (selected && preview === selected && !contents.isDestroyed()) {
      await selected.fallback()
      return
    }
    if (!selected) throw error
  })
}
