import { reactive } from 'vue'

export type TplM3Look = 'new' | 'previous'

export const TPL_M3_LOOKS: { value: TplM3Look; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'previous', label: 'Previous' }
]

export const tplM3Look = reactive<{ id: TplM3Look }>({ id: 'new' })
