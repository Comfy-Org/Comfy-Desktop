import { reactive } from 'vue'

export type ComfyTpl = 'current' | 'home' | 'big'

export const COMFY_TPLS: { value: ComfyTpl; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'home', label: 'Home look, second level' },
  { value: 'big', label: 'Home look, big modal' }
]

export const comfyTpl = reactive<{ id: ComfyTpl }>({ id: 'current' })
