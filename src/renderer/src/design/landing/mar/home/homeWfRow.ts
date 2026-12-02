import { reactive } from 'vue'

export type HomeWfRow = 'one' | 'rows' | 'switch'

export const HOME_WF_ROWS: { value: HomeWfRow; label: string }[] = [
  { value: 'one', label: 'One Workflows row' },
  { value: 'rows', label: 'Three rows: New models, Trending, Popular' },
  { value: 'switch', label: 'One row, Trending | Newest | Popular switch' }
]

export const homeWfRow = reactive<{ id: HomeWfRow }>({ id: 'one' })
