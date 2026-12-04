import { computed, reactive } from 'vue'
import { activeInstance, instances, proto, toast } from '../../useProto'
import { DEMO_CHATS } from './demoChats'
import { Archive, Pin, PinOff, Trash2 } from 'lucide-vue-next'
import type { MenuLine } from '../pages/menu'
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
  /** The build it runs on (a chat stays on one), for its tooltip. */
  build?: string
}

const demos = reactive(
  DEMO_CHATS.map((c, i) => ({
    key: `demo-${i}`,
    title: c.title,
    build: c.build.name,
    pinned: false,
    gone: false
  }))
)
const buildName = (id: string): string | undefined => instances.value.find((i) => i.id === id)?.name
// A chat's pin follows it (open or kept) by its message list.
const pins = reactive(new WeakSet<HomeAgentMessage[]>())

export const recentRows = computed<RecentRow[]>(() => {
  const rows: RecentRow[] = []
  if (homeAgent.messages.length)
    rows.push({
      key: 'open',
      title: homeAgent.title,
      kind: 'open',
      pinned: pins.has(homeAgent.messages),
      build: buildName(homeAgent.envId) ?? activeInstance.value.name
    })
  const kept = savedChat.value
  if (kept)
    rows.push({
      key: 'kept',
      title: kept.title,
      kind: 'kept',
      pinned: pins.has(kept.messages),
      build: buildName(kept.envId)
    })
  const shown = new Set(rows.map((r) => r.title))
  for (const d of demos)
    if (!d.gone && !shown.has(d.title))
      rows.push({ key: d.key, title: d.title, kind: 'demo', pinned: d.pinned, build: d.build })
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

/** A demo chat from Recent: it opens as the chat, its build with it. */
export function openDemoChat(key: string): void {
  const i = demos.findIndex((d) => d.key === key)
  const c = DEMO_CHATS[i]
  if (!c) return
  const snap = c.snapshot()
  snap.title = demos[i]!.title
  restoreChat(snap)
  proto.activeInstanceId = c.build.id
}

const openRow = (): RecentRow | undefined => recentRows.value.find((r) => r.kind === 'open')

/** The Agent page header's ⋯ for the open chat (after its Rename). */
export function chatMenuLines(): MenuLine[] {
  const r = openRow()
  if (!r) return []
  return [
    { label: r.pinned ? 'Unpin' : 'Pin', icon: r.pinned ? PinOff : Pin, run: () => togglePin(r) },
    'sep',
    { label: 'Archive', icon: Archive, run: () => archiveChat(r) },
    {
      label: 'Delete',
      icon: Trash2,
      danger: true,
      confirm: { text: `Delete “${r.title}”? This can't be undone.`, yes: 'Delete' },
      run: () => deleteChat(r)
    }
  ]
}

export function renameOpenChat(title: string): void {
  const r = openRow()
  if (r) renameChat(r, title)
}
