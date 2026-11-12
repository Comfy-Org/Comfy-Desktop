import { computed, reactive } from 'vue'
import { proto, toast } from '../../useProto'
import { notify } from '../pages/undo'
import {
  dropOpenChat,
  homeAgent,
  restoreChat,
  savedChat,
  type ChatSnapshot,
  type HomeAgentMessage
} from './homeAgent'
import { chatTitles } from './names'

/**
 * Milestone 12 · the agent sidebar's Recent, with a ⋯ on each row (Alex
 * 11-11: "'...' button on hover … 'Archive', 'Delete', similar to Claude
 * Desktop's"): Rename, Pin, Archive, Delete. The open chat, the kept one
 * and the three demo chats, all in memory for the session.
 */
export interface RecentRow {
  key: string
  title: string
  kind: 'open' | 'kept' | 'demo'
  pinned: boolean
}

const demos = reactive(
  [
    'Seasonal backgrounds for Nike',
    'Coca-Cola shade swatches app',
    'Upscale Porsche renders to 4K'
  ].map((title, i) => ({ key: `demo-${i}`, title, pinned: false, gone: false }))
)
// A chat's pin follows it (open or kept) by its message list.
const pins = reactive(new WeakSet<HomeAgentMessage[]>())

export const recentRows = computed<RecentRow[]>(() => {
  const rows: RecentRow[] = []
  if (homeAgent.messages.length)
    rows.push({
      key: 'open',
      title: homeAgent.title,
      kind: 'open',
      pinned: pins.has(homeAgent.messages)
    })
  const kept = savedChat.value
  if (kept)
    rows.push({ key: 'kept', title: kept.title, kind: 'kept', pinned: pins.has(kept.messages) })
  for (const d of demos)
    if (!d.gone) rows.push({ key: d.key, title: d.title, kind: 'demo', pinned: d.pinned })
  return rows
})

// A new chat's title is numbered against the others in Recent.
chatTitles.taken = () => recentRows.value.filter((r) => r.kind !== 'open').map((r) => r.title)

const demo = (key: string): (typeof demos)[number] | undefined => demos.find((d) => d.key === key)
const listOf = (r: RecentRow): HomeAgentMessage[] | undefined =>
  r.kind === 'open' ? homeAgent.messages : r.kind === 'kept' ? savedChat.value?.messages : undefined

export function renameChat(r: RecentRow, title: string): void {
  const t = title.trim()
  if (!t || t === r.title) return
  if (r.kind === 'open') {
    // Its ComfyUI tab carries its name too (the graph and Open in ComfyUI
    // find the chat by it).
    for (const tab of proto.tabs) if (tab.workflow === homeAgent.title) tab.workflow = t
    for (const w of homeAgent.workflows) if (w.title === homeAgent.title) w.title = t
    homeAgent.title = t
  } else if (r.kind === 'kept' && savedChat.value) {
    // A tab it still owns follows too.
    const old = savedChat.value.title
    for (const tab of proto.tabs) if (tab.workflow === old) tab.workflow = t
    for (const w of savedChat.value.workflows) if (w.title === old) w.title = t
    savedChat.value = { ...savedChat.value, title: t }
  } else {
    const d = demo(r.key)
    if (d) d.title = t
  }
  toast(`Renamed to “${t}”`)
}

export function togglePin(r: RecentRow): void {
  const list = listOf(r)
  if (list) {
    if (pins.has(list)) pins.delete(list)
    else pins.add(list)
    return
  }
  const d = demo(r.key)
  if (d) d.pinned = !d.pinned
}

/** Archive: gone from the list, Undo brings it back. The open chat goes to
 *  the empty New chat state. */
export function archiveChat(r: RecentRow): void {
  const back = remove(r)
  notify(`Archived “${r.title}”`, back)
}
/** Delete (asked first, in the menu): gone, no Undo. */
export function deleteChat(r: RecentRow): void {
  remove(r)
  toast(`Deleted “${r.title}”`)
}
function remove(r: RecentRow): () => void {
  if (r.kind === 'open') {
    const s = dropOpenChat()
    return () => s && restoreChat(s)
  }
  if (r.kind === 'kept') {
    const s: ChatSnapshot | null = savedChat.value
    savedChat.value = null
    return () => {
      if (s && !savedChat.value) savedChat.value = s
    }
  }
  const d = demo(r.key)
  if (d) d.gone = true
  return () => {
    if (d) d.gone = false
  }
}
