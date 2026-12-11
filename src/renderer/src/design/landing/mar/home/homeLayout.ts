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
  | AltLayout

export type AltLayout =
  | 'today'
  | 'command'
  | 'split'
  | 'dock'
  | 'accordion'
  | 'filmstrip'
  | 'feed'
  | 'columns'
  | 'nodes'
  | 'icons'

export type FitLayout = Exclude<HomeLayout, 'current' | AltLayout>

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
  { value: 'grid', label: '10 · One grid' },
  { value: 'today', label: '11 · Today: one featured, a mosaic' },
  { value: 'command', label: '12 · Search first, results below' },
  { value: 'split', label: '13 · Index and big preview' },
  { value: 'dock', label: '14 · Gallery with a dock' },
  { value: 'accordion', label: '15 · One section open' },
  { value: 'filmstrip', label: '16 · Viewer and filmstrip' },
  { value: 'feed', label: '17 · One feed with filters' },
  { value: 'columns', label: '18 · Columns that scroll' },
  { value: 'nodes', label: '19 · Nodes on a canvas' },
  { value: 'icons', label: '20 · Apps as app icons' }
]

const ALT_LAYOUTS: readonly HomeLayout[] = HOME_LAYOUTS.slice(11).map((l) => l.value)

export const isAltLayout = (id: HomeLayout): id is AltLayout => ALT_LAYOUTS.includes(id)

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
