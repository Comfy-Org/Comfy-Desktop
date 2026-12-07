import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page as browserPage, userEvent } from 'vitest/browser'
import { config, flushPromises, mount } from '@vue/test-utils'
import type { I18n } from 'vue-i18n'
import zh from '@locales/zh.json'
import { h } from 'vue'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import { useDialogs } from '../composables/useDialogs'
import { TELEMETRY_ACTION_EVENT_NAME, type TelemetryActionEventDetail } from '../lib/telemetry'

import '../assets/main.css'
import AppsView from './AppsView.vue'
import {
  _forgetShownCatalogWorkflowsForTest,
  lastShownCatalogWorkflows
} from './shownCatalogWorkflows'
import AppPageHost from './AppPageHost.vue'
import DesktopDialogSurface from '../components/ui/DesktopDialogSurface.vue'
import requestArt from '../assets/app-request/request-art.webp'
import type {
  AppBadge,
  AppCard,
  AppPagePlacement,
  AppPageStatus,
  CatalogWorkflow,
  DraftClosingStop
} from '../types/ipc'

const WIDE_PAGE_WIDTH = 1172

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const MEDIUM_PAGE_WIDTH = 900
const NARROW_PAGE_WIDTH = 532
const COVER =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function picture(fill: string): string {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="5"><rect width="8" height="5" fill="${fill}"/></svg>`
  )}`
}

const MOVING = { url: picture('red'), stillUrl: picture('darkred') }

const APP_CARDS = '[data-testid="apps-grid"] button[data-testid^="app-card-"]'

const CROWN: AppBadge = {
  id: 'uses-credits',
  style: 'crown',
  text: { en: 'Uses credits' },
  description: { en: 'Runs a paid partner model' }
}
const NEW_CHIP: AppBadge = { id: 'new', style: 'chip', text: { en: 'New' } }

const CUTOUT: AppCard = {
  id: 'remove-background',
  title: 'Remove Background',
  description: 'Cut the subject out of a picture or video.',
  covers: [{ url: COVER, stillUrl: null }],
  badges: [CROWN, NEW_CHIP]
}
const HDR: AppCard = {
  id: 'sdr-to-hdr',
  title: 'SDR to HDR',
  description: 'Give a picture or video HDR brightness.',
  covers: [{ url: COVER, stillUrl: null }]
}
const GENJUTSU: AppCard = {
  id: 'genjutsu',
  title: 'Genjutsu',
  description: 'Move a character with the motion from a clip.',
  covers: [],
  badges: [NEW_CHIP]
}

function catalogWorkflow(
  over: Partial<CatalogWorkflow> & Pick<CatalogWorkflow, 'id' | 'title'>
): CatalogWorkflow {
  return {
    description: '',
    thumbnailUrl: COVER,
    canOpenLocal: true,
    canOpenCloud: true,
    minComfyUIVersion: null,
    hubUrl: `https://comfy.org/hub/workflows/${over.id}`,
    longDescription: null,
    author: null,
    generationType: null,
    useCases: [],
    models: [],
    uses: null,
    license: null,
    publishedAt: null,
    media: [],
    tutorialUrl: null,
    ...over
  }
}

const UPSCALE_WORKFLOW = catalogWorkflow({
  id: 'upscale-workflow',
  title: 'Upscale detail',
  description: 'Restore a low-resolution picture.',
  useCases: ['upscale-and-restore'],
  models: ['SeedVR2'],
  makes: 'picture',
  collection: { title: 'Image Tools', useCase: false },
  uses: 900,
  downloadBytes: 8_200_000_000,
  publishedAt: '2025-05-01'
})
const VIDEO_WORKFLOW = catalogWorkflow({
  id: 'ltx-video',
  title: 'LTX-2.3: Image to Video',
  description: 'Bring a still picture to life.',
  canOpenLocal: false,
  useCases: ['generate-video'],
  models: ['LTX-2.3'],
  makes: 'video',
  collection: { title: 'Video', useCase: false },
  publishedAt: '2026-01-16'
})
const PARTNER_WORKFLOW = catalogWorkflow({
  id: 'kling-video',
  title: 'Kling: Image to Video',
  makes: 'video',
  collection: { title: 'Product & Ads', useCase: true },
  models: ['Kling'],
  license: 'partner',
  uses: 200,
  publishedAt: '2025-08-01'
})

const listApps = vi.fn<() => Promise<AppCard[]>>()
const listCatalogWorkflows = vi.fn<() => Promise<CatalogWorkflow[]>>()
const savedCatalogWorkflows = vi.fn<() => Promise<CatalogWorkflow[] | null>>()
const listHiddenApps = vi.fn()
const showAppPage = vi.fn<(appId: string, placement: AppPagePlacement) => Promise<AppPageStatus>>()
const hideAppPage = vi.fn()
const closeAppPage = vi.fn()

const mountPointFillsThePage = document.createElement('style')
mountPointFillsThePage.textContent =
  '[data-apps-page] > div { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; }'
document.head.append(mountPointFillsThePage)

let page: HTMLElement
let appPageClosed: () => void = () => {}
let backToListAsked: (appId: string, stop: DraftClosingStop) => void = () => {}
let appsListChanged: () => void = () => {}
let catalogPagesArrived: (cards: CatalogWorkflow[]) => void = () => {}

async function mountApps(
  apps: AppCard[] | Promise<AppCard[]> = [CUTOUT, HDR, GENJUTSU],
  props: { startWith?: AppCard; tab?: 'apps' | 'workflows' } = {}
) {
  listApps.mockReturnValue(Promise.resolve(apps))
  const wrapper = mount(AppsView, { attachTo: page, props })
  await flushPromises()
  return wrapper
}

async function mountWorkflows() {
  return mountApps(undefined, { tab: 'workflows' })
}

function srcOf(card: { element: Element }, role: string): string | null {
  return card.element.querySelector(`img[data-cover="${role}"]`)?.getAttribute('src') ?? null
}

function playingOf(card: { element: Element }): string | null {
  const rotation = card.element.querySelector('[data-testid="cover-rotation"]')
  return rotation?.getAttribute('data-playing') ?? null
}

function rowSizes(wrapper: Awaited<ReturnType<typeof mountApps>>): number[] {
  const rows = new Map<number, number>()
  for (const item of wrapper.findAll(
    '[data-testid="apps-grid"] > li:not([data-testid="app-request-tile"])'
  )) {
    const top = Math.round(item.element.getBoundingClientRect().top)
    rows.set(top, (rows.get(top) ?? 0) + 1)
  }
  return [...rows.keys()].sort((a, b) => a - b).map((top) => rows.get(top) ?? 0)
}

function manyApps(count: number): AppCard[] {
  return Array.from({ length: count }, (_, index) => ({ ...HDR, id: `app-${index}` }))
}

function scrimAlphaAt(gradient: string, shareFromBottom: number): number {
  const stops = [...gradient.matchAll(/rgba?\(0, 0, 0(?:, ([\d.]+))?\)(?: ([\d.]+)%)?/g)].map(
    (match, index, all) => ({
      alpha: Number(match[1] ?? 1),
      at:
        match[2] === undefined
          ? index === 0
            ? 0
            : index / (all.length - 1)
          : Number(match[2]) / 100
    })
  )
  const above = stops.findIndex((stop) => stop.at >= shareFromBottom)
  if (above === -1) return stops.at(-1)!.alpha
  if (above === 0) return stops[0]!.alpha
  const below = stops[above - 1]!
  const next = stops[above]!
  return (
    below.alpha + ((next.alpha - below.alpha) * (shareFromBottom - below.at)) / (next.at - below.at)
  )
}

function contrastOfWhiteOverDimmedWhite(blackAlpha: number): number {
  const channel = 1 - blackAlpha
  const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  return 1.05 / (linear + 0.05)
}

function contrastOfFadedWhiteOverDimmedWhite(textAlpha: number, blackAlpha: number): number {
  const toLinear = (channel: number) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  const backing = 1 - blackAlpha
  const text = textAlpha + (1 - textAlpha) * backing
  return (toLinear(text) + 0.05) / (toLinear(backing) + 0.05)
}

beforeAll(() => browserPage.viewport(1440, 900))

beforeEach(() => {
  vi.clearAllMocks()
  page = document.createElement('div')
  page.dataset.appsPage = ''
  page.style.cssText = `position: fixed; display: flex; left: 0; top: 0; width: ${WIDE_PAGE_WIDTH}px; height: 840px`
  document.body.append(page)
  showAppPage.mockResolvedValue('loading')
  listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
  savedCatalogWorkflows.mockResolvedValue(null)
  _forgetShownCatalogWorkflowsForTest()
  ;(window as unknown as { api: unknown }).api = {
    listApps,
    listCatalogWorkflows,
    savedCatalogWorkflows,
    listHiddenApps,
    showAppPage,
    captureAppPage: vi.fn().mockResolvedValue(null),
    appSwitchStopsRun: vi.fn().mockResolvedValue(null),
    hideAppPage,
    closeAppPage,
    onAppPageStatusChanged: vi.fn(() => () => {}),
    onAppOutputs: vi.fn(() => () => {}),
    onAppPageClosed: (listener: () => void) => {
      appPageClosed = listener
      return () => {}
    },
    onAppBackToListAsked: (listener: typeof backToListAsked) => {
      backToListAsked = listener
      return () => {}
    },
    onAppsListChanged: (listener: () => void) => {
      appsListChanged = listener
      return () => {}
    },
    onCatalogWorkflowsArriving: (listener: typeof catalogPagesArrived) => {
      catalogPagesArrived = listener
      return () => {
        catalogPagesArrived = () => {}
      }
    }
  }
})

afterEach(() => {
  page.remove()
  delete document.documentElement.dataset.theme
})

