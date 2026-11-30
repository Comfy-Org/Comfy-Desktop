import { reactive } from 'vue'

export type ComfyTpl = 'current' | 'home'

export const COMFY_TPLS: { value: ComfyTpl; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'home', label: 'Home look' }
]

export const comfyTpl = reactive<{ id: ComfyTpl }>({ id: 'current' })
