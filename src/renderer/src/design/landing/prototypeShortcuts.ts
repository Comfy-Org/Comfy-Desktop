import { onBeforeUnmount, onMounted } from 'vue'
import { toggleHome } from './useProto'
import { can } from './milestones'

/** The prototype's shortcut: ⌘⇧H home ⇄ build (from One window). */
export function usePrototypeShortcuts(): void {
  function onKey(e: KeyboardEvent): void {
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyH' && can.value.oneWindow) {
      e.preventDefault()
      toggleHome()
    }
  }
  onMounted(() => window.addEventListener('keydown', onKey))
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
}