describe('AppsView badge glass', () => {
  it('puts the still of the cover the card is showing behind its crown, the same picture by identity', async () => {
    const covers = [
      { url: picture('red'), stillUrl: picture('darkred') },
      { url: picture('green'), stillUrl: picture('darkgreen') }
    ]
    const wrapper = await mountApps([{ ...CUTOUT, covers, badges: [CROWN] }])
    const card = wrapper.get('[data-testid="app-card-remove-background"]')

    await expect.poll(() => srcOf(card, 'shown')).not.toBeNull()
    const glass = card.get('[data-testid="app-badge-glass-picture"]')
    expect(glass.attributes('src')).toBe(srcOf(card, 'shown'))
    expect(covers.map((cover) => cover.stillUrl)).toContain(glass.attributes('src'))
  })

  it('keeps the frosted fill, with no moving picture inside the badge, when the cover has no still', async () => {
    const wrapper = await mountApps([
      { ...CUTOUT, covers: [{ url: picture('red'), stillUrl: null }], badges: [CROWN] }
    ])
    const card = wrapper.get('[data-testid="app-card-remove-background"]')

    expect(card.find('[data-testid="app-badge-square"]').exists()).toBe(true)
    expect(card.find('[data-testid="app-badge-glass-picture"]').exists()).toBe(false)
  })

  it('keeps the badges still while the picture zooms on hover, outside the zooming layer', async () => {
    const wrapper = await mountApps([{ ...CUTOUT, badges: [CROWN] }])
    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const picture = card.get('[data-testid="app-card-picture"]').element
    const badges = card.get('[data-testid="app-badges"]').element

    expect(picture.className).toContain('group-hover:scale-[1.04]')
    expect(picture.contains(badges)).toBe(false)
    expect(badges.parentElement).toBe(card.element)

    const restingPicture = picture.getBoundingClientRect()
    const restingBadges = badges.getBoundingClientRect()
    await userEvent.hover(card.element)
    await expect
      .poll(() => picture.getBoundingClientRect().width, { timeout: 2_000 })
      .toBeCloseTo(restingPicture.width * 1.04, 0)
    const hoveredBadges = badges.getBoundingClientRect()
    expect(hoveredBadges.left).toBe(restingBadges.left)
    expect(hoveredBadges.top).toBe(restingBadges.top)
    expect(hoveredBadges.width).toBe(restingBadges.width)
    await userEvent.unhover(card.element)
  })
})

