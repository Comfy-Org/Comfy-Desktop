import { reactive } from 'vue'

export type ComfyTplLook = 'lines' | 'panel'

export const COMFY_TPL_LOOKS: { value: ComfyTplLook; label: string }[] = [
  { value: 'lines', label: 'Lines' },
  { value: 'panel', label: 'Panel' }
]

export const comfyTplLook = reactive<{ id: ComfyTplLook }>({ id: 'lines' })
