import { TEMPLATES } from '../../mock'
import { hostActions, instances, openDetail } from '../../useProto'
import { openCreateSurface } from '../create/createScreen'
import { ranSearches } from '../create/routerSearch'
import { HUB_WORKFLOWS } from '../explore/hubWorkflows'
import { graphOpen } from '../graph/graphOpen'
import { markRunning } from '../build/homeRun'

/**
 * What an app shot does once it is up (kit/AppShot.vue): open a modal or
 * the search the way the app would, then type or press keys in it.
 */
export type AppAction =
  | 'template'
  | 'graph'
  | 'asset'
  | 'asset-video'
  | 'asset-zoom'
  | 'asset-zoom-menu'
  | 'asset-more'
  | 'assets-filters'
  | 'home-search-recent'
  | 'home-search-typed'
  | 'home-search-keys'
  | 'home-search-none'
  | 'create'
  | 'create-recent'
  | 'create-typed'
  | 'workflow-details'
  | 'workflow-details-menu'
  | 'workflow-details-partner'
  | 'hub-filters'
  | 'hub-filter-rows'
  | 'builds-new-menu'
  | 'canvas-templates'
  | 'canvas-template-detail'

const later = (ms: number, fn: () => void): void => void setTimeout(fn, ms)
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null =>
  document.querySelector<T>(sel)

/** Opens a menu from its trigger, as a click does (Reka opens on click). */
const press = (el: HTMLElement | null): void => el?.click()
/** Opens the submenu on `row` from the keyboard (→), as Reka allows. */
function openSub(row: HTMLElement | undefined): void {
  row?.focus()
  row?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
}
const rowNamed = (text: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((el) =>
    el.textContent?.includes(text)
  )

/** The page's Filters field (the Workflows page's has no name of its own). */
const filtersButton = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>('.mar-page button[aria-haspopup="menu"]')].find((b) =>
    b.textContent?.trim().startsWith('Filters')
  ) ?? null

/** Opens an Assets card the way a click does: the first whose name ends
 *  in `ext` (a picture, a clip). */
function openAsset(ext: string): void {
  const card = [...document.querySelectorAll<HTMLElement>('.mar-item')].find((el) =>
    el.querySelector('.mar-item-name')?.textContent?.trim().endsWith(ext)
  )
  card?.click()
}

const SAMPLE_SEARCHES = ['upscale old family photo', 'wan 2.2', 'product shot on white marble']

function fieldInput(): HTMLInputElement | null {
  const shown = [...document.querySelectorAll<HTMLInputElement>('.cc-field input')].filter(
    (i) => i.offsetParent !== null
  )
  return shown.at(-1) ?? null
}

function typeInField(text: string, down = 0): () => void {
  return () => {
    const input = fieldInput()
    if (!input) return
    input.focus()
    later(120, () => {
      input.value = text
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    for (let i = 0; i < down; i++)
      later(900 + 150 * i, () =>
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      )
  }
}

function focusWithRecents(): void {
  ranSearches.value = [...SAMPLE_SEARCHES]
  later(150, () => fieldInput()?.focus())
}

const firstHub = (cloud: boolean): string =>
  HUB_WORKFLOWS.find((w) => (cloud ? w.runs === 'cloud' : w.runs !== 'cloud' && w.sizeGb > 0))
    ?.id ?? HUB_WORKFLOWS[0]!.id

function openCanvasTemplates(id: string): void {
  const local = instances.value.find((i) => i.kind === 'local' && !i.deployment)
  if (!local) return
  graphOpen.templates = id
  markRunning(local)
  hostActions.launch(local, 'hero-shot-v4')
}

export const APP_ACTIONS: Record<AppAction, () => void> = {
  template: () => openDetail('template', TEMPLATES[0]!.id),
  asset: () => openAsset('.png'),
  'asset-video': () => openAsset('.mp4'),
  'asset-zoom': () => {
    openAsset('.png')
    for (const ms of [500, 650, 800])
      later(ms, () =>
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '=', metaKey: true, ctrlKey: true })
        )
      )
  },
  'asset-zoom-menu': () => {
    openAsset('.png')
    later(500, () => $('.mad .zc-pct')?.click())
  },
  'asset-more': () => {
    openAsset('.png')
    later(500, () => $('.mad-head-more')?.click())
  },
  'assets-filters': () => {
    press($('button[aria-label="Filters"]'))
    later(300, () => openSub(rowNamed('More types')))
    later(600, () => $('[role="menu"] [role="menuitemcheckbox"]')?.click())
  },
  graph: () => {
    const local = instances.value.find((i) => i.kind === 'local')
    if (local) hostActions.launch(local, 'Portrait relight')
  },
  'home-search-recent': focusWithRecents,
  'home-search-typed': typeInField('upscale'),
  'home-search-keys': typeInField('upscale', 2),
  'home-search-none': typeInField('zzqx'),
  create: () => openCreateSurface(),
  'create-recent': () => {
    openCreateSurface()
    later(1000, focusWithRecents)
  },
  'create-typed': () => {
    openCreateSurface()
    later(1000, typeInField('upscale'))
  },
  'workflow-details': () => openDetail('template', firstHub(false)),
  'workflow-details-menu': () => {
    openDetail('template', firstHub(false))
    later(600, () => press($('[data-tpl-m3-picker]')))
  },
  'workflow-details-partner': () => openDetail('template', firstHub(true)),
  'hub-filters': () => press(filtersButton()),
  'hub-filter-rows': () => {
    press(filtersButton())
    later(300, () => openSub(rowNamed('Model')))
  },
  'canvas-templates': () => openCanvasTemplates(''),
  'canvas-template-detail': () => openCanvasTemplates(firstHub(false)),
  'builds-new-menu': () =>
    press(
      [...document.querySelectorAll<HTMLElement>('.mar-page .mar-split-more')].find((b) =>
        b.closest('.mar-split')?.textContent?.includes('New build')
      ) ?? null
    )
}
