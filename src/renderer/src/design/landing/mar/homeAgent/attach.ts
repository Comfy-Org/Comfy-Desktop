import type { AgentRef } from './homeAgent'

/**
 * Milestone 12 · attachments (Alex 11-12, "Yes, all three"): files from
 * the computer (dropped or picked), pictures dragged from the chat, and
 * the library's assets. They become the same chips as @ references. The
 * mock reads files locally (object URLs); nothing uploads.
 */
export const REF_MIME = 'application/x-comfy-ref'

/** A picture in the thread (a result card, a variant): draggable. */
export function dragRef(e: DragEvent, r: AgentRef): void {
  if (!e.dataTransfer) return
  e.dataTransfer.setData(REF_MIME, JSON.stringify(r))
  e.dataTransfer.setData('text/plain', r.label)
  e.dataTransfer.effectAllowed = 'copy'
}

/** Something we take: files, or a chat picture. */
export const dropKind = (e: DragEvent): 'files' | 'ref' | null => {
  const t = [...(e.dataTransfer?.types ?? [])]
  return t.includes(REF_MIME) ? 'ref' : t.includes('Files') ? 'files' : null
}

/** Images and videos become chips; anything else, a short note. */
export function filesToRefs(files: Iterable<File>): { refs: AgentRef[]; note: string } {
  const refs: AgentRef[] = []
  const no: string[] = []
  for (const f of files) {
    if (!/^(image|video)\//.test(f.type)) {
      no.push(f.name)
      continue
    }
    refs.push({
      kind: 'file',
      key: `file-${f.name}-${f.size}-${f.lastModified}`,
      label: f.name,
      // A video has no picture of its own here: its chip shows the icon.
      image: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined
    })
  }
  const note = no.length
    ? `${no.length === 1 ? no[0] : `${no.length} files`} ${no.length === 1 ? "isn't" : "aren't"} an image or video, so ${no.length === 1 ? "it wasn't" : "they weren't"} added.`
    : ''
  return { refs, note }
}

/** What a drop adds: the dragged picture, or the files. */
export function readDrop(e: DragEvent): { refs: AgentRef[]; note: string } {
  const raw = e.dataTransfer?.getData(REF_MIME)
  if (raw) {
    try {
      return { refs: [JSON.parse(raw) as AgentRef], note: '' }
    } catch {
      return { refs: [], note: '' }
    }
  }
  return filesToRefs(e.dataTransfer?.files ?? [])
}

/** Add without duplicates. */
export const withRefs = (have: AgentRef[], add: AgentRef[]): AgentRef[] => [
  ...have,
  ...add.filter((r) => !have.some((x) => x.key === r.key))
]
