import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import HomeView from './HomeView.vue'
import { __resetHomeTourForTest } from './home/useHomeTour'
import type { AppCard, AppCover, CatalogWorkflow } from '../types/ipc'

const catalogWorkflows = vi.hoisted(() => ({ enabled: true }))
vi.mock('@comfyorg/desktop-host-contract/src/shared/catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => catalogWorkflows.enabled
}))

const listApps = vi.fn<() => Promise<AppCard[]>>()
const listHomeWorkflows = vi.fn<() => Promise<CatalogWorkflow[]>>()

function app(id: string, title: string, covers: AppCover[] = []): AppCard {
  return { id, title, description: '', covers }
}

function picture(fill: string): string {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="5"><rect width="8" height="5" fill="${fill}"/></svg>`
  )}`
}

const GENJUTSU: AppCard = {
  id: 'genjutsu',
  title: 'Genjutsu',
  description: 'Put someone else in a short clip.',
  covers: [{ url: picture('purple'), stillUrl: null }],
  badges: [
    {
      id: 'uses-credits',
      style: 'crown',
      text: { en: 'Uses credits' },
      description: { en: 'Runs a paid partner model' }
    }
  ]
}
const PRODUCT_ADS = app('product-ads', 'Product Ads')
const HDR = app('sdr-to-hdr', 'SDR to HDR')
const CUTOUT = app('remove-background', 'Remove Background')
const EXTEND = app('extend-picture', 'Extend the Picture')
const PUBLISHED_APPS = [GENJUTSU, PRODUCT_ADS, HDR, CUTOUT, EXTEND]

const UPSCALE_WORKFLOW: CatalogWorkflow = {
  id: 'upscale',
  title: 'Upscale and restore detail',
  description: '',
  thumbnailUrl: null,
  canOpenLocal: false,
  canOpenCloud: true,
  minComfyUIVersion: null,
  hubUrl: 'https://comfy.org/hub/workflows/upscale',
  longDescription: null,
  author: null,
  generationType: null,
  useCases: [],
  models: [],
  uses: null,
  license: null,
  publishedAt: null,
  media: [],
  tutorialUrl: null
}

beforeEach(() => {
  vi.clearAllMocks()
  catalogWorkflows.enabled = true
  listApps.mockResolvedValue(PUBLISHED_APPS)
  listHomeWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
  ;(window as unknown as { api: unknown }).api = {
    listApps,
    listHomeWorkflows,
    getInstallations: vi.fn().mockResolvedValue([]),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    getSetting: vi.fn().mockResolvedValue(undefined),
    setSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    comfybuilder: {
      getAuthStatus: vi.fn().mockResolvedValue({ signedIn: false }),
      onAuthChanged: vi.fn(() => () => {})
    }
  }
  setActivePinia(createPinia())
})

const mounted: VueWrapper[] = []

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount()
  __resetHomeTourForTest()
})

