import { reactive } from 'vue'

export type ComfyTplLook = 'lines' | 'panel' | 'edge'

export const COMFY_TPL_LOOKS: { value: ComfyTplLook; label: string }[] = [
  { value: 'panel', label: 'Panel' },
  { value: 'lines', label: 'Lines' },
  { value: 'edge', label: 'Edge to edge' }
]

export const comfyTplLook = reactive<{ id: ComfyTplLook }>({ id: 'panel' })
