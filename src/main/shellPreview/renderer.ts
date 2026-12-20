import path from 'node:path'
import type { WebContents } from 'electron'

type Entry = 'panel' | 'comfyTitlePopup' | 'comfySystemModal'
type Query = Record<string, string>

let preview: { directory: string; fallback: () => Promise<void> } | undefined
const views = new Map<WebContents, { entry: Entry; query?: Query }>()

const previewViews = new WeakSet<WebContents>()

export function isPreviewRenderer(contents: WebContents): boolean {
  return previewViews.has(contents)
}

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
  entry: Entry,
  query?: Query
): Promise<void> {
  if (contents.isDestroyed()) return Promise.resolve()
  if (!views.has(contents)) {
    contents.once('destroyed', () => views.delete(contents))
    contents.on('will-prevent-unload', (event) => {
      if (previewViews.has(contents)) event.preventDefault()
    })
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
  if (selected) previewViews.add(contents)
  const load = query ? contents.loadFile(file, { query }) : contents.loadFile(file)
  return load
    .then(() => {
      if (!selected && !preview) previewViews.delete(contents)
    })
    .catch(async (error) => {
      if (selected && preview === selected && !contents.isDestroyed()) {
        await selected.fallback()
        return
      }
      if (!selected) {
        if (!preview && previewViews.has(contents) && !contents.isDestroyed()) contents.close()
        throw error
      }
    })
}
