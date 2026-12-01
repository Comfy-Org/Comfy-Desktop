import { ref } from 'vue'
import { copyShareUrl } from '../shareLink'

export function useCopyLink(): { copied: { value: boolean }; copy: () => Promise<void> } {
  const copied = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  async function copy(): Promise<void> {
    if (!(await copyShareUrl())) return
    copied.value = true
    clearTimeout(timer)
    timer = setTimeout(() => (copied.value = false), 1600)
  }
  return { copied, copy }
}
