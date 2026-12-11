import { reactive, watch } from 'vue'

export type HomeLayout =
  | 'current'
  | 'compact'
  | 'fold'
  | 'tabs'
  | 'rail'
  | 'pairs'
  | 'shelves'
  | 'hero'
  | 'list'
  | 'welcome'
  | 'grid'

export const HOME_LAYOUTS: { value: HomeLayout; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'compact', label: '1 · Compact rows' },
  { value: 'fold', label: '2 · Fits the window' },
  { value: 'tabs', label: '3 · Templates | Apps tabs' },
  { value: 'rail', label: '4 · Your work on the right' },
  { value: 'pairs', label: '5 · Side by side' },
  { value: 'shelves', label: '6 · Titles on the left' },
  { value: 'hero', label: '7 · Big Templates, slim rest' },
  { value: 'list', label: '8 · Recently used as a list' },
  { value: 'welcome', label: '9 · Keeps the welcome' },
  { value: 'grid', label: '10 · One grid' }
]

const KEY = 'comfy.design.mar.homeLayout'

function stored(): HomeLayout {
  try {
    const v = localStorage.getItem(KEY)
    return HOME_LAYOUTS.some((l) => l.value === v) ? (v as HomeLayout) : 'current'
  } catch {
    return 'current'
  }
}

export const homeLayout = reactive<{ id: HomeLayout }>({ id: stored() })

watch(
  () => homeLayout.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)

export interface FitRecent {
  id: string
  src: string
  title: string
  meta: string
  when: string
  app?: boolean
  open: () => void
}
