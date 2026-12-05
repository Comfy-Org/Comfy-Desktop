import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushPromises, mount } from '@vue/test-utils'
import { userEvent } from 'vitest/browser'
import { createPinia, setActivePinia } from 'pinia'

import '../assets/main.css'
import AssetsView from './AssetsView.vue'
import Tooltip from '../components/ui/Tooltip.vue'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useInstallationStore } from '../stores/installationStore'
import { useSessionStore } from '../stores/sessionStore'
import type {
  AssetSummary,
  CloudAssetLookup,
  CloudAssetPage,
  Installation,
  LocalAssetListing,
  LocalAssetPageRequest,
  RunningInstance,
  Workspace
} from '../types/ipc'

const listAssets = vi.fn()
const findCloudAsset = vi.fn()
const listLocalAssets = vi.fn()
const downloadAsset = vi.fn()
const REVEAL_ICON = 'svg[class*="lucide-folder-search"]'
const revealAsset = vi.fn()
const openAsset = vi.fn()
const openOutputFolder = vi.fn()
const copyAsset = vi.fn()
const readAssetModel = vi.fn()
const hasAssetWorkflow = vi.fn()
const openAssetWorkflow = vi.fn()
const trashAsset = vi.fn()
const alert = vi.fn()
const confirm = vi.fn()
const signIn = vi.fn().mockResolvedValue({ signedIn: false })
const switchWorkspace = vi.fn()
const listWorkspaces = vi.fn()
const getAuthStatus = vi.fn()
const getSetting = vi.fn()
const MASONRY_GAP = 14
const FOUR_COLUMN_PAGE_WIDTH = 1100
const TALL_PAGE_HEIGHT = 3000
const FIRST_PAGE = { offset: 0, limit: 100, order: 'newest' }

let page: HTMLElement
const localPages: LocalAssetPageRequest[] = []

const panelLayout = document.createElement('style')
panelLayout.textContent = '[data-panel-page] > div { display: flex; height: 100%; }'
document.head.append(panelLayout)