describe('AppsView', () => {
  it('lists every app as a card with its picture, name and one line on what it does', async () => {
    const wrapper = await mountApps()

    expect(wrapper.get('h1').text()).toBe('Apps')
    expect(wrapper.find('[data-testid="explore-workflows-tab"]').exists()).toBe(false)
    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    expect(card.text()).toContain('Remove Background')
    expect(card.text()).toContain('Cut the subject out of a picture or video.')
    expect(card.get('img').attributes('src')).toBe(COVER)
    expect(wrapper.findAll(APP_CARDS)).toHaveLength(3)
  })

  it("plays an app's covers on its card while the mouse is over it, the next loading behind the one shown once it has loaded", async () => {
    const covers = ['red', 'green', 'blue'].map((fill) => ({ url: picture(fill), stillUrl: null }))
    const wrapper = await mountApps([{ ...CUTOUT, covers }])
    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const urls = covers.map((cover) => cover.url)

    await userEvent.hover(card.element)

    await expect.poll(() => card.find('img[data-cover="shown"]').exists()).toBe(true)
    expect(urls).toContain(card.get('img[data-cover="shown"]').attributes('src'))
    await expect.poll(() => card.find('img[data-cover="upcoming"]').exists()).toBe(true)
    expect(urls).toContain(card.get('img[data-cover="upcoming"]').attributes('src'))
    expect(card.get('img[data-cover="upcoming"]').attributes('src')).not.toBe(
      card.get('img[data-cover="shown"]').attributes('src')
    )
    await userEvent.unhover(card.element)
  })

  it("shows each card's still and loads no moving cover while the mouse is not over it", async () => {
    const wrapper = await mountApps([{ ...HDR, covers: [MOVING] }])
    const card = wrapper.get('[data-testid="app-card-sdr-to-hdr"]')
    await userEvent.hover(wrapper.get('input').element)

    await expect
      .poll(() => card.get('img[data-cover="shown"]').attributes('data-loaded'))
      .toBe('true')
    expect(card.findAll('img').map((img) => img.attributes('src'))).toEqual([MOVING.stillUrl])
    expect(playingOf(card)).toBe('false')
  })

  it('plays the moving cover while the mouse is over the card and goes back to the still when it leaves', async () => {
    const wrapper = await mountApps([{ ...HDR, covers: [MOVING] }])
    const card = wrapper.get('[data-testid="app-card-sdr-to-hdr"]')

    await userEvent.hover(card.element)

    await expect.poll(() => playingOf(card)).toBe('true')
    await expect.poll(() => srcOf(card, 'shown')).toBe(MOVING.url)

    await userEvent.unhover(card.element)

    await expect.poll(() => playingOf(card)).toBe('false')
    expect(srcOf(card, 'shown')).toBe(MOVING.stillUrl)
    expect(srcOf(card, 'upcoming')).toBe(MOVING.url)
  })

  it('plays the moving cover while the card has keyboard focus and stops when focus leaves', async () => {
    const wrapper = await mountApps([{ ...HDR, covers: [MOVING] }])
    const card = wrapper.get('[data-testid="app-card-sdr-to-hdr"]')
    await userEvent.hover(wrapper.get('input').element)
    await expect.poll(() => playingOf(card)).toBe('false')

    wrapper.get('input').element.focus()
    await userEvent.tab()

    expect(document.activeElement).toBe(card.element)
    await expect.poll(() => playingOf(card)).toBe('true')
    await expect.poll(() => srcOf(card, 'shown')).toBe(MOVING.url)

    wrapper.get('input').element.focus()

    await expect.poll(() => playingOf(card)).toBe('false')
    expect(srcOf(card, 'shown')).toBe(MOVING.stillUrl)
  })

  it('plays the moving cover of an app the catalog says always plays, with no mouse over it, and no other', async () => {
    const wrapper = await mountApps([
      { ...CUTOUT, covers: [MOVING], coverPlayback: 'always' },
      { ...HDR, covers: [MOVING] }
    ])
    const always = wrapper.get('[data-testid="app-card-remove-background"]')
    const onHover = wrapper.get('[data-testid="app-card-sdr-to-hdr"]')
    await userEvent.hover(wrapper.get('input').element)

    await expect.poll(() => playingOf(always)).toBe('true')
    await expect.poll(() => srcOf(always, 'shown')).toBe(MOVING.url)
    expect(playingOf(onHover)).toBe('false')
    expect(srcOf(onHover, 'shown')).toBe(MOVING.stillUrl)
  })

  it('shows a glyph instead of a picture for an app with no cover', async () => {
    const wrapper = await mountApps()
    const card = wrapper.get('[data-testid="app-card-genjutsu"]')

    expect(card.find('img').exists()).toBe(false)
    expect(card.find('[data-testid="app-card-no-cover"]').exists()).toBe(true)
  })

  it('swaps a picture that fails to load for the glyph', async () => {
    const wrapper = await mountApps([
      { ...CUTOUT, covers: [{ url: 'data:image/png;base64,broken', stillUrl: null }] }
    ])
    const card = wrapper.get('[data-testid="app-card-remove-background"]')

    await expect.poll(() => card.find('[data-testid="app-card-no-cover"]').exists()).toBe(true)
    expect(card.find('img').exists()).toBe(false)
  })

  it.each([
    ['three big then four small at the width of the design', WIDE_PAGE_WIDTH, [3, 4, 3]],
    ['two big then three small on a medium page', MEDIUM_PAGE_WIDTH, [2, 3, 2, 3]],
    ['two across in the smallest window', NARROW_PAGE_WIDTH, [2, 2, 2, 2, 2]]
  ])('lays the cards out in rows, %s', async (_name, width, rows) => {
    page.style.width = `${width}px`
    const wrapper = await mountApps(manyApps(rows.reduce((sum, size) => sum + size, 0)))

    expect(rowSizes(wrapper)).toEqual(rows)
    for (const card of wrapper.findAll(APP_CARDS)) {
      const box = card.element.getBoundingClientRect()
      expect(box.width / box.height).toBeCloseTo(1, 2)
    }
  })

  it('makes a card in a big row larger than a card in a small row', async () => {
    const wrapper = await mountApps(manyApps(7))
    const cards = wrapper.findAll(APP_CARDS)
    const big = cards[0]!.element.getBoundingClientRect().width
    const small = cards[3]!.element.getBoundingClientRect().width

    expect(big).toBeGreaterThan(small)
  })

  it('puts the picture under the whole card, the name on it and the rest for hover', async () => {
    const wrapper = await mountApps()
    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const cardBox = card.element.getBoundingClientRect()
    const pictureBox = card.get('[data-testid="app-card-picture"]').element.getBoundingClientRect()
    const name = card.get('[data-testid="app-card-name"]').element
    const line = card.get('span.self-end').element

    expect(Math.round(pictureBox.width)).toBe(Math.round(cardBox.width))
    expect(Math.round(pictureBox.height)).toBe(Math.round(cardBox.height))
    expect(getComputedStyle(card.element).borderRadius).toBe('12px')
    expect(getComputedStyle(name).fontSize).toBe('14px')
    expect(name.getBoundingClientRect().bottom).toBeLessThanOrEqual(cardBox.bottom)
    expect(getComputedStyle(line).opacity).toBe('0')
    expect(getComputedStyle(card.get('[data-testid="app-card-go"]').element).opacity).toBe('0')
  })

  it('keeps the raised name readable over a white picture in the smallest window', async () => {
    page.style.width = `${NARROW_PAGE_WIDTH}px`
    const wrapper = await mountApps()
    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const name = card.get('[data-testid="app-card-name"]').element as HTMLElement
    const cardBox = card.element.getBoundingClientRect()
    const restingNameTop = name.getBoundingClientRect().top

    wrapper.get('input').element.focus()
    await userEvent.tab()
    expect(document.activeElement).toBe(card.element)
    await expect.poll(() => getComputedStyle(name).translate).toBe('0px -18px')

    const raisedNameShare = (cardBox.bottom - (restingNameTop - 18)) / cardBox.height
    const scrim = getComputedStyle(
      card.get('[data-testid="app-card-scrim"]').element
    ).backgroundImage

    expect(
      contrastOfWhiteOverDimmedWhite(scrimAlphaAt(scrim, raisedNameShare))
    ).toBeGreaterThanOrEqual(4.5)
  })

  it('narrows the cards to the apps whose name or description matches the search', async () => {
    const wrapper = await mountApps()

    await wrapper.get('input').setValue('hdr')
    expect(wrapper.findAll(APP_CARDS)).toHaveLength(1)
    expect(wrapper.find('[data-testid="app-card-sdr-to-hdr"]').exists()).toBe(true)

    await wrapper.get('input').setValue('MOTION from')
    expect(wrapper.find('[data-testid="app-card-genjutsu"]').exists()).toBe(true)

    await wrapper.get('input').setValue('spreadsheet')
    const empty = wrapper.get('[data-testid="apps-no-matches"]')
    expect(empty.get('h2').text()).toBe('Nothing matches')
    expect(empty.get('p').text()).toBe('Try another word.')
    expect(empty.text()).not.toContain('filters')
  })

  it('clears the search from the Nothing matches state', async () => {
    const wrapper = await mountApps()
    const allCards = wrapper.findAll('[data-testid="apps-grid"] button').length

    await wrapper.get('input').setValue('spreadsheet')
    const clear = wrapper.get('[data-testid="apps-clear-search"]')
    expect(clear.text()).toBe('Clear search')
    await clear.trigger('click')

    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('')
    expect(wrapper.find('[data-testid="apps-no-matches"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="apps-grid"] button')).toHaveLength(allCards)
  })

  it('ends the list with a band that asks what app the person wants', async () => {
    const wrapper = await mountApps()
    const items = wrapper.findAll('[data-testid="apps-grid"] > li')
    const band = wrapper.get('[data-testid="app-request-open"]')

    expect(items).toHaveLength(4)
    expect(items.at(-1)!.attributes('data-testid')).toBe('app-request-tile')
    expect(band.text()).toContain('Missing an app?')
    expect(band.text()).toContain('Ask for an app')
    expect(
      band.find('[data-testid="app-request-action"]').attributes('aria-hidden')
    ).toBeUndefined()
    expect(wrapper.findAll('[data-testid="app-request-thumbs"] img')).toHaveLength(2)
    wrapper.unmount()
  })

  it('fills the rest of the last row of cards at their height, or takes a full row under a full one', async () => {
    const pool = [CUTOUT, HDR, GENJUTSU]
    for (const width of [WIDE_PAGE_WIDTH, MEDIUM_PAGE_WIDTH, NARROW_PAGE_WIDTH]) {
      page.style.width = `${width}px`
      for (let count = 1; count <= 14; count++) {
        const list = Array.from({ length: count }, (_, index) => ({
          ...pool[index % pool.length]!,
          id: `card-${index}`
        }))
        const wrapper = await mountApps(list)
        const grid = wrapper.get('[data-testid="apps-grid"]').element.getBoundingClientRect()
        const cards = list.map((app) =>
          wrapper.get(`[data-testid="app-card-${app.id}"]`).element.getBoundingClientRect()
        )
        const last = cards.at(-1)!
        const smallest = Math.min(...cards.map((card) => card.width))
        const gap = parseFloat(
          getComputedStyle(wrapper.get('[data-testid="apps-grid"]').element).columnGap
        )
        const band = wrapper.get('[data-testid="app-request-open"]').element.getBoundingClientRect()
        const label = `${width}px, ${count} cards`

        if (grid.right - last.right - gap >= smallest - 1) {
          expect(band.top, label).toBeCloseTo(last.top, 0)
          expect(band.left, label).toBeCloseTo(last.right + gap, 0)
          expect(band.right, label).toBeCloseTo(grid.right, 0)
          expect(band.height, label).toBeCloseTo(last.height, 0)
          const bandMiddle = band.left + band.width / 2
          for (const part of ['app-request-thumbs', 'app-request-label']) {
            const box = wrapper.get(`[data-testid="${part}"]`).element.getBoundingClientRect()
            expect(box.left + box.width / 2, `${label}, ${part}`).toBeCloseTo(bandMiddle, 0)
          }
        } else {
          expect(band.left, label).toBeCloseTo(grid.left, 0)
          expect(band.right, label).toBeCloseTo(grid.right, 0)
          expect(band.top, label).toBeGreaterThan(last.bottom)
        }
        const body = wrapper.get('[data-testid="app-request-body"]').element as HTMLElement
        const besideCards = Math.abs(band.top - last.top) < 1
        expect(getComputedStyle(body).display !== 'none', label).toBe(
          besideCards || band.width >= 576
        )
        if (getComputedStyle(body).display !== 'none') {
          expect(body.scrollHeight, label).toBeLessThanOrEqual(body.clientHeight + 1)
          expect(body.getBoundingClientRect().bottom, label).toBeLessThanOrEqual(band.bottom)
        }
        for (const part of wrapper.get('[data-testid="app-request-open"]').element.children) {
          const box = part.getBoundingClientRect()
          expect(box.left, label).toBeGreaterThanOrEqual(band.left)
          expect(box.right, label).toBeLessThanOrEqual(band.right + 0.5)
          expect(box.bottom, label).toBeLessThanOrEqual(band.bottom + 0.5)
        }
        wrapper.unmount()
      }
    }
  })

  it('opens the request window from the tile', async () => {
    const wrapper = await mountApps()
    expect(document.querySelector('[data-testid="app-request-input"]')).toBeNull()

    await wrapper.get('[data-testid="app-request-open"]').trigger('click')
    await flushPromises()

    expect(document.body.textContent).toContain('What app do you want?')
    expect(document.querySelector('[data-testid="app-request-input"]')).not.toBeNull()

    document.querySelector<HTMLButtonElement>('[data-testid="base-modal-close"]')!.click()
    await expect.poll(() => document.querySelector('[data-testid="app-request-input"]')).toBeNull()
    wrapper.unmount()
  })

  it('offers to ask for an app when the search matches nothing', async () => {
    const wrapper = await mountApps()
    await wrapper.get('input').setValue('spreadsheet')
    expect(wrapper.find('[data-testid="app-request-tile"]').exists()).toBe(false)

    await wrapper.get('[data-testid="apps-no-matches-request"]').trigger('click')
    await flushPromises()

    expect(document.querySelector('[data-testid="app-request-input"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('shows placeholder cards while the list loads', async () => {
    let finish: (apps: AppCard[]) => void = () => {}
    const wrapper = await mountApps(new Promise((resolve) => (finish = resolve)))

    expect(wrapper.findAll('[data-testid="apps-loading"] > li')).toHaveLength(7)

    finish([CUTOUT])
    await flushPromises()

    expect(wrapper.find('[data-testid="apps-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-card-remove-background"]').exists()).toBe(true)
  })

  it('says there are no apps yet when the list is empty', async () => {
    const wrapper = await mountApps([])

    expect(wrapper.get('[data-testid="apps-empty"]').text()).toContain('No apps yet')
  })

  it('hands the list it loaded to the sidebar, and an empty one when it could not load', async () => {
    const loaded = await mountApps([CUTOUT, HDR])
    expect(loaded.emitted('apps-loaded')).toEqual([[[CUTOUT, HDR]]])
    loaded.unmount()

    const failed = await mountApps(Promise.reject(new Error('offline')))
    expect(failed.emitted('apps-loaded')).toEqual([[[]]])
  })

  it('says the apps did not load and loads them again on Try again', async () => {
    const wrapper = await mountApps(Promise.reject(new Error('offline')))
    expect(wrapper.get('[data-testid="apps-failed"]').text()).toContain("Apps didn't load")

    listApps.mockResolvedValue([CUTOUT])
    await wrapper.get('[data-testid="apps-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="apps-failed"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-card-remove-background"]').exists()).toBe(true)
  })

  it('opens nothing when the person stays on an app whose run the switch would stop', async () => {
    const wrapper = await mountApps()
    vi.mocked(window.api.appSwitchStopsRun).mockResolvedValueOnce({
      appTitle: 'Remove Background',
      otherRuns: 3
    })

    const dialogs = useDialogs()

    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await vi.waitFor(() => expect(dialogs.state.open).toBe(true))
    expect(dialogs.state.confirm.title).toBe('Switch to SDR to HDR?')
    expect(dialogs.state.confirm.message).toBe(
      'Remove Background is still making something. 3 other apps are already running, so switching stops it.'
    )
    dialogs.cancel()
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(showAppPage).not.toHaveBeenCalled()
  })

  it('says the switch closes a running draft app, and stays on it when the person says so', async () => {
    const wrapper = await mountApps()
    vi.mocked(window.api.appSwitchStopsRun).mockResolvedValueOnce({
      appTitle: 'Depth Swap',
      closesDraft: true
    })
    const dialogs = useDialogs()

    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await vi.waitFor(() => expect(dialogs.state.open).toBe(true))
    expect(dialogs.state.confirm.title).toBe('Switch to SDR to HDR?')
    expect(dialogs.state.confirm.message).toBe(
      "Depth Swap is a draft app. Switching closes it, and you won't see this run finish."
    )
    dialogs.cancel()
    await flushPromises()

    expect(showAppPage).not.toHaveBeenCalled()
  })

  it('asks before a running draft app goes back to all apps, and keeps it open on Stay', async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()
    const dialogs = useDialogs()

    backToListAsked(HDR.id, { appTitle: 'SDR to HDR', closesDraft: true })
    await vi.waitFor(() => expect(dialogs.state.open).toBe(true))
    expect(dialogs.state.confirm.title).toBe('Go back to all apps?')
    expect(dialogs.state.confirm.message).toBe(
      "SDR to HDR is a draft app. Going back closes it, and you won't see this run finish."
    )
    dialogs.cancel()
    await flushPromises()

    expect(closeAppPage).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)
  })

  it('closes the running draft app once the person says go back', async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()
    const dialogs = useDialogs()

    backToListAsked(HDR.id, { appTitle: 'SDR to HDR', closesDraft: true })
    await vi.waitFor(() => expect(dialogs.state.open).toBe(true))
    dialogs.confirmPrimary()
    await flushPromises()

    expect(closeAppPage).toHaveBeenCalledWith(HDR.id)
  })

  it('asks nothing about going back for an app it is not showing', async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()
    const dialogs = useDialogs()

    backToListAsked(CUTOUT.id, { appTitle: 'Remove Background', closesDraft: true })
    await flushPromises()

    expect(dialogs.state.open).toBe(false)
    expect(closeAppPage).not.toHaveBeenCalled()
  })

  it('asks before opening an app when Desktop cannot tell whether that stops a run', async () => {
    const wrapper = await mountApps()
    vi.mocked(window.api.appSwitchStopsRun).mockRejectedValueOnce(new Error('no answer'))
    const dialogs = useDialogs()

    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await vi.waitFor(() => expect(dialogs.state.open).toBe(true))
    expect(dialogs.state.confirm.message).toBe(
      'Desktop could not check whether an app is still making something. Switching may stop it.'
    )
    dialogs.confirmPrimary()
    await flushPromises()

    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('SDR to HDR')
  })

  it('opens an app from its card in place of the cards', async () => {
    const wrapper = await mountApps()

    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('SDR to HDR')
    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(false)
    expect(wrapper.emitted('app-open-change')).toEqual([[true]])
    expect(showAppPage).toHaveBeenCalledWith(
      'sdr-to-hdr',
      expect.objectContaining({ justOpened: true })
    )
  })

  it('places the app over the whole Apps page the first time, not in the room the cards leave', async () => {
    const wrapper = await mountApps()
    const pageBox = page.getBoundingClientRect()

    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await vi.waitFor(() => expect(showAppPage).toHaveBeenCalled())

    expect(showAppPage.mock.calls[0]?.[1]).toMatchObject({
      x: pageBox.x,
      y: pageBox.y,
      width: pageBox.width,
      height: pageBox.height
    })
  })

  it("returns to the cards, on the card that was opened, when the app's page goes back to all apps", async () => {
    const wrapper = await mountApps()
    await wrapper.get('input').setValue('hdr')
    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()

    appPageClosed()
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
    expect(wrapper.emitted('app-open-change')).toEqual([[true], [false]])
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('hdr')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="app-card-sdr-to-hdr"]').element)
    expect(hideAppPage).toHaveBeenCalled()
  })

  it("passes on the Cloud file an app's output dialog asks to see in Assets", async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-remove-background"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(AppPageHost).vm.$emit('view-in-assets', 'cutout.png')

    expect(wrapper.emitted('view-in-assets')).toEqual([['cutout.png']])
  })

  it('returns to the cards when Apps is picked in the sidebar again', async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-genjutsu"]').trigger('click')
    await flushPromises()

    await wrapper.setProps({ revisit: 1 })
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
  })

  it('tells the panel which app is open, and that none is once the person goes back to the cards', async () => {
    const wrapper = await mountApps()
    await wrapper.get('[data-testid="app-card-sdr-to-hdr"]').trigger('click')
    await flushPromises()

    appPageClosed()
    await flushPromises()

    expect(wrapper.emitted('current-app')).toEqual([[HDR], [null]])
  })

  it('still counts the app as open when the person leaves the Apps page with it open', async () => {
    const currentApp = vi.fn()
    const openChange = vi.fn()
    listApps.mockReturnValue(Promise.resolve([CUTOUT, HDR, GENJUTSU]))
    const wrapper = mount(AppsView, {
      attachTo: page,
      props: { 'onCurrent-app': currentApp, 'onApp-open-change': openChange }
    })
    await flushPromises()
    await wrapper.get('[data-testid="app-card-genjutsu"]').trigger('click')
    await flushPromises()

    wrapper.unmount()

    expect(currentApp.mock.calls).toEqual([[GENJUTSU]])
    expect(openChange.mock.calls).toEqual([[true], [false]])
    expect(hideAppPage).toHaveBeenCalled()
  })

  it('opens straight on the app that was picked on Home, over the whole Apps page', async () => {
    const pageBox = page.getBoundingClientRect()
    const wrapper = await mountApps([CUTOUT, HDR, GENJUTSU], { startWith: HDR })

    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('SDR to HDR')
    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(false)
    expect(wrapper.emitted('app-open-change')).toEqual([[true]])
    expect(wrapper.emitted('update:startWith'), 'the pick is handed back as used').toEqual([[null]])
    expect(showAppPage).toHaveBeenCalledWith(
      'sdr-to-hdr',
      expect.objectContaining({
        justOpened: true,
        x: pageBox.x,
        y: pageBox.y,
        width: pageBox.width,
        height: pageBox.height
      })
    )
  })

  it("goes from an app picked on Home back to all the cards, on that app's card", async () => {
    const wrapper = await mountApps([CUTOUT, HDR, GENJUTSU], { startWith: HDR })

    appPageClosed()
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.findAll(APP_CARDS).map((card) => card.attributes('data-testid'))).toEqual([
      'app-card-remove-background',
      'app-card-sdr-to-hdr',
      'app-card-genjutsu'
    ])
    expect(document.activeElement).toBe(wrapper.get('[data-testid="app-card-sdr-to-hdr"]').element)
  })

  it("draws an app's badges on the top left of its picture, the crown in the credits gold beside the chip, and none on an app without badges", async () => {
    const wrapper = await mountApps()

    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const badges = card.get('[data-testid="app-badges"]')
    const picture = card.get('[data-testid="app-card-picture"]').element.getBoundingClientRect()
    const badgesBox = badges.element.getBoundingClientRect()
    expect(Math.round(badgesBox.left - picture.left)).toBe(8)
    expect(Math.round(badgesBox.top - picture.top)).toBe(8)
    expect(
      badges.findAll('[data-badge-style]').map((badge) => badge.attributes('data-badge-style'))
    ).toEqual(['crown', 'chip'])
    const crownBox = badges.get('[data-testid="app-badge-square"]').element.getBoundingClientRect()
    const chipBox = badges.get('[data-testid="app-badge-new"]').element.getBoundingClientRect()
    expect(Math.round(crownBox.width)).toBe(28)
    expect(chipBox.top).toBe(crownBox.top)
    expect(chipBox.left).toBeGreaterThan(crownBox.right)
    document.documentElement.dataset.theme = 'dark'
    expect(getComputedStyle(badges.get('[data-testid="app-badge-crown"]').element).color).toBe(
      'rgb(233, 196, 34)'
    )
    expect(
      wrapper
        .get('[data-testid="app-card-genjutsu"]')
        .find('[data-testid="app-badge-new"]')
        .exists()
    ).toBe(true)
    expect(
      wrapper.get('[data-testid="app-card-sdr-to-hdr"]').find('[data-testid="app-badges"]').exists()
    ).toBe(false)
  })

  it('describes a card with each of its badges for screen readers, and a card without badges with none', async () => {
    const wrapper = await mountApps()

    const card = wrapper.get('[data-testid="app-card-remove-background"]')
    const ids = card.attributes('aria-describedby')?.split(' ') ?? []
    const notes = ids.map((id) => document.getElementById(id)?.textContent)
    expect(notes).toEqual(['Uses credits: Runs a paid partner model', 'New'])
    expect(wrapper.get('[data-testid="app-card-sdr-to-hdr"]').attributes('aria-describedby')).toBe(
      undefined
    )
  })

  it("shows the first badge's description when a card with badges gets keyboard focus, and not for a card without", async () => {
    const wrapper = await mountApps()

    wrapper.get('input').element.focus()
    await userEvent.tab()

    expect(document.activeElement).toBe(
      wrapper.get('[data-testid="app-card-remove-background"]').element
    )
    await expect
      .poll(() => document.querySelector('.tooltip-bubble')?.textContent ?? '')
      .toContain('Runs a paid partner model')

    await userEvent.tab()

    expect(document.activeElement).toBe(wrapper.get('[data-testid="app-card-sdr-to-hdr"]').element)
    await expect.poll(() => document.querySelector('.tooltip-bubble')).toBe(null)
  })

  it('lists the apps in the order the website gave them', async () => {
    const wrapper = await mountApps([GENJUTSU, CUTOUT, HDR])

    expect(wrapper.findAll(APP_CARDS).map((card) => card.attributes('data-testid'))).toEqual([
      'app-card-genjutsu',
      'app-card-remove-background',
      'app-card-sdr-to-hdr'
    ])
  })

  it('lists the apps again when Desktop says the list changed, so a dropped draft goes away', async () => {
    const draft: AppCard = { ...CUTOUT, id: 'draft-pr683-depth-swap', title: 'Depth Swap' }
    const wrapper = await mountApps([draft, CUTOUT])
    expect(wrapper.find('[data-testid="app-card-draft-pr683-depth-swap"]').exists()).toBe(true)

    listApps.mockResolvedValue([CUTOUT])
    appsListChanged()
    await flushPromises()

    expect(wrapper.findAll(APP_CARDS).map((card) => card.attributes('data-testid'))).toEqual([
      'app-card-remove-background'
    ])
    expect(wrapper.emitted('apps-loaded')?.at(-1)).toEqual([[CUTOUT]])
  })

  it('keeps the newest list when an older one answers after it', async () => {
    const draft: AppCard = { ...CUTOUT, id: 'draft-pr683-depth-swap', title: 'Depth Swap' }
    const wrapper = await mountApps([draft, CUTOUT])
    let answerOlder: (apps: AppCard[]) => void = () => {}
    listApps.mockReturnValueOnce(
      new Promise<AppCard[]>((resolve) => {
        answerOlder = resolve
      })
    )
    listApps.mockReturnValueOnce(Promise.resolve([CUTOUT]))

    appsListChanged()
    appsListChanged()
    await flushPromises()
    answerOlder([draft, CUTOUT])
    await flushPromises()

    expect(wrapper.findAll(APP_CARDS).map((card) => card.attributes('data-testid'))).toEqual([
      'app-card-remove-background'
    ])
    expect(wrapper.emitted('apps-loaded')?.at(-1)).toEqual([[CUTOUT]])
  })

  it('shows only the published apps, and never asks for the staff list', async () => {
    listHiddenApps.mockResolvedValue({
      apps: [
        {
          id: 'explore-worlds',
          title: 'Explore Worlds',
          description: '',
          covers: [],
          reasons: ['hub_only'],
          page: 'live',
          stage: 'staging',
          tags: { makes: [], industries: [], runsOn: [], paid: false }
        }
      ]
    })
    const wrapper = await mountApps()

    expect(listHiddenApps).not.toHaveBeenCalled()
    expect(wrapper.findAll(APP_CARDS)).toHaveLength(3)
    expect(wrapper.text()).not.toContain('Explore Worlds')
  })
})

