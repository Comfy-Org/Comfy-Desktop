import { computed, onMounted, ref, type Ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import type { RecentsCover } from '../../cover'
import type { FitRecent } from '../homeLayout'
import {
  FEATURED,
  arcApps,
  arcTemplates,
  homeTemplates,
  type ArcItem
} from '../../userStates/arcItems'
import { openCatalog } from '../../explore/catalogNav'
import { catalogName } from '../../shell/sidebarSections'

export interface AltProps {
  greeting: string
  sections: string[]
  recent: FitRecent[]
  coverKind?: RecentsCover
}

export const ALT_GAP = 12

const MOST_TEMPLATES = 24

export function altContent(): { templates: ArcItem[]; apps: ArcItem[] } {
  const seen = new Set<string>()
  const templates = [...homeTemplates(), ...arcTemplates()]
    .filter((x) => !seen.has(x.id) && seen.add(x.id))
    .slice(0, MOST_TEMPLATES)
  return { templates, apps: arcApps().slice(0, FEATURED) }
}

export const seeTemplates = (): void => openCatalog('templates')
export const seeApps = (): void => openCatalog('apps')
export const templatesTitle = computed(() => catalogName.value)

export function useBox(el: Ref<HTMLElement | undefined>): { w: Ref<number>; h: Ref<number> } {
  const w = ref(0)
  const h = ref(0)
  useResizeObserver(el, ([e]) => {
    w.value = Math.floor(e?.contentRect.width ?? 0)
    h.value = Math.floor(e?.contentRect.height ?? 0)
  })
  return { w, h }
}

export function usePaneHeight(root: Ref<HTMLElement | undefined>): Ref<number> {
  const pane = ref<HTMLElement>()
  onMounted(() => {
    pane.value =
      root.value?.closest<HTMLElement>('.proto-main') ?? root.value?.parentElement ?? undefined
  })
  const { h } = useBox(pane)
  return h
}

export interface SquareFit {
  n: number
  size: number
}

export function fitSquares(
  width: number,
  height: number,
  rows: number,
  {
    gap = ALT_GAP,
    min = 96,
    max = 320,
    most = Infinity
  }: { gap?: number; min?: number; max?: number; most?: number } = {}
): SquareFit {
  if (width <= 0) return { n: 1, size: min }
  const byHeight = (height - (rows - 1) * gap) / rows
  const target = Math.max(min, Math.min(max, byHeight))
  const n = Math.max(1, Math.min(most, Math.ceil((width + gap) / (target + gap))))
  return { n, size: Math.floor(Math.min(target, (width - (n - 1) * gap) / n)) }
}

export interface SquareGrid extends SquareFit {
  rows: number
}

export function bestGrid(
  width: number,
  height: number,
  count: number,
  {
    gap = ALT_GAP,
    min = 96,
    max = 320,
    most = 4
  }: { gap?: number; min?: number; max?: number; most?: number } = {}
): SquareGrid {
  let best: SquareGrid = { n: 1, size: min, rows: 1 }
  let area = -1
  for (let rows = 1; rows <= most; rows++) {
    const fit = fitSquares(width, height, rows, { gap, min, max, most: Math.ceil(count / rows) })
    const used = rows * fit.size + (rows - 1) * gap
    if (used > height + 1 && rows > 1) break
    const full = Math.max(1, Math.min(rows, Math.floor(count / fit.n)))
    const covered = Math.min(count, fit.n * full) * fit.size * fit.size
    if (covered > area) {
      area = covered
      best = { ...fit, rows: full }
    }
  }
  return best
}

export const isClip = (src: string): boolean => /^data:video|\.(mp4|webm|mov)(\?|#|$)/i.test(src)

export const px = (n: number): string => `${Math.max(0, Math.floor(n))}px`
