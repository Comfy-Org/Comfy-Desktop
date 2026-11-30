import { reactive } from 'vue'

export type ComfyTplLook = 'lines' | 'panel' | 'desktop'

export const COMFY_TPL_LOOKS: { value: ComfyTplLook; label: string }[] = [
  { value: 'desktop', label: 'Desktop look' },
  { value: 'panel', label: 'Panel' },
  { value: 'lines', label: 'Lines' }
]

export const comfyTplLook = reactive<{ id: ComfyTplLook }>({ id: 'desktop' })