describe('App cards without a cover', () => {
  it('drop the dark gradient, which only helps the title stand out over a picture', async () => {
    const wrapper = await mountApps([{ ...HDR, covers: [] }, CUTOUT])

    const bare = wrapper.get(`[data-testid="app-card-${HDR.id}"]`)
    expect(bare.find('[data-testid="app-card-no-cover"]').exists()).toBe(true)
    expect(bare.find('[data-testid="app-card-scrim"]').exists()).toBe(false)
    const covered = wrapper.get(`[data-testid="app-card-${CUTOUT.id}"]`)
    expect(covered.find('[data-testid="app-card-scrim"]').exists()).toBe(true)
  })
})

describe('Explore Workflows', () => {
  function cardIds(wrapper: Awaited<ReturnType<typeof mountApps>>): string[] {
    return wrapper
      .findAll('[data-testid="workflows-grid"] [data-testid^="workflow-card-"]')
      .map((card) => card.attributes('data-testid')!.replace('workflow-card-', ''))
  }

  function onMenu(testId: string): HTMLElement {
    const found = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    if (!found) throw new Error(`${testId} is not on the page`)
    return found
  }

  function spacedText(element: Element): string {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const words: string[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim()
      if (text) words.push(text)
    }
    return words.join(' ').replace(/\s+/g, ' ')
  }

  type FilterMenu = 'category' | 'runsOn' | 'model'

  async function closeFilters(): Promise<void> {
    for (let tries = 0; tries < 3 && document.querySelector('[role="menu"]'); tries++) {
      await userEvent.keyboard('{Escape}')
      await flushPromises()
    }
  }

  async function openFilters(wrapper: Awaited<ReturnType<typeof mountApps>>): Promise<void> {
    await closeFilters()
    await userEvent.click(wrapper.get('[data-testid="explore-filters"]').element)
    await flushPromises()
  }

  async function openFilter(
    wrapper: Awaited<ReturnType<typeof mountApps>>,
    menu: FilterMenu
  ): Promise<void> {
    await openFilters(wrapper)
    await userEvent.click(onMenu(`explore-filter-${menu}`))
    await flushPromises()
  }

  function menuTexts(prefix: string): string[] {
    return [...document.body.querySelectorAll(`[data-testid^="${prefix}"][role^="menuitem"]`)].map(
      (item) => spacedText(item)
    )
  }

  async function pickOnMenu(testId: string): Promise<void> {
    onMenu(testId).click()
    await flushPromises()
  }

  async function filterValue(
    wrapper: Awaited<ReturnType<typeof mountApps>>,
    menu: FilterMenu
  ): Promise<string> {
    await openFilters(wrapper)
    const value = onMenu(`explore-filter-value-${menu}`).textContent?.trim() ?? ''
    await closeFilters()
    return value
  }

  function captureSearches(): TelemetryActionEventDetail['context'][] {
    const searches: TelemetryActionEventDetail['context'][] = []
    const listen: EventListener = (event) => {
      const detail = (event as CustomEvent<TelemetryActionEventDetail>).detail
      if (detail.actionName === 'comfy.desktop.templates.search') searches.push(detail.context)
    }
    window.addEventListener(TELEMETRY_ACTION_EVENT_NAME, listen)
    onTestFinished(() => window.removeEventListener(TELEMETRY_ACTION_EVENT_NAME, listen))
    return searches
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 1500))

  async function clearFromMenu(wrapper: Awaited<ReturnType<typeof mountApps>>): Promise<void> {
    await openFilters(wrapper)
    await pickOnMenu('explore-filters-clear')
    await closeFilters()
  }

  function filterCount(wrapper: Awaited<ReturnType<typeof mountApps>>): string | null {
    const badge = wrapper.find('[data-testid="explore-filters-count"]')
    return badge.exists() ? badge.text() : null
  }

  it('shows a pulsing placeholder while a cover loads, then the cover with its dark fade', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([catalogWorkflow({ id: 'loads', title: 'Loads' })])
    const wrapper = await mountWorkflows()
    const card = () => wrapper.get('[data-testid="workflow-card-loads"]')

    await expect
      .poll(() => card().find('[data-testid="workflow-cover-loading"]').exists())
      .toBe(false)
    expect(card().get('img').classes()).toContain('opacity-100')
    expect(card().find('[data-testid="workflow-tile-scrim"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('does not pulse the placeholder for people who ask for less motion', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([
      catalogWorkflow({
        id: 'broken',
        title: 'Broken',
        thumbnailUrl: 'data:image/png;base64,broken'
      })
    ])
    const wrapper = await mountWorkflows()
    const placeholder = wrapper.get(
      '[data-testid="workflow-card-broken"] [data-testid="workflow-cover-loading"]'
    )

    expect(placeholder.classes()).toEqual(
      expect.arrayContaining(['animate-pulse', 'motion-reduce:animate-none'])
    )
    wrapper.unmount()
  })

  it('tries a cover that fails once more before showing the icon', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([
      catalogWorkflow({
        id: 'broken',
        title: 'Broken',
        thumbnailUrl: 'data:image/png;base64,broken'
      })
    ])
    const wrapper = await mountWorkflows()
    const card = () => wrapper.get('[data-testid="workflow-card-broken"]')

    const firstTryFailed = () => {
      const img = card().find<HTMLImageElement>('img[data-attempt="1"]')
      return img.exists() && img.element.complete && img.element.naturalWidth === 0
    }
    await expect.poll(firstTryFailed).toBe(true)
    expect(card().find('[data-testid="workflow-card-no-cover"]').exists()).toBe(false)
    expect(card().find('[data-testid="workflow-cover-loading"]').exists()).toBe(true)
    expect(
      card().find('[data-testid="workflow-tile-scrim"]').exists(),
      'no dark fade over the placeholder'
    ).toBe(false)

    await expect
      .poll(() => card().find('[data-testid="workflow-card-no-cover"]').exists(), {
        timeout: 5000
      })
      .toBe(true)
    expect(card().find('[data-testid="workflow-cover-loading"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a cover that loads on its second try from the same address', async () => {
    window.localStorage.clear()
    const coverAddress = new URL(requestArt, window.location.href).href
    listCatalogWorkflows.mockResolvedValue([
      catalogWorkflow({ id: 'flaky', title: 'Flaky', thumbnailUrl: coverAddress })
    ])
    const wrapper = await mountWorkflows()
    const card = () => wrapper.get('[data-testid="workflow-card-flaky"]')

    await card().get('img').trigger('error')
    await expect
      .poll(() => card().find('img').attributes('data-attempt'), { timeout: 5000 })
      .toBe('2')
    expect(card().get('img').attributes('src')).toBe(coverAddress)
    await expect.poll(() => card().get('img').classes()).toContain('opacity-100')
    expect(card().find('[data-testid="workflow-card-no-cover"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the filters in one Filters menu above the cards: Category, Model and Runs on', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    const bar = wrapper.get('[data-testid="explore-filters"]').element.getBoundingClientRect()
    const firstCard = wrapper.get('[data-testid="workflows-grid"] > li').element
    expect(bar.bottom).toBeLessThanOrEqual(firstCard.getBoundingClientRect().top)
    expect(await filterValue(wrapper, 'category')).toBe('All')

    await openFilter(wrapper, 'category')
    expect(onMenu('explore-filter-category').textContent).toContain('Category')
    expect(menuTexts('workflow-browse-')).toEqual(['Image tools', 'Video'])
    await closeFilters()

    await openFilter(wrapper, 'runsOn')
    expect(menuTexts('workflow-filter-runsOn-')).toEqual(['This computer (free)', 'Uses credits'])
    await closeFilters()

    await openFilter(wrapper, 'model')
    expect(menuTexts('workflow-filter-model-')).toEqual(['Kling', 'LTX', 'SeedVR'])
    await closeFilters()

    expect(filterCount(wrapper)).toBeNull()
    expect(wrapper.find('[data-testid="workflow-browse-column"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('lists the Category and Model choices A to Z by the names shown, whatever their size', async () => {
    window.localStorage.clear()
    const shelved = (id: string, collection: string, models: string[]) =>
      catalogWorkflow({ id, title: id, models, collection: { title: collection, useCase: false } })
    listCatalogWorkflows.mockResolvedValue([
      shelved('video-1', 'Video', ['Wan2.2']),
      shelved('video-2', 'Video', ['Wan2.2']),
      shelved('video-3', 'Video', ['Wan2.2']),
      shelved('upscale', 'Image Tools', ['SeedVR2']),
      shelved('voice', 'Audio', ['ACE-Step']),
      shelved('mesh', '3D Model', ['Hunyuan3D']),
      shelved('hologram', 'Hologram', ['Kling', 'FLUX.1 Kontext']),
      shelved('picture', 'Image', ['FLUX.1 Kontext'])
    ])
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'category')
    expect(menuTexts('workflow-browse-')).toEqual([
      '3D',
      'Audio',
      'Hologram',
      'Image tools',
      'Images',
      'Video'
    ])
    await closeFilters()

    await openFilter(wrapper, 'model')
    expect(menuTexts('workflow-filter-model-')).toEqual([
      'ACE',
      'FLUX',
      'Hunyuan',
      'Kling',
      'SeedVR',
      'Wan'
    ])
    await closeFilters()
    expect(await filterValue(wrapper, 'category')).toBe('All')
    wrapper.unmount()
  })

  it('offers no use cases in the Filters menu', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    await openFilters(wrapper)
    expect(document.body.querySelector('[data-testid="explore-filter-useCase"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Use case')
    await openFilter(wrapper, 'category')
    expect(
      document.body.querySelector('[data-testid="workflow-browse-collection-product-ads"]')
    ).toBeNull()
    await closeFilters()
    wrapper.unmount()
  })

  it('keeps Image tools and Video tools in the Category menu when the catalog marks them as getting started', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, collection: { title: 'Image Tools', useCase: true } },
      {
        ...VIDEO_WORKFLOW,
        id: 'video-upscale',
        collection: { title: 'Video Tools', useCase: true }
      },
      PARTNER_WORKFLOW
    ])
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'category')
    expect(menuTexts('workflow-browse-')).toEqual(['Image tools', 'Video tools'])
    await pickOnMenu('workflow-browse-videotools')
    await closeFilters()
    expect(cardIds(wrapper)).toEqual(['video-upscale'])
    wrapper.unmount()
  })

  it('picks several categories, counts them on the Category row, and keeps them for next time', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'category')
    await pickOnMenu('workflow-browse-video')
    expect(cardIds(wrapper)).toEqual(['ltx-video'])
    expect(onMenu('workflow-browse-video').getAttribute('aria-checked')).toBe('true')
    await pickOnMenu('workflow-browse-imagetools')
    await closeFilters()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'ltx-video'])
    expect(await filterValue(wrapper, 'category')).toBe('2')
    expect(filterCount(wrapper)).toBe('2')
    await openFilter(wrapper, 'model')
    expect(menuTexts('workflow-filter-model-')).toEqual(['LTX', 'SeedVR'])
    await closeFilters()
    wrapper.unmount()

    const again = await mountWorkflows()
    expect(cardIds(again)).toEqual(['upscale-workflow', 'ltx-video'])
    expect(await filterValue(again, 'category')).toBe('2')
    again.unmount()
  })

  it('stops filtering by a use case picked before use cases left the Filters menu', async () => {
    window.localStorage.setItem(
      'comfy.desktop.explore.workflowBrowsePicks',
      JSON.stringify(['collection:Product & Ads'])
    )
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])
    expect(await filterValue(wrapper, 'category')).toBe('All')
    expect(filterCount(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('goes back to All when the kept category is no longer in the list', async () => {
    window.localStorage.setItem(
      'comfy.desktop.explore.workflowBrowsePicks',
      JSON.stringify(['collection:Gone'])
    )
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'ltx-video'])
    expect(await filterValue(wrapper, 'category')).toBe('All')
    wrapper.unmount()
  })

  it('narrows the cards with any pick in a filter and every filter picked, and clears them again', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])

    await openFilter(wrapper, 'runsOn')
    await pickOnMenu('workflow-filter-runsOn-credits')
    expect(cardIds(wrapper)).toEqual(['kling-video'])
    expect(onMenu('workflow-filter-runsOn-credits').getAttribute('aria-checked')).toBe('true')
    await pickOnMenu('workflow-filter-runsOn-local')
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video'])
    await closeFilters()
    expect(filterCount(wrapper)).toBe('2')

    await openFilter(wrapper, 'model')
    await pickOnMenu('workflow-filter-model-kling')
    await closeFilters()
    expect(cardIds(wrapper)).toEqual(['kling-video'])

    await clearFromMenu(wrapper)

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])
    expect(filterCount(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('clears a picked category along with the filters', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    await openFilter(wrapper, 'category')
    await pickOnMenu('workflow-browse-video')

    await clearFromMenu(wrapper)

    expect(await filterValue(wrapper, 'category')).toBe('All')
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])
    wrapper.unmount()
  })

  it('reports a search once it settles, with its query, filters, sort and matches, and nothing for clearing it', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    await wrapper.get('input').setValue('  Video ')
    await openFilter(wrapper, 'model')
    await pickOnMenu('workflow-filter-model-ltx')
    await pickOnMenu('workflow-filter-model-kling')
    await closeFilters()
    await settled()
    const search = {
      query: 'video',
      filter_runs_on: [],
      filter_model: ['kling', 'ltx'],
      filter_category: [],
      sort: 'recommended',
      active_filters: 2,
      result_count: 2
    }
    expect(searches).toEqual([search])

    await userEvent.click(wrapper.get('[data-testid="explore-sort"]').element)
    onMenu('explore-sort-newest').click()
    await flushPromises()
    await settled()
    const sorted = { ...search, sort: 'newest' }
    expect(searches).toEqual([search, sorted])

    await openFilter(wrapper, 'category')
    await pickOnMenu('workflow-browse-video')
    await closeFilters()
    await settled()
    expect(searches.at(-1), 'a category pick').toEqual({
      ...sorted,
      filter_category: ['video'],
      active_filters: 3,
      result_count: 1
    })

    await clearFromMenu(wrapper)
    await wrapper.get('input').setValue('')
    await settled()
    expect(searches, 'clearing the search').toHaveLength(3)
    wrapper.unmount()
  })

  it('reports a search made while the catalog loads only once it arrives, with its real matches', async () => {
    window.localStorage.clear()
    let answer: (workflows: CatalogWorkflow[]) => void = () => {}
    listCatalogWorkflows.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    await wrapper.get('input').setValue('video')
    await settled()
    expect(searches, 'while the catalog loads').toEqual([])

    catalogPagesArrived([UPSCALE_WORKFLOW])
    await flushPromises()
    await settled()
    expect(searches, 'after a first page with no match').toEqual([])

    answer([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    await flushPromises()
    await settled()
    expect(searches).toEqual([
      {
        query: 'video',
        filter_runs_on: [],
        filter_model: [],
        filter_category: [],
        sort: 'recommended',
        active_filters: 0,
        result_count: 2
      }
    ])
    wrapper.unmount()
  })

  it('sends nothing for a saved category while the catalog arrives page by page', async () => {
    window.localStorage.clear()
    window.localStorage.setItem('comfy.desktop.explore.workflowBrowsePicks', '["video"]')
    let answer: (workflows: CatalogWorkflow[]) => void = () => {}
    listCatalogWorkflows.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    catalogPagesArrived([UPSCALE_WORKFLOW])
    await flushPromises()
    await settled()
    answer([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    await flushPromises()
    await settled()

    expect(searches).toEqual([])
    wrapper.unmount()
  })

  it('reports a search over a saved catalog only once the fresh catalog answers', async () => {
    window.localStorage.clear()
    window.localStorage.setItem('comfy.desktop.explore.workflowBrowsePicks', '["video"]')
    savedCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    let answer: (workflows: CatalogWorkflow[]) => void = () => {}
    listCatalogWorkflows.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    await wrapper.get('input').setValue('ltx')
    await settled()
    expect(searches, 'while only the saved catalog shows').toEqual([])

    answer([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    await flushPromises()
    await settled()
    expect(searches).toEqual([
      expect.objectContaining({ query: 'ltx', filter_category: ['video'], result_count: 1 })
    ])
    wrapper.unmount()
  })

  it('reports a search over the saved catalog when the fresh catalog fails', async () => {
    window.localStorage.clear()
    savedCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    let fail: (error: Error) => void = () => {}
    listCatalogWorkflows.mockReturnValue(new Promise((_resolve, reject) => (fail = reject)))
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    await wrapper.get('input').setValue('ltx')
    await flushPromises()
    fail(new Error('offline'))
    await flushPromises()
    await settled()

    expect(searches).toEqual([expect.objectContaining({ query: 'ltx', result_count: 1 })])
    wrapper.unmount()
  })

  it('reports a search with no matches when the catalog loads empty', async () => {
    window.localStorage.clear()
    window.localStorage.setItem('comfy.desktop.explore.workflowBrowsePicks', '["video"]')
    listCatalogWorkflows.mockResolvedValue([])
    const wrapper = await mountWorkflows()
    const searches = captureSearches()

    await wrapper.get('input').setValue('video')
    await settled()

    expect(searches).toEqual([
      {
        query: 'video',
        filter_runs_on: [],
        filter_model: [],
        filter_category: [],
        sort: 'recommended',
        active_filters: 0,
        result_count: 0
      }
    ])
    wrapper.unmount()
  })

  it('lists only the workflows that open on this computer under This computer (free)', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'runsOn')
    await pickOnMenu('workflow-filter-runsOn-local')

    expect(cardIds(wrapper)).toEqual(['upscale-workflow'])
    wrapper.unmount()
  })

  it('offers a clear button when the filters match nothing', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'runsOn')
    await pickOnMenu('workflow-filter-runsOn-local')
    await closeFilters()
    await wrapper.get('input').setValue('ltx')
    await flushPromises()

    expect(cardIds(wrapper)).toEqual([])
    await wrapper.get('[data-testid="workflows-clear-filters"]').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['ltx-video'])
    wrapper.unmount()
  })

  it('lists every model family in the Model menu', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) =>
        catalogWorkflow({
          id: `workflow-${index}`,
          title: `Workflow ${index}`,
          models: [`Model${String.fromCharCode(65 + index)}`]
        })
      )
    )
    const wrapper = await mountWorkflows()

    await openFilter(wrapper, 'model')
    expect(menuTexts('workflow-filter-model-')).toHaveLength(12)
    await pickOnMenu('workflow-filter-model-modell')
    await closeFilters()

    expect(cardIds(wrapper)).toEqual(['workflow-11'])
    wrapper.unmount()
  })

  it('puts what a card makes and its model under its title, and the crown at the top like Apps', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    const pills = (id: string) =>
      wrapper
        .get(`[data-testid="workflow-card-${id}"]`)
        .findAll('[data-testid="workflow-tile-pill"]')
        .map((pill) => [pill.attributes('data-pill'), pill.text()])
    expect(pills('upscale-workflow')).toEqual([
      ['makes', 'Picture'],
      ['model', 'SeedVR2']
    ])
    expect(pills('ltx-video')).toEqual([
      ['makes', 'Video'],
      ['model', 'LTX-2.3']
    ])
    expect(pills('kling-video')).toEqual([
      ['makes', 'Video'],
      ['model', 'Kling']
    ])
    const kling = wrapper.get('[data-testid="workflow-card-kling-video"]')
    expect(kling.find('[data-testid="app-badges"]').exists()).toBe(true)
    expect(
      wrapper
        .get('[data-testid="workflow-card-ltx-video"]')
        .find('[data-testid="app-badges"]')
        .exists()
    ).toBe(false)
    wrapper.unmount()
  })

  it('keeps the line above a card’s title readable over a white picture, on the card’s dark fade', async () => {
    listCatalogWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, thumbnailUrl: picture('white') }
    ])
    const wrapper = await mountWorkflows()
    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    await expect.poll(() => card.find('[data-testid="workflow-tile-scrim"]').exists()).toBe(true)
    const cardBox = card.element.getBoundingClientRect()
    const line = card.get('[data-testid="workflow-tile-pills"]').element
    const lineTopShare = (cardBox.bottom - line.getBoundingClientRect().top) / cardBox.height
    const scrim = getComputedStyle(
      card.get('[data-testid="workflow-tile-scrim"]').element
    ).backgroundImage
    const textAlpha = Number(
      /rgba\(255, 255, 255, ([\d.]+)\)/.exec(getComputedStyle(line).color)?.[1] ?? 1
    )

    expect(
      contrastOfFadedWhiteOverDimmedWhite(textAlpha, scrimAlphaAt(scrim, lineTopShare)),
      'the line over the fade'
    ).toBeGreaterThan(4.5)
    wrapper.unmount()
  })

  it('puts the kind and model line above the card’s title', async () => {
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    const wrapper = await mountWorkflows()
    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    const line = card.get('[data-testid="workflow-tile-pills"]').element.getBoundingClientRect()
    const title = card.get('[data-testid="workflow-tile-title"]').element.getBoundingClientRect()

    expect(line.bottom).toBeLessThanOrEqual(title.top)
    wrapper.unmount()
  })

  it('keeps the line above the title while the mouse is over a card, with no description', async () => {
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    const wrapper = await mountWorkflows()
    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')

    await userEvent.hover(card.element)

    expect(getComputedStyle(card.get('[data-testid="workflow-tile-pills"]').element).opacity).toBe(
      '1'
    )
    expect(card.text()).not.toContain(UPSCALE_WORKFLOW.description)
    wrapper.unmount()
  })

  it('leaves ⌘/ and ⌘⌫ to the workflow page while it is open, even from its menus', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()
    await openFilter(wrapper, 'runsOn')
    await pickOnMenu('workflow-filter-runsOn-local')
    await closeFilters()
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['upscale-workflow'])
    const search = wrapper.get('input').element
    let searchFocused = 0
    search.addEventListener('focus', () => (searchFocused += 1))
    const workflowPage = mount(
      () =>
        h(DesktopDialogSurface, { open: true, ariaLabel: 'LTX Video' }, () =>
          h(
            Menu,
            { modal: false, label: 'Open in' },
            {
              trigger: () =>
                h('button', { type: 'button', 'data-testid': 'workflow-page-menu' }, 'Open in'),
              default: () => h(MenuItem, () => 'This computer')
            }
          )
        ),
      { attachTo: document.body }
    )
    await flushPromises()
    await userEvent.click(onMenu('workflow-page-menu'))
    await flushPromises()

    await userEvent.keyboard('{Control>}/{/Control}')
    await userEvent.keyboard('{Control>}{Backspace}{/Control}')
    await flushPromises()

    expect(searchFocused).toBe(0)
    expect(cardIds(wrapper)).toEqual(['upscale-workflow'])

    workflowPage.unmount()
    await flushPromises()
    const press = (key: string): void => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true })
      )
    }
    press('/')
    press('Backspace')
    await flushPromises()

    expect(document.activeElement).toBe(search)
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'ltx-video'])
    wrapper.unmount()
  })

  it('keeps the toolbar above the cards when the list is longer than the window', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue(
      Array.from({ length: 40 }, (_, index) =>
        catalogWorkflow({ id: `workflow-${index}`, title: `Workflow ${index}` })
      )
    )
    const wrapper = await mountWorkflows()

    const toolbarBottom = wrapper
      .get('[data-testid="explore-filters"]')
      .element.getBoundingClientRect().bottom
    const firstCardTop = wrapper
      .get('[data-testid="workflow-card-workflow-0"]')
      .element.getBoundingClientRect().top
    expect(toolbarBottom).toBeLessThanOrEqual(firstCardTop)
    wrapper.unmount()
  })

  it('sorts newest first and keeps the chosen sort for next time', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    await userEvent.click(wrapper.get('[data-testid="explore-sort"]').element)
    onMenu('explore-sort-newest').click()
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['ltx-video', 'upscale-workflow'])
    wrapper.unmount()

    const again = await mountWorkflows()
    expect(cardIds(again)).toEqual(['ltx-video', 'upscale-workflow'])
    again.unmount()
  })

  it('shows the cards at one size whatever card size was kept before', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const cardWidthOf = (wrapper: Awaited<ReturnType<typeof mountWorkflows>>) =>
      wrapper.get('[data-testid="workflows-grid"] > li').element.getBoundingClientRect().width
    const plain = await mountWorkflows()
    const defaultWidth = cardWidthOf(plain)
    plain.unmount()

    window.localStorage.setItem('comfy.desktop.explore.workflowSize', 'large')
    const kept = await mountWorkflows()

    expect(cardWidthOf(kept)).toBe(defaultWidth)
    kept.unmount()
  })

  it('keeps two columns of cards on a medium window, so the titles fit', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue(
      Array.from({ length: 6 }, (_, index) =>
        catalogWorkflow({ id: `workflow-${index}`, title: `Workflow ${index}` })
      )
    )
    const cardsInFirstRow = (wrapper: Awaited<ReturnType<typeof mountWorkflows>>) => {
      const tops = wrapper
        .findAll('[data-testid="workflows-grid"] > li')
        .map((card) => Math.round(card.element.getBoundingClientRect().top))
      return tops.filter((top) => top === Math.min(...tops)).length
    }

    page.style.width = `${MEDIUM_PAGE_WIDTH}px`
    const medium = await mountWorkflows()
    await expect.poll(() => cardsInFirstRow(medium)).toBe(2)
    medium.unmount()

    page.style.width = `${WIDE_PAGE_WIDTH}px`
    const wide = await mountWorkflows()
    await expect.poll(() => cardsInFirstRow(wide)).toBeGreaterThan(2)
    wide.unmount()
  })

  it('shows the sort as its own button in the toolbar, one click from the choices, and Popular puts the most used first', async () => {
    window.localStorage.clear()
    const staffPick = catalogWorkflow({
      id: 'staff-pick',
      title: 'Staff pick',
      uses: 900,
      curatorRank: 1000
    })
    const mostUsed = catalogWorkflow({
      id: 'most-used',
      title: 'Most used',
      uses: 1000,
      curatorRank: -1000
    })
    listCatalogWorkflows.mockResolvedValue([mostUsed, staffPick])
    const wrapper = await mountWorkflows()
    expect(cardIds(wrapper)).toEqual(['staff-pick', 'most-used'])
    expect(wrapper.find('[data-testid="explore-layout"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="explore-sort"]').attributes('aria-label')).toBe(
      'Sort by: Recommended'
    )

    await userEvent.click(wrapper.get('[data-testid="explore-sort"]').element)
    expect(document.body.querySelector('[data-testid^="explore-size"]')).toBeNull()
    expect(
      [
        ...document.body.querySelectorAll('[data-testid^="explore-sort-"][role="menuitemradio"]')
      ].map((item) => item.getAttribute('data-testid'))
    ).toEqual([
      'explore-sort-recommended',
      'explore-sort-popular',
      'explore-sort-newest',
      'explore-sort-smallest',
      'explore-sort-name'
    ])
    expect(onMenu('explore-sort-recommended').getAttribute('aria-checked')).toBe('true')
    onMenu('explore-sort-popular').click()
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['most-used', 'staff-pick'])
    expect(wrapper.get('[data-testid="explore-sort"]').attributes('aria-label')).toBe(
      'Sort by: Popular'
    )
    wrapper.unmount()
  })

  it('loads catalog workflows on demand with independent searches for Apps and Workflows', async () => {
    const wrapper = await mountApps()

    await wrapper.get('input').setValue('hdr')
    expect(listCatalogWorkflows).not.toHaveBeenCalled()

    await wrapper.setProps({ tab: 'workflows' })
    await flushPromises()

    expect(listCatalogWorkflows).toHaveBeenCalledOnce()
    const workflow = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    expect(workflow.get('img').attributes('src')).toBe(COVER)
    expect(workflow.text()).toContain(UPSCALE_WORKFLOW.title)
    await workflow.trigger('click')
    expect(wrapper.emitted('open-workflow')).toEqual([[UPSCALE_WORKFLOW, 0]])
    expect(showAppPage).not.toHaveBeenCalled()

    await wrapper.get('input').setValue('video')
    expect(wrapper.get('[data-testid="workflows-no-matches"]').text()).toContain('video')
    await wrapper.setProps({ tab: 'apps' })
    expect(wrapper.findAll(APP_CARDS)).toHaveLength(1)
    expect(wrapper.get('[data-testid="app-card-sdr-to-hdr"]').exists()).toBe(true)

    await wrapper.setProps({ tab: 'workflows' })
    await flushPromises()
    expect(listCatalogWorkflows).toHaveBeenCalledOnce()
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('video')
  })

  it('heads the list Workflows and shows only workflows, with no switch to Apps', async () => {
    const wrapper = await mountWorkflows()

    expect(wrapper.get('h1').text()).toBe('Templates')
    expect(wrapper.find('[data-testid="workflows-view"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="workflow-card-upscale-workflow"]').isVisible()).toBe(true)
    expect(wrapper.findAll(APP_CARDS).filter((card) => card.isVisible())).toEqual([])
    expect(wrapper.find('[data-testid="explore-apps-tab"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="explore-workflows-tab"]').exists()).toBe(false)
  })

  it("draws a workflow's badges on the top left of its picture, the crown beside the chip, and none on a workflow without badges", async () => {
    listCatalogWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, badges: [CROWN, NEW_CHIP] },
      VIDEO_WORKFLOW
    ])
    const wrapper = await mountWorkflows()

    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    const badges = card.get('[data-testid="app-badges"]')
    const cardBox = card.element.getBoundingClientRect()
    const badgesBox = badges.element.getBoundingClientRect()
    expect(Math.round(badgesBox.left - cardBox.left)).toBe(8)
    expect(Math.round(badgesBox.top - cardBox.top)).toBe(8)
    expect(
      badges.findAll('[data-badge-style]').map((badge) => badge.attributes('data-badge-style'))
    ).toEqual(['crown', 'chip'])
    const crownBox = badges.get('[data-testid="app-badge-square"]').element.getBoundingClientRect()
    const chipBox = badges.get('[data-testid="app-badge-new"]').element.getBoundingClientRect()
    expect(chipBox.top).toBe(crownBox.top)
    expect(chipBox.left).toBeGreaterThan(crownBox.right)
    const plain = wrapper.get('[data-testid="workflow-card-ltx-video"]')
    expect(plain.find('[data-testid="app-badges"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('describes a workflow card with each of its badges for screen readers, and one without badges with none', async () => {
    listCatalogWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, badges: [CROWN, NEW_CHIP] },
      VIDEO_WORKFLOW
    ])
    const wrapper = await mountWorkflows()

    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    const ids = card.attributes('aria-describedby')?.split(' ') ?? []
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual([
      'Uses credits: Runs a paid partner model',
      'New'
    ])
    const plain = wrapper.get('[data-testid="workflow-card-ltx-video"]')
    expect(plain.attributes('aria-describedby')).toBe(undefined)
    wrapper.unmount()
  })

  it("puts the workflow's picture behind its crown, and only the frosted fill once the picture fails to load", async () => {
    listCatalogWorkflows.mockResolvedValue([{ ...UPSCALE_WORKFLOW, badges: [CROWN] }])
    const wrapper = await mountWorkflows()

    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    expect(card.get('[data-testid="app-badge-glass-picture"]').attributes('src')).toBe(COVER)

    await card.get('img[loading="lazy"]').trigger('error')
    await expect
      .poll(() => card.find('img[data-attempt="2"]').exists(), { timeout: 5000 })
      .toBe(true)
    await card.get('img[loading="lazy"]').trigger('error')

    expect(card.find('[data-testid="app-badge-square"]').exists()).toBe(true)
    expect(card.find('[data-testid="app-badge-glass-picture"]').exists()).toBe(false)
    wrapper.unmount()
  })

  describe('a catalog longer than a page', () => {
    const CATALOG_SIZE = 250
    const HIDDEN_GEM_INDEX = 230

    function longCatalog(): CatalogWorkflow[] {
      return Array.from({ length: CATALOG_SIZE }, (_, index) =>
        catalogWorkflow({
          id: `workflow-${index}`,
          title: index === HIDDEN_GEM_INDEX ? 'Hidden gem' : `Workflow ${index}`,
          description: index % 2 === 0 ? 'Turn a sketch into a picture.' : ''
        })
      )
    }

    async function mountLongCatalog() {
      window.localStorage.clear()
      listCatalogWorkflows.mockResolvedValue(longCatalog())
      const wrapper = await mountWorkflows()
      await expect.poll(() => cardIds(wrapper).length).toBeGreaterThan(0)
      return wrapper
    }

    function scroller(wrapper: Awaited<ReturnType<typeof mountApps>>): HTMLElement {
      return wrapper.get<HTMLElement>('[data-testid="workflows-view"]').element
    }

    function pagerText(wrapper: Awaited<ReturnType<typeof mountApps>>): string {
      return wrapper.get('[data-testid="workflows-pagination"]').text()
    }

    it('shows the first page, with only the cards near the window on the page', async () => {
      const wrapper = await mountLongCatalog()

      expect(pagerText(wrapper)).toContain('1–100 of 250')
      expect(wrapper.find('[data-testid="workflows-page-3"]').exists()).toBe(true)
      const ids = cardIds(wrapper)
      expect(ids[0]).toBe('workflow-0')
      expect(ids.length, 'cards on the page').toBeLessThan(40)
      expect(ids).not.toContain('workflow-99')
      wrapper.unmount()
    })

    it('lines the cards up in rows when some have no description', async () => {
      const wrapper = await mountLongCatalog()

      const firstRow = wrapper
        .findAll('[data-testid="workflows-grid"] > li')
        .slice(0, 3)
        .map((card) => card.element.getBoundingClientRect())
      expect(new Set(firstRow.map((box) => Math.round(box.top))).size).toBe(1)
      expect(new Set(firstRow.map((box) => Math.round(box.height))).size).toBe(1)
      expect(new Set(firstRow.map((box) => Math.round(box.left))).size).toBe(3)
      wrapper.unmount()
    })

    it('puts the later cards of the page on as the list scrolls down', async () => {
      const wrapper = await mountLongCatalog()
      const view = scroller(wrapper)

      view.scrollTop = view.scrollHeight
      await expect.poll(() => cardIds(wrapper)).toContain('workflow-99')

      expect(cardIds(wrapper)).not.toContain('workflow-0')
      expect(cardIds(wrapper)).not.toContain('workflow-100')
      wrapper.unmount()
    })

    it('turns to the next page from the page buttons and starts it at the top', async () => {
      const wrapper = await mountLongCatalog()
      const view = scroller(wrapper)
      view.scrollTop = view.scrollHeight
      await expect.poll(() => cardIds(wrapper)).toContain('workflow-99')

      await wrapper.get('[data-testid="workflows-page-2"]').trigger('click')

      await expect.poll(() => cardIds(wrapper)[0]).toBe('workflow-100')
      expect(view.scrollTop).toBe(0)
      expect(pagerText(wrapper)).toContain('101–200 of 250')

      await wrapper.get('[data-testid="workflow-card-workflow-101"]').trigger('click')
      expect(
        wrapper
          .emitted('open-workflow')
          ?.map(([workflow, position]) => [(workflow as CatalogWorkflow).id, position])
      ).toEqual([['workflow-101', 101]])
      wrapper.unmount()
    })

    it('finds a workflow from a later page when searching', async () => {
      const wrapper = await mountLongCatalog()
      expect(cardIds(wrapper)).not.toContain(`workflow-${HIDDEN_GEM_INDEX}`)

      await wrapper.get('input').setValue('gem')
      await flushPromises()

      await expect.poll(() => cardIds(wrapper)).toEqual([`workflow-${HIDDEN_GEM_INDEX}`])
      expect(wrapper.find('[data-testid="workflows-pagination"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('goes back to the first page, at the top, when the search changes', async () => {
      const wrapper = await mountLongCatalog()
      const view = scroller(wrapper)
      await wrapper.get('[data-testid="workflows-page-2"]').trigger('click')
      await expect.poll(() => cardIds(wrapper)[0]).toBe('workflow-100')
      view.scrollTop = view.scrollHeight
      await expect.poll(() => cardIds(wrapper)).toContain('workflow-199')

      await wrapper.get('input').setValue('workflow')
      await flushPromises()

      await expect.poll(() => cardIds(wrapper)[0]).toBe('workflow-0')
      expect(view.scrollTop).toBe(0)
      expect(pagerText(wrapper)).toContain('1–100 of 249')
      wrapper.unmount()
    })

    it('stays on the page you turned to when a newer list arrives', async () => {
      window.localStorage.clear()
      const fresh = deferred<CatalogWorkflow[]>()
      savedCatalogWorkflows.mockResolvedValue(longCatalog())
      listCatalogWorkflows.mockReturnValue(fresh.promise)
      const wrapper = await mountWorkflows()
      await wrapper.get('[data-testid="workflows-page-2"]').trigger('click')
      await expect.poll(() => cardIds(wrapper)[0]).toBe('workflow-100')

      fresh.resolve([...longCatalog(), catalogWorkflow({ id: 'brand-new', title: 'Brand new' })])
      await flushPromises()

      await expect.poll(() => pagerText(wrapper)).toContain('101–200 of 251')
      expect(cardIds(wrapper)[0]).toBe('workflow-100')
      wrapper.unmount()
    })

    it('still shows the cards after the window changes size while Apps is showing', async () => {
      const wrapper = await mountLongCatalog()

      await wrapper.setProps({ tab: 'apps' })
      page.style.width = `${MEDIUM_PAGE_WIDTH}px`
      await expect.poll(() => cardIds(wrapper).length).toBe(0)
      await wrapper.setProps({ tab: 'workflows' })

      await expect.poll(() => cardIds(wrapper)[0]).toBe('workflow-0')
      wrapper.unmount()
    })
  })

  it.each(['workflows', 'apps'] as const)('shows a scrollbar beside the %s list', async (tab) => {
    listCatalogWorkflows.mockResolvedValue(
      Array.from({ length: 40 }, (_, index) =>
        catalogWorkflow({ id: `workflow-${index}`, title: `Workflow ${index}` })
      )
    )
    const wrapper = await mountApps(manyApps(30), { tab })
    const view = wrapper.get<HTMLElement>(`[data-testid="${tab}-view"]`).element

    expect(view.scrollHeight).toBeGreaterThan(view.clientHeight)
    expect(view.offsetWidth - view.clientWidth, 'scrollbar width').toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('shows the loading skeletons only once a first load takes more than a moment', async () => {
    listCatalogWorkflows.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountWorkflows()

    expect(wrapper.find('[data-testid="workflows-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="workflows-empty"]').exists()).toBe(false)
    await expect.poll(() => wrapper.find('[data-testid="workflows-loading"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('drops a list that arrives after the language changed, and loads the list again in the new language', async () => {
    const i18n = config.global.plugins.find(
      (plugin): plugin is I18n<object, object, object, string, false> =>
        typeof plugin === 'object' && plugin !== null && 'global' in plugin
    )!
    i18n.global.setLocaleMessage('zh', zh)
    onTestFinished(() => {
      i18n.global.locale.value = 'en'
    })
    const english = deferred<CatalogWorkflow[]>()
    listCatalogWorkflows
      .mockReturnValueOnce(english.promise)
      .mockResolvedValueOnce([VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    i18n.global.locale.value = 'zh'
    await flushPromises()
    english.resolve([UPSCALE_WORKFLOW])
    await flushPromises()

    await expect.poll(() => cardIds(wrapper)).toEqual(['ltx-video'])
    expect(listCatalogWorkflows).toHaveBeenCalledTimes(2)
    expect(lastShownCatalogWorkflows('zh')).toEqual([VIDEO_WORKFLOW])
    expect(lastShownCatalogWorkflows('en')).toBeNull()
    wrapper.unmount()
  })

  it('shows the saved list while the catalog loads, then the newer one', async () => {
    const fresh = deferred<CatalogWorkflow[]>()
    savedCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    listCatalogWorkflows.mockReturnValue(fresh.promise)
    const wrapper = await mountWorkflows()

    expect(wrapper.find('[data-testid="workflows-loading"]').exists()).toBe(false)
    await expect.poll(() => cardIds(wrapper)).toEqual(['upscale-workflow'])

    fresh.resolve([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    await flushPromises()

    await expect.poll(() => cardIds(wrapper).sort()).toEqual(['ltx-video', 'upscale-workflow'])
    wrapper.unmount()
  })

  it('shows the cards of the pages loaded so far on a first load, then the whole list', async () => {
    const fresh = deferred<CatalogWorkflow[]>()
    listCatalogWorkflows.mockReturnValue(fresh.promise)
    const wrapper = await mountWorkflows()

    catalogPagesArrived([UPSCALE_WORKFLOW])
    await flushPromises()
    await expect.poll(() => cardIds(wrapper)).toEqual(['upscale-workflow'])
    expect(lastShownCatalogWorkflows('en')).toBeNull()

    fresh.resolve([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    await flushPromises()
    catalogPagesArrived([UPSCALE_WORKFLOW])
    await flushPromises()

    await expect.poll(() => cardIds(wrapper).sort()).toEqual(['ltx-video', 'upscale-workflow'])
    wrapper.unmount()
  })

  it('keeps the cards of the pages loaded so far and offers a retry when a later page fails', async () => {
    let failLoad!: (error: Error) => void
    listCatalogWorkflows.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failLoad = reject
      })
    )
    const wrapper = await mountWorkflows()
    catalogPagesArrived([UPSCALE_WORKFLOW])
    await flushPromises()
    await expect.poll(() => cardIds(wrapper)).toEqual(['upscale-workflow'])

    failLoad(new Error('HTTP 503'))
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow'])
    expect(wrapper.get('[data-testid="workflows-partly-failed"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="workflows-partly-failed"]').text()).toContain(
      "Some templates didn't load"
    )
    expect(wrapper.get('[data-testid="workflows-retry"]').isVisible()).toBe(true)

    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    await wrapper.get('[data-testid="workflows-retry"]').trigger('click')
    await flushPromises()

    await expect.poll(() => cardIds(wrapper).sort()).toEqual(['ltx-video', 'upscale-workflow'])
    expect(wrapper.find('[data-testid="workflows-partly-failed"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the saved list on screen when pages arrive', async () => {
    const fresh = deferred<CatalogWorkflow[]>()
    savedCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    listCatalogWorkflows.mockReturnValue(fresh.promise)
    const wrapper = await mountWorkflows()
    await expect.poll(() => cardIds(wrapper).length).toBe(2)

    catalogPagesArrived([PARTNER_WORKFLOW])
    await flushPromises()

    expect(cardIds(wrapper).sort()).toEqual(['ltx-video', 'upscale-workflow'])
    wrapper.unmount()
  })

  it('skips the loading skeletons when you come back to Workflows', async () => {
    const first = await mountWorkflows()
    await expect.poll(() => cardIds(first)).toEqual(['upscale-workflow'])
    first.unmount()
    listCatalogWorkflows.mockReturnValue(new Promise(() => {}))

    const again = mount(AppsView, { attachTo: page, props: { tab: 'workflows' } })

    expect(again.find('[data-testid="workflows-loading"]').exists()).toBe(false)
    await expect.poll(() => cardIds(again)).toEqual(['upscale-workflow'])
    expect(savedCatalogWorkflows).toHaveBeenCalledOnce()
    again.unmount()
  })

  it('keeps showing the saved list when the catalog cannot be reached', async () => {
    savedCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    listCatalogWorkflows.mockRejectedValue(new Error('offline'))
    const wrapper = await mountWorkflows()

    await expect.poll(() => cardIds(wrapper)).toEqual(['upscale-workflow'])
    expect(wrapper.find('[data-testid="workflows-failed"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('swaps the failed message for the saved list when it arrives after the failure', async () => {
    const saved = deferred<CatalogWorkflow[] | null>()
    savedCatalogWorkflows.mockReturnValue(saved.promise)
    listCatalogWorkflows.mockRejectedValue(new Error('offline'))
    const wrapper = await mountWorkflows()
    expect(wrapper.find('[data-testid="workflows-failed"]').exists()).toBe(true)

    saved.resolve([UPSCALE_WORKFLOW])
    await flushPromises()

    await expect.poll(() => cardIds(wrapper)).toEqual(['upscale-workflow'])
    expect(wrapper.find('[data-testid="workflows-failed"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers a retry on Workflows when the catalog fails', async () => {
    listCatalogWorkflows.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountWorkflows()
    expect(wrapper.get('[data-testid="workflows-failed"]').isVisible()).toBe(true)

    await wrapper.get('[data-testid="workflows-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="workflow-card-upscale-workflow"]').isVisible()).toBe(true)
  })
})
