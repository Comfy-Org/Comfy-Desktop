import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page as browserPage, userEvent } from 'vitest/browser'
import { config, flushPromises, mount } from '@vue/test-utils'
import type { I18n } from 'vue-i18n'
import zh from '@locales/zh.json'
import { h } from 'vue'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import { useDialogs } from '../composables/useDialogs'

import '../assets/main.css'
import AppsView from './AppsView.vue'
import {
  _forgetShownCatalogWorkflowsForTest,
  lastShownCatalogWorkflows
} from './shownCatalogWorkflows'
import AppPageHost from './AppPageHost.vue'
import DesktopDialogSurface from '../components/ui/DesktopDialogSurface.vue'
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

  it('fills the free space beside the last row of cards, or takes a full row under a full one', async () => {
    const pool = [CUTOUT, HDR, GENJUTSU]
    for (const width of [WIDE_PAGE_WIDTH, MEDIUM_PAGE_WIDTH, NARROW_PAGE_WIDTH]) {
      page.style.width = `${width}px`
      for (let count = 1; count <= 8; count++) {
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
          expect(band.width, label).toBeLessThanOrEqual(smallest + 0.5)
          expect(band.height, label).toBeCloseTo(band.width, 0)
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

  function chip(wrapper: Awaited<ReturnType<typeof mountApps>>, testId: string) {
    return wrapper.get(`[data-testid="workflow-filter-${testId}"]`)
  }

  function shelf(wrapper: Awaited<ReturnType<typeof mountApps>>, testId: string) {
    return wrapper.get(`[data-testid="workflow-browse-${testId}"]`)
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

  function rowTexts(wrapper: Awaited<ReturnType<typeof mountApps>>, testId: string): string[] {
    return wrapper
      .get(`[data-testid="${testId}"]`)
      .findAll('button')
      .map((button) => spacedText(button.element))
  }

  it('puts a column beside the cards: Browse, then Runs on and Model, each with counts', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    const column = wrapper.get('[data-testid="workflow-browse-column"]')
    expect(column.isVisible()).toBe(true)
    expect(rowTexts(wrapper, 'workflow-browse-section-all')).toEqual(['All workflows 3'])
    expect(rowTexts(wrapper, 'workflow-browse-section-useCase')).toEqual(['Product & Ads 1'])
    expect(rowTexts(wrapper, 'workflow-browse-section-media')).toEqual(['Image tools 1', 'Video 1'])
    expect(rowTexts(wrapper, 'workflow-filter-runsOn')).toEqual([
      'This computer (free) 1',
      'Uses credits 1'
    ])
    expect(rowTexts(wrapper, 'workflow-filter-model')).toEqual(['Kling 1', 'LTX 1', 'SeedVR 1'])
    expect(shelf(wrapper, 'all').attributes('aria-current')).toBe('page')
    const columnBox = column.element.getBoundingClientRect()
    const firstCard = wrapper.get('[data-testid="workflows-grid"] > li').element
    expect(columnBox.right).toBeLessThanOrEqual(firstCard.getBoundingClientRect().left)
    expect(wrapper.find('[data-testid="explore-clear-filters"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="workflow-filter-makes"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows one Browse pick at a time, heads the cards with its name and count, and keeps it for next time', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    const heading = () => wrapper.get('[data-testid="workflows-heading"]').text()
    expect(heading()).toContain('All workflows')
    expect(wrapper.get('[data-testid="workflows-shown-count"]').text()).toBe('3')

    await shelf(wrapper, 'collection-product-ads').trigger('click')
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['kling-video'])
    expect(heading()).toContain('Product & Ads')
    expect(wrapper.get('[data-testid="workflows-shown-count"]').text()).toBe('1')
    expect(shelf(wrapper, 'collection-product-ads').attributes('aria-current')).toBe('page')
    expect(shelf(wrapper, 'all').attributes('aria-current')).toBeUndefined()
    expect(rowTexts(wrapper, 'workflow-filter-model')).toEqual(['Kling 1'])

    await shelf(wrapper, 'video').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['ltx-video'])
    wrapper.unmount()

    const again = await mountWorkflows()
    expect(cardIds(again)).toEqual(['ltx-video'])
    expect(shelf(again, 'video').attributes('aria-current')).toBe('page')
    again.unmount()
  })

  it('goes back to All when the kept Browse pick is no longer in the list', async () => {
    window.localStorage.setItem('comfy.desktop.explore.workflowBrowse', 'collection:Gone')
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'ltx-video'])
    expect(shelf(wrapper, 'all').attributes('aria-current')).toBe('page')
    wrapper.unmount()
  })

  it('narrows the cards with any pick in a filter and every filter picked, and clears them again', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])

    await chip(wrapper, 'runsOn-credits').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['kling-video'])
    expect(chip(wrapper, 'runsOn-credits').attributes('aria-pressed')).toBe('true')
    expect(rowTexts(wrapper, 'workflow-browse-section-media')).toEqual(['Image tools 0', 'Video 0'])

    await chip(wrapper, 'runsOn-local').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video'])

    await chip(wrapper, 'model-kling').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['kling-video'])

    await wrapper.get('[data-testid="explore-clear-filters"]').trigger('click')
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['upscale-workflow', 'kling-video', 'ltx-video'])
    expect(chip(wrapper, 'runsOn-credits').attributes('aria-pressed')).toBe('false')
    wrapper.unmount()
  })

  it('folds the column behind a Filters button in a narrow window', async () => {
    window.localStorage.clear()
    page.style.width = `${NARROW_PAGE_WIDTH}px`
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()
    const column = wrapper.get('[data-testid="workflow-browse-column"]')
    const toggle = wrapper.get('[data-testid="workflow-browse-toggle"]')

    expect(column.isVisible()).toBe(false)
    expect(toggle.isVisible()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    await flushPromises()

    expect(column.isVisible()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const firstCard = wrapper.get('[data-testid="workflows-grid"] > li').element
    expect(column.element.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      firstCard.getBoundingClientRect().top
    )

    await chip(wrapper, 'runsOn-credits').trigger('click')
    await flushPromises()
    expect(toggle.text()).toContain('1')
    wrapper.unmount()
  })

  it('shows the Filters button only in a narrow window', async () => {
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    const wrapper = await mountWorkflows()

    expect(wrapper.get('[data-testid="workflow-browse-toggle"]').isVisible()).toBe(false)
    wrapper.unmount()
  })

  it('lists only the workflows that open on this computer under This computer (free)', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW, PARTNER_WORKFLOW])
    const wrapper = await mountWorkflows()

    await chip(wrapper, 'runsOn-local').trigger('click')

    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['upscale-workflow'])
    wrapper.unmount()
  })

  it('offers a clear button when the filters match nothing', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    await chip(wrapper, 'runsOn-local').trigger('click')

    await flushPromises()
    await wrapper.get('input').setValue('ltx')
    await flushPromises()

    expect(cardIds(wrapper)).toEqual([])
    await wrapper.get('[data-testid="workflows-clear-filters"]').trigger('click')
    await flushPromises()
    expect(cardIds(wrapper)).toEqual(['ltx-video'])
    wrapper.unmount()
  })

  it('shows the eight biggest model families, and all of them with a search box behind Show all', async () => {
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
    const modelChips = () =>
      chip(wrapper, 'model').findAll('[data-testid^="workflow-filter-model-model"]')

    expect(modelChips()).toHaveLength(8)
    expect(chip(wrapper, 'model-more').text()).toBe('Show all 12')
    expect(wrapper.find('[data-testid="workflow-filter-model-search"]').exists()).toBe(false)

    await chip(wrapper, 'model-more').trigger('click')
    await flushPromises()

    expect(modelChips()).toHaveLength(12)
    expect(chip(wrapper, 'model-more').text()).toBe('Show fewer')
    await chip(wrapper, 'model-search').get('input').setValue('modelk')
    await flushPromises()
    expect(modelChips().map((model) => spacedText(model.element))).toEqual(['ModelK 1'])

    await chip(wrapper, 'model-search').get('input').setValue('nothing like it')
    await flushPromises()
    expect(chip(wrapper, 'model-none').text()).toBe('No models match')

    await chip(wrapper, 'model-more').trigger('click')
    await flushPromises()
    expect(modelChips()).toHaveLength(8)
    wrapper.unmount()
  })

  it('shows the models of a Browse pick with few families after a model search in a longer list', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([
      ...Array.from({ length: 12 }, (_, index) =>
        catalogWorkflow({
          id: `workflow-${index}`,
          title: `Workflow ${index}`,
          models: [`Model${String.fromCharCode(65 + index)}`]
        })
      ),
      PARTNER_WORKFLOW
    ])
    const wrapper = await mountWorkflows()
    await chip(wrapper, 'model-more').trigger('click')
    await flushPromises()
    await chip(wrapper, 'model-search').get('input').setValue('modelk')
    await flushPromises()
    expect(rowTexts(wrapper, 'workflow-filter-model')).toEqual(['ModelK 1', 'Show fewer'])

    await shelf(wrapper, 'collection-product-ads').trigger('click')
    await flushPromises()

    expect(rowTexts(wrapper, 'workflow-filter-model')).toEqual(['Kling 1'])
    expect(wrapper.find('[data-testid="workflow-filter-model-none"]').exists()).toBe(false)

    await shelf(wrapper, 'all').trigger('click')
    await flushPromises()

    expect(chip(wrapper, 'model-more').text()).toBe('Show all 13')
    expect(wrapper.find('[data-testid="workflow-filter-model-search"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps a picked model in the short list even when it is not among the biggest', async () => {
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
    await chip(wrapper, 'model-more').trigger('click')
    await flushPromises()
    await chip(wrapper, 'model-modell').trigger('click')
    await chip(wrapper, 'model-more').trigger('click')
    await flushPromises()

    expect(chip(wrapper, 'model-modell').attributes('aria-pressed')).toBe('true')
    expect(cardIds(wrapper)).toEqual(['workflow-11'])
    wrapper.unmount()
  })

  it('puts pills under a card’s title: what it makes, where it runs, its download and its model', async () => {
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
      ['local', 'Free · runs here'],
      ['size', '8.2 GB'],
      ['model', 'SeedVR2']
    ])
    expect(pills('ltx-video')).toEqual([
      ['makes', 'Video'],
      ['model', 'LTX-2.3']
    ])
    expect(pills('kling-video')).toEqual([
      ['makes', 'Video'],
      ['credits', 'Uses credits'],
      ['model', 'Kling']
    ])
    const kling = wrapper.get('[data-testid="workflow-card-kling-video"]')
    expect(kling.find('[data-pill="credits"] svg').exists()).toBe(true)
    expect(kling.find('[data-testid="app-badges"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the pills readable over a white picture, on a dark backing with a blur', async () => {
    listCatalogWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, thumbnailUrl: picture('white') }
    ])
    const wrapper = await mountWorkflows()

    const pill = wrapper.get('[data-testid="workflow-card-upscale-workflow"] [data-pill="local"]')
    const style = getComputedStyle(pill.element)
    const alpha = Number(/rgba?\(0, 0, 0(?:, ([\d.]+))?\)/.exec(style.backgroundColor)?.[1] ?? 1)
    expect(contrastOfWhiteOverDimmedWhite(alpha), 'white text over the pill').toBeGreaterThan(4.5)
    expect(style.backdropFilter).toContain('blur')
    expect(style.color).toBe('rgb(255, 255, 255)')
    wrapper.unmount()
  })

  it('swaps the pills for the description while the mouse is over a card', async () => {
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    const wrapper = await mountWorkflows()
    const card = wrapper.get('[data-testid="workflow-card-upscale-workflow"]')
    const pillsOpacity = () =>
      getComputedStyle(card.get('[data-testid="workflow-tile-pills"]').element).opacity
    const descriptionOpacity = () =>
      getComputedStyle(card.get('[data-testid="workflow-tile-description"]').element).opacity
    expect(pillsOpacity()).toBe('1')
    expect(descriptionOpacity()).toBe('0')

    await userEvent.hover(card.element)

    await expect.poll(pillsOpacity).toBe('0')
    await expect.poll(descriptionOpacity).toBe('1')
    expect(card.get('[data-testid="workflow-tile-description"]').text()).toBe(
      UPSCALE_WORKFLOW.description
    )
    wrapper.unmount()
  })

  it('leaves ⌘/ and ⌘⌫ to the workflow page while it is open, even from its menus', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()
    await wrapper.get('[data-testid="workflow-filter-runsOn-local"]').trigger('click')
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
      .get('[data-testid="workflows-heading"]')
      .element.getBoundingClientRect().bottom
    const firstCardTop = wrapper
      .get('[data-testid="workflow-card-workflow-0"]')
      .element.getBoundingClientRect().top
    expect(toolbarBottom).toBeLessThanOrEqual(firstCardTop)
    wrapper.unmount()
  })

  it('sorts newest first and keeps the chosen card size for next time', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()
    const cardWidth = () =>
      wrapper.get('[data-testid="workflows-grid"] > li').element.getBoundingClientRect().width
    const mediumWidth = cardWidth()

    await userEvent.click(wrapper.get('[data-testid="explore-layout"]').element)
    await userEvent.click(onMenu('explore-size-large'))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(wrapper.get('[data-testid="explore-sort"]').element)
    onMenu('explore-sort-newest').click()
    await flushPromises()

    expect(cardIds(wrapper)).toEqual(['ltx-video', 'upscale-workflow'])
    await expect.poll(cardWidth).toBeGreaterThan(mediumWidth)
    wrapper.unmount()

    const again = await mountWorkflows()
    expect(cardIds(again)).toEqual(['ltx-video', 'upscale-workflow'])
    again.unmount()
  })

  it('shows the sort above the cards without opening a menu, and Popular puts the most used first', async () => {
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

    const sortButton = wrapper.get('[data-testid="explore-sort"]')
    expect(sortButton.isVisible()).toBe(true)
    expect(sortButton.attributes('aria-label')).toBe('Sort by: Recommended')
    expect(sortButton.get('[data-testid="explore-sort-value"]').text()).toBe('Recommended')
    const heading = wrapper.get('[data-testid="workflows-heading"]').element.getBoundingClientRect()
    const firstCard = wrapper.get('[data-testid="workflows-grid"] > li').element
    expect(heading.bottom).toBeLessThanOrEqual(firstCard.getBoundingClientRect().top)
    expect(cardIds(wrapper)).toEqual(['staff-pick', 'most-used'])

    await userEvent.click(sortButton.element)
    expect(
      [...document.body.querySelectorAll('[data-testid^="explore-sort-"]')]
        .map((item) => item.getAttribute('data-testid'))
        .filter((id) => id !== 'explore-sort-value')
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
    expect(sortButton.get('[data-testid="explore-sort-value"]').text()).toBe('Popular')
    expect(sortButton.attributes('aria-label')).toBe('Sort by: Popular')
    wrapper.unmount()
  })

  it('keeps only card size in the layout menu, with no second sort there', async () => {
    window.localStorage.clear()
    listCatalogWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, VIDEO_WORKFLOW])
    const wrapper = await mountWorkflows()

    await userEvent.click(wrapper.get('[data-testid="explore-layout"]').element)

    expect(onMenu('explore-size').textContent).toContain('Size')
    expect(document.body.querySelectorAll('[data-testid="explore-sort"]')).toHaveLength(1)
    expect(document.body.querySelector('[data-testid="explore-sort-popular"]')).toBeNull()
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
    expect(workflow.text()).toContain(UPSCALE_WORKFLOW.description)
    await workflow.trigger('click')
    expect(wrapper.emitted('open-workflow')).toEqual([[UPSCALE_WORKFLOW]])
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

    expect(wrapper.get('h1').text()).toBe('Workflows')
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

    function afterTwoFrames(): Promise<unknown> {
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }

    function cardsFillTheView(wrapper: Awaited<ReturnType<typeof mountApps>>): boolean {
      const view = scroller(wrapper).getBoundingClientRect()
      const grid = wrapper.get('[data-testid="workflows-grid"]').element.getBoundingClientRect()
      const top = Math.max(view.top, grid.top)
      const bottom = Math.min(view.bottom, grid.bottom)
      const cards = wrapper
        .findAll('[data-testid="workflows-grid"] > li')
        .map((card) => card.element.getBoundingClientRect())
      return (
        cards.some((card) => card.top <= top + 1) && cards.some((card) => card.bottom >= bottom - 1)
      )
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

    it('draws the cards in view after the model list in the column opens', async () => {
      window.localStorage.clear()
      const letter = (code: number) => String.fromCharCode(65 + code)
      listCatalogWorkflows.mockResolvedValue(
        longCatalog().map((workflow, index) => ({
          ...workflow,
          models: [`Checkpoint${letter(Math.floor(index / 26))}${letter(index % 26)}`]
        }))
      )
      const wrapper = await mountWorkflows()
      await expect.poll(() => cardIds(wrapper).length).toBeGreaterThan(0)
      const view = scroller(wrapper)
      view.scrollTop = view.scrollHeight
      await expect.poll(() => cardIds(wrapper)).toContain('workflow-99')
      await afterTwoFrames()

      await chip(wrapper, 'model-more').trigger('click')
      await flushPromises()
      view.scrollTop = view.scrollHeight

      await expect
        .poll(() => cardsFillTheView(wrapper), 'cards cover the part of the list in view')
        .toBe(true)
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
      "Some workflows didn't load"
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
