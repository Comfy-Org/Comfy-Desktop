import { reactive } from 'vue'

export type ComfyTplLook = 'lines' | 'panel'

export const COMFY_TPL_LOOKS: { value: ComfyTplLook; label: string }[] = [
  { value: 'panel', label: 'Panel' },
  { value: 'lines', label: 'Lines' }
]

export const comfyTplLook = reactive<{ id: ComfyTplLook }>({ id: 'panel' })
