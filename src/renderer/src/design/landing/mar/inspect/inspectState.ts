import { reactive, ref, watch } from 'vue'

export type EntryChoice = 'inspect' | 'playground' | 'flows'

const ENTRY_KEY = 'comfy.design.mar.protoEntry'
const HINT_KEY = 'comfy.design.mar.inspectHintSeen'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    return
  }
}

export const inspect = reactive({
  on: false,
  part: '',
  anchor: null as HTMLElement | null,
  popover: '' as '' | 'changes' | 'context',
  openedBy: 'pointer' as 'pointer' | 'keyboard'
})

const storedEntry = read(ENTRY_KEY)
export const lastEntry = ref<EntryChoice>(
  storedEntry === 'playground' || storedEntry === 'flows' ? storedEntry : 'inspect'
)
watch(lastEntry, (v) => write(ENTRY_KEY, v))

export const hint = reactive({ seen: read(HINT_KEY) === '1' })
watch(
  () => hint.seen,
  (v) => v && write(HINT_KEY, '1')
)

export function closeCard(): void {
  inspect.part = ''
  inspect.anchor = null
}

export function setInspect(on: boolean): void {
  inspect.on = on
  hint.seen = true
  if (on) lastEntry.value = 'inspect'
  else {
    closeCard()
    inspect.popover = ''
  }
}

export function openCard(
  part: string,
  anchor: HTMLElement,
  by: 'pointer' | 'keyboard' = 'pointer'
): void {
  inspect.popover = ''
  inspect.openedBy = by
  inspect.part = part
  inspect.anchor = anchor
}

export const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    t.isContentEditable)