function picture(id: string, height: number): AssetSummary {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="${height}"/>`
  return asset(id, `${id}.svg`, 'image', {
    previewUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
    width: 200,
    height
  })
}

vi.mock('../composables/useModal', () => ({
  useModal: () => ({ alert, confirm })
}))

function localListing(
  all: AssetSummary[],
  page: LocalAssetPageRequest = { offset: 0, limit: 500, order: 'newest' }
): LocalAssetListing {
  localPages.push(page)
  const term = page.search?.toLowerCase()
  const named = term ? all.filter((item) => item.name.toLowerCase().includes(term)) : all
  const count = (kind: AssetSummary['kind']) => named.filter((item) => item.kind === kind).length
  const matching = page.kind ? named.filter((item) => item.kind === page.kind) : named
  return {
    assets: matching.slice(page.offset, page.offset + page.limit),
    total: matching.length,
    counts: {
      all: named.length,
      image: count('image'),
      video: count('video'),
      audio: count('audio'),
      '3d': count('3d')
    }
  }
}

function asset(
  id: string,
  name: string,
  kind: AssetSummary['kind'],
  extra: Partial<AssetSummary> = {}
): AssetSummary {
  return {
    id,
    name,
    kind,
    sizeBytes: 1024,
    createdAt: null,
    mimeType: null,
    tags: ['output'],
    previewUrl: null,
    thumbnailUrl: null,
    width: null,
    height: null,
    ...extra
  }
}

function cloudBuild(id: string, name = id): Installation {
  return { id, name, sourceLabel: 'Comfy Cloud', sourceCategory: 'cloud' }
}

function localBuild(id: string, name = id, extra: Partial<Installation> = {}): Installation {
  return {
    id,
    name,
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    hasOutputFolder: true,
    savesToSharedOutput: false,
    ...extra
  }
}

function sharedBuild(id: string, name = id): Installation {
  return localBuild(id, name, { savesToSharedOutput: true })
}

function shownText(element: Element | null): string {
  return (element as HTMLElement | null)?.innerText.replace(/\s+/g, ' ').trim() ?? ''
}

function oldDesktopBuild(id: string, name = id): Installation {
  return localBuild(id, name, { sourceLabel: 'Desktop', hasOutputFolder: false })
}

function teamBuild(build: Installation): Installation {
  return { ...build, workspaceId: 'team-b' }
}

function signedInToPersonalWithTeamDashboard(): void {
  getAuthStatus.mockResolvedValue({ signedIn: true, workspaceId: 'me', workspaceType: 'personal' })
  getSetting.mockImplementation(async (key: string) =>
    key === 'dashboardWorkspaceId' ? 'team-b' : undefined
  )
}

async function mountAssets(
  local: AssetSummary[] | Promise<AssetSummary[]> = [],
  {
    builds = [localBuild('lab')],
    installationId
  }: { builds?: Installation[]; installationId?: string } = {}
) {
  const installationStore = useInstallationStore()
  installationStore.installations = builds
  installationStore.loading = false
  listLocalAssets.mockReturnValue(Promise.resolve(local))
  const wrapper = mount(AssetsView, { attachTo: page, props: { installationId } })
  await flushPromises()
  return wrapper
}

async function openBuildPicker(wrapper: Awaited<ReturnType<typeof mountAssets>>): Promise<void> {
  await wrapper.get('[data-testid="assets-build-picker"]').trigger('keydown', { key: 'Enter' })
  await flushPromises()
}

function buildRows(): string[] {
  return [
    ...document.querySelectorAll(
      '[data-testid^="assets-build-"]:not([data-testid="assets-build-picker"])'
    )
  ].map((row) =>
    [...row.querySelectorAll('.truncate')]
      .map((part) => part.textContent?.replace(/\s+/g, ' ').trim())
      .join(' ')
  )
}

async function pickBuild(id: string): Promise<void> {
  document.querySelector<HTMLElement>(`[data-testid="assets-build-${id}"]`)!.click()
  await flushPromises()
}

async function signInWith(cloud: AssetSummary[]): Promise<void> {
  useInstallationStore().installations = [cloudBuild('cloud')]
  listAssets.mockResolvedValue(cloud)
  useAuthStore().status = { signedIn: true }
  await flushPromises()
}

function menuLabels(): string[] {
  return [...document.querySelectorAll('[data-testid^="context-menu-item-"]')].map(
    (item) => item.textContent?.trim() ?? ''
  )
}

async function pickMenuItem(id: string): Promise<void> {
  document.querySelector<HTMLElement>(`[data-testid="context-menu-item-${id}"]`)!.click()
  await flushPromises()
}

async function rightClick(element: Element): Promise<MouseEvent> {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100
  })
  element.dispatchEvent(event)
  await flushPromises()
  return event
}

function assetNames(wrapper: Awaited<ReturnType<typeof mountAssets>>): string[] {
  return wrapper
    .get('[data-testid="assets-grid"]')
    .findAllComponents(Tooltip)
    .map((tip) => tip.props('text') as string)
}

function viewer(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="output-detail"]')
}

function viewerTitle(): string {
  return viewer()?.querySelector('h2')?.textContent?.trim() ?? ''
}

async function press(key: string): Promise<void> {
  const target = document.activeElement ?? document.body
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  await flushPromises()
}

beforeEach(() => {
  page = document.createElement('div')
  page.dataset.panelPage = ''
  page.style.cssText = `width: ${FOUR_COLUMN_PAGE_WIDTH}px; height: ${TALL_PAGE_HEIGHT}px`
  document.body.append(page)
  vi.clearAllMocks()
  localPages.length = 0
  window.localStorage.clear()
  listLocalAssets.mockResolvedValue([])
  openAsset.mockResolvedValue(true)
  revealAsset.mockResolvedValue(true)
  openOutputFolder.mockResolvedValue(true)
  listWorkspaces.mockResolvedValue([
    { id: 'me', name: 'Personal Workspace', type: 'personal' },
    { id: 'team-b', name: 'Team B', type: 'team' }
  ])
  switchWorkspace.mockImplementation(async (workspaceId: string) => ({
    signedIn: true,
    workspaceId
  }))
  getAuthStatus.mockResolvedValue({ signedIn: false })
  getSetting.mockResolvedValue(undefined)
  findCloudAsset.mockResolvedValue({ status: 'absent' })
  hasAssetWorkflow.mockResolvedValue(false)
  openAssetWorkflow.mockResolvedValue({ opened: true })
  ;(window as unknown as { api: unknown }).api = {
    listAssets: async (installationId: string, request: unknown) => {
      const listed: AssetSummary[] | CloudAssetPage | null = await listAssets(
        installationId,
        request
      )
      return Array.isArray(listed) ? { assets: listed, total: listed.length } : listed
    },
    findCloudAsset,
    listLocalAssets: async (installationId?: string, page?: LocalAssetPageRequest) =>
      localListing(await listLocalAssets(installationId), page),
    downloadAsset,
    revealAsset,
    openAsset,
    openOutputFolder,
    listOutputFolders: async () => ({
      home: '/Users/me',
      shared: '/Users/me/ComfyUI/output',
      ofBuild: { lab: '/Volumes/Work/Video Lab/output', mine: '/Users/me/My Local 1/output' }
    }),
    copyAsset,
    readAssetModel,
    hasAssetWorkflow,
    openAssetWorkflow,
    trashAsset,
    platform: 'darwin',
    getSetting,
    setSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    comfybuilder: {
      getAuthStatus,
      signIn,
      switchWorkspace,
      listWorkspaces,
      onAuthChanged: vi.fn(() => () => {})
    }
  }
  setActivePinia(createPinia())
})

afterEach(() => page.remove())

function clickTwice(element: Element): void {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }))
}

describe('AssetsView', () => {
  it('shows the full name of a build cut off in the picker, and no tooltip when it fits', async () => {
    const long = 'Portable 2026-11 with the old frontend for client work and tests'
    const wrapper = await mountAssets([], {
      builds: [localBuild('long', long), localBuild('short', 'Lab')],
      installationId: 'long'
    })
    await openBuildPicker(wrapper)
    const nameOf = (id: string) =>
      document.querySelector(`[data-testid="assets-build-${id}"] .tooltip-wrap`)!
    const hover = async (id: string) => {
      nameOf(id).dispatchEvent(
        new PointerEvent('pointerenter', { pointerType: 'mouse', buttons: 0 })
      )
      await new Promise((resolve) => setTimeout(resolve, 150))
      await flushPromises()
    }

    await hover('short')
    expect(document.querySelector('.tooltip-bubble'), 'a name that fits has no tooltip').toBeNull()

    await hover('long')
    expect(document.querySelector('.tooltip-bubble')?.textContent).toContain(long)
    wrapper.unmount()
  })

  it('shows each file name and its details under the card by default', async () => {
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image', { sizeBytes: 2048 })])

    expect(wrapper.get('[data-testid="asset-a"]').text()).toContain('forest.png')
    expect(wrapper.get('[data-testid="asset-a"]').text()).toContain('2 KB')
  })

  it('marks a video with a play button and leaves pictures plain', async () => {
    const wrapper = await mountAssets([
      asset('clip', 'clip.mp4', 'video', { previewUrl: 'data:video/mp4,' }),
      asset('still', 'still.png', 'image', { previewUrl: picture('x', 300).previewUrl })
    ])

    expect(wrapper.find('[data-testid="asset-clip"] [data-testid="asset-play"]').exists()).toBe(
      true
    )
    expect(wrapper.find('[data-testid="asset-still"] [data-testid="asset-play"]').exists()).toBe(
      false
    )
  })

  it('shows how long a video runs once its card has read the start of the video', async () => {
    const wrapper = await mountAssets([
      asset('clip', 'clip.mp4', 'video', { previewUrl: 'data:video/mp4,' })
    ])
    const video = wrapper.get('[data-testid="asset-clip"] video').element
    expect(wrapper.find('[data-testid="asset-clip"] [data-testid="asset-duration"]').exists()).toBe(
      false
    )

    Object.defineProperty(video, 'duration', { value: 61.2 })
    video.dispatchEvent(new Event('loadedmetadata'))
    await flushPromises()

    expect(wrapper.get('[data-testid="asset-clip"] [data-testid="asset-duration"]').text()).toBe(
      '1:01'
    )
  })

  it('shows how long a sound runs on its card', async () => {
    const wrapper = await mountAssets([
      asset('song', 'song.flac', 'audio', { durationSeconds: 69.4 }),
      asset('blip', 'blip.wav', 'audio')
    ])

    expect(wrapper.get('[data-testid="asset-song"] [data-testid="asset-duration"]').text()).toBe(
      '1:09'
    )
    expect(wrapper.find('[data-testid="asset-blip"] [data-testid="asset-duration"]').exists()).toBe(
      false
    )
  })

  it('shows the picture of a 3D file whole, and its box when it has none', async () => {
    const thumb = picture('t', 200).previewUrl!
    const wrapper = await mountAssets([
      asset('fox', 'fox.glb', '3d', { thumbnailUrl: thumb }),
      asset('robot', 'robot.glb', '3d')
    ])

    const shown = wrapper.get('[data-testid="asset-fox"] img')
    expect(shown.attributes('src')).toBe(thumb)
    expect(shown.classes()).toContain('object-contain')
    expect(wrapper.find('[data-testid="asset-robot"] img').exists()).toBe(false)
  })

  it('opens a 3D file in a 3D view that reads the file through Desktop', async () => {
    readAssetModel.mockResolvedValue(null)
    const wrapper = await mountAssets([asset('/out/fox.glb', 'fox.glb', '3d')])

    await wrapper.get('[data-testid="asset-open-/out/fox.glb"]').trigger('click')
    await vi.waitFor(
      () =>
        expect(document.querySelector('[data-testid="output-detail-model-failed"]')).not.toBeNull(),
      { timeout: 5000 }
    )

    expect(readAssetModel).toHaveBeenCalledExactlyOnceWith('local', '/out/fox.glb')
    wrapper.unmount()
  })

  it('shows a video in its own shape with how long it runs, and a picture without a size as a square', async () => {
    const wrapper = await mountAssets([
      asset('clip', 'clip.mp4', 'video', { width: 320, height: 480, durationSeconds: 7.4 }),
      asset('still', 'still.png', 'image', { previewUrl: picture('x', 300).previewUrl })
    ])

    await vi.waitFor(() => {
      const shapeOf = (id: string) => {
        const media = wrapper
          .get(`[data-testid="asset-${id}"] .rounded-control`)
          .element.getBoundingClientRect()
        return Number((media.height / media.width).toFixed(2))
      }
      expect(shapeOf('clip'), 'the portrait video stays tall').toBe(1.5)
      expect(shapeOf('still'), 'a picture with no known size is a square crop').toBe(1)
    })
    expect(wrapper.get('[data-testid="asset-clip"] [data-testid="asset-duration"]').text()).toBe(
      '0:07'
    )
  })

  it('starts in masonry, newest across the top, each next card under the shortest column', async () => {
    const heights = [300, 300, 300, 100, 100, 100, 100, 100]
    const wrapper = await mountAssets(heights.map((height, i) => picture(`card-${i}`, height)))
    const gallery = wrapper.get('[data-testid="assets-grid"]').element

    await vi.waitFor(() => {
      const cards = wrapper
        .findAll('[data-testid="assets-grid"] > li')
        .map((card) => card.element.getBoundingClientRect())
      expect(cards, 'every card is on the page').toHaveLength(8)
      expect(
        wrapper.findAll('[data-testid="assets-grid"] img').map((img) => {
          const box = img.element.getBoundingClientRect()
          return Number((box.height / box.width).toFixed(2))
        }),
        'each picture keeps its own shape'
      ).toEqual(heights.map((height) => height / 200))

      const topRow = cards.slice(0, 4)
      expect(
        topRow.map((card) => card.top),
        'the four newest cards share the top row'
      ).toEqual(topRow.map(() => gallery.getBoundingClientRect().top))
      expect(
        topRow.map((card) => card.left),
        'the four newest cards read left to right'
      ).toEqual(topRow.map((card) => card.left).toSorted((a, b) => a - b))

      const columns = Map.groupBy(cards, (card) => Math.round(card.left))
      expect(columns.size, 'cards fill four columns').toBe(4)
      for (const column of columns.values()) {
        column.slice(1).forEach((card, i) => {
          expect(
            card.top - column[i]!.bottom,
            'cards in a column sit one gap apart, to the half pixel'
          ).toBeCloseTo(MASONRY_GAP, 0)
        })
      }
      const lastCardTops = [...columns.values()].map((column) => column.at(-1)!.top)
      const columnBottoms = [...columns.values()].map((column) => column.at(-1)!.bottom)
      expect(
        Math.max(...lastCardTops),
        'no card starts below the bottom of a shorter column'
      ).toBeLessThanOrEqual(Math.min(...columnBottoms) + MASONRY_GAP + 0.5)
    })
  })

  it('puts only the cards on screen on the page, and the rest as the user scrolls', async () => {
    page.style.height = '600px'
    const wrapper = await mountAssets(
      Array.from({ length: 100 }, (_, i) => picture(`card-${i}`, 300))
    )
    const cardCount = () => wrapper.findAll('[data-testid="assets-grid"] > li').length

    await vi.waitFor(() => expect(cardCount(), 'the first rows are on the page').toBeGreaterThan(0))
    expect(cardCount(), 'cards far below the window are not').toBeLessThan(40)

    const view = wrapper.get('[data-testid="assets-view"]').element
    view.scrollTop = view.scrollHeight
    await vi.waitFor(() =>
      expect(
        wrapper.find('[data-testid="asset-card-99"]').exists(),
        'the oldest card shows at the end'
      ).toBe(true)
    )
    expect(cardCount(), 'the cards scrolled past are gone').toBeLessThan(40)
  })

  it('opens with the view setup the user saved last time', async () => {
    window.localStorage.setItem('comfy.desktop.assets.layout', 'grid')
    window.localStorage.setItem('comfy.desktop.assets.showName', 'false')

    const wrapper = await mountAssets([picture('a', 300)])

    const media = wrapper.get('[data-testid="asset-a"] img').element.getBoundingClientRect()
    expect(media.width / media.height, 'grid crops every card to the same wide shape').toBeCloseTo(
      16 / 9
    )
    expect(wrapper.get('[data-testid="asset-a"]').text()).not.toContain('a.svg')
  })

  it('sorts from its own button beside the view options, which keep only layout and what cards show', async () => {
    window.localStorage.removeItem('comfy.desktop.assets.sort')
    const wrapper = await mountAssets([picture('a', 300)])
    const sortButton = wrapper.get('[data-testid="assets-sort"]')
    const viewOptions = wrapper.get('[data-testid="assets-view-options"]')

    expect(sortButton.element.nextElementSibling, 'sort sits right before the view options').toBe(
      viewOptions.element
    )
    expect(sortButton.attributes('aria-label')).toBe('Sort by: Newest first')

    await userEvent.click(viewOptions.element)
    expect(document.body.querySelector('[role="menu"]')?.textContent).not.toContain('Sort by')
    await userEvent.keyboard('{Escape}')

    await userEvent.click(sortButton.element)
    document.body.querySelector<HTMLElement>('[data-testid="assets-sort-oldest"]')!.click()
    await flushPromises()

    expect(window.localStorage.getItem('comfy.desktop.assets.sort')).toBe('oldest')
    expect(sortButton.attributes('aria-label')).toBe('Sort by: Oldest first')
  })

  it('shows the files of a local build without it running or a Cloud login', async () => {
    const wrapper = await mountAssets([
      asset('/out/surfer.mp4', 'surfer.mp4', 'video'),
      asset('/out/forest.png', 'forest.png', 'image')
    ])

    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('lab')
    expect(listAssets).not.toHaveBeenCalled()
    expect(assetNames(wrapper)).toEqual(['surfer.mp4', 'forest.png'])
  })

  it('shows an image card from its small thumbnail', async () => {
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', {
        previewUrl: 'comfy-output://file/full',
        thumbnailUrl: 'comfy-output://file/full?thumbnail=1'
      })
    ])

    expect(wrapper.get('img').attributes('src')).toBe('comfy-output://file/full?thumbnail=1')
  })

  it("opens on the window's build, lists Comfy Cloud then each build with its own folder, and switches to the one picked", async () => {
    useSessionStore().runningInstances.set('lab', { installationId: 'lab' } as RunningInstance)
    listAssets.mockResolvedValue([asset('c1', 'cloud.png', 'image')])
    const wrapper = await mountAssets([asset('/out/mine.png', 'mine.png', 'image')], {
      builds: [
        localBuild('mine', 'My Local 1'),
        localBuild('lab', 'Video Lab'),
        {
          ...cloudBuild('cloud', 'Comfy Cloud'),
          statusTag: { style: 'update', label: 'Update available' }
        }
      ],
      installationId: 'mine'
    })

    useAuthStore().status = { signedIn: true }
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('My Local 1')
    expect(
      listLocalAssets.mock.calls.flat(),
      'only the window build is read, and logging in does not read it again'
    ).toEqual(['mine'])
    expect(listAssets).not.toHaveBeenCalled()
    expect(assetNames(wrapper)).toEqual(['mine.png'])

    await openBuildPicker(wrapper)
    expect(
      [...document.querySelectorAll('[data-testid^="assets-place-group-"]')].map((header) =>
        header.textContent?.trim()
      ),
      'Cloud and this computer are grouped apart'
    ).toEqual(['Comfy Cloud', 'This computer'])
    expect(
      document.querySelector('[data-testid="assets-place-subtitle-cloud"] .bg-success'),
      'Cloud runs nowhere on this computer, so it has no green dot'
    ).toBe(null)
    expect(buildRows(), 'no Shared folder when no build saves there').toEqual([
      'Comfy Cloud Personal',
      'My Local 1 ~/My Local 1/output',
      'Video Lab /Volumes/Work/Video Lab/output'
    ])

    await pickBuild('cloud')

    expect(listAssets).toHaveBeenCalledExactlyOnceWith('cloud', FIRST_PAGE)
    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(assetNames(wrapper), "only the picked build's files show").toEqual(['cloud.png'])
  })

  it('reopens on the last picked build in a window with no build of its own', async () => {
    const builds = [localBuild('mine', 'My Local 1'), localBuild('lab', 'Video Lab')]
    const first = await mountAssets([], { builds })
    await openBuildPicker(first)
    await pickBuild('lab')
    first.unmount()
    listLocalAssets.mockClear()

    const again = await mountAssets([], { builds })

    expect(again.get('[data-testid="assets-build-picker"]').text()).toBe('Video Lab')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('lab')
  })

  it('leaves out builds from other workspaces, and servers and builds whose files Desktop cannot list', async () => {
    const wrapper = await mountAssets([], {
      builds: [
        localBuild('mine', 'My Local 1'),
        teamBuild(localBuild('team', 'Team build')),
        { id: 'remote', name: 'Office server', sourceLabel: 'Remote', sourceCategory: 'remote' },
        oldDesktopBuild('old', 'Old Desktop')
      ]
    })

    await openBuildPicker(wrapper)

    expect(buildRows()).toEqual([
      'Comfy Cloud Log in to see your assets',
      'My Local 1 ~/My Local 1/output'
    ])
  })

  describe('the line under Comfy Cloud in the place picker', () => {
    function cloudSubtitle(): string {
      return shownText(document.querySelector('[data-testid="assets-place-subtitle-cloud"]'))
    }

    it('names the workspace you browse: the team picked in the sidebar, then Personal', async () => {
      signedInToPersonalWithTeamDashboard()
      const wrapper = await mountAssets([], { builds: [localBuild('lab'), cloudBuild('cloud')] })

      await openBuildPicker(wrapper)
      expect(cloudSubtitle()).toBe('Team B')
      await press('Escape')

      useDashboardScopeStore().selectWorkspace('personal')
      await flushPromises()
      await openBuildPicker(wrapper)
      expect(cloudSubtitle()).toBe('Personal')
    })

    it('shows a loading bar while the team name loads, then the team name', async () => {
      let answer: (workspaces: Workspace[]) => void = () => {}
      listWorkspaces.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      signedInToPersonalWithTeamDashboard()
      const wrapper = await mountAssets([], { builds: [localBuild('lab'), cloudBuild('cloud')] })

      await openBuildPicker(wrapper)
      expect(
        document.querySelector('[data-testid="assets-place-subtitle-loading-cloud"]'),
        'a loading bar, not a guess'
      ).not.toBe(null)

      answer([
        { id: 'me', name: 'Personal Workspace', type: 'personal', role: 'owner' },
        { id: 'team-b', name: 'Team B', type: 'team', role: 'member' }
      ])
      await flushPromises()

      expect(cloudSubtitle()).toBe('Team B')
    })

    it('asks a logged-out user to log in', async () => {
      const wrapper = await mountAssets([], { builds: [localBuild('lab'), cloudBuild('cloud')] })

      await openBuildPicker(wrapper)

      expect(cloudSubtitle()).toBe('Log in to see your assets')
    })

    it('shows the account email when the workspace list fails to load', async () => {
      listWorkspaces.mockRejectedValue(new Error('offline'))
      getAuthStatus.mockResolvedValue({
        signedIn: true,
        email: 'me@example.com',
        workspaceId: 'team-b',
        workspaceType: 'team'
      })
      getSetting.mockImplementation(async (key: string) =>
        key === 'dashboardWorkspaceId' ? 'team-b' : undefined
      )
      const wrapper = await mountAssets([], { builds: [localBuild('lab'), cloudBuild('cloud')] })

      await openBuildPicker(wrapper)

      expect(useAuthStore().workspacesError).toBe(true)
      expect(cloudSubtitle()).toBe('me@example.com')
    })
  })

  it('opens on a build it can list, not on a running build that keeps its files to itself', async () => {
    useSessionStore().runningInstances.set('old', { installationId: 'old' } as RunningInstance)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [oldDesktopBuild('old', 'Old Desktop'), localBuild('lab', 'Video Lab')]
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Video Lab')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('lab')
    expect(assetNames(wrapper)).toEqual(['forest.png'])
  })

  it('waits for the builds before it reads any folder', async () => {
    const installationStore = useInstallationStore()
    const wrapper = mount(AssetsView, { attachTo: page, props: { installationId: 'mine' } })
    await flushPromises()

    expect(listLocalAssets, 'no folder is read before the builds are known').not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="assets-build-picker"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="assets-skeleton"] > li')).toHaveLength(8)

    installationStore.installations = [localBuild('lab'), localBuild('mine', 'My Local 1')]
    installationStore.loading = false
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('My Local 1')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('mine')
  })

  it('explains a failed load and offers Try again, which loads the assets again', async () => {
    const wrapper = await mountAssets(Promise.reject(new Error('folder gone')))

    expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe("Couldn't load assets")
    expect(wrapper.get('[data-testid="assets-empty"] p').text()).toBe(
      'Check that the output folder is still there, then try again.'
    )
    const retry = wrapper.get('[data-testid="assets-empty-action"]')
    expect(retry.text()).toBe('Try again')
    expect(retry.attributes('data-variant')).toBe('secondary')

    listLocalAssets.mockClear()
    listLocalAssets.mockResolvedValue([asset('b', 'forest.png', 'image')])
    await retry.trigger('click')
    await flushPromises()

    expect(listLocalAssets).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="assets-empty"]').exists()).toBe(false)
  })

  it('focuses the search with ⌘/ or Ctrl+/, like Apps and Workflows', async () => {
    page.style.width = '1400px'
    const wrapper = await mountAssets([asset('b', 'forest.png', 'image')])
    const search = wrapper.get<HTMLInputElement>('input[placeholder="Search assets"]')
    expect(wrapper.find('[data-testid="assets-search-shortcut"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', metaKey: true, bubbles: true }))
    await flushPromises()

    expect(document.activeElement).toBe(search.element)
  })

  it('shows the type placeholder with No preview when a picture or video does not load, until a refresh', async () => {
    const gone = 'data:image/png;base64,gone'
    const wrapper = await mountAssets([
      asset('a', 'forest.png', 'image', { previewUrl: gone, thumbnailUrl: gone }),
      asset('b', 'clip.mp4', 'video', { previewUrl: 'data:video/mp4;base64,gone' })
    ])

    await vi.waitFor(() =>
      expect(wrapper.findAll('[data-testid="asset-no-preview"]')).toHaveLength(2)
    )
    expect(wrapper.find('img[alt="forest.png"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="asset-play"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="asset-no-preview"]').text()).toBe('No preview')

    listLocalAssets.mockResolvedValue([
      asset('a', 'forest.png', 'image', {
        previewUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
      })
    ])
    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('img[alt="forest.png"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="asset-no-preview"]').exists()).toBe(false)
  })

  it('shows the new picture a slow refresh brings, even when the old link fails again first', async () => {
    const expired = 'data:image/png;base64,expired'
    const wrapper = await mountAssets([
      asset('a', 'forest.png', 'image', { previewUrl: expired, thumbnailUrl: expired })
    ])
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="asset-no-preview"]').exists()).toBe(true)
    )

    let answer: (assets: AssetSummary[]) => void = () => {}
    listLocalAssets.mockReturnValue(new Promise<AssetSummary[]>((resolve) => (answer = resolve)))
    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="asset-no-preview"]').exists()).toBe(true)
    )

    answer([
      asset('a', 'forest.png', 'image', {
        previewUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
      })
    ])
    await vi.waitFor(() => expect(wrapper.find('img[alt="forest.png"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="asset-no-preview"]').exists()).toBe(false)
  })

  it('keeps an empty page in place while the builds refresh', async () => {
    const wrapper = await mountAssets()

    useInstallationStore().loading = true
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe('No assets yet')
    expect(wrapper.find('[data-testid="assets-skeleton"]').exists()).toBe(false)
  })

  it('keeps the toolbar on one row: search turns into a button, then the type tabs into a menu', async () => {
    page.style.width = '1400px'
    const wrapper = await mountAssets([asset('b', 'forest.png', 'image')])
    const shown = (testId: string) => wrapper.find(`[data-testid="${testId}"]`).exists()
    const toolbarRow = () => wrapper.get('[data-testid="assets-toolbar"] > div').element

    await vi.waitFor(() => expect(shown('assets-kind-all')).toBe(true))
    expect(shown('assets-search-toggle')).toBe(false)
    expect(shown('assets-kind-menu')).toBe(false)

    page.style.width = '420px'
    await vi.waitFor(() => expect(shown('assets-kind-menu')).toBe(true))
    expect(shown('assets-kind-all')).toBe(false)
    expect(shown('assets-search-toggle')).toBe(true)
    expect(toolbarRow().scrollWidth).toBeLessThanOrEqual(toolbarRow().clientWidth)

    page.style.width = '1400px'
    await vi.waitFor(() => expect(shown('assets-kind-all')).toBe(true))
    expect(shown('assets-search-toggle')).toBe(false)
  })

  it('keeps the compact search open while a query changes the results', async () => {
    page.style.width = '560px'
    const wrapper = await mountAssets([
      asset('a', 'surfer.mp4', 'video'),
      asset('b', 'forest.png', 'image')
    ])
    const toggle = () => wrapper.find('[data-testid="assets-search-toggle"]')
    await vi.waitFor(() => expect(toggle().exists()).toBe(true))
    await toggle().trigger('click')
    const input = () =>
      document.querySelector<HTMLInputElement>('[data-testid="assets-search-compact"] input')
    await vi.waitFor(() => expect(input()).not.toBeNull())
    const typedInto = input()!

    typedInto.value = 'forest'
    typedInto.dispatchEvent(new Event('input'))

    await vi.waitFor(() => expect(assetNames(wrapper)).toEqual(['forest.png']))
    expect(input(), 'the same input stays on the page').toBe(typedInto)
  })

  it('filters by asset type and by name', async () => {
    const wrapper = await mountAssets([
      asset('a', 'surfer.mp4', 'video'),
      asset('b', 'forest.png', 'image'),
      asset('c', 'terraces.png', 'image')
    ])

    const tabs = () => wrapper.findAll('[data-testid^="assets-kind-"]').map((tab) => tab.text())
    expect(tabs(), 'the type tabs show no counts').toEqual([
      'All',
      'Images',
      'Videos',
      '3D',
      'Audio'
    ])

    await wrapper.get('[data-testid="assets-kind-image"]').trigger('click')
    await vi.waitFor(() => expect(assetNames(wrapper)).toEqual(['forest.png', 'terraces.png']))
    expect(listLocalAssets, 'the type is read from the folder').toHaveBeenCalledTimes(2)

    await wrapper.get('input').setValue('terr')
    await vi.waitFor(() => expect(assetNames(wrapper)).toEqual(['terraces.png']))
    expect(localPages.at(-1), 'the folder is searched, not only the open page').toEqual({
      offset: 0,
      limit: 100,
      order: 'newest',
      kind: 'image',
      search: 'terr'
    })
    expect(tabs(), 'a search adds no counts to the type tabs').toEqual([
      'All',
      'Images',
      'Videos',
      '3D',
      'Audio'
    ])
  })

  it('searches the whole folder once the typing stops, from page 1', async () => {
    const wrapper = await mountAssets(
      Array.from({ length: 150 }, (_, i) =>
        asset(`f${i}`, i === 140 ? 'lighthouse.png' : `frame-${i}.png`, 'image')
      )
    )
    await wrapper.get('[data-testid="assets-page-2"]').trigger('click')
    await flushPromises()
    const readsBefore = localPages.length

    const input = wrapper.get('input')
    for (const typed of ['l', 'li', 'lig', 'light']) await input.setValue(typed)
    await vi.waitFor(() => expect(assetNames(wrapper)).toEqual(['lighthouse.png']))

    expect(
      localPages.slice(readsBefore),
      'one read for the finished word, not one per key'
    ).toEqual([{ offset: 0, limit: 100, order: 'newest', search: 'light' }])
    expect(
      wrapper.find('[data-testid="assets-pagination"]').exists(),
      'one result needs no page bar'
    ).toBe(false)
  })

  it('lists every output again from page 1 when the search is cleared', async () => {
    const wrapper = await mountAssets(
      Array.from({ length: 150 }, (_, i) =>
        asset(`f${i}`, i === 140 ? 'lighthouse.png' : `frame-${i}.png`, 'image')
      )
    )
    const input = wrapper.get('input')
    await input.setValue('light')
    await vi.waitFor(() => expect(assetNames(wrapper)).toEqual(['lighthouse.png']))
    const readsBefore = localPages.length

    await input.setValue('')
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="assets-pagination"]').text()).toContain('1–100 of 150')
    )

    expect(localPages.slice(readsBefore)).toEqual([{ offset: 0, limit: 100, order: 'newest' }])
    expect(assetNames(wrapper)).toContain('frame-0.png')
  })

  it('sends at most the first 200 characters of a long search', async () => {
    const wrapper = await mountAssets([asset('a', 'lighthouse.png', 'image')])
    const readsBefore = localPages.length

    await wrapper.get('input').setValue('l'.repeat(250))
    await vi.waitFor(() => expect(localPages.length).toBeGreaterThan(readsBefore))

    expect(localPages.at(-1)?.search).toBe('l'.repeat(200))
  })

  it('never cuts a character in half when it shortens a long search', async () => {
    const wrapper = await mountAssets([asset('a', 'lighthouse.png', 'image')])
    const readsBefore = localPages.length

    await wrapper.get('input').setValue(`${'l'.repeat(199)}🌲🌲`)
    await vi.waitFor(() => expect(localPages.length).toBeGreaterThan(readsBefore))

    expect(localPages.at(-1)?.search).toBe(`${'l'.repeat(199)}🌲`)
  })

  it('shows each folder in its file manager from the picker', async () => {
    const wrapper = await mountAssets([], {
      builds: [sharedBuild('a', 'Shared A'), localBuild('lab', 'Video Lab')]
    })
    await openBuildPicker(wrapper)

    document.querySelector<HTMLElement>('[data-testid="assets-place-reveal-shared"]')!.click()
    document.querySelector<HTMLElement>('[data-testid="assets-place-reveal-lab"]')!.click()

    expect(openOutputFolder.mock.calls).toEqual([[undefined], ['lab']])
    expect(
      wrapper
        .findAllComponents(Tooltip)
        .some((tip) => tip.props('text') === '/Volumes/Work/Video Lab/output'),
      'the full path shows in a tooltip'
    ).toBe(true)
  })

  it("shows a build's new output folder after its launch arguments change, and on Refresh", async () => {
    let labOutput = '/Volumes/Work/Video Lab/output'
    const api = window.api as unknown as { listOutputFolders: () => Promise<unknown> }
    api.listOutputFolders = async () => ({
      home: '/Users/me',
      shared: '/Users/me/ComfyUI/output',
      ofBuild: { lab: labOutput }
    })
    const wrapper = await mountAssets([], { builds: [localBuild('lab', 'Video Lab')] })
    const tooltipShows = (text: string) =>
      wrapper.findAllComponents(Tooltip).some((tip) => tip.props('text') === text)

    labOutput = '/Volumes/Other/renders'
    useInstallationStore().installations = [
      { ...localBuild('lab', 'Video Lab'), launchArgs: '--output-directory /Volumes/Other/renders' }
    ]
    await flushPromises()
    await openBuildPicker(wrapper)
    expect(tooltipShows('/Volumes/Other/renders'), 'new launch arguments').toBe(true)

    labOutput = '/Volumes/Third/out'
    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await flushPromises()
    if (wrapper.get('[data-testid="assets-build-picker"]').attributes('aria-expanded') !== 'true')
      await openBuildPicker(wrapper)
    expect(tooltipShows('/Volumes/Third/out'), 'Refresh').toBe(true)
  })

  it('moves between rows with the arrow keys and never stops on Show in Finder', async () => {
    const wrapper = await mountAssets([], {
      builds: [localBuild('lab', 'Video Lab'), localBuild('art', 'Art Lab')]
    })
    await openBuildPicker(wrapper)
    const press = async (key: string) => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await flushPromises()
    }
    const focused = () => document.activeElement?.getAttribute('data-testid') ?? undefined
    expect(buildRows().length, 'more than one row').toBeGreaterThan(1)

    document.querySelector<HTMLElement>('[data-testid="assets-build-lab"]')!.focus()
    const visited: (string | undefined)[] = []
    for (let step = 0; step < 4; step++) {
      await press('ArrowDown')
      visited.push(focused())
    }
    await press('ArrowUp')
    visited.push(focused())

    expect(visited, 'focus moves to the next row').toContain('assets-build-art')
    expect(visited.every((id) => id?.startsWith('assets-build-'))).toBe(true)
  })

  it('opens the picker closed again after it leaves and comes back', async () => {
    const wrapper = await mountAssets([], { builds: [localBuild('lab', 'Video Lab')] })
    await openBuildPicker(wrapper)
    const installationStore = useInstallationStore()

    installationStore.loading = true
    installationStore.installations = []
    await flushPromises()
    expect(wrapper.find('[data-testid="assets-build-picker"]').exists()).toBe(false)
    installationStore.installations = [localBuild('lab', 'Video Lab')]
    installationStore.loading = false
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').attributes('aria-expanded')).toBe(
      'false'
    )
  })

  it('closes the picker when Show in Finder is clicked', async () => {
    const wrapper = await mountAssets([], { builds: [localBuild('lab', 'Video Lab')] })
    await openBuildPicker(wrapper)

    document.querySelector<HTMLElement>('[data-testid="assets-place-reveal-lab"]')!.click()
    await flushPromises()

    expect(openOutputFolder).toHaveBeenCalledExactlyOnceWith('lab')
    expect(wrapper.get('[data-testid="assets-build-picker"]').attributes('aria-expanded')).toBe(
      'false'
    )
    expect(document.querySelector('[data-testid="assets-place-reveal-lab"]')).toBeNull()
  })

  it('says when a folder does not open', async () => {
    openOutputFolder.mockResolvedValue(false)
    const wrapper = await mountAssets([], { builds: [localBuild('lab', 'Video Lab')] })
    await openBuildPicker(wrapper)

    document.querySelector<HTMLElement>('[data-testid="assets-place-reveal-lab"]')!.click()
    await flushPromises()

    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't open folder",
      message: '/Volumes/Work/Video Lab/output'
    })
  })

  it('lists Shared folder after Comfy Cloud when a build saves there, and opens on it', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [sharedBuild('a', 'Shared A'), localBuild('lab', 'Video Lab'), cloudBuild('cloud')]
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Shared folder')
    expect(
      listLocalAssets,
      'the shared output folder, not a build'
    ).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(assetNames(wrapper)).toEqual(['forest.png'])
    await openBuildPicker(wrapper)
    expect(buildRows()).toEqual([
      'Comfy Cloud Log in to see your assets',
      'Shared folder ~/ComfyUI/output',
      'Video Lab /Volumes/Work/Video Lab/output'
    ])
  })

  it('opens a signed-out user with no local build on the Shared folder, so the default output folder still shows', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [cloudBuild('cloud')]
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Shared folder')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(assetNames(wrapper)).toEqual(['forest.png'])
  })

  it('opens the Shared folder when a signed-out user last picked Comfy Cloud', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [cloudBuild('cloud'), sharedBuild('a', 'Shared A')]
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Shared folder')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(assetNames(wrapper)).toEqual(['forest.png'])
    expect(window.localStorage.getItem('comfy.desktop.assets.place')).toBe('cloud')
  })

  it('turns an old This computer choice into Shared folder, or the first build without one', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'computer')
    const shared = await mountAssets([], { builds: [localBuild('lab'), sharedBuild('a')] })
    expect(shared.get('[data-testid="assets-build-picker"]').text()).toBe('Shared folder')
    shared.unmount()

    const dedicated = await mountAssets([], {
      builds: [localBuild('mine', 'My Local 1'), localBuild('lab')]
    })
    expect(dedicated.get('[data-testid="assets-build-picker"]').text()).toBe('My Local 1')
  })

  it("opens a shared build's window on Shared folder, and a Cloud build's window on Comfy Cloud, without changing the saved choice", async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'lab')
    const builds = [sharedBuild('a'), localBuild('lab'), cloudBuild('cloud')]
    const shared = await mountAssets([], { builds, installationId: 'a' })
    expect(shared.get('[data-testid="assets-build-picker"]').text()).toBe('Shared folder')
    shared.unmount()

    const cloud = await mountAssets([], { builds, installationId: 'cloud' })
    expect(cloud.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(window.localStorage.getItem('comfy.desktop.assets.place')).toBe('lab')
  })

  it('opens a git build with its own output folder in Startup arguments on that folder, not Shared folder', async () => {
    const gitBuild = localBuild('git', 'Git Clone', { sourceLabel: 'Git clone' })
    const wrapper = await mountAssets([], {
      builds: [sharedBuild('a', 'Shared A'), gitBuild],
      installationId: 'git'
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Git Clone')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('git')

    await openBuildPicker(wrapper)
    expect(buildRows().map((row) => row.split(' ')[0])).toEqual(['Comfy', 'Shared', 'Git'])
  })

  it('says the workspace has no Comfy Cloud build', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [localBuild('lab')] })
    useAuthStore().status = { signedIn: true, workspaceId: 'me', workspaceType: 'personal' }
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(listAssets).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe(
      'This workspace has no Comfy Cloud build'
    )
  })

  it('pages a large local folder with the same page bar as Comfy Cloud', async () => {
    const files = Array.from({ length: 130 }, (_, i) =>
      asset(`/out/f${i}.png`, `f${i}.png`, 'image')
    )
    const wrapper = await mountAssets(files)

    await vi.waitFor(() => expect(assetNames(wrapper)[0]).toBe('f0.png'))
    expect(wrapper.get('[data-testid="assets-pagination"]').text()).toContain('130')

    await wrapper.get('[data-testid="assets-page-2"]').trigger('click')
    await vi.waitFor(() => expect(assetNames(wrapper)[0]).toBe('f100.png'))
    expect(assetNames(wrapper)).not.toContain('f0.png')
  })

  it('asks a signed-out user who picked Comfy Cloud to log in', async () => {
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await openBuildPicker(wrapper)
    await pickBuild('cloud')

    expect(listAssets).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe('Log in to see your assets')
    expect(
      wrapper.get('[data-testid="assets-empty-action"]').classes(),
      'the label keeps the inverted button text color'
    ).toContain('text-background')
    await wrapper.get('[data-testid="assets-empty-action"]').trigger('click')

    expect(signIn).toHaveBeenCalledOnce()
  })

  it('ignores a cancelled log-in', async () => {
    signIn.mockRejectedValueOnce(new Error('cancelled'))
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await openBuildPicker(wrapper)
    await pickBuild('cloud')

    await wrapper.get('[data-testid="assets-empty-action"]').trigger('click')
    await flushPromises()

    expect(
      wrapper.get('[data-testid="assets-empty-action"]').attributes('disabled')
    ).toBeUndefined()
  })

  it('keeps Log in clickable during an open sign-in and restarts it on a second click', async () => {
    signIn.mockReturnValueOnce(new Promise(() => {}))
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await openBuildPicker(wrapper)
    await pickBuild('cloud')

    void useAuthStore().signIn()
    await flushPromises()
    const action = wrapper.get('[data-testid="assets-empty-action"]')
    expect(action.attributes('disabled')).toBeUndefined()

    signIn.mockReturnValueOnce(new Promise(() => {}))
    await action.trigger('click')
    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('opens one sign-in for a double click on Log in', async () => {
    signIn.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await openBuildPicker(wrapper)
    await pickBuild('cloud')
    const action = wrapper.get('[data-testid="assets-empty-action"]')

    clickTwice(action.element)

    expect(signIn).toHaveBeenCalledOnce()
  })

  it('tells a signed-in user with no assets where they come from', async () => {
    const wrapper = await mountAssets()
    await signInWith([])

    expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe('No assets yet')
    expect(wrapper.get('[data-testid="assets-empty"] p').text()).toBe('Open an app to make assets.')
    expect(wrapper.find('[data-testid="assets-empty-action"]').exists()).toBe(false)
  })

  it('shows a skeleton card per slot while the first load is pending', async () => {
    const wrapper = await mountAssets(new Promise(() => {}))

    expect(wrapper.findAll('[data-testid="assets-skeleton"] > li')).toHaveLength(8)
  })

  it('opens a file on this computer in its default app from its card', async () => {
    openAsset.mockResolvedValue(true)
    const wrapper = await mountAssets([
      asset('a', 'surfer.mp4', 'video'),
      asset('b', 'forest.png', 'image')
    ])

    expect(wrapper.find('[data-testid="asset-download-b"]').exists()).toBe(false)
    await wrapper.get('[data-testid="asset-open-file-b"]').trigger('click')

    expect(openAsset).toHaveBeenCalledExactlyOnceWith('local', 'b')
    expect(downloadAsset).not.toHaveBeenCalled()
  })

  it('shows a 3D file on this computer in its folder from its card', async () => {
    const wrapper = await mountAssets([asset('m', 'mesh.glb', '3d')])

    expect(wrapper.find('[data-testid="asset-open-file-m"]').exists()).toBe(false)
    await wrapper.get('[data-testid="asset-reveal-m"]').trigger('click')

    expect(revealAsset).toHaveBeenCalledExactlyOnceWith('local', 'm')
  })

  it('draws the folder icon the rest of Desktop uses wherever it shows a file in its folder', async () => {
    const wrapper = await mountAssets([
      asset('m', 'mesh.glb', '3d'),
      asset('p', 'forest.png', 'image')
    ])

    expect(
      wrapper.get('[data-testid="asset-reveal-m"]').find(REVEAL_ICON).exists(),
      'card button'
    ).toBe(true)

    await rightClick(wrapper.get('[data-testid="asset-p"]').element)
    expect(
      document
        .querySelector('[data-testid="context-menu-item-reveal"]')
        ?.closest('.context-menu-item')
        ?.querySelector(REVEAL_ICON),
      'asset menu'
    ).toBeTruthy()

    await wrapper.get('[data-testid="asset-open-p"]').trigger('click')
    await flushPromises()
    expect(
      viewer()!.querySelector(`[data-testid="output-detail-show-in-folder"] ${REVEAL_ICON}`),
      'viewer button'
    ).not.toBeNull()
  })

  it('draws the folder icon the rest of Desktop uses next to each folder in the picker', async () => {
    const wrapper = await mountAssets([], {
      builds: [sharedBuild('a', 'Shared A'), localBuild('lab', 'Video Lab')]
    })
    await openBuildPicker(wrapper)

    for (const id of ['shared', 'lab']) {
      expect(
        document.querySelector(`[data-testid="assets-place-reveal-${id}"] ${REVEAL_ICON}`),
        id
      ).not.toBeNull()
    }
  })

  it('shows an SVG or a file of no media kind in its folder instead of opening it', async () => {
    const wrapper = await mountAssets([
      asset('/out/logo.svg', 'logo.svg', 'image'),
      asset('/out/notes.txt', 'notes.txt', null)
    ])

    expect(wrapper.find('[data-testid="asset-open-file-/out/logo.svg"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="asset-reveal-/out/logo.svg"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="asset-reveal-/out/notes.txt"]').exists()).toBe(true)
  })

  it('tells the user when a file on this computer does not open', async () => {
    openAsset.mockResolvedValue(false)
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-file-a"]').trigger('click')
    await flushPromises()

    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't open asset",
      message: 'forest.png'
    })
  })

  it('downloads a Cloud file through the Cloud build', async () => {
    const wrapper = await mountAssets()
    await signInWith([asset('c', 'cloud.png', 'image')])

    await wrapper.get('[data-testid="asset-download-c"]').trigger('click')

    expect(downloadAsset).toHaveBeenCalledExactlyOnceWith('cloud', 'c', 'cloud.png')
  })

  it('starts one download at a time for a file', async () => {
    let finish: () => void = () => {}
    downloadAsset.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
    const wrapper = await mountAssets()
    await signInWith([asset('a', 'forest.png', 'image')])
    const button = wrapper.get('[data-testid="asset-download-a"]')

    await button.trigger('click')
    await button.trigger('click')

    expect(downloadAsset).toHaveBeenCalledOnce()
    expect(button.attributes('disabled')).toBeDefined()
    finish()
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
  })

  it('tells the user when a download fails', async () => {
    downloadAsset.mockRejectedValue(new Error('offline'))
    const wrapper = await mountAssets()
    await signInWith([asset('a', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-download-a"]').trigger('click')
    await flushPromises()

    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't download asset",
      message: 'forest.png'
    })
  })

  it('does not reload when another build changes but the picked build stays the same', async () => {
    await mountAssets([asset('a', 'forest.png', 'image')])

    useInstallationStore().installations = [localBuild('lab'), localBuild('other', 'Video Lab')]
    useSessionStore().runningInstances.set('lab', { installationId: 'lab' } as RunningInstance)
    await flushPromises()

    expect(listLocalAssets).toHaveBeenCalledOnce()
  })

  it('delays the first name tooltip, then shows the rest at once until the pointer leaves', async () => {
    const wrapper = await mountAssets([
      asset('a', 'surfer.mp4', 'video'),
      asset('b', 'forest.png', 'image')
    ])
    const delays = () =>
      wrapper
        .get('[data-testid="assets-grid"]')
        .findAllComponents(Tooltip)
        .map((tip) => tip.props('delayMs'))
    expect(delays()).toEqual([600, 600])

    vi.useFakeTimers()
    try {
      await wrapper.get('[data-testid="assets-grid"]').trigger('pointerenter')
      await vi.advanceTimersByTimeAsync(600)
      expect(delays()).toEqual([0, 0])

      await wrapper.get('[data-testid="assets-grid"]').trigger('pointerleave')
      expect(delays()).toEqual([600, 600])
    } finally {
      vi.useRealTimers()
    }
  })

  it('stays on the build it opened on when another build starts', async () => {
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image')], {
      builds: [
        localBuild('mine', 'My Local 1', { lastLaunchedAt: 1 }),
        localBuild('lab', 'Video Lab', { lastLaunchedAt: 2 })
      ]
    })
    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('My Local 1')

    useSessionStore().runningInstances.set('mine', { installationId: 'mine' } as RunningInstance)
    useInstallationStore().installations = [
      localBuild('mine', 'My Local 1', { lastLaunchedAt: 3 }),
      localBuild('lab', 'Video Lab', { lastLaunchedAt: 2 })
    ]
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('My Local 1')
    expect(listLocalAssets).toHaveBeenCalledExactlyOnceWith('mine')
  })

  describe('a file an app asks to see', () => {
    async function mountWithFocus(files: AssetSummary[] | CloudAssetPage) {
      window.localStorage.setItem('comfy.desktop.assets.place', 'lab')
      getAuthStatus.mockResolvedValue({ signedIn: true })
      listAssets.mockResolvedValue(files)
      const installationStore = useInstallationStore()
      installationStore.installations = [cloudBuild('cloud'), localBuild('lab')]
      installationStore.loading = false
      const wrapper = mount(AssetsView, { attachTo: page, props: { focusName: 'cutout.png' } })
      await flushPromises()
      return wrapper
    }

    async function choose(wrapper: Awaited<ReturnType<typeof mountWithFocus>>, id: string) {
      await openBuildPicker(wrapper)
      await pickBuild(id)
    }

    it('picks Comfy Cloud with the newest file of that name open, once, and keeps the saved choice', async () => {
      const wrapper = await mountWithFocus([
        asset('old', 'cutout.png', 'image', { createdAt: '2026-11-01T00:00:00Z' }),
        asset('new', 'cutout.png', 'image', { createdAt: '2026-11-02T00:00:00Z' }),
        asset('other', 'other.png', 'image', { createdAt: '2026-11-03T00:00:00Z' })
      ])

      expect(wrapper.emitted('focus-used')).toHaveLength(1)
      expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
      expect(listAssets).toHaveBeenCalledWith('cloud', FIRST_PAGE)
      expect(findCloudAsset).toHaveBeenCalledWith('cloud', 'cutout.png')
      expect(listLocalAssets).not.toHaveBeenCalled()
      expect(viewerTitle()).toBe('cutout.png')
      expect(
        viewer()?.querySelector('[aria-current="true"]')?.getAttribute('data-testid'),
        'the newer of the two cutouts, after the newest file overall'
      ).toBe('output-detail-thumb-1')
      expect(window.localStorage.getItem('comfy.desktop.assets.place')).toBe('lab')
    })

    it('says so on Comfy Cloud when the file is not there, and drops the note once the user picks a place', async () => {
      const wrapper = await mountWithFocus([asset('other', 'other.png', 'image')])

      expect(wrapper.emitted('focus-used')).toHaveLength(1)
      expect(assetNames(wrapper)).toEqual(['other.png'])
      expect(viewer()).toBeNull()
      expect(wrapper.get('[data-testid="assets-not-found"]').text()).toBe(
        "Couldn't find cutout.png in your Comfy Cloud assets. It may have a different name here."
      )

      await choose(wrapper, 'lab')
      await choose(wrapper, 'cloud')

      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(false)
    })

    it('asks Comfy Cloud again, by name, for a file the shown list does not have', async () => {
      const wrapper = await mountWithFocus([asset('other', 'other.png', 'image')])
      findCloudAsset.mockResolvedValue({
        status: 'found',
        asset: asset('older', 'older.png', 'image')
      })

      await wrapper.setProps({ focusName: 'older.png' })
      await flushPromises()

      expect(findCloudAsset).toHaveBeenLastCalledWith('cloud', 'older.png')
      expect(assetNames(wrapper)).toEqual(['other.png'])
      expect(viewerTitle()).toBe('older.png')
      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(false)
    })

    it('opens the latest requested result when a saved-result lookup is already in flight', async () => {
      const previous = Promise.withResolvers<CloudAssetLookup>()
      findCloudAsset.mockImplementation((_cloudId, name) =>
        name === 'cutout.png'
          ? previous.promise
          : Promise.resolve({ status: 'found', asset: asset('new', 'new.png', 'image') })
      )
      const wrapper = await mountWithFocus([asset('other', 'other.png', 'image')])

      expect(findCloudAsset).toHaveBeenCalledWith('cloud', 'cutout.png')
      await wrapper.setProps({ focusName: 'new.png' })
      previous.resolve({ status: 'found', asset: asset('old', 'cutout.png', 'image') })
      await flushPromises()

      expect(findCloudAsset).toHaveBeenLastCalledWith('cloud', 'new.png')
      expect(viewerTitle()).toBe('new.png')
      expect(listAssets).toHaveBeenCalledTimes(1)
    })

    it('drops the note when Refresh finds the file', async () => {
      const wrapper = await mountWithFocus([asset('other', 'other.png', 'image')])
      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(true)
      listAssets.mockResolvedValue([
        asset('other', 'other.png', 'image'),
        asset('new', 'cutout.png', 'image')
      ])

      await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
      await flushPromises()

      expect(findCloudAsset).toHaveBeenLastCalledWith('cloud', 'cutout.png')
      expect(assetNames(wrapper)).toContain('cutout.png')
      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(false)
    })

    it('opens and downloads an older result without putting it on the first page', async () => {
      findCloudAsset.mockResolvedValue({
        status: 'found',
        asset: asset('old', 'cutout.png', 'image')
      })
      const wrapper = await mountWithFocus({
        assets: Array.from({ length: 100 }, (_, index) =>
          asset(`new-${index}`, `new-${index}.png`, 'image')
        ),
        total: 101
      })

      expect(assetNames(wrapper)).toContain('new-0.png')
      expect(assetNames(wrapper)).not.toContain('cutout.png')
      expect(wrapper.get('[data-testid="assets-pagination"]').text()).toContain('1–100 of 101')
      expect(viewerTitle()).toBe('cutout.png')
      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(false)
      viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-download"]')!.click()
      expect(downloadAsset).toHaveBeenCalledWith('cloud', 'old', 'cutout.png')
    })

    it('says it could not check, not that the file is missing, when the search did not finish', async () => {
      findCloudAsset.mockResolvedValue({ status: 'incomplete' })
      const wrapper = await mountWithFocus([asset('other', 'other.png', 'image')])

      expect(assetNames(wrapper)).toEqual(['other.png'])
      expect(viewer()).toBeNull()
      expect(wrapper.get('[data-testid="assets-not-found"]').text()).toBe(
        "Couldn't check Comfy Cloud for cutout.png. Refresh to try again."
      )

      findCloudAsset.mockRejectedValue(new Error('ipc gone'))
      await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
      await flushPromises()

      expect(assetNames(wrapper), 'the gallery stays').toEqual(['other.png'])
      expect(wrapper.get('[data-testid="assets-not-found"]').text()).toBe(
        "Couldn't check Comfy Cloud for cutout.png. Refresh to try again."
      )

      findCloudAsset.mockResolvedValue({ status: 'absent' })
      await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-testid="assets-not-found"]').text()).toBe(
        "Couldn't find cutout.png in your Comfy Cloud assets. It may have a different name here."
      )
    })

    it('shows no note when the file opened', async () => {
      await mountWithFocus([asset('new', 'cutout.png', 'image')])
      expect(viewerTitle()).toBe('cutout.png')
      expect(document.querySelector('[data-testid="assets-not-found"]')).toBeNull()
    })

    it('shows the load error instead of a note when the Cloud list fails', async () => {
      listAssets.mockRejectedValue(new Error('offline'))
      getAuthStatus.mockResolvedValue({ signedIn: true })
      const installationStore = useInstallationStore()
      installationStore.installations = [cloudBuild('cloud')]
      installationStore.loading = false
      const wrapper = mount(AssetsView, { attachTo: page, props: { focusName: 'cutout.png' } })
      await flushPromises()

      expect(wrapper.get('[data-testid="assets-empty"] h2').text()).toBe("Couldn't load assets")
      expect(wrapper.find('[data-testid="assets-not-found"]').exists()).toBe(false)
    })

    it('lets go of the file when Comfy Cloud cannot list it, and says why', async () => {
      getAuthStatus.mockResolvedValue({ signedIn: false })
      listAssets.mockResolvedValue([asset('new', 'cutout.png', 'image')])
      const installationStore = useInstallationStore()
      installationStore.installations = [cloudBuild('cloud')]
      installationStore.loading = false
      const signedOut = mount(AssetsView, { attachTo: page, props: { focusName: 'cutout.png' } })
      await flushPromises()

      expect(signedOut.get('[data-testid="assets-empty"] h2').text()).toBe(
        'Log in to see your assets'
      )
      await signInWith([asset('new', 'cutout.png', 'image')])
      expect(assetNames(signedOut)).toEqual(['cutout.png'])
      expect(viewer(), 'the file is not opened later').toBeNull()
      signedOut.unmount()

      installationStore.installations = [localBuild('lab')]
      const noCloudBuild = mount(AssetsView, { attachTo: page, props: { focusName: 'cutout.png' } })
      await flushPromises()
      expect(noCloudBuild.get('[data-testid="assets-empty"] h2').text()).toBe(
        'This workspace has no Comfy Cloud build'
      )
      installationStore.installations = [cloudBuild('cloud')]
      await flushPromises()
      expect(assetNames(noCloudBuild)).toEqual(['cutout.png'])
      expect(viewer(), 'the file is not opened later').toBeNull()
    })

    it('remembers a place the user picks after that', async () => {
      const wrapper = await mountWithFocus([])

      await choose(wrapper, 'lab')
      await choose(wrapper, 'cloud')

      expect(window.localStorage.getItem('comfy.desktop.assets.place')).toBe('cloud')
    })
  })

  it('switches to the builds of the workspace the user moves to', async () => {
    listAssets.mockResolvedValue([asset('t1', 'team.png', 'image')])
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image')], {
      builds: [localBuild('lab', 'Video Lab'), teamBuild(cloudBuild('team-cloud', 'Team Cloud'))]
    })

    useAuthStore().status = { signedIn: true, workspaceId: 'team-b' }
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(listAssets).toHaveBeenCalledExactlyOnceWith('team-cloud', FIRST_PAGE)
    expect(assetNames(wrapper)).toEqual(['team.png'])
  })

  it("moves the Cloud session to the picked Cloud build's workspace before listing its assets", async () => {
    const wrapper = await mountAssets([], {
      builds: [teamBuild(cloudBuild('team-cloud', 'Team Cloud'))]
    })
    useAuthStore().status = { signedIn: true, workspaceId: 'me', workspaceType: 'personal' }
    await flushPromises()
    listAssets.mockImplementation(async () =>
      useAuthStore().status.workspaceId === 'team-b' ? [asset('t1', 'team.png', 'image')] : []
    )

    useDashboardScopeStore().selectWorkspace('team-b')
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith('team-b', 'chosen')
    expect(assetNames(wrapper), "the team's files, not the personal workspace's").toEqual([
      'team.png'
    ])
  })

  it('lists the selected workspace assets through the same shared Cloud installation', async () => {
    signedInToPersonalWithTeamDashboard()
    const cloud = { ...cloudBuild('cloud', 'Comfy Cloud'), sourceId: 'cloud' }
    listAssets.mockImplementation(async () => [
      asset('current', `${useAuthStore().status.workspaceId}.png`, 'image')
    ])
    const wrapper = await mountAssets([], { builds: [cloud] })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith('team-b', 'restored')
    expect(assetNames(wrapper)).toEqual(['team-b.png'])

    useDashboardScopeStore().selectWorkspace('personal')
    await flushPromises()

    expect(switchWorkspace).toHaveBeenLastCalledWith('me', 'chosen')
    expect(assetNames(wrapper)).toEqual(['me.png'])
    expect(listAssets).toHaveBeenLastCalledWith('cloud', FIRST_PAGE)
  })

  it("says the load failed instead of showing another workspace's files when the personal workspace is unknown", async () => {
    listAssets.mockResolvedValue([asset('t1', 'team.png', 'image')])
    listWorkspaces.mockResolvedValue([{ id: 'team-b', name: 'Team B', type: 'team' }])
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud', 'Comfy Cloud')] })
    useAuthStore().status = { signedIn: true, workspaceId: 'team-b', workspaceType: 'team' }
    await flushPromises()
    useDashboardScopeStore().selectWorkspace('personal')
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(listAssets).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="assets-empty"]').text()).toContain("Couldn't load assets")
  })

  it('does not list Cloud files with a session tied to no known workspace', async () => {
    listAssets.mockResolvedValue([asset('x1', 'unknown.png', 'image')])
    listWorkspaces.mockResolvedValue([{ id: 'team-b', name: 'Team B', type: 'team' }])
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud', 'Comfy Cloud')] })
    useAuthStore().status = { signedIn: true }
    await flushPromises()

    expect(listAssets).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="assets-empty"]').text()).toContain("Couldn't load assets")
  })

  it("reopens on a saved workspace's Cloud build without treating the move there as the user's choice", async () => {
    signedInToPersonalWithTeamDashboard()
    listAssets.mockResolvedValue([asset('t1', 'team.png', 'image')])

    const wrapper = await mountAssets([], {
      builds: [teamBuild(cloudBuild('team-cloud', 'Team Cloud'))]
    })

    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Comfy Cloud')
    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith('team-b', 'restored')
    expect(assetNames(wrapper)).toEqual(['team.png'])
  })

  it("says the load failed when the session could not move to the build's workspace, and Refresh moves it as the user's choice", async () => {
    signedInToPersonalWithTeamDashboard()
    listAssets.mockResolvedValue([asset('t1', 'team.png', 'image')])
    switchWorkspace.mockResolvedValueOnce({
      signedIn: true,
      workspaceId: 'me',
      workspaceType: 'personal',
      workspaceSwitchFailure: 'retryable'
    })
    const wrapper = await mountAssets([], {
      builds: [teamBuild(cloudBuild('team-cloud', 'Team Cloud'))]
    })

    expect(listAssets, "the personal workspace's files are not listed").not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="assets-empty"]').text()).toContain("Couldn't load assets")

    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await flushPromises()

    expect(switchWorkspace.mock.calls).toEqual([
      ['team-b', 'restored'],
      ['team-b', 'chosen']
    ])
    expect(assetNames(wrapper)).toEqual(['team.png'])
  })

  it("moves the session to a Cloud build's workspace as the user's choice when they pick the build", async () => {
    signedInToPersonalWithTeamDashboard()
    listAssets.mockResolvedValue([asset('t1', 'team.png', 'image')])
    const wrapper = await mountAssets([], {
      builds: [
        teamBuild(localBuild('team-lab', 'Team Lab', { lastLaunchedAt: 5 })),
        teamBuild(cloudBuild('team-cloud', 'Team Cloud'))
      ]
    })
    expect(wrapper.get('[data-testid="assets-build-picker"]').text()).toBe('Team Lab')
    expect(switchWorkspace, 'a local build needs no workspace').not.toHaveBeenCalled()

    await openBuildPicker(wrapper)
    await pickBuild('cloud')

    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith('team-b', 'chosen')
    expect(assetNames(wrapper)).toEqual(['team.png'])
  })

  it('clears the previous workspace assets while the new workspace loads', async () => {
    listAssets.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image')], {
      builds: [localBuild('lab'), teamBuild(cloudBuild('team-cloud'))]
    })

    useAuthStore().status = { signedIn: true, workspaceId: 'team-b' }
    await flushPromises()

    expect(wrapper.find('[data-testid="assets-grid"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assets-skeleton"]').exists()).toBe(true)
  })

  it('says nothing matches when a search hides every asset', async () => {
    const wrapper = await mountAssets([asset('a', 'forest.png', 'image')])

    await wrapper.get('input').setValue('zzz')

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assets-no-matches"]').text()).toContain('Nothing matches')
    )
    expect(wrapper.get('[data-testid="assets-no-matches"]').text()).toContain(
      'No assets match “zzz”.'
    )
    await wrapper.get('[data-testid="assets-clear-search"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assets-grid"]').exists()).toBe(true))
  })

  it('reports a failed load', async () => {
    const wrapper = await mountAssets(Promise.reject(new Error('disk')))

    expect(wrapper.get('[data-testid="assets-empty"]').text()).toContain("Couldn't load assets")
  })

  it('opens the asset menu on right-click instead of the browser menu, with actions for a file on this computer', async () => {
    const wrapper = await mountAssets([{ ...picture('b', 300), name: 'b.png' }])

    const event = await rightClick(wrapper.get('[data-testid="asset-b"]').element)

    expect(event.defaultPrevented, 'the browser menu with Save Image does not open').toBe(true)
    expect(menuLabels()).toEqual(['Open', 'Show in Finder', 'Copy', 'Delete'])
    await pickMenuItem('reveal')
    expect(revealAsset).toHaveBeenCalledExactlyOnceWith('local', 'b')
    await rightClick(wrapper.get('[data-testid="asset-b"]').element)
    await pickMenuItem('open')
    expect(openAsset).toHaveBeenCalledExactlyOnceWith('local', 'b')
  })

  it('offers only Download and Copy for a Cloud file, from the more actions button', async () => {
    const wrapper = await mountAssets()
    await signInWith([picture('c', 300)])

    await wrapper.get('[data-testid="asset-more-c"]').trigger('click')
    await flushPromises()

    expect(menuLabels()).toEqual(['Download', 'Copy'])
    await pickMenuItem('download')
    expect(downloadAsset).toHaveBeenCalledExactlyOnceWith('cloud', 'c', 'c.svg')
  })

  it('asks before moving a file to the Trash, then takes its card off the page', async () => {
    trashAsset.mockResolvedValue(true)
    const wrapper = await mountAssets([picture('keep', 300), picture('gone', 300)])

    confirm.mockResolvedValueOnce(false)
    await rightClick(wrapper.get('[data-testid="asset-gone"]').element)
    await pickMenuItem('delete')
    expect(trashAsset, 'nothing is deleted when the user cancels').not.toHaveBeenCalled()

    confirm.mockResolvedValueOnce(true)
    listLocalAssets.mockResolvedValue([picture('keep', 300)])
    await rightClick(wrapper.get('[data-testid="asset-gone"]').element)
    await pickMenuItem('delete')

    expect(confirm.mock.calls[1]![0]).toMatchObject({
      title: 'Delete gone.svg?',
      message: 'It moves to the Trash.',
      confirmStyle: 'danger'
    })
    expect(trashAsset).toHaveBeenCalledExactlyOnceWith('local', 'gone')
    expect(assetNames(wrapper)).toEqual(['keep.svg'])
    await vi.waitFor(() =>
      expect(listLocalAssets, 'the folder is read again').toHaveBeenCalledTimes(2)
    )
  })

  it('tells the user when a picture could not be copied', async () => {
    copyAsset.mockResolvedValue(false)
    const wrapper = await mountAssets([picture('b', 300)])

    await rightClick(wrapper.get('[data-testid="asset-b"]').element)
    await pickMenuItem('copy')

    expect(copyAsset).toHaveBeenCalledExactlyOnceWith('local', 'b')
    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't copy asset",
      message: 'b.svg'
    })
  })

  it('opens a picture full size when its card is clicked, and puts focus back on the card when Escape closes it', async () => {
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', {
        previewUrl: 'comfy-output://file/full',
        thumbnailUrl: 'comfy-output://file/full?thumbnail=1'
      })
    ])
    const card = wrapper.get('[data-testid="asset-open-/out/forest.png"]')

    await card.trigger('click')
    await flushPromises()

    expect(viewerTitle()).toBe('forest.png')
    expect(
      viewer()!.querySelector('[data-testid="output-detail-image"]')!.getAttribute('src')
    ).toBe('comfy-output://file/full')

    await press('Escape')

    expect(viewer()).toBeNull()
    expect(document.activeElement).toBe(card.element)
  })

  it('fills the window with the viewer and keeps its close button inside it', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()

    const box = viewer()!.getBoundingClientRect()
    expect(box.width).toBeGreaterThan(window.innerWidth - 24)
    expect(box.height).toBeGreaterThan(window.innerHeight - 24)

    const close = viewer()!
      .querySelector('[data-testid="output-detail-close"]')!
      .getBoundingClientRect()
    expect(close.right, 'the close button sits inside the viewer').toBeLessThanOrEqual(box.right)
    expect(close.top).toBeGreaterThanOrEqual(box.top)
  })

  it('puts the round close button in the Details header, just after More, and nowhere on the picture', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()

    const stage = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-stage"]')!
    const header = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-header"]')!
    const more = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-more"]')!
    const button = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-close"]')!
    expect(header.contains(button), 'the close button belongs to the Details header').toBe(true)
    expect(stage.contains(button), 'the picture area has no close button').toBe(false)

    const close = button.getBoundingClientRect()
    const beside = more.getBoundingClientRect()
    expect(close.width).toBe(28)
    expect(close.height).toBe(28)
    expect(getComputedStyle(button).borderRadius).not.toBe('0px')
    expect(close.left - beside.right, 'close sits right after More').toBe(2)
    expect(close.top + close.height / 2).toBeCloseTo(beside.top + beside.height / 2, 0)
    expect(button.getAttribute('aria-label')).toBe('Close')

    button.click()
    await flushPromises()
    expect(viewer()).toBeNull()
  })

  it('offers zoom for a picture only, not for a video, a sound, a 3D file or a file with no viewer', async () => {
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', { previewUrl: 'comfy-output://forest' }),
      asset('/out/surfer.mp4', 'surfer.mp4', 'video', { previewUrl: 'comfy-output://surfer' }),
      asset('/out/voice.wav', 'voice.wav', 'audio', { previewUrl: 'comfy-output://voice' }),
      asset('/out/bust.glb', 'bust.glb', '3d'),
      asset('/out/notes.txt', 'notes.txt', null),
      asset('/out/broken.png', 'broken.png', 'image')
    ])
    const zoom = (): Element | null => viewer()!.querySelector('[data-testid="output-detail-zoom"]')

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()
    expect(zoom(), 'a picture has zoom').not.toBeNull()
    expect(shownText(zoom())).toBe('Fit')

    const shown: Record<string, boolean> = {}
    for (const name of ['surfer.mp4', 'voice.wav', 'bust.glb', 'notes.txt', 'broken.png']) {
      await press('ArrowRight')
      expect(viewerTitle()).toBe(name)
      shown[name] = zoom() !== null
    }
    expect(shown).toEqual({
      'surfer.mp4': false,
      'voice.wav': false,
      'bust.glb': false,
      'notes.txt': false,
      'broken.png': false
    })

    await press('ArrowRight')
    expect(viewerTitle()).toBe('forest.png')
    expect(zoom(), 'zoom comes back with the picture').not.toBeNull()
  })

  it('hides every Details row a file has no value for and never shows its path on disk', async () => {
    const file = '/Users/me/output/2026-11/bare.png'
    const wrapper = await mountAssets([
      asset(file, 'bare.png', 'image', { sizeBytes: 2048, width: null, height: null })
    ])

    await wrapper.get(`[data-testid="asset-open-${file}"]`).trigger('click')
    await flushPromises()

    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-subtitle"]'))).toBe(
      'Image'
    )
    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-facts"]'))).toBe(
      'PNG 2 KB'
    )
    expect(viewer()!.innerHTML).not.toContain('/Users/me')
    const panel = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-panel"]')!
    const emptyRows = [...panel.querySelectorAll<HTMLElement>('p, span, h2')].filter(
      (row) => row.children.length === 0 && !row.classList.contains('sr-only') && !shownText(row)
    )
    expect(emptyRows, 'no row is left on screen without a value').toEqual([])
  })

  it('steps through the files in page order with the arrow keys and the filmstrip', async () => {
    const wrapper = await mountAssets([
      asset('new', 'new.png', 'image', { createdAt: '2026-11-03T00:00:00Z' }),
      asset('mid', 'mid.png', 'image', { createdAt: '2026-11-02T00:00:00Z' }),
      asset('old', 'old.png', 'image', { createdAt: '2026-11-01T00:00:00Z' })
    ])

    await wrapper.get('[data-testid="asset-open-mid"]').trigger('click')
    await flushPromises()
    expect(viewerTitle()).toBe('mid.png')

    await press('ArrowRight')
    expect(viewerTitle()).toBe('old.png')

    await press('ArrowRight')
    expect(viewerTitle(), 'the last file wraps round to the first').toBe('new.png')

    await press('ArrowLeft')
    expect(viewerTitle()).toBe('old.png')

    document.querySelector<HTMLElement>('[data-testid="output-detail-thumb-1"]')!.click()
    await flushPromises()
    expect(viewerTitle()).toBe('mid.png')
  })

  it('heads the panel with the type, when the file was made, and its format, size and pixels', async () => {
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', {
        createdAt: '2026-11-03T08:00:00Z',
        width: 960,
        height: 645,
        sizeBytes: 3 * 1024 * 1024
      })
    ])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()

    const subtitle = shownText(viewer()!.querySelector('[data-testid="output-detail-subtitle"]'))
    expect(subtitle).toMatch(/^Image · Created /)
    const createdAt = new Date('2026-11-03T08:00:00Z')
    expect(subtitle, 'the date shows hour and minute, not seconds').toContain(
      createdAt.toLocaleString('en', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      })
    )
    expect(subtitle).not.toMatch(/:\d\d:\d\d/)
    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-facts"]'))).toBe(
      'PNG 960 × 645 3.0 MB'
    )
  })

  it('says an uploaded input was imported rather than created', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await signInWith([
      asset('c', 'reference.png', 'image', { tags: ['input'], createdAt: '2026-11-03T08:00:00Z' })
    ])

    await wrapper.get('[data-testid="asset-open-c"]').trigger('click')
    await flushPromises()

    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-subtitle"]'))).toMatch(
      /^Image · Imported /
    )
  })

  it('leaves out the facts an audio or 3D file does not have, without empty rows', async () => {
    const wrapper = await mountAssets([
      asset('/out/voice.wav', 'voice.wav', 'audio', { width: 0, height: 0 }),
      asset('/out/bust.glb', 'bust.glb', '3d', { sizeBytes: null })
    ])

    await wrapper.get('[data-testid="asset-open-/out/voice.wav"]').trigger('click')
    await flushPromises()
    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-subtitle"]'))).toBe(
      'Audio'
    )
    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-facts"]'))).toBe(
      'WAV 1 KB'
    )

    await press('ArrowRight')
    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-facts"]'))).toBe('GLB')
  })

  it('titles the panel Details, with More and Close at its top right', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()

    const header = viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-header"]')!
    expect(shownText(header)).toBe('Details')
    const buttons = [...header.querySelectorAll('button')].map((button) =>
      button.getAttribute('aria-label')
    )
    expect(buttons).toEqual(['More actions', 'Close'])
  })

  it('offers the card actions the panel has no button for under More, and runs them on the shown file', async () => {
    copyAsset.mockResolvedValue(true)
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', { previewUrl: 'comfy-output://forest' })
    ])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()
    viewer()!
      .querySelector<HTMLElement>('[data-testid="output-detail-more"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()

    const choices = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(choices.map((choice) => choice.textContent?.trim())).toEqual(['Open', 'Copy', 'Delete'])
    choices[1]!.click()
    await flushPromises()

    expect(copyAsset).toHaveBeenCalledExactlyOnceWith('local', '/out/forest.png')
  })

  it('shows no More button for a Cloud file whose only action is the Download button', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await signInWith([asset('c', 'clip.mp4', 'video')])

    await wrapper.get('[data-testid="asset-open-c"]').trigger('click')
    await flushPromises()

    expect(viewer()!.querySelector('[data-testid="output-detail-more"]')).toBeNull()
    expect(viewer()!.querySelector('[data-testid="output-detail-close"]')).not.toBeNull()
  })

  it('plays a video in the viewer with its controls', async () => {
    const wrapper = await mountAssets([
      asset('clip', 'surfer.mp4', 'video', { previewUrl: 'comfy-output://file/surfer' })
    ])

    await wrapper.get('[data-testid="asset-open-clip"]').trigger('click')
    await flushPromises()

    const video = viewer()!.querySelector<HTMLVideoElement>('[data-testid="output-detail-video"]')!
    expect(video.getAttribute('src')).toBe('comfy-output://file/surfer')
    expect(video.controls).toBe(true)
  })

  it('names the folder and the build of a file on this computer, never its path, and shows it in Finder', async () => {
    const file = '/Users/me/output/2026-11/forest.png'
    const wrapper = await mountAssets([asset(file, 'forest.png', 'image')], {
      builds: [localBuild('lab', 'Video Lab')]
    })

    await wrapper.get(`[data-testid="asset-open-${file}"]`).trigger('click')
    await flushPromises()

    expect(shownText(viewer()!.querySelector('[data-testid="output-detail-saved-in"]'))).toBe(
      'SAVED IN Video Lab 2026-11'
    )
    expect(viewer()!.innerHTML).not.toContain('/Users/me')
    const show = viewer()!.querySelector<HTMLElement>(
      '[data-testid="output-detail-show-in-folder"]'
    )!
    expect(show.textContent?.trim()).toBe('Show in Finder')
    show.click()
    expect(revealAsset).toHaveBeenCalledExactlyOnceWith('local', file)
  })

  it('does not say where a Cloud file is saved in the viewer', async () => {
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await signInWith([asset('c', 'cloud.png', 'image')])

    await wrapper.get('[data-testid="asset-open-c"]').trigger('click')
    await flushPromises()

    expect(viewer()!.querySelector('[data-testid="output-detail-saved-in"]')).toBeNull()
    expect(viewer()!.querySelector('[data-testid="output-detail-show-in-folder"]')).toBeNull()
  })

  it('gives a file on this computer only Show in Finder in the viewer, for the file it is showing', async () => {
    const wrapper = await mountAssets([
      asset('/out/surfer.mp4', 'surfer.mp4', 'video', { createdAt: '2026-11-02T00:00:00Z' }),
      asset('/out/forest.png', 'forest.png', 'image', { createdAt: '2026-11-01T00:00:00Z' })
    ])

    await wrapper.get('[data-testid="asset-open-/out/surfer.mp4"]').trigger('click')
    await flushPromises()
    await press('ArrowRight')
    expect(document.querySelector('[data-testid="output-detail-download"]')).toBeNull()
    document.querySelector<HTMLElement>('[data-testid="output-detail-show-in-folder"]')!.click()
    await flushPromises()

    expect(revealAsset).toHaveBeenCalledExactlyOnceWith('local', '/out/forest.png')
    expect(openAsset).not.toHaveBeenCalled()
  })

  it('gives a file at the top of the disk Show in Finder in the viewer, even with no folder to show', async () => {
    const wrapper = await mountAssets([asset('/forest.png', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-/forest.png"]').trigger('click')
    await flushPromises()

    expect(viewer()!.querySelector('[data-testid="output-detail-download"]')).toBeNull()
    viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-show-in-folder"]')!.click()
    expect(revealAsset).toHaveBeenCalledExactlyOnceWith('local', '/forest.png')
  })

  it('tells the user when Show in Finder cannot find the file', async () => {
    revealAsset.mockResolvedValue(false)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await wrapper.get('[data-testid="asset-open-/out/forest.png"]').trigger('click')
    await flushPromises()
    viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-show-in-folder"]')!.click()
    await flushPromises()

    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't open asset",
      message: 'forest.png'
    })
  })

  it('gives a 3D file on this computer only Show in Finder in the viewer', async () => {
    const wrapper = await mountAssets([asset('/out/mesh.glb', 'mesh.glb', '3d')])

    await wrapper.get('[data-testid="asset-open-/out/mesh.glb"]').trigger('click')
    await flushPromises()

    expect(document.querySelector('[data-testid="output-detail-download"]')).toBeNull()
    expect(document.querySelector('[data-testid="output-detail-show-in-folder"]')).not.toBeNull()
  })
})

describe('AssetsView image zoom', () => {
  const BIG_WIDTH = 4000
  const BIG_HEIGHT = 3000

  function bigPicture(id: string): AssetSummary {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${BIG_WIDTH}" height="${BIG_HEIGHT}"><rect width="100%" height="100%" fill="teal"/></svg>`
    return asset(id, `${id}.svg`, 'image', {
      previewUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`
    })
  }

  function stage(): HTMLElement {
    return viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-viewport"]')!
  }

  function image(): HTMLElement {
    return viewer()!.querySelector<HTMLElement>('[data-testid="output-detail-image"]')!
  }

  function zoomLabel(): string {
    return shownText(viewer()!.querySelector('[data-testid="output-detail-zoom"]'))
  }

  function pictureBox(): { left: number; top: number; width: number; height: number } {
    const shown = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(
      image().style.transform
    )
    expect(shown, 'the picture is placed by a transform').not.toBeNull()
    const [, x, y, scale] = shown!.map(Number)
    const box = stage().getBoundingClientRect()
    return {
      left: box.left + x!,
      top: box.top + y!,
      width: BIG_WIDTH * scale!,
      height: BIG_HEIGHT * scale!
    }
  }

  function shownScale(): number {
    return pictureBox().width / BIG_WIDTH
  }

  function pictureSpot(x: number, y: number): { u: number; v: number } {
    const box = pictureBox()
    return { u: (x - box.left) / box.width, v: (y - box.top) / box.height }
  }

  function spotOnPicture(u: number, v: number): { x: number; y: number } {
    const box = pictureBox()
    return { x: Math.round(box.left + box.width * u), y: Math.round(box.top + box.height * v) }
  }

  function spotOnStage(u: number, v: number): { x: number; y: number } {
    const box = stage().getBoundingClientRect()
    return { x: box.left + box.width * u, y: box.top + box.height * v }
  }

  async function openBig(wrapper: Awaited<ReturnType<typeof mountAssets>>): Promise<void> {
    await wrapper.get('[data-testid="asset-open-big"]').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(image().style.transform).toContain('scale('))
  }

  async function wheel(x: number, y: number, deltaY: number, ctrlKey = false): Promise<void> {
    stage().dispatchEvent(
      new WheelEvent('wheel', {
        clientX: x,
        clientY: y,
        deltaY,
        ctrlKey,
        bubbles: true,
        cancelable: true
      })
    )
    await flushPromises()
  }

  async function drag(from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> {
    const target = stage()
    const pointer = { pointerId: 1, button: 0, bubbles: true, cancelable: true }
    target.dispatchEvent(
      new PointerEvent('pointerdown', { ...pointer, clientX: from.x, clientY: from.y })
    )
    target.dispatchEvent(
      new PointerEvent('pointermove', {
        ...pointer,
        clientX: from.x + by.x / 2,
        clientY: from.y + by.y / 2
      })
    )
    target.dispatchEvent(
      new PointerEvent('pointermove', {
        ...pointer,
        clientX: from.x + by.x,
        clientY: from.y + by.y
      })
    )
    target.dispatchEvent(
      new PointerEvent('pointerup', { ...pointer, clientX: from.x + by.x, clientY: from.y + by.y })
    )
    await flushPromises()
  }

  async function doubleClick(x: number, y: number): Promise<void> {
    stage().dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true }))
    await flushPromises()
  }

  it('zooms with the wheel and a pinch around the point under the cursor, and shows the live percentage', async () => {
    const wrapper = await mountAssets([bigPicture('big')])
    await openBig(wrapper)
    expect(zoomLabel()).toBe('Fit')
    const fitScale = shownScale()

    const at = spotOnPicture(0.3, 0.4)
    const before = pictureSpot(at.x, at.y)
    await wheel(at.x, at.y, -200)

    expect(shownScale()).toBeGreaterThan(fitScale)
    expect(zoomLabel()).toBe(`${Math.round(shownScale() * 100)}%`)
    expect(pictureBox().width, 'the picture now runs past the stage sideways').toBeGreaterThan(
      stage().getBoundingClientRect().width
    )
    expect(pictureSpot(at.x, at.y).u, 'the same spot stays under the cursor').toBeCloseTo(
      before.u,
      2
    )

    const pinched = shownScale()
    await wheel(at.x, at.y, -20, true)
    expect(shownScale(), 'a pinch zooms in too').toBeGreaterThan(pinched)

    await wheel(at.x, at.y, 5000)
    expect(zoomLabel(), 'zooming out stops at Fit').toBe('Fit')
    expect(shownScale()).toBeCloseTo(fitScale, 5)

    for (let turn = 0; turn < 10; turn++) await wheel(at.x, at.y, -2000)
    expect(zoomLabel(), 'zoom stops at 800%').toBe('800%')
  })

  it('pans a zoomed picture by dragging it, and does not move a fitted one', async () => {
    const wrapper = await mountAssets([bigPicture('big')])
    await openBig(wrapper)
    const middle = spotOnStage(0.5, 0.5)

    expect(stage().className).not.toContain('cursor-grab')
    const fitted = pictureBox()
    await drag(middle, { x: -120, y: -60 })
    expect(pictureBox().left).toBe(fitted.left)
    expect(pictureBox().top).toBe(fitted.top)

    await doubleClick(middle.x, middle.y)
    expect(zoomLabel()).toBe('100%')
    expect(stage().className).toContain('cursor-grab')
    const zoomed = pictureBox()
    await drag(middle, { x: -120, y: -60 })
    expect(pictureBox().left).toBeCloseTo(zoomed.left - 120, 0)
    expect(pictureBox().top).toBeCloseTo(zoomed.top - 60, 0)
    expect(stage().className, 'the hand opens again when the drag ends').not.toContain(
      'cursor-grabbing'
    )

    await drag(middle, { x: 100_000, y: 100_000 })
    expect(pictureBox().left, 'the picture is not dragged off the stage').toBeCloseTo(
      stage().getBoundingClientRect().left,
      0
    )
  })

  it('toggles Fit and 100% around the clicked point with a double-click', async () => {
    const wrapper = await mountAssets([bigPicture('big')])
    await openBig(wrapper)

    const at = spotOnPicture(0.35, 0.45)
    const before = pictureSpot(at.x, at.y)
    await doubleClick(at.x, at.y)
    expect(zoomLabel()).toBe('100%')
    expect(shownScale()).toBeCloseTo(1, 5)
    const after = pictureSpot(at.x, at.y)
    expect(after.u).toBeCloseTo(before.u, 2)
    expect(after.v).toBeCloseTo(before.v, 2)

    await doubleClick(at.x, at.y)
    expect(zoomLabel()).toBe('Fit')
  })

  it('zooms in with plus or equals, out with minus, back to Fit with zero, and still steps with the arrows', async () => {
    const wrapper = await mountAssets([bigPicture('big'), picture('next', 300)])
    await openBig(wrapper)
    const fitScale = shownScale()

    await press('+')
    const once = shownScale()
    expect(once).toBeGreaterThan(fitScale)
    await press('=')
    expect(shownScale()).toBeGreaterThan(once)
    await press('-')
    expect(shownScale()).toBeCloseTo(once, 5)
    expect(zoomLabel()).toMatch(/^\d+%$/)
    await press('0')
    expect(zoomLabel()).toBe('Fit')

    await press('=')
    await press('ArrowRight')
    expect(viewerTitle()).toBe('next.svg')
    await press('ArrowLeft')
    expect(viewerTitle()).toBe('big.svg')
    await vi.waitFor(() => expect(image().style.transform).toContain('scale('))
    expect(zoomLabel(), 'another file opens fitted').toBe('Fit')

    await press('Escape')
    expect(viewer()).toBeNull()
  })

  async function chooseZoom(label: string): Promise<void> {
    viewer()!
      .querySelector<HTMLElement>('[data-testid="output-detail-zoom"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    const choice = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.trim() === label
    )
    expect(choice, `the zoom menu offers ${label}`).toBeDefined()
    choice!.click()
    await flushPromises()
  }

  it('keeps a small picture at the 50% chosen in the menu when zooming out with minus or the wheel', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>'
    const wrapper = await mountAssets([
      asset('small', 'small.svg', 'image', {
        previewUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`
      })
    ])
    await wrapper.get('[data-testid="asset-open-small"]').trigger('click')
    await flushPromises()
    await vi.waitFor(() => expect(image().style.transform).toContain('scale(1)'))

    await chooseZoom('50%')
    expect(zoomLabel()).toBe('50%')

    await press('-')
    expect(zoomLabel(), 'minus does not jump the picture up to Fit').toBe('50%')
    const middle = spotOnStage(0.5, 0.5)
    await wheel(middle.x, middle.y, 400)
    expect(zoomLabel(), 'the wheel does not jump the picture up to Fit').toBe('50%')
  })

  it('keeps Fit when zero is pressed in the middle of a drag', async () => {
    const wrapper = await mountAssets([bigPicture('big')])
    await openBig(wrapper)
    const middle = spotOnStage(0.5, 0.5)
    await doubleClick(middle.x, middle.y)
    expect(zoomLabel()).toBe('100%')

    const pointer = { pointerId: 1, button: 0, bubbles: true, cancelable: true }
    stage().dispatchEvent(
      new PointerEvent('pointerdown', { ...pointer, clientX: middle.x, clientY: middle.y })
    )
    await press('0')
    expect(zoomLabel()).toBe('Fit')
    stage().dispatchEvent(
      new PointerEvent('pointermove', { ...pointer, clientX: middle.x - 40, clientY: middle.y })
    )
    await flushPromises()
    expect(zoomLabel(), 'moving the pointer does not bring the old zoom back').toBe('Fit')
    stage().dispatchEvent(
      new PointerEvent('pointerup', { ...pointer, clientX: middle.x - 40, clientY: middle.y })
    )
  })

  it('leaves a video, a sound and a 3D file alone on wheel, drag, double-click and zoom keys', async () => {
    const wrapper = await mountAssets([
      asset('/out/surfer.mp4', 'surfer.mp4', 'video', { previewUrl: 'comfy-output://surfer' }),
      asset('/out/voice.wav', 'voice.wav', 'audio', { previewUrl: 'comfy-output://voice' }),
      asset('/out/bust.glb', 'bust.glb', '3d')
    ])
    await wrapper.get('[data-testid="asset-open-/out/surfer.mp4"]').trigger('click')
    await flushPromises()

    for (const name of ['surfer.mp4', 'voice.wav', 'bust.glb']) {
      expect(viewerTitle()).toBe(name)
      const middle = spotOnStage(0.5, 0.5)
      const wheelEvent = new WheelEvent('wheel', {
        clientX: middle.x,
        clientY: middle.y,
        deltaY: -400,
        bubbles: true,
        cancelable: true
      })
      stage().dispatchEvent(wheelEvent)
      expect(wheelEvent.defaultPrevented, `${name} lets the wheel through`).toBe(false)
      await doubleClick(middle.x, middle.y)
      await press('=')
      expect(stage().className).not.toContain('cursor-grab')
      expect(viewer()!.querySelector('[data-testid="output-detail-zoom"]')).toBeNull()
      expect(viewer()!.querySelector('[data-testid="output-detail-image"]')).toBeNull()
      await press('ArrowRight')
    }
  })
})

