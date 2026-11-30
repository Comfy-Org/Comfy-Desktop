import { reactive } from 'vue'

export type ComfyTpl = 'current' | 'home'

export const COMFY_TPLS: { value: ComfyTpl; label: string }[] = [
  { value: 'home', label: 'Home look' },
  { value: 'current', label: 'Current' }
]

export const comfyTpl = reactive<{ id: ComfyTpl }>({ id: 'home' })