async function openHome() {
  const wrapper = mount(HomeView, { attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

function rowTitles(wrapper: VueWrapper, kind: 'workflows' | 'apps'): string[] {
  return wrapper
    .findAll(`[data-testid="home-${kind}"] [data-testid="home-row-title"]`)
    .map((title) => title.text())
}

function appCard(wrapper: VueWrapper, index: number) {
  return wrapper.findAll('[data-testid="home-apps"] [data-testid="home-row-card"]')[index]!
}

function sectionOrder(wrapper: VueWrapper): string[] {
  return wrapper
    .findAll(
      '[data-testid="home-workflows"], [data-testid="home-apps"], [data-testid="home-builds"]'
    )
    .map((section) => section.attributes('data-testid')!)
}

describe('Home rows', () => {
  it('shows a Workflows row and then an Apps row, with no switch between them', async () => {
    const wrapper = await openHome()

    expect(sectionOrder(wrapper).slice(0, 2)).toEqual(['home-workflows', 'home-apps'])
    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-workflows-tab"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-apps-tab"]').exists()).toBe(false)
    expect(rowTitles(wrapper, 'workflows')).toEqual(['Upscale and restore detail'])
    expect(rowTitles(wrapper, 'apps')).toEqual([
      'Genjutsu',
      'Product Ads',
      'SDR to HDR',
      'Remove Background',
      'Extend the Picture'
    ])
  })

  it('heads each row with its name, which also names the section for screen readers', async () => {
    const wrapper = await openHome()

    for (const [kind, name] of [
      ['workflows', 'Templates'],
      ['apps', 'Apps']
    ] as const) {
      const section = wrapper.get(`[data-testid="home-${kind}"]`)
      const heading = section.get('h2')
      expect(heading.text()).toBe(name)
      expect(section.attributes('aria-labelledby')).toBe(heading.attributes('id'))
    }
  })

  it('loads both lists once when Home opens', async () => {
    await openHome()

    expect(listHomeWorkflows).toHaveBeenCalledOnce()
    expect(listApps).toHaveBeenCalledOnce()
  })

  it('puts a See all link on each row that opens the full list it belongs to', async () => {
    const wrapper = await openHome()
    const workflowsLink = wrapper.get(
      '[data-testid="home-workflows"] [data-testid="home-see-all-workflows"]'
    )
    const appsLink = wrapper.get('[data-testid="home-apps"] [data-testid="home-see-all-apps"]')

    expect([workflowsLink.text(), appsLink.text()]).toEqual(['See all', 'See all'])
    expect(workflowsLink.attributes('aria-label')).toBe('See all templates')
    expect(appsLink.attributes('aria-label')).toBe('See all apps')

    await workflowsLink.trigger('click')
    expect(wrapper.emitted('show-workflows')).toEqual([[]])
    expect(wrapper.emitted('show-apps')).toBeUndefined()

    await appsLink.trigger('click')
    expect(wrapper.emitted('show-apps')).toEqual([[]])
  })

  it("opens a workflow from its card, with the card's place in the row", async () => {
    const second = { ...UPSCALE_WORKFLOW, id: 'second-workflow', title: 'Second workflow' }
    listHomeWorkflows.mockResolvedValue([UPSCALE_WORKFLOW, second])
    const wrapper = await openHome()

    await wrapper
      .findAll('[data-testid="home-workflows"] [data-testid="home-row-card"]')[1]
      .trigger('click')

    expect(wrapper.emitted('open-workflow')).toEqual([[second, 1]])
    expect(wrapper.emitted('open-app')).toBeUndefined()
  })

  it('shows the download size of a workflow that has one, and none on one without', async () => {
    listHomeWorkflows.mockResolvedValue([
      { ...UPSCALE_WORKFLOW, downloadBytes: 22_200_000_000 },
      { ...UPSCALE_WORKFLOW, id: 'cloud-only', title: 'Cloud only' }
    ])
    const wrapper = await openHome()

    const sizes = wrapper
      .findAll('[data-testid="home-workflows"] [data-testid="home-row-card"]')
      .map((card) => card.find('[data-testid="home-row-size"]'))
    expect(sizes.map((size) => (size.exists() ? size.text() : null))).toEqual(['22.2 GB', null])
  })

  it('marks the Apps row for the Home tour once apps are showing', async () => {
    const wrapper = await openHome()
    const anchor = wrapper.findAll('[data-home-tour="apps-row"]')

    expect(anchor).toHaveLength(1)
    expect(anchor[0]!.attributes('data-testid')).toBe('home-row')
    expect(anchor[0]!.attributes('data-row-kind')).toBe('apps')
  })

  it('leaves the Home tour nothing to point at while the apps load or failed to load', async () => {
    listApps.mockReturnValue(new Promise(() => {}))
    const loading = await openHome()
    expect(loading.findAll('[data-home-tour="apps-row"]')).toHaveLength(0)

    listApps.mockRejectedValue(new Error('offline'))
    const failed = await openHome()
    expect(failed.find('[data-testid="home-apps-failed"]').exists()).toBe(true)
    expect(failed.findAll('[data-home-tour="apps-row"]')).toHaveLength(0)
  })
})

describe('Home Apps row', () => {
  it("shows the apps the Apps page lists, in the website's order, with their covers", async () => {
    const wrapper = await openHome()

    expect(rowTitles(wrapper, 'apps')[0]).toBe('Genjutsu')
    expect(appCard(wrapper, 0).get('img').attributes('src')).toBe(GENJUTSU.covers[0]!.url)
    expect(listApps).toHaveBeenCalledOnce()
  })

  it('follows the website when the list of apps changes', async () => {
    listApps.mockResolvedValue([CUTOUT, HDR])
    const wrapper = await openHome()

    expect(rowTitles(wrapper, 'apps')).toEqual(['Remove Background', 'SDR to HDR'])
  })

  it('opens any app in the row with one click, inside Desktop', async () => {
    const wrapper = await openHome()

    await appCard(wrapper, 1).trigger('click')

    expect(wrapper.emitted('open-app')).toEqual([[PRODUCT_ADS]])
    expect(wrapper.emitted('open-workflow')).toBeUndefined()
  })

  it("draws an app's badges and none on an app without badges", async () => {
    const wrapper = await openHome()

    expect(appCard(wrapper, 0).find('[data-testid="app-badge-uses-credits"]').exists()).toBe(true)
    expect(appCard(wrapper, 2).find('[data-testid="app-badges"]').exists()).toBe(false)
  })

  it('names the row and its cards as apps for screen readers', async () => {
    const wrapper = await openHome()

    expect(
      wrapper.get('[data-testid="home-apps"] [data-testid="home-row"]').attributes('aria-label')
    ).toBe('Apps')
    expect(appCard(wrapper, 0).attributes('aria-label')).toBe('Open Genjutsu')
  })

  it('shows placeholders until the apps have loaded, while the Workflows row already shows its cards', async () => {
    let publish: (apps: AppCard[]) => void = () => {}
    listApps.mockReturnValue(new Promise((resolve) => (publish = resolve)))
    const wrapper = await openHome()

    expect(rowTitles(wrapper, 'workflows')).toEqual(['Upscale and restore detail'])
    expect(wrapper.get('[data-testid="home-apps-loading"]').attributes('aria-busy')).toBe('true')
    expect(rowTitles(wrapper, 'apps')).toEqual([])

    publish([CUTOUT])
    await flushPromises()

    expect(wrapper.find('[data-testid="home-apps-loading"]').exists()).toBe(false)
    expect(rowTitles(wrapper, 'apps')).toEqual(['Remove Background'])
  })

  it('says the apps did not load, and shows them after Try again, leaving the Workflows row alone', async () => {
    listApps.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await openHome()

    const failed = wrapper.get('[data-testid="home-apps"] [data-testid="home-apps-failed"]')
    expect(failed.text()).toContain("Apps couldn't be loaded")
    expect(rowTitles(wrapper, 'apps')).toEqual([])
    expect(rowTitles(wrapper, 'workflows')).toEqual(['Upscale and restore detail'])
    expect(wrapper.find('[data-testid="home-see-all-apps"]').exists()).toBe(true)

    await failed.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-apps-failed"]').exists()).toBe(false)
    expect(rowTitles(wrapper, 'apps')[0]).toBe('Genjutsu')
  })

  it('says there are no apps yet when the website lists none', async () => {
    listApps.mockResolvedValue([])
    const wrapper = await openHome()

    expect(
      wrapper.get('[data-testid="home-apps"] [data-testid="home-apps-empty"]').text()
    ).toContain('No apps yet')
    expect(rowTitles(wrapper, 'apps')).toEqual([])
    expect(wrapper.find('[data-testid="home-apps-failed"]').exists()).toBe(false)
  })
})

describe('Home Workflows row', () => {
  it('shows placeholders while the catalog is loading, while the Apps row already shows its cards', async () => {
    listHomeWorkflows.mockReturnValue(new Promise(() => {}))
    const wrapper = await openHome()

    expect(
      wrapper
        .get('[data-testid="home-workflows"] [data-testid="home-workflows-loading"]')
        .attributes('aria-busy')
    ).toBe('true')
    expect(rowTitles(wrapper, 'workflows')).toEqual([])
    expect(rowTitles(wrapper, 'apps')[0]).toBe('Genjutsu')
  })

  it('says the workflows could not be loaded and loads them when asked to try again', async () => {
    listHomeWorkflows.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await openHome()

    const unavailable = wrapper.get('[data-testid="home-workflows-unavailable"]')
    expect(unavailable.text()).toContain("Templates couldn't be loaded")
    expect(wrapper.find('[data-testid="home-workflows-empty"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-see-all-workflows"]').exists()).toBe(true)
    expect(rowTitles(wrapper, 'apps')[0]).toBe('Genjutsu')

    listHomeWorkflows.mockResolvedValue([UPSCALE_WORKFLOW])
    await unavailable.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-workflows-unavailable"]').exists()).toBe(false)
    expect(rowTitles(wrapper, 'workflows')).toEqual(['Upscale and restore detail'])
  })

  it('says there are no workflows yet when the catalog lists none, without blaming the connection', async () => {
    listHomeWorkflows.mockResolvedValue([])
    const wrapper = await openHome()

    expect(wrapper.get('[data-testid="home-workflows-empty"]').text()).toContain('No templates yet')
    expect(wrapper.find('[data-testid="home-workflows-unavailable"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Check your connection')
    expect(rowTitles(wrapper, 'workflows')).toEqual([])
  })
})

describe('Home with catalog workflows turned off', () => {
  beforeEach(() => {
    catalogWorkflows.enabled = false
  })

  it('shows only the Apps row and never asks for workflows', async () => {
    const wrapper = await openHome()

    expect(wrapper.find('[data-testid="home-workflows"]').exists()).toBe(false)
    expect(rowTitles(wrapper, 'apps')[0]).toBe('Genjutsu')
    expect(listApps).toHaveBeenCalledOnce()
    expect(listHomeWorkflows).not.toHaveBeenCalled()
  })

  it('has the See all link for Apps, and none for templates', async () => {
    const wrapper = await openHome()
    const seeAll = wrapper.findAll('[data-testid^="home-see-all-"]')

    expect(seeAll.map((link) => link.attributes('data-testid'))).toEqual([
      'home-see-all-apps',
      'home-see-all-builds'
    ])
    await seeAll[0]!.trigger('click')
    expect(wrapper.emitted('show-apps')).toEqual([[]])
    expect(wrapper.emitted('show-workflows')).toBeUndefined()
  })
})