describe('AssetsView Open workflow', () => {
  function workflowButton(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid="output-detail-workflow"]')
  }

  async function openViewer(
    wrapper: Awaited<ReturnType<typeof mountAssets>>,
    id: string
  ): Promise<void> {
    const checksBefore = hasAssetWorkflow.mock.calls.length
    await wrapper.get(`[data-testid="asset-open-${id}"]`).trigger('click')
    await flushPromises()
    await vi.waitFor(() => {
      const waitsForCheck = workflowButton()?.classList.contains('invisible') === true
      if (waitsForCheck && hasAssetWorkflow.mock.calls.length === checksBefore) {
        throw new Error('the shown file has not been checked yet')
      }
    })
    await flushPromises()
  }

  it('opens the workflow of a file in a build folder in that build, and closes the viewer', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await openViewer(wrapper, '/out/forest.png')
    expect(hasAssetWorkflow).toHaveBeenCalledExactlyOnceWith('local', '/out/forest.png')
    expect(workflowButton()?.textContent?.trim()).toBe('Open workflow')
    workflowButton()!.click()
    await flushPromises()

    expect(openAssetWorkflow).toHaveBeenCalledExactlyOnceWith(
      'local',
      '/out/forest.png',
      'forest.png',
      'lab'
    )
    expect(viewer()).toBeNull()
  })

  function statusText(): string {
    return (
      document
        .querySelector('[data-testid="output-detail-workflow-status"]')
        ?.textContent?.trim() ?? ''
    )
  }

  it('turns Open workflow off at once, and says what it waits for only after 300 ms', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    let finish: (result: { opened: boolean }) => void = () => {}
    openAssetWorkflow.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [localBuild('lab', 'Lab')]
    })
    await openViewer(wrapper, '/out/forest.png')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      workflowButton()!.focus()
      workflowButton()!.click()
      await flushPromises()

      expect(workflowButton()?.getAttribute('aria-disabled')).toBe('true')
      expect(getComputedStyle(workflowButton()!).opacity, 'looks like a disabled button').toBe(
        '0.5'
      )
      expect(workflowButton()?.textContent?.trim()).toBe('Open workflow')
      expect(workflowButton()?.hasAttribute('aria-busy')).toBe(false)
      workflowButton()!.click()
      expect(openAssetWorkflow).toHaveBeenCalledOnce()

      await vi.advanceTimersByTimeAsync(299)
      expect(workflowButton()?.textContent?.trim()).toBe('Open workflow')
      await vi.advanceTimersByTimeAsync(1)
      expect(workflowButton()?.textContent?.trim()).toBe('Starting Lab…')
      expect(workflowButton()?.getAttribute('aria-busy')).toBe('true')
      expect(statusText()).toBe('Starting Lab…')
      expect(document.activeElement, 'focus stays on the busy button').toBe(workflowButton())

      useSessionStore().runningInstances.set('lab', {} as never)
      await flushPromises()
      expect(workflowButton()?.textContent?.trim()).toBe('Opening…')
      expect(viewer()).not.toBeNull()

      finish({ opened: true })
      await flushPromises()
      expect(viewer()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never shows the busy label when the workflow opens within 300 ms', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    let finish: (result: { opened: boolean }) => void = () => {}
    openAssetWorkflow.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])
    await openViewer(wrapper, '/out/forest.png')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      workflowButton()!.click()
      await vi.advanceTimersByTimeAsync(200)
      expect(workflowButton()?.textContent?.trim()).toBe('Open workflow')
      expect(statusText()).toBe('')
      finish({ opened: true })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(200)

      expect(viewer()).toBeNull()
      expect(statusText()).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says it opens in Comfy Cloud for a Cloud file', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    openAssetWorkflow.mockReturnValue(new Promise(() => {}))
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await signInWith([asset('c', 'cloud.png', 'image')])
    await openViewer(wrapper, 'c')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      workflowButton()!.click()
      await vi.advanceTimersByTimeAsync(300)

      expect(workflowButton()?.textContent?.trim()).toBe('Opening in Comfy Cloud…')
    } finally {
      vi.useRealTimers()
    }
  })

  it('never opens a file twice, closes the viewer only for the shown file, and tells about every failed open', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const finishes: ((result: { opened: boolean; error?: string }) => void)[] = []
    openAssetWorkflow.mockImplementation(() => new Promise((resolve) => finishes.push(resolve)))
    const wrapper = await mountAssets([
      asset('/out/a.png', 'a.png', 'image', { createdAt: '2026-11-02T00:00:00Z' }),
      asset('/out/b.png', 'b.png', 'image', { createdAt: '2026-11-01T00:00:00Z' })
    ])
    await openViewer(wrapper, '/out/a.png')
    workflowButton()!.click()
    await flushPromises()

    await press('ArrowRight')
    await vi.waitFor(() => expect(hasAssetWorkflow).toHaveBeenCalledTimes(2))
    await flushPromises()
    workflowButton()!.click()
    await flushPromises()
    await press('ArrowLeft')
    workflowButton()!.click()
    await flushPromises()
    expect(openAssetWorkflow).toHaveBeenCalledTimes(2)

    finishes[1]!({ opened: true })
    await flushPromises()
    expect(viewer(), 'b opened while a is shown, so the viewer stays').not.toBeNull()
    expect(alert).not.toHaveBeenCalled()

    finishes[0]!({ opened: false, error: 'Lab did not start.' })
    await flushPromises()
    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: expect.any(String),
      message: 'Lab did not start.'
    })
    expect(viewer()).not.toBeNull()
  })

  it('brings Open workflow back and keeps the viewer open when the workflow does not open', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    openAssetWorkflow.mockResolvedValueOnce({ opened: false, error: 'Lab did not start.' })
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await openViewer(wrapper, '/out/forest.png')
    workflowButton()!.click()
    await flushPromises()

    expect(alert).toHaveBeenCalledOnce()
    expect(viewer()).not.toBeNull()
    expect(workflowButton()?.textContent?.trim()).toBe('Open workflow')
    expect(workflowButton()?.hasAttribute('aria-disabled')).toBe(false)
    expect(
      document.querySelector('[data-testid="output-detail-workflow-status"]')?.textContent?.trim()
    ).toBe('')
  })

  it('turns the build menu into the busy button after you pick a build, and keeps focus on it', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    openAssetWorkflow.mockReturnValue(new Promise(() => {}))
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [sharedBuild('studio', 'Studio'), sharedBuild('lab', 'Lab')]
    })

    await openViewer(wrapper, '/out/forest.png')
    workflowButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    document.querySelectorAll<HTMLElement>('[role="menuitem"]')[1]!.click()
    await flushPromises()

    expect(workflowButton()?.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement, 'focus moves to the busy button, not out of the viewer').toBe(
      workflowButton()
    )
    await vi.waitFor(() => expect(workflowButton()?.textContent?.trim()).toBe('Starting Lab…'))
  })

  it('keeps the place of Open workflow while it checks the file, so the buttons do not move', async () => {
    let answer: (found: boolean) => void = () => {}
    hasAssetWorkflow.mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)))
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await openViewer(wrapper, '/out/forest.png')
    expect(workflowButton()?.classList.contains('invisible')).toBe(true)
    expect(workflowButton()?.getAttribute('aria-hidden')).toBe('true')
    answer(true)
    await flushPromises()

    expect(workflowButton()?.classList.contains('invisible')).toBe(false)
    expect(workflowButton()?.hasAttribute('disabled')).toBe(false)
  })

  it('does not check a 3D file, and keeps no place for Open workflow', async () => {
    const wrapper = await mountAssets([asset('/out/mesh.glb', 'mesh.glb', '3d')])

    await openViewer(wrapper, '/out/mesh.glb')

    expect(hasAssetWorkflow).not.toHaveBeenCalled()
    expect(workflowButton()).toBeNull()
  })

  it('opens a shared-folder file in the one build that saves there, with no menu', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [sharedBuild('studio', 'Studio')]
    })

    await openViewer(wrapper, '/out/forest.png')
    workflowButton()!.click()
    await flushPromises()

    expect(document.querySelector('[role="menuitem"]')).toBeNull()
    expect(openAssetWorkflow).toHaveBeenCalledExactlyOnceWith(
      'local',
      '/out/forest.png',
      'forest.png',
      'studio'
    )
  })

  it('does not check a shared-folder file when no build can open it', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: []
    })

    await openViewer(wrapper, '/out/forest.png')

    expect(hasAssetWorkflow).not.toHaveBeenCalled()
    expect(workflowButton()).toBeNull()
  })

  it('keeps the answer when the list reloads, so Open workflow does not flicker', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])
    await openViewer(wrapper, '/out/forest.png')

    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await flushPromises()

    expect(workflowButton()?.classList.contains('invisible')).toBe(false)
    expect(hasAssetWorkflow).toHaveBeenCalledOnce()
  })

  it('checks a file on this computer again when it was replaced at the same path', async () => {
    hasAssetWorkflow.mockResolvedValueOnce(false).mockResolvedValue(true)
    const wrapper = await mountAssets([
      asset('/out/forest.png', 'forest.png', 'image', {
        createdAt: '2026-11-01T00:00:00Z',
        sizeBytes: 1024
      })
    ])
    await openViewer(wrapper, '/out/forest.png')
    expect(workflowButton()?.classList.contains('invisible')).toBe(true)
    await press('Escape')

    listLocalAssets.mockReturnValue(
      Promise.resolve([
        asset('/out/forest.png', 'forest.png', 'image', {
          createdAt: '2026-11-02T00:00:00Z',
          sizeBytes: 2048
        })
      ])
    )
    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await flushPromises()
    await openViewer(wrapper, '/out/forest.png')

    expect(hasAssetWorkflow).toHaveBeenCalledTimes(2)
    expect(workflowButton()?.classList.contains('invisible')).toBe(false)
  })

  it('drops an answer that comes back after the place changed, and checks again there', async () => {
    const answers: ((found: boolean) => void)[] = []
    hasAssetWorkflow.mockImplementation(
      () => new Promise<boolean>((resolve) => answers.push(resolve))
    )
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [localBuild('lab'), localBuild('mine', 'My Local 1')]
    })
    await openViewer(wrapper, '/out/forest.png')
    await press('Escape')

    await openBuildPicker(wrapper)
    await pickBuild('mine')
    answers[0]!(false)
    await flushPromises()
    await openBuildPicker(wrapper)
    await pickBuild('lab')
    await openViewer(wrapper, '/out/forest.png')
    answers[1]!(true)
    await flushPromises()

    expect(hasAssetWorkflow).toHaveBeenCalledTimes(2)
    expect(workflowButton()?.classList.contains('invisible')).toBe(false)
  })

  it('checks only the file you stop on when you arrow through files', async () => {
    const wrapper = await mountAssets([
      asset('/out/a.png', 'a.png', 'image', { createdAt: '2026-11-03T00:00:00Z' }),
      asset('/out/b.png', 'b.png', 'image', { createdAt: '2026-11-02T00:00:00Z' }),
      asset('/out/c.png', 'c.png', 'image', { createdAt: '2026-11-01T00:00:00Z' })
    ])
    await wrapper.get('[data-testid="asset-open-/out/a.png"]').trigger('click')
    await flushPromises()

    await press('ArrowRight')
    await press('ArrowRight')
    await vi.waitFor(() => expect(hasAssetWorkflow).toHaveBeenCalled())

    expect(hasAssetWorkflow).toHaveBeenCalledExactlyOnceWith('local', '/out/c.png')
  })

  it('keeps an invisible place for Open workflow when the file holds no workflow, so the buttons do not move', async () => {
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await openViewer(wrapper, '/out/forest.png')

    expect(hasAssetWorkflow).toHaveBeenCalledOnce()
    expect(workflowButton()?.classList.contains('invisible')).toBe(true)
    expect(workflowButton()?.hasAttribute('disabled')).toBe(true)
  })

  it('checks the file again on the next open when the check failed', async () => {
    for (const failure of ['call', 'read'] as const) {
      hasAssetWorkflow.mockReset()
      if (failure === 'call') hasAssetWorkflow.mockRejectedValueOnce(new Error('token refresh'))
      else hasAssetWorkflow.mockResolvedValueOnce(null)
      hasAssetWorkflow.mockResolvedValue(true)
      const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

      await openViewer(wrapper, '/out/forest.png')
      expect(workflowButton()?.classList.contains('invisible'), failure).toBe(true)
      await press('Escape')
      expect(viewer()).toBeNull()
      await openViewer(wrapper, '/out/forest.png')

      expect(hasAssetWorkflow, failure).toHaveBeenCalledTimes(2)
      expect(workflowButton()?.classList.contains('invisible'), failure).toBe(false)
      await press('Escape')
      wrapper.unmount()
    }
  })

  it('asks which build to open a file in the shared folder in', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')], {
      builds: [sharedBuild('studio', 'Studio'), sharedBuild('lab', 'Lab')]
    })

    await openViewer(wrapper, '/out/forest.png')
    workflowButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    const choices = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    expect(choices.map((choice) => choice.textContent?.trim())).toEqual(['Studio', 'Lab'])
    expect(openAssetWorkflow).not.toHaveBeenCalled()
    choices[1]!.click()
    await flushPromises()

    expect(openAssetWorkflow).toHaveBeenCalledExactlyOnceWith(
      'local',
      '/out/forest.png',
      'forest.png',
      'lab'
    )
  })

  it('opens the workflow of a Cloud file in Comfy Cloud', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    window.localStorage.setItem('comfy.desktop.assets.place', 'cloud')
    const wrapper = await mountAssets([], { builds: [cloudBuild('cloud')] })
    await signInWith([asset('c', 'cloud.png', 'image')])

    await openViewer(wrapper, 'c')
    workflowButton()!.click()
    await flushPromises()

    expect(openAssetWorkflow).toHaveBeenCalledExactlyOnceWith('cloud', 'c', 'cloud.png', undefined)
  })

  it('says why the workflow did not open', async () => {
    hasAssetWorkflow.mockResolvedValue(true)
    openAssetWorkflow.mockResolvedValueOnce({ opened: false, error: 'Lab did not start.' })
    const wrapper = await mountAssets([asset('/out/forest.png', 'forest.png', 'image')])

    await openViewer(wrapper, '/out/forest.png')
    workflowButton()!.click()
    await flushPromises()

    expect(alert).toHaveBeenCalledExactlyOnceWith({
      title: "Couldn't open workflow",
      message: 'Lab did not start.'
    })
  })
})

describe('AssetsView Comfy Cloud pages', () => {
  interface PageRequest {
    offset: number
    after?: string
    limit: number
    order: string
    kind?: string
    search?: string
  }

  function output(index: number): AssetSummary {
    return index % 50 === 7
      ? asset(`c${index}`, `mesh-${index}.glb`, '3d')
      : asset(`c${index}`, `out-${index}.png`, 'image')
  }

  function outputPage(total: number, request: PageRequest): CloudAssetPage {
    const { offset, limit, kind, search } = request
    if (search) {
      const matches = Array.from({ length: total }, (_, i) => output(i)).filter(
        (candidate) =>
          candidate.name.toLowerCase().includes(search.toLowerCase()) &&
          (!kind || candidate.kind === kind)
      )
      return { assets: matches.slice(offset, offset + limit), total: matches.length }
    }
    if (kind) {
      const matches = Array.from({ length: total }, (_, i) => output(i)).filter(
        (candidate) => candidate.kind === kind
      )
      return { assets: matches.slice(offset, offset + limit), total: matches.length }
    }
    const length = Math.max(0, Math.min(limit, total - offset))
    const assets = Array.from({ length }, (_, i) => output(offset + i))
    const end = offset + length
    if (offset >= total && offset > 0) return { assets, total: null }
    if (end >= total) return { assets, total: end }
    return {
      assets,
      total: offset === 0 ? Math.min(total, 10_000) : null,
      ...(offset === 0 && total >= 10_000 && { totalIsLowerBound: true }),
      nextCursor: `cursor-${end}`
    }
  }

  function cloudOutputs(total: number): void {
    listAssets.mockImplementation(async (_id: string, request: PageRequest) =>
      outputPage(total, request)
    )
  }

  function asked(): PageRequest[] {
    return listAssets.mock.calls.map(([, request]) => request as PageRequest)
  }

  function timesAskedFor(offset: number): number {
    return asked().filter((request) => request.offset === offset).length
  }

  async function mountCloud(builds: Installation[] = [cloudBuild('cloud', 'Comfy Cloud')]) {
    const wrapper = await mountAssets([], { builds })
    useAuthStore().status = { signedIn: true, workspaceId: 'me', workspaceType: 'personal' }
    await flushPromises()
    return wrapper
  }

  async function goToPage(wrapper: Awaited<ReturnType<typeof mountAssets>>, page: number) {
    await wrapper.get(`[data-testid="assets-page-${page}"]`).trigger('click')
    await flushPromises()
  }

  async function nextPagePrefetched(offset: number): Promise<void> {
    await vi.waitFor(() => expect(timesAskedFor(offset)).toBe(1), { timeout: 3000 })
    await flushPromises()
  }

  it('asks Cloud for the first page and shows the pages under the gallery', async () => {
    cloudOutputs(1561)
    const wrapper = await mountCloud()

    expect(asked()[0]).toEqual(FIRST_PAGE)
    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    const pages = wrapper.get('[data-testid="assets-pagination"]')
    expect(shownText(pages.element)).toContain('1–100 of 1561')
    expect(pages.get('[data-testid="assets-page-1"]').attributes('aria-label')).toBe('Page 1')
    expect(pages.find('[data-testid="assets-page-16"]').exists(), 'the last page').toBe(true)
  })

  it('hides the page bar when every Cloud output fits on the smallest page', async () => {
    cloudOutputs(30)
    const wrapper = await mountCloud()

    expect(assetNames(wrapper)).toHaveLength(30)
    expect(wrapper.find('[data-testid="assets-pagination"]').exists()).toBe(false)
  })

  it('keeps the page bar on one page when a smaller page size would split it', async () => {
    cloudOutputs(60)
    const wrapper = await mountCloud()

    expect(shownText(wrapper.get('[data-testid="assets-pagination"]').element)).toContain(
      '1–60 of 60'
    )
    expect(shownText(wrapper.get('[data-testid="assets-page-size"]').element)).toContain(
      '100 per page'
    )
  })

  it('continues past a capped Cloud total using cursors and shows an exact count at the end', async () => {
    cloudOutputs(10_137)
    const wrapper = await mountCloud()
    const pager = wrapper.get('[data-testid="assets-pagination"]')

    expect(shownText(pager.element)).toContain('1–100 of 10000+')
    expect(pager.find('[data-testid="assets-page-101"]').exists()).toBe(false)

    await goToPage(wrapper, 100)
    expect(asked()).toContainEqual({ ...FIRST_PAGE, offset: 9900 })
    expect(shownText(pager.element)).toContain('9901–10000 of 10001+')
    await nextPagePrefetched(10_000)
    expect(asked()).toContainEqual({ ...FIRST_PAGE, offset: 10_000, after: 'cursor-10000' })

    await goToPage(wrapper, 101)
    expect(assetNames(wrapper)[0]).toBe('out-10000.png')
    expect(shownText(pager.element)).toContain('10001–10100 of 10101+')
    await goToPage(wrapper, 102)
    expect(shownText(pager.element)).toContain('10101–10137 of 10137')

    await goToPage(wrapper, 1)
    expect(shownText(pager.element)).toContain('1–100 of 10137')
    expect(pager.find('[data-testid="assets-page-102"]').exists()).toBe(true)
  })

  it('shows an exact count when the page at the cap really is the last page', async () => {
    cloudOutputs(10_000)
    const wrapper = await mountCloud()
    const pager = wrapper.get('[data-testid="assets-pagination"]')

    await goToPage(wrapper, 100)

    expect(shownText(pager.element)).toContain('9901–10000 of 10000')
    expect(pager.find('[data-testid="assets-page-101"]').exists()).toBe(false)
    expect(timesAskedFor(10_000)).toBe(0)
  })

  it('opens the next page from Cloud and goes back to a seen page without asking again', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)

    await goToPage(wrapper, 2)
    expect(assetNames(wrapper)[0]).toBe('out-100.png')
    expect(shownText(wrapper.get('[data-testid="assets-pagination"]').element)).toContain(
      '101–200 of 250'
    )

    await goToPage(wrapper, 1)

    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(timesAskedFor(0), 'page 1 comes from the cache').toBe(1)
    expect(timesAskedFor(100), 'page 2 was asked for only once').toBe(1)
  })

  it('gets the next page ready while the user looks at this one', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()

    await nextPagePrefetched(100)
    expect(asked()).toEqual([FIRST_PAGE, { ...FIRST_PAGE, offset: 100, after: 'cursor-100' }])

    await goToPage(wrapper, 2)
    expect(assetNames(wrapper)[0]).toBe('out-100.png')
    expect(timesAskedFor(100), 'the ready page is used').toBe(1)
  })

  it('scrolls to the top when another page opens', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)
    const scroller = wrapper.get('[data-testid="assets-view"]').element
    const scrolled = new Promise((resolve) =>
      scroller.addEventListener('scroll', resolve, { once: true })
    )
    scroller.scrollTop = scroller.scrollHeight
    await scrolled

    await goToPage(wrapper, 2)
    await new Promise(requestAnimationFrame)

    expect(scroller.scrollTop).toBe(0)
  })

  it('shows the last page clicked when an earlier page arrives late, and asks again for a page that a newer one replaced', async () => {
    let finishPageTwo: (page: CloudAssetPage | null) => void = () => {}
    listAssets.mockImplementation((_id: string, request: PageRequest) =>
      request.offset === 100
        ? new Promise((resolve) => (finishPageTwo = resolve))
        : Promise.resolve(outputPage(400, request))
    )
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)

    await goToPage(wrapper, 2)
    await goToPage(wrapper, 3)
    expect(assetNames(wrapper)[0]).toBe('out-200.png')

    finishPageTwo(null)
    await flushPromises()

    expect(assetNames(wrapper)[0], 'the late page does not replace page 3').toBe('out-200.png')
    expect(wrapper.find('[data-testid="assets-empty"]').exists()).toBe(false)

    listAssets.mockImplementation(async (_id: string, request: PageRequest) =>
      outputPage(400, request)
    )
    await goToPage(wrapper, 2)

    expect(assetNames(wrapper)[0]).toBe('out-100.png')
    expect(timesAskedFor(100)).toBe(2)
  })

  it('recounts from the first page when a stale jump comes back empty', async () => {
    let total = 250
    listAssets.mockImplementation(async (_id: string, request: PageRequest) =>
      outputPage(total, request)
    )
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)
    total = 150

    await goToPage(wrapper, 3)

    expect(timesAskedFor(0)).toBe(2)
    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(shownText(wrapper.get('[data-testid="assets-pagination"]').element)).toContain(
      '1–100 of 150'
    )
  })

  it('asks again for a page that a newer page replaced while it loaded', async () => {
    let finishFirstPageTwo: (page: CloudAssetPage | null) => void = () => {}
    listAssets.mockImplementation((_id: string, request: PageRequest) =>
      request.offset === 100 && timesAskedFor(100) === 1
        ? new Promise((resolve) => (finishFirstPageTwo = resolve))
        : Promise.resolve(outputPage(400, request))
    )
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)

    await goToPage(wrapper, 3)
    await goToPage(wrapper, 2)
    finishFirstPageTwo(null)
    await flushPromises()

    expect(timesAskedFor(100)).toBe(2)
    expect(assetNames(wrapper)[0]).toBe('out-100.png')
    expect(wrapper.find('[data-testid="assets-empty"]').exists()).toBe(false)
  })

  it('asks Cloud for nothing more once the page is closed', async () => {
    let finishFirstPage: (page: CloudAssetPage) => void = () => {}
    listAssets.mockImplementation((_id: string, request: PageRequest) =>
      request.offset === 0
        ? new Promise((resolve) => (finishFirstPage = resolve))
        : Promise.resolve(outputPage(250, request))
    )
    const wrapper = await mountCloud()

    wrapper.unmount()
    finishFirstPage(outputPage(250, FIRST_PAGE))
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 300))

    expect(timesAskedFor(100), 'no next page is fetched for a closed page').toBe(0)
  })

  it('asks Cloud again from page 1 after Refresh', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)
    await goToPage(wrapper, 2)

    await wrapper.get('[data-testid="assets-refresh"]').trigger('click')
    await flushPromises()

    expect(timesAskedFor(0)).toBe(2)
    expect(assetNames(wrapper)[0]).toBe('out-0.png')
  })

  it('starts again from page 1 with fresh pages when the user leaves Comfy Cloud and comes back', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud([
      localBuild('lab', 'Video Lab'),
      cloudBuild('cloud', 'Comfy Cloud')
    ])
    await openBuildPicker(wrapper)
    await pickBuild('cloud')
    await nextPagePrefetched(100)
    await goToPage(wrapper, 2)

    await openBuildPicker(wrapper)
    await pickBuild('lab')
    await openBuildPicker(wrapper)
    await pickBuild('cloud')

    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(timesAskedFor(0)).toBe(2)
  })

  it('starts again from page 1 with fresh pages when the user moves to another workspace', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud([{ ...cloudBuild('cloud', 'Comfy Cloud'), sourceId: 'cloud' }])
    await nextPagePrefetched(100)
    await goToPage(wrapper, 2)

    useDashboardScopeStore().selectWorkspace('team-b')
    await flushPromises()

    expect(switchWorkspace).toHaveBeenLastCalledWith('team-b', 'chosen')
    expect(timesAskedFor(0)).toBe(2)
    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(shownText(wrapper.get('[data-testid="assets-pagination"]').element)).toContain(
      '1–100 of 250'
    )
  })

  it('shows no type counts for Comfy Cloud, because Cloud cannot count by type', async () => {
    cloudOutputs(30)
    const wrapper = await mountCloud()

    expect(wrapper.get('[data-testid="assets-kind-all"]').text()).toBe('All')
    expect(wrapper.get('[data-testid="assets-kind-3d"]').text()).toBe('3D')
  })

  it('asks Cloud for every output of the picked type, not only those on the open page', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)

    await wrapper.get('[data-testid="assets-kind-3d"]').trigger('click')
    await flushPromises()

    expect(asked()).toContainEqual({ ...FIRST_PAGE, kind: '3d' })
    expect(assetNames(wrapper)).toEqual([
      'mesh-7.glb',
      'mesh-57.glb',
      'mesh-107.glb',
      'mesh-157.glb',
      'mesh-207.glb'
    ])
    expect(wrapper.find('[data-testid="assets-pagination"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assets-kind-all"]').trigger('click')
    await flushPromises()

    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(timesAskedFor(0), 'All comes back from the cache').toBe(2)
  })

  it("hides the old query's pages while the picked type loads", async () => {
    let finishThreeD: (page: CloudAssetPage) => void = () => {}
    listAssets.mockImplementation((_id: string, request: PageRequest) =>
      request.kind === '3d'
        ? new Promise((resolve) => (finishThreeD = resolve))
        : Promise.resolve(outputPage(250, request))
    )
    const wrapper = await mountCloud()
    expect(wrapper.find('[data-testid="assets-pagination"]').exists()).toBe(true)

    await wrapper.get('[data-testid="assets-kind-3d"]').trigger('click')
    await flushPromises()

    expect(
      wrapper.find('[data-testid="assets-pagination"]').exists(),
      'no page of the old query can be clicked'
    ).toBe(false)

    finishThreeD(outputPage(250, { ...FIRST_PAGE, kind: '3d' }))
    await flushPromises()

    expect(wrapper.find('[data-testid="assets-pagination"]').exists()).toBe(false)
  })

  it('searches every Comfy Cloud output by name, with or without a type', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()
    await goToPage(wrapper, 2)

    await wrapper.get('input').setValue('mesh')
    await vi.waitFor(() => expect(asked()).toContainEqual({ ...FIRST_PAGE, search: 'mesh' }))
    await flushPromises()

    expect(assetNames(wrapper)).toEqual([
      'mesh-7.glb',
      'mesh-57.glb',
      'mesh-107.glb',
      'mesh-157.glb',
      'mesh-207.glb'
    ])
    expect(wrapper.find('[data-testid="assets-pagination"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assets-kind-3d"]').trigger('click')
    await flushPromises()

    expect(asked().at(-1)).toEqual({ ...FIRST_PAGE, kind: '3d', search: 'mesh' })
    expect(
      wrapper.findAll('[data-testid^="assets-kind-"]').map((tab) => tab.text()),
      'Cloud tabs show no counts, with or without a search'
    ).toEqual(['All', 'Images', 'Videos', '3D', 'Audio'])
  })

  it('says nothing matches when Comfy Cloud has no outputs of the picked type', async () => {
    cloudOutputs(250)
    const wrapper = await mountCloud()

    await wrapper.get('[data-testid="assets-kind-audio"]').trigger('click')
    await flushPromises()

    expect(asked()).toContainEqual({ ...FIRST_PAGE, kind: 'audio' })
    expect(shownText(wrapper.get('[data-testid="assets-empty"]').element)).toBe(
      'Nothing matches Try another type, or show all types. Show all types'
    )
  })

  it('explains the scan limit even when a type did not match any of the scanned Cloud outputs', async () => {
    listAssets.mockImplementation(async (_id: string, request: PageRequest) =>
      request.kind ? { assets: [], total: 0, scanLimit: 50_000 } : outputPage(65_000, request)
    )
    const wrapper = await mountCloud()

    await wrapper.get('[data-testid="assets-kind-3d"]').trigger('click')
    await flushPromises()

    expect(shownText(wrapper.get('[data-testid="assets-scan-limit"]').element)).toBe(
      'Type filters cover the first 50000 Cloud outputs in this sort order.'
    )
  })

  it('asks Cloud for bigger pages from page 1 when the user picks another page size', async () => {
    cloudOutputs(500)
    const wrapper = await mountCloud()
    await nextPagePrefetched(100)
    await goToPage(wrapper, 2)

    await wrapper.get('[data-testid="assets-page-size"]').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    const twoHundred = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent?.trim() === '200 per page'
    )!
    twoHundred.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()

    expect(asked()).toContainEqual({ offset: 0, limit: 200, order: 'newest' })
    expect(assetNames(wrapper)[0]).toBe('out-0.png')
    expect(shownText(wrapper.get('[data-testid="assets-pagination"]').element)).toContain(
      '1–200 of 500'
    )
  })
})

describe('AssetsView folders', () => {
  const ROOT = '/Volumes/Work/Video Lab/output'

  function dated(path: string, name: string, day: string): AssetSummary {
    return asset(path, name, 'image', { createdAt: `2026-11-${day}T00:00:00Z` })
  }

  const DEEP = [
    dated(`${ROOT}/forest.png`, 'forest.png', '03'),
    dated(`${ROOT}/2026-11/harbor.png`, 'harbor.png', '02'),
    dated(`${ROOT}/2026-11/crane.png`, 'crane.png', '01'),
    dated(`${ROOT}/2026-11/final/hero.png`, 'hero.png', '04'),
    dated(`${ROOT}/2026-11/final/print/poster.png`, 'poster.png', '05'),
    dated(`${ROOT}/2026-11/drafts/draft.png`, 'draft.png', '06'),
    dated(`${ROOT}/client-acme/logo.png`, 'logo.png', '07')
  ]

  function folderRow(path: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`[data-testid="assets-folder-${path}"]`)
  }

  function column(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid^="assets-folder-column-"]')
  }

  function rowsIn(within: ParentNode): string[] {
    return [...within.querySelectorAll('[role="menuitem"]')].map((item) => shownText(item))
  }

  function pickerLabel(): string {
    return shownText(document.querySelector('[data-testid="assets-folder-picker"]'))
  }

  async function openPicker(): Promise<HTMLElement> {
    document.querySelector<HTMLElement>('[data-testid="assets-folder-picker"]')!.click()
    await flushPromises()
    return document.querySelector<HTMLElement>('[role="menu"]')!
  }

  async function pickFolder(path: string): Promise<void> {
    await openPicker()
    folderRow(path)!.click()
    await flushPromises()
  }

  async function openColumn(path: string): Promise<HTMLElement> {
    await userEvent.hover(folderRow(path)!)
    await vi.waitFor(() => expect(column()).not.toBeNull())
    return column()!
  }

  async function findFolder(query: string): Promise<void> {
    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="assets-folder-search"] input'
    )!
    input.focus()
    await userEvent.keyboard(query)
    await flushPromises()
  }

  it('sets the place and folder apart from the filters with a line', async () => {
    const wrapper = await mountAssets([
      dated(`${ROOT}/forest.png`, 'forest.png', '03'),
      dated(`${ROOT}/2026-11/crane.png`, 'crane.png', '01')
    ])

    const row = wrapper.get('[data-testid="assets-toolbar"] > div').element
    const after = (one: string, two: string): boolean =>
      !!(
        row.querySelector(one)!.compareDocumentPosition(row.querySelector(two)!) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )

    expect(
      after('[data-testid="assets-folder-picker"]', '[data-testid="assets-toolbar-divider"]'),
      'the line follows where you are looking'
    ).toBe(true)
    expect(
      after('[data-testid="assets-toolbar-divider"]', '[data-testid="assets-kind-all"]'),
      'and comes before what you filter'
    ).toBe(true)
  })

  it("shows every file until a folder narrows the view to its own and its sub-folders'", async () => {
    const wrapper = await mountAssets(DEEP)

    expect(pickerLabel()).toBe('All files')
    expect(
      assetNames(wrapper),
      'All files holds every file, whichever folder it was saved in'
    ).toEqual([
      'logo.png',
      'draft.png',
      'poster.png',
      'hero.png',
      'forest.png',
      'harbor.png',
      'crane.png'
    ])

    await pickFolder('client-acme')

    expect(assetNames(wrapper)).toEqual(['logo.png'])
    expect(pickerLabel()).toBe('client-acme')
    expect(
      document.querySelector('[role="menu"]'),
      'a folder without sub-folders closes the menu'
    ).toBeNull()
    expect(
      document.querySelector('[data-testid="assets-pagination"]'),
      'paging the whole listing says nothing about a folder'
    ).toBeNull()

    await pickFolder('2026-11')

    expect(
      assetNames(wrapper),
      'a folder holds its own files and those of its sub-folders'
    ).toEqual(['draft.png', 'poster.png', 'hero.png', 'harbor.png', 'crane.png'])

    await pickFolder('all')

    expect(assetNames(wrapper)).toHaveLength(7)
  })

  it('lists only the top-level folders, by name, without counts', async () => {
    await mountAssets(DEEP)

    const menu = await openPicker()

    expect(rowsIn(menu)).toEqual(['All files', '2026-11', 'client-acme'])
    expect(
      menu.querySelector('[data-testid="assets-folder-search"] input')?.getAttribute('placeholder')
    ).toBe('Find a folder...')
    expect(
      folderRow('2026-11')!.getAttribute('aria-haspopup'),
      'a folder with sub-folders opens a second column'
    ).toBe('menu')
    expect(folderRow('client-acme')!.hasAttribute('aria-haspopup')).toBe(false)
  })

  it("opens a folder's sub-folders one level deep beside the menu", async () => {
    await mountAssets(DEEP)
    await openPicker()

    const children = await openColumn('2026-11')

    expect(rowsIn(children), 'one level only, no back row at the top').toEqual(['drafts', 'final'])
    expect(children.querySelector('[data-testid="assets-folder-back"]')).toBeNull()
  })

  it('picks a folder with sub-folders, keeps the menu open and shows its children', async () => {
    const wrapper = await mountAssets(DEEP)
    await openPicker()
    await openColumn('2026-11')

    folderRow('2026-11/final')!.click()
    await flushPromises()

    expect(assetNames(wrapper)).toEqual(['poster.png', 'hero.png'])
    expect(pickerLabel(), 'the picker names the folder, not its path').toBe('final')
    expect(
      document.querySelector('[data-testid="assets-folder-picker"]')!.getAttribute('title')
    ).toBe('2026-11/final')
    expect(document.querySelector('[role="menu"]'), 'the menu stays open').not.toBeNull()
    expect(rowsIn(column()!), 'the column moves into the folder, under a way back').toEqual([
      'final',
      'print'
    ])
    expect(document.querySelectorAll('[role="menu"]'), 'never more than two columns').toHaveLength(
      2
    )

    folderRow('2026-11/final/print')!.click()
    await flushPromises()

    expect(assetNames(wrapper)).toEqual(['poster.png'])
    expect(document.querySelector('[role="menu"]'), 'a leaf folder closes the menu').toBeNull()
  })

  it('goes back up a level from the back row', async () => {
    const wrapper = await mountAssets(DEEP)
    await openPicker()
    await openColumn('2026-11')
    folderRow('2026-11/final')!.click()
    await flushPromises()

    document.querySelector<HTMLElement>('[data-testid="assets-folder-back"]')!.click()
    await flushPromises()

    expect(rowsIn(column()!)).toEqual(['drafts', 'final'])
    expect(pickerLabel()).toBe('2026-11')
    expect(assetNames(wrapper)).toHaveLength(5)
  })

  it('marks the picked folder with a check only', async () => {
    await mountAssets(DEEP)
    await pickFolder('client-acme')
    await openPicker()

    expect(folderRow('client-acme')!.querySelector('svg')).not.toBeNull()
    expect(document.querySelector('[data-testid="assets-folder-all"] svg')).toBeNull()
  })

  it('finds any folder by name and lists matches flat with their parent path', async () => {
    const wrapper = await mountAssets(DEEP)
    await openPicker()

    await findFolder('final')

    expect(rowsIn(document.querySelector('[role="menu"]')!)).toEqual([
      'final 2026-11',
      'print 2026-11/final'
    ])

    folderRow('2026-11/final/print')!.click()
    await flushPromises()

    expect(assetNames(wrapper)).toEqual(['poster.png'])

    await openPicker()
    await findFolder('nothing-here')

    expect(shownText(document.querySelector('[data-testid="assets-folder-none"]'))).toBe(
      'No matching folders'
    )
  })

  it('lays every match out flat while a search is on', async () => {
    const wrapper = await mountAssets([
      dated(`${ROOT}/forest.png`, 'forest.png', '03'),
      dated(`${ROOT}/2026-11/harbor.png`, 'harbor.png', '02')
    ])

    await wrapper.get('input').setValue('r')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="assets-folder-picker"]')).toBeNull()
    )

    expect(assetNames(wrapper)).toEqual(['forest.png', 'harbor.png'])
  })
})
