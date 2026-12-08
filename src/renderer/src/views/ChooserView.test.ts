import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { provideOpenWhenReady, type OpenWhenReady } from '../panel/home/useOpenWhenReady'
import ChooserView from './ChooserView.vue'
import SortMenu from '../panel/SortMenu.vue'
import ChooserCloudBuildTile from './chooser/ChooserCloudBuildTile.vue'
import SegmentedControl from '../components/ui/SegmentedControl.vue'
import WhyTryCloudModal from '../components/WhyTryCloudModal.vue'
import BuildDeviceArt from '../panel/home/BuildDeviceArt.vue'
import DeployToCloudDialog from '../components/deployToCloud/DeployToCloudDialog.vue'
import { closeDeployToCloud } from '../composables/useDeployToCloud'
import { useSessionStore } from '../stores/sessionStore'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { TRANSITION_HOLD_MS, useManagedBuildsStore } from '../stores/managedBuildsStore'
import { PERSONAL_WORKSPACE_ID } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
import { provideBuildMenuHost, type BuildMenuHost } from '../panel/home/useBuildMenu'
import type { DevPlatformBuild, Installation } from '../types/ipc'

vi.mock('../components/ContextMenu.vue', () => ({
  default: {
    name: 'ContextMenu',
    props: ['open', 'x', 'y', 'items'],
    template: '<div data-testid="context-menu" />'
  }
}))

const mockModal = {
  state: { visible: false },
  alert: vi.fn().mockResolvedValue(undefined),
  confirm: vi.fn().mockResolvedValue(true),
  close: vi.fn()
}
vi.mock('../composables/useModal', () => ({
  useModal: () => mockModal
}))

const mockDialogs = {
  alert: vi.fn().mockResolvedValue(undefined),
  confirm: vi.fn().mockResolvedValue('primary'),
  prompt: vi.fn(),
  actionSheet: vi.fn()
}
vi.mock('../composables/useDialogs', () => ({
  useDialogs: () => mockDialogs
}))

interface MockApi {
  getInstallations: ReturnType<typeof vi.fn>
  onInstallationsChanged: ReturnType<typeof vi.fn>
  onInstallationsVersionsUpdated: ReturnType<typeof vi.fn>
  getSetting: ReturnType<typeof vi.fn>
  setSetting: ReturnType<typeof vi.fn>
  onSettingsChanged: ReturnType<typeof vi.fn>
  runAction: ReturnType<typeof vi.fn>
  onErrorDetail: ReturnType<typeof vi.fn>
  focusComfyWindow: ReturnType<typeof vi.fn>
  comfybuilder: Record<string, ReturnType<typeof vi.fn>>
  getCloudFreeRunsEnabled: ReturnType<typeof vi.fn>
  getCloudUserTier: ReturnType<typeof vi.fn>
  getListActions: ReturnType<typeof vi.fn>
  getDetailSections: ReturnType<typeof vi.fn>
  openInstancePicker: ReturnType<typeof vi.fn>
}

function installMockApi(initial: Installation[]): MockApi {
  const api: MockApi = {
    getInstallations: vi.fn().mockResolvedValue(initial),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    getSetting: vi.fn().mockResolvedValue(undefined),
    setSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    runAction: vi.fn().mockResolvedValue({ ok: true }),
    onErrorDetail: vi.fn(() => () => {}),
    focusComfyWindow: vi.fn().mockResolvedValue(true),
    comfybuilder: {
      getAuthStatus: vi.fn().mockResolvedValue({ signedIn: false }),
      onAuthChanged: vi.fn(() => () => {}),
      signIn: vi.fn(),
      signOut: vi.fn(),
      listWorkspaces: vi.fn().mockResolvedValue([]),
      switchWorkspace: vi.fn(),
      listBuilds: vi.fn().mockResolvedValue([]),
      installBuild: vi.fn(),
      promoteLocalInstance: vi.fn().mockResolvedValue({ ok: true })
    },
    getCloudFreeRunsEnabled: vi.fn().mockResolvedValue(false),
    getCloudUserTier: vi.fn().mockResolvedValue('unknown'),
    getListActions: vi.fn().mockResolvedValue([{ id: 'launch', style: 'primary' }]),
    getDetailSections: vi.fn().mockResolvedValue([]),
    openInstancePicker: vi.fn()
  }
  ;(window as unknown as { api: MockApi }).api = api
  return api
}

function makeInstall(overrides: Partial<Installation>): Installation {
  return {
    id: 'inst-x',
    name: 'X',
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    ...overrides
  } as unknown as Installation
}

function makeBuild(overrides: Partial<DevPlatformBuild>): DevPlatformBuild {
  return {
    id: 'dist-x',
    name: 'Dist X',
    state: 'installable',
    ...overrides
  }
}

function installMockApiSignedIn(
  installs: Installation[],
  builds: DevPlatformBuild[],
  workspace?: { id: string; name: string }
): MockApi {
  const api = installMockApi(installs)
  api.comfybuilder.getAuthStatus.mockResolvedValue(
    workspace
      ? { signedIn: true, workspaceType: 'team', workspaceId: workspace.id }
      : { signedIn: true }
  )
  api.comfybuilder.listBuilds.mockResolvedValue(builds)
  if (workspace) {
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: workspace.id, name: workspace.name, type: 'team', role: 'admin' }
    ])
  }
  return api
}

async function selectWorkspace(workspaceId: string): Promise<void> {
  useDashboardScopeStore().selectWorkspace(workspaceId)
  await flushPromises()
}

function tabButtons(wrapper: ReturnType<typeof mountChooser>) {
  return wrapper.findComponent(SegmentedControl).findAll('button')
}

const mountedRoots = new Set<VueWrapper>()

function mountChooser() {
  const wrapper = mount(ChooserView, {
    attachTo: document.body,
    global: { plugins: [createPinia()] }
  })
  mountedRoots.add(wrapper)
  return wrapper
}

type SpyHost = { [K in 'launch' | 'openDetails' | 'showProgress']: ReturnType<typeof vi.fn> }

function mountChooserUnder(provideFromHost: () => void) {
  const root = mount(
    defineComponent({
      setup() {
        provideFromHost()
        return () => h(ChooserView)
      }
    }),
    { attachTo: document.body, global: { plugins: [createPinia()] } }
  )
  mountedRoots.add(root)
  return root
}

function mountChooserInPanel() {
  const host: SpyHost = { launch: vi.fn(), openDetails: vi.fn(), showProgress: vi.fn() }
  const root = mountChooserUnder(() => provideBuildMenuHost(host as unknown as BuildMenuHost))
  return { wrapper: root.findComponent(ChooserView), host }
}

async function setUpManuallyFromTheDialog(): Promise<void> {
  mountedRoots.add(mount(DeployToCloudDialog, { attachTo: document.body }))
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="deploy-to-cloud-manual"]')).not.toBeNull()
  )
  document.querySelector<HTMLElement>('[data-testid="deploy-to-cloud-manual"]')!.click()
}

afterEach(() => {
  closeDeployToCloud()
  for (const root of mountedRoots) {
    if (!root.vm.$.isUnmounted) root.unmount()
  }
  mountedRoots.clear()
})

function buildMenu(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="build-menu"][data-build-id="${id}"]`)
}

async function shownBuildMenu(id: string): Promise<string[]> {
  await flushPromises()
  await vi.waitFor(() => expect(buildMenu(id)).not.toBeNull())
  return [...buildMenu(id)!.querySelectorAll('[role="menuitem"]')].map((row) =>
    row.getAttribute('data-testid')!.replace('build-menu-', '')
  )
}

async function openBuildMenu(wrapper: Pick<VueWrapper, 'get'>, id: string): Promise<string[]> {
  await wrapper.get(`[data-testid="${TID.dashboardTileKebab(id)}"]`).trigger('click')
  return shownBuildMenu(id)
}

function buildMenuItem(id: string, item: string): HTMLElement | null {
  return buildMenu(id)?.querySelector<HTMLElement>(`[data-testid="build-menu-${item}"]`) ?? null
}

async function chooseFromBuildMenu(id: string, item: string): Promise<void> {
  const row = buildMenuItem(id, item)
  expect(row, `build-menu-${item} is in the menu`).not.toBeNull()
  row!.click()
  await flushPromises()
}

describe('ChooserView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockModal.alert.mockClear()
  })

  it('names the search after builds', async () => {
    installMockApi([makeInstall({ name: 'One' })])
    const wrapper = mountChooser()
    await flushPromises()

    const input = wrapper.get('.chooser-search input')
    expect(input.attributes('placeholder')).toBe('Search builds')
    expect(input.attributes('aria-label')).toBe('Search builds')
  })

  it('drops the tabs, sort and search when there are no builds at all', async () => {
    installMockApi([])
    const wrapper = mountChooser()
    await flushPromises()

    const toolbar = wrapper.get('.chooser-toolbar')
    expect(toolbar.find('.chooser-search').exists()).toBe(false)
    expect(toolbar.find('[role="radiogroup"], [role="tablist"]').exists()).toBe(false)
    expect(toolbar.find('[data-testid="chooser-sort"]').exists()).toBe(false)
    expect(wrapper.find('.chooser-no-builds').exists()).toBe(true)
  })

  it('offers the shared Comfy Cloud in team workspaces while filtering local builds', async () => {
    const cloud = makeInstall({
      id: 'cloud',
      name: 'Comfy Cloud',
      sourceId: 'cloud',
      sourceCategory: 'cloud'
    })
    installMockApiSignedIn(
      [
        cloud,
        makeInstall({ name: 'Personal local' }),
        makeInstall({ name: 'Team local', workspaceId: 'w1' })
      ],
      [],
      { id: 'w1', name: 'Team' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.text()).toContain('Comfy Cloud')
    expect(wrapper.text()).toContain('Team local')
    expect(wrapper.text()).not.toContain('Personal local')
    const tabs = tabButtons(wrapper)
    await tabs.find((tab) => tab.text().includes('This computer'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Comfy Cloud')
    expect(wrapper.text()).toContain('Team local')

    await tabs.find((tab) => tab.text().includes('Cloud'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Comfy Cloud')
    expect(wrapper.text()).not.toContain('Team local')
  })

  it('points a first build at the header New build, with no second button', async () => {
    installMockApi([])
    const wrapper = mountChooser()
    await flushPromises()

    const invitation = wrapper.get('.chooser-no-builds')
    expect(invitation.text()).toContain('No builds yet')
    expect(invitation.find('button').exists()).toBe(false)

    await wrapper.get('.chooser-header .chooser-tile-new').trigger('click')
    expect(wrapper.emitted('show-new-install')).toEqual([[]])
  })

  it('emits show-new-install from the page header', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()
    await wrapper.get('.chooser-header .chooser-tile-new').trigger('click')
    expect(wrapper.emitted('show-new-install')).toEqual([[]])
  })

  it('filters by where a build runs, with no counts on the tabs, hiding empty ones', async () => {
    installMockApi([
      makeInstall({ id: 'a', name: 'Alpha' }),
      makeInstall({ id: 'b', name: 'Beta' }),
      makeInstall({ id: 'c', name: 'Comfy Cloud', sourceCategory: 'cloud' })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tabs = (): string[] => tabButtons(wrapper).map((tab) => tab.text())
    expect(tabs()).toEqual(['All', 'This computer', 'Cloud'])

    await tabButtons(wrapper)[2]!.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.chooser-tile-name').map((name) => name.text())).toEqual([
      'Comfy Cloud'
    ])
  })

  it('sorts with the same icon button as Workflows and Assets, labelled with the current order', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()

    const sort = wrapper.get('.chooser-toolbar [data-testid="chooser-sort"]')
    expect(sort.text()).toBe('')
    expect(sort.attributes('aria-label')).toBe('Sort by: Last used')
  })

  it('sorts by name on request', async () => {
    const newest = { lastLaunchedAt: 2000 }
    const oldest = { lastLaunchedAt: 1000 }
    installMockApi([
      makeInstall({ id: 'z', name: 'Zeta', ...newest }),
      makeInstall({ id: 'a', name: 'Alpha', ...oldest })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const names = (): string[] => wrapper.findAll('.chooser-tile-name').map((name) => name.text())
    expect(names()).toEqual(['Zeta', 'Alpha'])

    wrapper.findComponent(SortMenu).vm.$emit('update:modelValue', 'name')
    await flushPromises()

    expect(names()).toEqual(['Alpha', 'Zeta'])
  })

  it('offers to clear filters when nothing matches', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()
    await wrapper.get('.chooser-search input').setValue('zzzz')
    await flushPromises()

    const empty = wrapper.get('.chooser-empty')
    expect(empty.text()).toContain('Nothing matches')
    await empty.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.chooser-tile-name').map((name) => name.text())).toEqual(['Alpha'])
  })

  it("opens a build's details from its card when the build needs attention, without launching it", async () => {
    installMockApi([
      makeInstall({
        id: 'a',
        name: 'Alpha',
        statusTag: { style: 'danger', label: 'Folder not found', detail: 'Gone.' }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper.get('.chooser-tile--install').trigger('click')

    expect(wrapper.emitted('open-details')?.[0]?.[0]).toMatchObject({ id: 'a' })
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it('drops a build waiting to start when another build is picked, and keeps it when the same one is', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    let opensWhenReady: OpenWhenReady | undefined
    const root = mountChooserUnder(() => {
      opensWhenReady = provideOpenWhenReady(() => {})
    })
    await flushPromises()
    const sessions = useSessionStore()
    sessions.launchingInstances.set('a', { installationName: 'Alpha' })
    sessions.launchingInstances.set('w', { installationName: 'Waiting' })
    const openAlpha = () => root.get('[data-testid="chooser-tile-open"]').trigger('click')

    opensWhenReady!.waiting.value = makeInstall({ id: 'a', name: 'Alpha' })
    await openAlpha()
    await flushPromises()
    expect(opensWhenReady!.waiting.value?.id, 'picking the same build keeps it waiting').toBe('a')

    opensWhenReady!.waiting.value = makeInstall({ id: 'w', name: 'Waiting' })
    await openAlpha()
    await flushPromises()
    expect(opensWhenReady!.waiting.value, 'picking another build drops the waiting one').toBeNull()
  })

  it.each(['{Enter}', ' '])('starts an idle build from its card with %j', async (key) => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('.chooser-tile-launch').exists()).toBe(false)
    const openButton = wrapper.get<HTMLButtonElement>('[data-testid="chooser-tile-open"]')
    expect(openButton.attributes('aria-label')).toBe('Alpha, Start')
    openButton.element.focus()
    await userEvent.keyboard(key)
    await flushPromises()

    expect(wrapper.emitted('pick')).toHaveLength(1)
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('sets Auto start from a tile menu, moving it from the other build', async () => {
    let saved: unknown = 'a'
    const api = installMockApi([
      makeInstall({ id: 'a', name: 'Alpha', status: 'installed' }),
      makeInstall({ id: 'b', name: 'Beta', status: 'installed' })
    ])
    api.getSetting.mockImplementation(async (key: string) =>
      key === 'autoLaunchOnStartup' ? saved : undefined
    )
    api.setSetting.mockImplementation(async (key: string, value: unknown) => {
      if (key === 'autoLaunchOnStartup') saved = value
    })
    const wrapper = mountChooser()
    await flushPromises()
    const tile = (id: string) => wrapper.get(`[data-testid="${TID.dashboardTile(id)}"]`)
    const autoStartWrites = () =>
      api.setSetting.mock.calls.filter(([key]) => key === 'autoLaunchOnStartup').map(([, v]) => v)
    const startsWithDesktop = (id: string) =>
      tile(id).find(`[data-testid="chooser-tile-starts-with-desktop-${id}"]`).exists()
    async function menuFor(id: string, open: 'kebab' | 'right-click') {
      if (open === 'kebab') return openBuildMenu(wrapper, id)
      await tile(id).trigger('contextmenu')
      return shownBuildMenu(id)
    }
    function closeMenu(id: string) {
      buildMenu(id)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }

    expect(wrapper.find('[role="checkbox"]').exists()).toBe(false)
    expect(startsWithDesktop('a')).toBe(true)
    expect(tile('a').text()).toContain('Auto start')
    expect(startsWithDesktop('b')).toBe(false)
    expect(tile('b').text()).toContain('Never used')

    const itemsA = await menuFor('a', 'right-click')
    expect(itemsA.slice(0, 3)).toEqual(['launch', 'auto-start', 'manage'])
    expect(buildMenuItem('a', 'auto-start')!.textContent?.trim()).toBe('Turn off auto start')
    closeMenu('a')
    await vi.waitFor(() => expect(buildMenu('a')).toBeNull())

    await menuFor('b', 'kebab')
    expect(buildMenuItem('b', 'auto-start')!.textContent?.trim()).toBe('Auto start')
    await chooseFromBuildMenu('b', 'auto-start')

    expect(autoStartWrites()).toEqual(['b'])
    expect(startsWithDesktop('a')).toBe(false)
    expect(startsWithDesktop('b')).toBe(true)
    expect(wrapper.emitted('open-details')).toBeUndefined()
    expect(wrapper.emitted('pick')).toBeUndefined()

    await vi.waitFor(() => expect(buildMenu('b')).toBeNull())
    await menuFor('b', 'kebab')
    expect(buildMenuItem('b', 'auto-start')!.textContent?.trim()).toBe('Turn off auto start')
    await chooseFromBuildMenu('b', 'auto-start')

    expect(autoStartWrites()).toEqual(['b', 'none'])
    expect(startsWithDesktop('b')).toBe(false)
  })

  it('names the ComfyUI version a first install is getting, not the bundled one', async () => {
    installMockApi([
      makeInstall({
        id: 'a',
        name: 'Alpha',
        status: 'installing',
        version: 'v0.42.1',
        autoUpdateComfyUI: true,
        comfyVersionTag: 'v0.46.3'
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.get('.chooser-tile-meta-line').text()).toBe(
      'Standalone · Getting ComfyUI v0.46.3'
    )
  })

  it('names the update briefly in the meta line, keeps the last-used line on top and Launch first in its menu', async () => {
    installMockApi([
      makeInstall({
        id: 'a',
        name: 'Alpha',
        status: 'installed',
        statusTag: { style: 'update', label: 'Update to v2' }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.get('.chooser-tile-meta-line').text()).toBe('Standalone · Update available')
    expect(wrapper.get('.chooser-tile-body').text()).toMatch(/^Never used/)
    expect(wrapper.find('.chooser-tile-pill-update').exists()).toBe(false)

    const items = await openBuildMenu(wrapper, 'a')
    expect(items[0]).toBe('launch')
    expect(items).toContain('update')
  })

  it('renders a cloud install through the same tile component as local installs', async () => {
    installMockApi([
      makeInstall({
        id: 'cloud',
        name: 'Comfy Cloud',
        sourceCategory: 'cloud',
        sourceLabel: 'Cloud'
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Comfy Cloud'))
    expect(tile).toBeTruthy()
    await tile!.trigger('click')
    await flushPromises()
    const events = wrapper.emitted('pick')
    expect(events).toBeDefined()
    expect((events![0]![0] as Installation).id).toBe('cloud')
  })

  it('keeps a managed Build update visible and non-interactive', async () => {
    installMockApiSignedIn(
      [
        makeInstall({
          id: 'managed-update',
          name: 'Managed Build',
          sourceId: 'comfybuilder',
          sourceLabel: 'ComfyBuilder',
          sourceCategory: 'local',
          workspaceId: 'workspace-1',
          status: 'updating',
          comfybuilderRollback: { version: '1' }
        })
      ],
      [],
      { id: 'workspace-1', name: 'Workspace One' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    const tile = wrapper.get(`[data-testid="${TID.dashboardTile('managed-update')}"]`)
    expect(tile.text()).toContain('Managed Build')
    expect(tile.text()).toContain('Updating…')
    expect(tile.find('[data-testid="chooser-tile-open"]').exists()).toBe(false)
    expect(tile.find('.chooser-tile-status-spinner').exists()).toBe(true)
    expect(tile.find(`[data-testid="${TID.dashboardTileKebab('managed-update')}"]`).exists()).toBe(
      false
    )

    await tile.trigger('click')
    await tile.trigger('contextmenu')
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it('orders install tiles by lastLaunchedAt desc with never-launched at the end', async () => {
    installMockApi([
      makeInstall({ id: 'old', name: 'Old', lastLaunchedAt: 100 }),
      makeInstall({ id: 'new', name: 'New', lastLaunchedAt: 500 }),
      makeInstall({ id: 'never', name: 'Never' })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tiles = wrapper.findAll('.chooser-tile')
    const installTiles = tiles.filter(
      (t) =>
        !t.classes().includes('chooser-tile-new') && !t.classes().includes('chooser-tile-cloud')
    )
    expect(installTiles.length).toBe(3)
    expect(installTiles[0]!.text()).toContain('New')
    expect(installTiles[1]!.text()).toContain('Old')
    expect(installTiles[2]!.text()).toContain('Never')
  })

  it('places a cloud install below a more-recent local install in the tile grid', async () => {
    installMockApi([
      makeInstall({
        id: 'recent-local',
        name: 'RecentLocal',
        sourceCategory: 'local',
        lastLaunchedAt: 1_000
      }),
      makeInstall({
        id: 'old-cloud',
        name: 'OldCloud',
        sourceCategory: 'cloud',
        sourceLabel: 'Cloud',
        lastLaunchedAt: 100
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tiles = wrapper.findAll('.chooser-tile')
    const installTiles = tiles.filter(
      (t) =>
        !t.classes().includes('chooser-tile-new') && !t.classes().includes('chooser-tile-cloud')
    )
    expect(installTiles.length).toBe(2)
    expect(installTiles[0]!.text()).toContain('RecentLocal')
    expect(installTiles[1]!.text()).toContain('OldCloud')
  })

  it("launches a build from its ⋯ menu through the panel's build menu host", async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    const { wrapper, host } = mountChooserInPanel()
    await flushPromises()

    await openBuildMenu(wrapper, 'a')
    await chooseFromBuildMenu('a', 'launch')

    expect(host.launch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a' }))
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('renders no lifecycle CTA cluster on a tile - the instance window owns lifecycle', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.find('.chooser-tile-cta').exists()).toBe(false)
    expect(wrapper.find('.chooser-tile-status').exists()).toBe(false)
    expect(wrapper.find('.chooser-tile-error-badge').exists()).toBe(false)
  })

  it('shows a "Running" status pill (keeping the source pill) and focuses the existing window instead of emitting pick', async () => {
    const api = installMockApi([
      makeInstall({
        id: 'a',
        name: 'Alpha',
        status: 'installed',
        statusTag: { style: 'update', label: 'Update to v2' }
      })
    ])
    api.focusComfyWindow = vi.fn().mockResolvedValue(true)
    const wrapper = mountChooser()
    await flushPromises()

    const sessionStore = useSessionStore()
    sessionStore.runningInstances.set('a', { installationId: 'a' } as never)
    await flushPromises()

    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Alpha'))!
    expect(tile.find('.chooser-tile-status--running').exists()).toBe(true)
    expect(tile.text()).toContain('Running')
    expect(tile.text()).toContain('Standalone')
    expect(tile.get('.chooser-tile-body').text()).toMatch(/^Running/)

    await tile.trigger('click')
    await flushPromises()
    expect(api.focusComfyWindow).toHaveBeenCalledWith('a')
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it('shows the error as plain status text and opens its details from the build menu', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    const wrapper = mountChooser()
    await flushPromises()

    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('a', {
      installationName: 'Alpha',
      message: 'Migration failed: takeover did not start.'
    } as never)
    await flushPromises()

    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Alpha'))!
    expect(tile.classes()).toContain('chooser-tile-errored')
    const badge = tile.find('.chooser-tile-error-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toContain('Error')
    expect(badge.element.tagName).toBe('SPAN')
    expect(tile.get('.chooser-tile-body').findAll('button')).toHaveLength(0)

    expect((await openBuildMenu(wrapper, 'a'))[0]).toBe('view-error')
    await chooseFromBuildMenu('a', 'view-error')
    expect(mockModal.alert).toHaveBeenCalledWith({
      title: 'Error',
      message: 'Migration failed: takeover did not start.'
    })
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it.each([
    ["Didn't start", { startFailed: true, message: 'Port 8188 is in use' }],
    ['Crashed', { exitCode: 1 }]
  ] as const)('names the error badge %s, like Home and the sidebar', async (label, error) => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    const wrapper = mountChooser()
    await flushPromises()

    useSessionStore().errorInstances.set('a', { installationName: 'Alpha', ...error })
    await flushPromises()

    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Alpha'))!
    expect(tile.get('.chooser-tile-error-badge').text()).toBe(label)
  })

  it('focuses the existing window instead of relaunching a crashed build', async () => {
    const api = installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    api.focusComfyWindow = vi.fn().mockResolvedValue(true)
    const wrapper = mountChooser()
    await flushPromises()

    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('a', { installationName: 'Alpha', exitCode: 1 } as never)
    await flushPromises()

    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Alpha'))!
    await tile.trigger('click')
    await flushPromises()
    expect(api.focusComfyWindow).toHaveBeenCalledWith('a')
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it('launches a crashed build when no window exists to focus', async () => {
    const api = installMockApi([makeInstall({ id: 'a', name: 'Alpha', status: 'installed' })])
    api.focusComfyWindow = vi.fn().mockResolvedValue(false)
    const wrapper = mountChooser()
    await flushPromises()

    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('a', { installationName: 'Alpha', exitCode: 1 } as never)
    await flushPromises()

    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Alpha'))!
    await tile.trigger('click')
    await flushPromises()
    expect(api.focusComfyWindow).toHaveBeenCalledWith('a')
    expect(wrapper.emitted('pick')).toHaveLength(1)
  })

  it('gives install tiles two lines - no launch-recency row, booted or not', async () => {
    installMockApi([
      makeInstall({ id: 'booted', name: 'Booted', lastLaunchedAt: Date.now() - 2 * 60_000 }),
      makeInstall({ id: 'fresh', name: 'Fresh' })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tiles = wrapper.findAll('.chooser-tile')
    const bootedTile = tiles.find((t) => t.text().includes('Booted'))!
    const freshTile = tiles.find((t) => t.text().includes('Fresh'))!
    expect(bootedTile.find('.chooser-tile-recency-text').exists()).toBe(false)
    expect(freshTile.find('.chooser-tile-recency-text').exists()).toBe(false)
    expect(bootedTile.find('.chooser-tile-meta-line').exists()).toBe(true)
  })

  it('appends the update after the installed version in the meta line', async () => {
    installMockApi([
      makeInstall({
        id: 'u',
        name: 'Updatable',
        version: 'v0.22.3',
        statusTag: { style: 'update', label: 'Update v0.24.1', version: 'v0.24.1' }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Updatable'))!
    expect(tile.get('.chooser-tile-meta-line').text()).toMatch(/v0\.22\.3 · Update available$/)
    expect(tile.get('.chooser-tile-body').text()).toMatch(/^Never used/)
  })

  it.each([
    ['a click', (link: HTMLElement) => userEvent.click(link)],
    [
      'Enter',
      async (link: HTMLElement) => {
        link.focus()
        await userEvent.keyboard('{Enter}')
      }
    ],
    [
      'Space',
      async (link: HTMLElement) => {
        link.focus()
        await userEvent.keyboard(' ')
      }
    ]
  ])(
    'opens the build page from Update available with %s, without starting the build',
    async (_how, activate) => {
      const api = installMockApi([
        makeInstall({
          id: 'u',
          name: 'Updatable',
          version: 'v0.22.3',
          statusTag: { style: 'update', label: 'Update v0.24.1', version: 'v0.24.1' }
        })
      ])
      const { wrapper, host } = mountChooserInPanel()
      await flushPromises()

      const tile = wrapper.get(`[data-testid="${TID.dashboardTile('u')}"]`)
      const link = tile.get<HTMLButtonElement>('[data-testid="build-update-open"]')
      expect(link.attributes('type')).toBe('button')
      expect(link.attributes('aria-label')).toBe('Update available: open Updatable')
      expect(link.text()).toBe('Update available')
      expect(link.find('svg').exists()).toBe(false)
      await activate(link.element)
      await flushPromises()

      expect(api.openInstancePicker).not.toHaveBeenCalled()
      expect(wrapper.emitted('pick')).toBeUndefined()
      expect(wrapper.emitted('open-details')).toEqual([[expect.objectContaining({ id: 'u' })]])
      expect(host.launch).not.toHaveBeenCalled()
      expect(host.openDetails).not.toHaveBeenCalled()
    }
  )

  it('hides Update available while the build is being updated', async () => {
    installMockApi([
      makeInstall({
        id: 'u',
        name: 'Updatable',
        version: 'v0.22.3',
        statusTag: { style: 'update', label: 'Update v0.24.1', version: 'v0.24.1' }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.find('[data-testid="build-update-open"]').exists()).toBe(true)

    useSessionStore().operationInstances.set('u', { actionId: 'update-comfyui' })
    await flushPromises()

    expect(wrapper.find('[data-testid="build-update-open"]').exists()).toBe(false)
    expect(wrapper.get('.chooser-tile-meta-line').text()).toBe('Standalone · v0.22.3')
  })

  it('confirms an update over the Builds page from the ⋯ menu, without opening the build manager', async () => {
    const api = installMockApi([
      makeInstall({
        id: 'u',
        name: 'Updatable',
        status: 'installed',
        statusTag: { style: 'update', label: 'Update v0.44.2', version: 'v0.44.2' }
      })
    ])
    api.getDetailSections.mockResolvedValue([
      {
        tab: 'update',
        title: 'Updates',
        actions: [
          {
            id: 'update-comfyui',
            label: 'Update to v0.44.2',
            style: 'primary',
            enabled: true,
            showProgress: true,
            progressTitle: 'Updating to v0.44.2',
            data: { version: '0.44.2' },
            confirm: { title: 'Update ComfyUI', message: 'Update from v0.38.0 to v0.44.2?' }
          }
        ]
      }
    ])
    mockDialogs.confirm.mockClear()
    const { wrapper, host } = mountChooserInPanel()
    await flushPromises()

    await openBuildMenu(wrapper, 'u')
    await chooseFromBuildMenu('u', 'update')

    expect(mockDialogs.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Update ComfyUI' })
    )
    expect(api.openInstancePicker).not.toHaveBeenCalled()
    expect(host.openDetails).not.toHaveBeenCalled()
    expect(wrapper.emitted('open-details')).toBeUndefined()
    expect(host.showProgress.mock.calls[0]?.[0]).toMatchObject({
      installationId: 'u',
      title: 'Updating to v0.44.2 · Updatable',
      returnTo: 'list',
      actionId: 'update-comfyui'
    })
  })

  it('offers Migrate from the ⋯ menu even when the name is very long', async () => {
    installMockApi([
      makeInstall({
        id: 'long',
        name: 'ComfyUI (Copy) (Copy) (Copy) - an extremely long instance name that must ellipsize',
        statusTag: { style: 'migrate', label: 'Migrate' }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.find('.chooser-tile-pill-migrate').exists()).toBe(false)
    expect(await openBuildMenu(wrapper, 'long')).toContain('migrate')
  })

  it('shows a red danger status as plain text and opens its detail from the build menu', async () => {
    installMockApi([
      makeInstall({
        id: 'nf',
        name: 'Gone',
        statusTag: {
          style: 'danger',
          label: 'Folder not found',
          detail: 'Instance folder not found.\n\nC:/comfy/gone'
        }
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('Gone'))!
    expect(tile.classes()).toContain('chooser-tile-errored')
    const tag = tile.find('.chooser-tile-danger-tag')
    expect(tag.exists()).toBe(true)
    expect(tag.text()).toContain('Folder not found')
    expect(tile.find('.chooser-tile-error-badge').exists()).toBe(false)
    expect(tile.get('.chooser-tile-body').findAll('button')).toHaveLength(0)

    expect(await openBuildMenu(wrapper, 'nf')).toContain('view-error')
    await chooseFromBuildMenu('nf', 'view-error')
    expect(mockModal.alert).toHaveBeenCalledWith({
      title: 'Folder not found',
      message: 'Instance folder not found.\n\nC:/comfy/gone'
    })
    expect(wrapper.emitted('pick')).toBeUndefined()
  })

  it('does not emit pick when the kebab button is clicked - only the menu opens', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()
    const kebab = wrapper.find('.chooser-tile-kebab')
    expect(kebab.exists()).toBe(true)
    await kebab.trigger('click')
    expect(await shownBuildMenu('a')).toContain('launch')
    expect(wrapper.emitted('pick')).toBeUndefined()
    expect(wrapper.emitted('open-details')).toBeUndefined()
  })

  it('filters install tiles by source category when a filter chip is active', async () => {
    installMockApi([
      makeInstall({ id: 'l', name: 'LocalThing', sourceCategory: 'local' }),
      makeInstall({
        id: 'd',
        name: 'LegacyDesktopThing',
        sourceCategory: 'local',
        sourceId: 'desktop'
      }),
      makeInstall({ id: 'r', name: 'RemoteThing', sourceCategory: 'remote' })
    ])
    const wrapper = mountChooser()
    await flushPromises()
    ;(wrapper.vm as unknown as { activeFilter: string }).activeFilter = 'remote'
    await flushPromises()

    const tiles = wrapper.findAll('.chooser-tile')
    const installTiles = tiles.filter(
      (t) =>
        !t.classes().includes('chooser-tile-new') && !t.classes().includes('chooser-tile-cloud')
    )
    expect(installTiles.length).toBe(1)
    expect(installTiles[0]!.text()).toContain('RemoteThing')
  })

  it('groups Legacy Desktop builds under This computer without a separate filter', async () => {
    installMockApi([
      makeInstall({ id: 'l', name: 'LocalThing', sourceCategory: 'local' }),
      makeInstall({
        id: 'd',
        name: 'LegacyDesktopThing',
        sourceCategory: 'local',
        sourceId: 'desktop'
      }),
      makeInstall({ id: 'r', name: 'RemoteThing', sourceCategory: 'remote' }),
      makeInstall({ id: 'c', name: 'CloudThing', sourceCategory: 'cloud' })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(tabButtons(wrapper).map((tab) => tab.text())).toEqual([
      'All',
      'This computer',
      'Cloud',
      'Remote'
    ])
    expect(tabButtons(wrapper)[0]!.attributes('data-state')).toBe('on')

    await tabButtons(wrapper)[1]!.trigger('click')
    await flushPromises()

    expect(
      wrapper
        .findAll('.chooser-tile-name')
        .map((tile) => tile.text())
        .sort()
    ).toEqual(['LegacyDesktopThing', 'LocalThing'])
  })

  it('labels a build install so its release cannot be read as a ComfyUI version', async () => {
    installMockApiSignedIn(
      [
        makeInstall({
          id: 'built',
          name: 'BuiltThing',
          sourceId: 'comfybuilder',
          version: 'v0.28.2',
          distributionVersion: '7'
        })
      ],
      []
    )
    const wrapper = mountChooser()
    await flushPromises()
    const tile = wrapper.findAll('.chooser-tile').find((t) => t.text().includes('BuiltThing'))!
    const meta = tile.find('.chooser-tile-meta-line').text()
    expect(meta).toContain('v0.28.2')
    expect(meta).toContain('Version 7')
    expect(meta).not.toContain('Standalone')
  })

  it('does not render Build catalog entries on the dashboard', async () => {
    installMockApiSignedIn(
      [],
      [
        makeBuild({ id: 'ok', name: 'InstallableThing', state: 'installable' }),
        makeBuild({ id: 'nb', name: 'NoBuildThing', state: 'no-build' }),
        makeBuild({ id: 'pm', name: 'WrongPlatformThing', state: 'platform-mismatch' })
      ],
      { id: 'w1', name: 'Comfy Design Team' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.text()).not.toContain('InstallableThing')
    expect(wrapper.text()).not.toContain('NoBuildThing')
    expect(wrapper.text()).not.toContain('WrongPlatformThing')
  })

  it('shows the Personal workspace and its legacy and canonical installs when signed out', async () => {
    installMockApi([
      makeInstall({
        id: 'builder-1',
        name: 'Unassigned Studio',
        sourceId: 'comfybuilder',
        distributionId: 'd-unassigned',
        status: 'installed'
      } as unknown as Partial<Installation>),
      makeInstall({
        id: 'personal-1',
        name: 'Personal Studio',
        workspaceId: 'personal',
        status: 'installed'
      }),
      makeInstall({
        id: 'builder-2',
        name: 'Workspace Studio',
        sourceId: 'comfybuilder',
        distributionId: 'd-workspace',
        workspaceId: 'workspace-a',
        status: 'installed'
      } as unknown as Partial<Installation>)
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const names = wrapper.findAll('.chooser-tile-name').map((w) => w.text())
    expect(names).toContain('Unassigned Studio')
    expect(names).toContain('Personal Studio')
    expect(names).not.toContain('Workspace Studio')
    expect(wrapper.find('[data-testid="chooser-workspace-refresh"]').exists()).toBe(false)
  })

  it('renders the dashboard as one instance grid', async () => {
    installMockApi([makeInstall({ id: 'a', name: 'Alpha' })])
    const wrapper = mountChooser()
    await flushPromises()
    const grids = wrapper.findAll('.chooser-family-grid')
    expect(grids.length).toBe(1)
  })

  it('offers a workspace refresh in the toolbar only when signed in', async () => {
    installMockApiSignedIn([makeInstall({ name: 'One', workspaceId: 'w1' })], [], {
      id: 'w1',
      name: 'Comfy Design Team'
    })
    const wrapper = mountChooser()
    await flushPromises()

    const toolbar = wrapper.get('.chooser-toolbar')
    expect(toolbar.find('.chooser-search').exists()).toBe(true)
    expect(toolbar.find('[data-testid="chooser-workspace-refresh"]').exists()).toBe(true)
  })

  it('offers Deploy to Cloud for an instance owned by the selected workspace', async () => {
    installMockApiSignedIn(
      [
        makeInstall({
          id: 'local',
          name: 'LocalThing',
          sourceId: 'comfybuilder',
          workspaceId: 'w1',
          status: 'installed',
          installPath: '/installs/local'
        })
      ],
      [],
      { id: 'w1', name: 'Comfy Design Team' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper.find(`[data-testid="${TID.dashboardTile('local')}"]`).trigger('contextmenu')

    expect(await shownBuildMenu('local')).toContain('promote-to-workspace')
    const upload = buildMenuItem('local', 'promote-to-workspace')!
    expect(upload.textContent?.trim()).toBe('Deploy to Cloud')
    expect(upload.hasAttribute('data-disabled')).toBe(false)
  })

  it('shows draft progress on the originating build after Set up manually and prevents it from starting', async () => {
    const api = installMockApiSignedIn(
      [
        makeInstall({
          id: 'local',
          name: 'LocalThing',
          sourceId: 'standalone',
          status: 'installed',
          installPath: '/installs/local'
        })
      ],
      [],
      { id: 'w1', name: 'Comfy Design Team' }
    )
    let finishPromotion!: (result: { ok: true }) => void
    api.comfybuilder.promoteLocalInstance.mockReturnValue(
      new Promise((resolve) => {
        finishPromotion = resolve
      })
    )
    const wrapper = mountChooser()
    await flushPromises()
    await selectWorkspace('personal')

    const tile = wrapper.find(`[data-testid="${TID.dashboardTile('local')}"]`)
    await tile.trigger('contextmenu')
    await shownBuildMenu('local')

    buildMenuItem('local', 'promote-to-workspace')!.click()
    await setUpManuallyFromTheDialog()
    try {
      await wrapper.vm.$nextTick()
      expect(tile.find('.chooser-tile-status--promoting').text()).toBe('Creating…')
      expect(tile.find('.chooser-tile-status-spinner').exists()).toBe(true)
      expect(api.comfybuilder.promoteLocalInstance).toHaveBeenCalledExactlyOnceWith('local')
      expect(tile.find('[data-testid="chooser-tile-open"]').exists()).toBe(false)

      await tile.trigger('click')
      await flushPromises()
      expect(wrapper.emitted('pick')).toBeUndefined()
      expect(await openBuildMenu(wrapper, 'local')).not.toContain('launch')
    } finally {
      finishPromotion({ ok: true })
      await flushPromises()
    }
    expect(tile.find('.chooser-tile-status--promoting').exists()).toBe(false)
    expect(tile.find('[data-testid="chooser-tile-open"]').exists()).toBe(true)
  })

  it.each([
    ['a Builder install', { sourceId: 'comfybuilder' }, 'w1', true],
    ['an active-workspace install', { sourceId: 'standalone', workspaceId: 'w1' }, 'w1', false],
    [
      'an install owned by another workspace',
      { sourceId: 'standalone', workspaceId: 'w2' },
      'w2',
      false
    ]
  ])(
    'offers Deploy to Cloud for %s',
    async (_label, installOverrides, activeWorkspaceId, useUnmanaged) => {
      installMockApiSignedIn(
        [
          makeInstall({
            id: 'ineligible',
            name: 'Ineligible',
            status: 'installed',
            installPath: '/installs/ineligible',
            ...installOverrides
          })
        ],
        [],
        { id: activeWorkspaceId, name: 'Comfy Design Team' }
      )
      const wrapper = mountChooser()
      await flushPromises()
      if (useUnmanaged) {
        await selectWorkspace('personal')
      }

      await wrapper
        .find(`[data-testid="${TID.dashboardTile('ineligible')}"]`)
        .trigger('contextmenu')

      expect(await shownBuildMenu('ineligible')).toContain('promote-to-workspace')
    }
  )

  it('loads Builds when an authenticated workspace dashboard mounts', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Comfy Design Team' })

    mountChooser()
    await flushPromises()

    expect(api.comfybuilder.listBuilds).toHaveBeenCalledOnce()
  })

  it('prefetches Builds when the selected workspace changes', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.comfybuilder.switchWorkspace.mockImplementation(async (workspaceId: string) => ({
      signedIn: true,
      workspaceType: 'team',
      workspaceId
    }))
    const wrapper = mountChooser()
    await flushPromises()
    api.comfybuilder.listBuilds.mockClear()

    await selectWorkspace('w2')

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledExactlyOnceWith('w2', 'chosen')
    expect(api.comfybuilder.listBuilds).toHaveBeenCalledOnce()
  })

  it.each([
    ['unavailable', 'This workspace is unavailable.'],
    ['retryable', "Couldn't switch workspace. Check your connection and try again."]
  ])(
    'shows a %s switch failure inline, opens no modal, and fetches no Builds for the wrong workspace',
    async (failure, message) => {
      const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
      api.comfybuilder.listWorkspaces.mockResolvedValue([
        { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
        { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
      ])
      api.comfybuilder.switchWorkspace.mockResolvedValue({
        signedIn: true,
        workspaceType: 'team',
        workspaceId: 'w1',
        workspaceSwitchFailure: failure
      })
      const wrapper = mountChooser()
      await flushPromises()
      api.comfybuilder.listBuilds.mockClear()
      expect(wrapper.find('[data-testid="chooser-workspace-switch-failure"]').exists()).toBe(false)

      await selectWorkspace('w2')

      expect(wrapper.get('[data-testid="chooser-workspace-switch-failure"]').text()).toBe(message)
      expect(mockModal.alert).not.toHaveBeenCalled()
      expect(api.comfybuilder.listBuilds).not.toHaveBeenCalled()
    }
  )

  it('follows main back to the anchor: selection and status converge with no new switch', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.comfybuilder.switchWorkspace.mockImplementation(async (workspaceId: string) => ({
      signedIn: true,
      workspaceType: 'team',
      workspaceId
    }))
    let authChanged: (status: unknown) => void = () => {}
    api.comfybuilder.onAuthChanged.mockImplementation(((callback: (status: unknown) => void) => {
      authChanged = callback
      return () => {}
    }) as never)
    const wrapper = mountChooser()
    await flushPromises()
    await selectWorkspace('w2')
    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('w2')
    api.comfybuilder.switchWorkspace.mockClear()
    api.comfybuilder.listBuilds.mockClear()

    authChanged({ signedIn: true, workspaceType: 'team', workspaceId: 'w1' })
    await flushPromises()

    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('w1')
    expect(api.comfybuilder.switchWorkspace).not.toHaveBeenCalled()
    expect(api.comfybuilder.listBuilds).toHaveBeenCalledOnce()
  })

  it('retries a failed switch from the refresh button and clears the failure', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.comfybuilder.switchWorkspace.mockResolvedValueOnce({
      signedIn: true,
      workspaceType: 'team',
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })
    const wrapper = mountChooser()
    await flushPromises()
    await selectWorkspace('w2')
    api.comfybuilder.switchWorkspace.mockResolvedValueOnce({
      signedIn: true,
      workspaceType: 'team',
      workspaceId: 'w2'
    })

    await wrapper.find('[data-testid="chooser-workspace-refresh"]').trigger('click')
    await flushPromises()

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledTimes(2)
    expect(api.comfybuilder.switchWorkspace).toHaveBeenLastCalledWith('w2', 'chosen')
    expect(wrapper.find('[data-testid="chooser-workspace-switch-failure"]').exists()).toBe(false)
  })

  it('restores a saved selection that arrives after the default resolved', async () => {
    const api = installMockApiSignedIn([], [], { id: 'p1', name: 'Personal' })
    api.comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceType: 'personal',
      workspaceId: 'p1'
    })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'p1', name: 'Personal', type: 'personal', role: 'owner' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    let resolveSaved: (workspaceId: string) => void = () => {}
    const saved = new Promise<string>((resolve) => (resolveSaved = resolve))
    api.getSetting.mockImplementation(async (key: string) =>
      key === 'dashboardWorkspaceId' ? saved : undefined
    )
    api.comfybuilder.switchWorkspace.mockResolvedValue({
      signedIn: true,
      workspaceType: 'personal',
      workspaceId: 'p1',
      workspaceSwitchFailure: 'retryable'
    })
    mountChooser()
    await flushPromises()

    resolveSaved('w2')
    await flushPromises()

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledExactlyOnceWith('w2', 'restored')
  })

  it('keeps a person choosing Personal as their choice while the catalog loads', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' }
    ])
    const wrapper = mountChooser()
    await flushPromises()
    api.comfybuilder.switchWorkspace.mockResolvedValue({
      signedIn: true,
      workspaceType: 'personal',
      workspaceId: 'p1'
    })
    api.comfybuilder.switchWorkspace.mockClear()

    await selectWorkspace(PERSONAL_WORKSPACE_ID)
    expect(api.comfybuilder.switchWorkspace).not.toHaveBeenCalled()

    useAuthStore().workspaces = [
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'p1', name: 'Personal', type: 'personal', role: 'owner' }
    ]
    await flushPromises()

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledExactlyOnceWith('p1', 'chosen')
  })

  it('counts a pick made in another surface as a person choosing it', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.comfybuilder.switchWorkspace.mockResolvedValue({
      signedIn: true,
      workspaceType: 'team',
      workspaceId: 'w2'
    })
    const wrapper = mountChooser()
    await flushPromises()
    wrapper.unmount()
    useDashboardScopeStore().selectWorkspace('w2')

    mount(ChooserView)
    await flushPromises()

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledExactlyOnceWith('w2', 'chosen')
  })

  it('restores a saved selection at launch without asking for a browser', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Workspace A' })
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.getSetting.mockImplementation(async (key: string) =>
      key === 'dashboardWorkspaceId' ? 'w2' : undefined
    )
    api.comfybuilder.switchWorkspace.mockResolvedValue({
      signedIn: true,
      workspaceType: 'team',
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    const relaunched = mountChooser()
    await flushPromises()

    expect(api.comfybuilder.switchWorkspace).toHaveBeenCalledExactlyOnceWith('w2', 'restored')
    expect(relaunched.find('[data-testid="chooser-workspace-switch-failure"]').exists()).toBe(true)
  })

  it('refreshes workspace membership and Builds', async () => {
    const api = installMockApiSignedIn([], [], { id: 'w1', name: 'Comfy Design Team' })
    const wrapper = mountChooser()
    await flushPromises()
    api.comfybuilder.listWorkspaces.mockClear()
    api.comfybuilder.listBuilds.mockClear()

    await wrapper.find('[data-testid="chooser-workspace-refresh"]').trigger('click')
    await flushPromises()

    expect(api.comfybuilder.listWorkspaces).toHaveBeenCalledOnce()
    expect(api.comfybuilder.listBuilds).toHaveBeenCalledOnce()
  })

  it('shows only installs owned by the selected workspace', async () => {
    installMockApiSignedIn(
      [
        makeInstall({ id: 'local', name: 'LocalThing' }),
        makeInstall({
          id: 'built-a',
          name: 'Workspace A Build',
          sourceId: 'comfybuilder',
          workspaceId: 'w1'
        }),
        makeInstall({
          id: 'built-b',
          name: 'Workspace B Build',
          sourceId: 'comfybuilder',
          workspaceId: 'w2'
        })
      ],
      [makeBuild({ id: 'd1', name: 'AvailableThing' })],
      { id: 'w1', name: 'Comfy Design Team' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.text()).toContain('Workspace A Build')
    expect(wrapper.text()).not.toContain('Workspace B Build')
    expect(wrapper.text()).not.toContain('LocalThing')
    expect(wrapper.text()).not.toContain('AvailableThing')
  })

  it('restores the saved scope and reconciles its grid after membership changes', async () => {
    const api = installMockApiSignedIn(
      [
        makeInstall({ id: 'a', name: 'A instance', workspaceId: 'w1' }),
        makeInstall({ id: 'b', name: 'B instance', workspaceId: 'w2' })
      ],
      [],
      { id: 'w1', name: 'Workspace A' }
    )
    api.getSetting.mockResolvedValue('w2')
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'owner' },
      { id: 'w2', name: 'Workspace B', type: 'team', role: 'owner' }
    ])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.text()).toContain('B instance')
    expect(wrapper.text()).not.toContain('A instance')
    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('w2')
    expect(api.setSetting).not.toHaveBeenCalled()

    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Workspace A', type: 'team', role: 'owner' }
    ])
    await wrapper.get('[data-testid="chooser-workspace-refresh"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('A instance')
    expect(wrapper.text()).not.toContain('B instance')
    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('w1')
    expect(api.setSetting).toHaveBeenCalledWith('dashboardWorkspaceId', 'w1')
    wrapper.unmount()
  })

  it('switches between Personal and team workspaces without leaking other-workspace installs', async () => {
    const api = installMockApiSignedIn(
      [
        makeInstall({ id: 'local', name: 'LocalThing' }),
        makeInstall({
          id: 'built-a',
          name: 'Workspace A Build',
          sourceId: 'comfybuilder',
          workspaceId: 'workspace-a',
          distributionId: 'build-a'
        }),
        makeInstall({
          id: 'built-b',
          name: 'Workspace B Build',
          sourceId: 'comfybuilder',
          workspaceId: 'workspace-b',
          distributionId: 'build-b'
        })
      ],
      [],
      { id: 'workspace-a', name: 'Workspace A' }
    )
    api.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-a', name: 'Workspace A', type: 'team', role: 'admin' },
      { id: 'workspace-b', name: 'Workspace B', type: 'team', role: 'admin' }
    ])
    api.comfybuilder.switchWorkspace.mockImplementation(async (workspaceId: string) => ({
      signedIn: true,
      workspaceType: 'team',
      workspaceId
    }))
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.text()).toContain('Workspace A Build')
    expect(wrapper.text()).not.toContain('Workspace B Build')
    expect(wrapper.text()).not.toContain('LocalThing')

    await selectWorkspace('personal')
    expect(wrapper.text()).toContain('LocalThing')
    expect(wrapper.text()).not.toContain('Workspace A Build')
    expect(wrapper.text()).not.toContain('Workspace B Build')
    expect(api.comfybuilder.switchWorkspace).not.toHaveBeenCalled()

    await selectWorkspace('workspace-b')
    expect(wrapper.text()).toContain('Workspace B Build')
    expect(wrapper.text()).not.toContain('Workspace A Build')
    expect(wrapper.text()).not.toContain('LocalThing')

    await selectWorkspace('workspace-a')
    expect(wrapper.text()).toContain('Workspace A Build')
    expect(wrapper.text()).not.toContain('Workspace B Build')
  })

  it('keeps the shared New Instance scope in sync with the selected workspace', async () => {
    installMockApiSignedIn([], [], { id: 'w1', name: 'Comfy Design Team' })
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper.get('.chooser-tile-new').trigger('click')
    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('w1')
    expect(wrapper.emitted('show-new-install')?.at(-1)).toEqual([])

    await selectWorkspace('personal')
    await wrapper.get('.chooser-tile-new').trigger('click')
    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('personal')
    expect(wrapper.emitted('show-new-install')?.at(-1)).toEqual([])
  })

  it('shows the no-matches state for the selected workspace search', async () => {
    installMockApiSignedIn(
      [makeInstall({ id: 'workspace', name: 'WorkspaceThing', workspaceId: 'w1' })],
      [],
      { id: 'w1', name: 'Comfy Design Team' }
    )
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper.find('input').setValue('zzz-matches-nothing')
    await flushPromises()
    expect(wrapper.find('.chooser-empty').exists()).toBe(true)
  })

  it('shows the free-runs pill on cloud install tiles when the flag is on', async () => {
    const cloudInst = makeInstall({ id: 'cloud-1', name: 'Comfy Cloud', sourceCategory: 'cloud' })
    const api = installMockApi([cloudInst])
    api.getCloudFreeRunsEnabled.mockResolvedValue(true)
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.find('[data-testid="chooser-cloud-runs-pill"]').exists()).toBe(true)
    expect(wrapper.find('.chooser-tile-new [data-testid="chooser-cloud-runs-pill"]').exists()).toBe(
      false
    )
  })

  it('keeps local tiles and the flag-off state pill-free', async () => {
    const localInst = makeInstall({ id: 'local-1', sourceCategory: 'local' })
    installMockApi([localInst])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.find('[data-testid="chooser-cloud-runs-pill"]').exists()).toBe(false)
  })
})

describe('ChooserView - why-Cloud explainer', () => {
  function cloudInstall(): Installation {
    return makeInstall({ id: 'cloud-1', name: 'Comfy Cloud', sourceCategory: 'cloud' })
  }

  async function offersWhyCloud(wrapper: VueWrapper, id = 'cloud-1'): Promise<boolean> {
    const items = await openBuildMenu(wrapper, id)
    buildMenu(id)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await vi.waitFor(() => expect(buildMenu(id)).toBeNull())
    return items.includes('why-cloud')
  }

  async function openWhyCloud(wrapper: VueWrapper): Promise<void> {
    await openBuildMenu(wrapper, 'cloud-1')
    await chooseFromBuildMenu('cloud-1', 'why-cloud')
  }

  it('offers the explainer in the cloud tile menu, not on local tiles', async () => {
    installMockApi([cloudInstall(), makeInstall({ id: 'local-1', sourceCategory: 'local' })])
    const wrapper = mountChooser()
    await flushPromises()
    expect(await offersWhyCloud(wrapper)).toBe(true)
    expect(await offersWhyCloud(wrapper, 'local-1')).toBe(false)
  })

  it('puts no button inside the tile: the explainer lives in its menu', async () => {
    installMockApi([cloudInstall()])
    const wrapper = mountChooser()
    await flushPromises()
    const body = wrapper.get('.chooser-tile-body')
    expect(body.text()).toContain('Comfy Cloud')
    expect(body.findAll('button')).toHaveLength(0)
  })

  it('withholds the explainer from paid subscribers', async () => {
    const api = installMockApi([cloudInstall()])
    api.getCloudUserTier.mockResolvedValue('paid')
    const wrapper = mountChooser()
    await flushPromises()
    expect(await offersWhyCloud(wrapper)).toBe(false)
  })

  it('fails closed until the tier lookup succeeds', async () => {
    const api = installMockApi([cloudInstall()])
    api.getCloudUserTier.mockRejectedValue(new Error('offline'))
    const wrapper = mountChooser()
    await flushPromises()
    expect(await offersWhyCloud(wrapper)).toBe(false)
  })

  it('opens the modal without launching the install behind it', async () => {
    const api = installMockApi([cloudInstall()])
    const wrapper = mountChooser()
    await flushPromises()
    expect(wrapper.findComponent(WhyTryCloudModal).exists()).toBe(false)

    await openWhyCloud(wrapper)

    expect(wrapper.findComponent(WhyTryCloudModal).exists()).toBe(true)
    expect(wrapper.emitted('pick')).toBeUndefined()
    expect(api.runAction).not.toHaveBeenCalled()
  })

  it('launches Cloud from the modal CTA and closes the modal', async () => {
    const api = installMockApi([cloudInstall()])
    const wrapper = mountChooser()
    await flushPromises()
    await openWhyCloud(wrapper)

    wrapper.findComponent(WhyTryCloudModal).vm.$emit('try-cloud')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('cloud-1', 'launch')
    expect(wrapper.findComponent(WhyTryCloudModal).exists()).toBe(false)
  })

  it('keeps the explainer open and reports a failed launch', async () => {
    const api = installMockApi([cloudInstall()])
    api.runAction.mockResolvedValue({ ok: false })
    const wrapper = mountChooser()
    await flushPromises()
    await openWhyCloud(wrapper)

    wrapper.findComponent(WhyTryCloudModal).vm.$emit('try-cloud')
    await flushPromises()

    expect(wrapper.findComponent(WhyTryCloudModal).exists()).toBe(true)
    expect(mockModal.alert).toHaveBeenCalledWith({
      title: "Couldn't open Comfy Cloud",
      message: 'Check your connection and try again from Home.'
    })
  })

  it('closes without launching when dismissed', async () => {
    const api = installMockApi([cloudInstall()])
    const wrapper = mountChooser()
    await flushPromises()
    await openWhyCloud(wrapper)

    wrapper.findComponent(WhyTryCloudModal).vm.$emit('close')
    await flushPromises()

    expect(wrapper.findComponent(WhyTryCloudModal).exists()).toBe(false)
    expect(api.runAction).not.toHaveBeenCalled()
  })

  it('stands the explainer down while the cloud tile is running', async () => {
    installMockApi([cloudInstall()])
    const wrapper = mountChooser()
    await flushPromises()
    expect(await offersWhyCloud(wrapper)).toBe(true)

    useSessionStore().runningInstances.set('cloud-1', { installationId: 'cloud-1' } as never)
    await flushPromises()

    expect(await offersWhyCloud(wrapper)).toBe(false)
  })
})

describe('ChooserView managed builds', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockModal.alert.mockClear()
  })

  function installManagedApi(
    enabled: boolean,
    cloudBuilds: unknown[] = [],
    role = 'owner'
  ): MockApi {
    const api = installMockApiSignedIn(
      [
        makeInstall({
          id: 'product-shots',
          name: 'Product shots',
          sourceId: 'comfybuilder',
          distributionId: 'b-installed',
          workspaceId: 'w1',
          status: 'installed',
          installPath: '/installs/product-shots'
        })
      ],
      [
        makeBuild({ id: 'b-installed', name: 'Product shots', installedVersion: 3 }),
        makeBuild({ id: 'b-available', name: 'Video upscale' }),
        makeBuild({ id: 'b-deployed', name: 'Hunyuan video' })
      ],
      { id: 'w1', name: 'Silverside' }
    )
    api.comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceType: 'team',
      workspaceId: 'w1',
      role
    })
    Object.assign(api, { getManagedBuildsEnabled: vi.fn().mockResolvedValue(enabled) })
    Object.assign(api.comfybuilder, {
      listCloudBuilds: vi.fn().mockResolvedValue(cloudBuilds),
      runCloudBuildAction: vi.fn().mockResolvedValue({ ok: true }),
      openOnPlatform: vi.fn().mockResolvedValue(undefined),
      openCloudBuild: vi.fn().mockResolvedValue(undefined),
      cloudBuildLink: vi.fn().mockResolvedValue(null),
      hasWorkspaceBuilds: vi.fn().mockResolvedValue(true)
    })
    return api
  }

  const hunyuanOnCloud = {
    deploymentId: 'd1',
    buildId: 'b-deployed',
    name: 'Hunyuan video',
    version: 2,
    status: 'running',
    updatedAt: '2026-12-01T00:00:00Z'
  }

  it('shows a card for each deployment of a build installed here, beside its installed card', async () => {
    const onCloud = (deploymentId: string, status: string) => ({
      deploymentId,
      buildId: 'b-installed',
      name: 'Product shots',
      deploymentName: deploymentId,
      version: 3,
      status,
      updatedAt: '2026-12-01T00:00:00Z'
    })
    installManagedApi(true, [onCloud('default', 'running'), onCloud('staging', 'stopped')])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-default"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="managed-build-cloud-staging"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Product shots')
  })

  it('shows a member only the running deployment of a build installed here', async () => {
    installManagedApi(
      true,
      [
        { ...hunyuanOnCloud, deploymentId: 'default', buildId: 'b-installed', status: 'running' },
        { ...hunyuanOnCloud, deploymentId: 'staging', buildId: 'b-installed', status: 'stopped' }
      ],
      'member'
    )
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-default"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="managed-build-cloud-staging"]').exists()).toBe(false)
  })

  it('keeps today’s Builds page while the flag is off', async () => {
    const api = installManagedApi(false, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-builds-sections"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="managed-build-available-b-available"]').exists()).toBe(false)
    expect(api.comfybuilder.listCloudBuilds).not.toHaveBeenCalled()
  })

  it('shows Cloud builds and not-installed builds of the workspace when the flag is on', async () => {
    installManagedApi(true, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-builds-sections"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').text()).toContain('Running')
    expect(wrapper.find('[data-testid="managed-build-available-b-available"]').text()).toContain(
      'Not installed'
    )
    expect(wrapper.find('[data-testid="managed-build-available-b-deployed"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="managed-build-available-b-installed"]').exists()).toBe(false)
  })

  it('runs a not-installed build on Cloud through its Platform build page', async () => {
    const api = installManagedApi(true)
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-available-b-available"]')
      .get('[data-testid="managed-build-run-on-cloud"]')
      .trigger('click')
    await flushPromises()

    expect(api.comfybuilder.openOnPlatform).toHaveBeenCalledWith({
      kind: 'build',
      buildId: 'b-available'
    })
  })

  it('shows Starting at once while a stopped Cloud build starts', async () => {
    const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
    api.comfybuilder.runCloudBuildAction.mockReturnValue(new Promise(() => {}))
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-start"]')
      .trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="managed-build-cloud-status"]').text()).toBe('Starting')
    expect(wrapper.find('[data-testid="managed-build-cloud-changing"]').exists()).toBe(true)
  })

  it('lists builds that install here before builds not available on this computer', async () => {
    const api = installManagedApi(true)
    api.comfybuilder.listBuilds.mockResolvedValue([
      makeBuild({
        id: 'b-elsewhere',
        name: 'Newer elsewhere',
        state: 'platform-mismatch',
        targetOs: ['mac'],
        updatedAt: '2026-12-05T00:00:00Z'
      }),
      makeBuild({ id: 'b-here', name: 'Older here', updatedAt: '2026-12-01T00:00:00Z' })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(
      wrapper
        .findAll('[data-testid^="managed-build-available-"]')
        .map((tile) => tile.attributes('data-testid'))
    ).toEqual(['managed-build-available-b-here', 'managed-build-available-b-elsewhere'])
  })

  it('lists running Cloud builds first, then stopped ones with the latest stop first', async () => {
    const deployment = (id: string, status: string, day: number) => ({
      ...hunyuanOnCloud,
      deploymentId: id,
      buildId: `cloud-only-${id}`,
      status,
      updatedAt: `2026-12-0${day}T00:00:00Z`
    })
    installManagedApi(true, [
      deployment('dstopped-old', 'stopped', 2),
      deployment('djust-stopped', 'stopped', 9),
      deployment('drunning-old', 'running', 1),
      deployment('drunning-new', 'running', 5)
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(
      wrapper
        .findAll('[data-testid^="managed-build-cloud-d"]')
        .map((card) => card.attributes('data-testid'))
    ).toEqual([
      'managed-build-cloud-drunning-new',
      'managed-build-cloud-drunning-old',
      'managed-build-cloud-djust-stopped',
      'managed-build-cloud-dstopped-old'
    ])
  })

  it('shows the 4 most recent Cloud builds, then Show all', async () => {
    const cloudBuilds = Array.from({ length: 6 }, (_, index) => ({
      ...hunyuanOnCloud,
      deploymentId: `d${index}`,
      buildId: `cloud-only-${index}`,
      updatedAt: `2026-12-0${6 - index}T00:00:00Z`
    }))
    installManagedApi(true, cloudBuilds)
    const wrapper = mountChooser()
    await flushPromises()

    const cloudCards = () =>
      wrapper
        .findAll('[data-testid^="managed-build-cloud-d"]')
        .map((card) => card.attributes('data-testid'))
    expect(cloudCards()).toEqual([
      'managed-build-cloud-d0',
      'managed-build-cloud-d1',
      'managed-build-cloud-d2',
      'managed-build-cloud-d3'
    ])
    const showAll = wrapper.get('[data-testid="managed-builds-show-all"]')
    expect(showAll.text()).toBe('Show all 6')

    await showAll.trigger('click')
    await flushPromises()

    expect(cloudCards()).toHaveLength(6)
    expect(wrapper.find('[data-testid="managed-builds-show-all"]').exists()).toBe(false)

    await wrapper.get('[data-testid="managed-builds-show-less"]').trigger('click')
    await flushPromises()

    expect(cloudCards()).toHaveLength(4)
    expect(wrapper.find('[data-testid="managed-builds-show-less"]').exists()).toBe(false)
  })

  it('starts a stopped Cloud build from its Start button without opening it, and never steps back to Deploying', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'deploying' }
      ])
      await wrapper
        .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-start"]')
        .trigger('click')
      await flushPromises()

      const status = () => wrapper.get('[data-testid="managed-build-cloud-status"]').text()
      expect(api.comfybuilder.runCloudBuildAction).toHaveBeenCalledWith('d1', 'start')
      expect(status()).toBe('Starting')

      api.comfybuilder.listCloudBuilds.mockResolvedValue([hunyuanOnCloud])
      await vi.advanceTimersByTimeAsync(10_000)
      await flushPromises()

      expect(status()).toBe('Running')
      expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()
      expect(mockModal.alert).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('starts a stopped Cloud build from a click on its card and opens it once it is running', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'starting' }
      ])
      await wrapper
        .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
        .trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()
      expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([hunyuanOnCloud])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()

      expect(api.comfybuilder.openCloudBuild).toHaveBeenCalledWith('d1', 'Hunyuan video')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps waiting through a failed refresh and opens a started Cloud build once it runs', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockRejectedValue(
        new Error('Could not list Comfy Cloud deployments')
      )
      await wrapper
        .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
        .trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()
      expect(wrapper.get('[data-testid="managed-build-cloud-status"]').text()).toBe('Starting')

      api.comfybuilder.listCloudBuilds.mockResolvedValue([hunyuanOnCloud])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()

      expect(api.comfybuilder.openCloudBuild).toHaveBeenCalledWith('d1', 'Hunyuan video')
      expect(mockModal.alert).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a deleted Cloud build gone while Cloud still lists it during teardown', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [hunyuanOnCloud])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'stopping' }
      ])
      wrapper.findComponent(ChooserCloudBuildTile).vm.$emit('action', hunyuanOnCloud, 'delete')
      await flushPromises()

      expect(api.comfybuilder.runCloudBuildAction).toHaveBeenCalledWith('d1', 'delete')
      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(false)

      await vi.advanceTimersByTimeAsync(9000)
      await flushPromises()
      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(false)

      api.comfybuilder.listCloudBuilds.mockResolvedValue([])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()
      expect(mockModal.alert).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps checking a deleted Cloud build on its own and shows it again if teardown fails', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [hunyuanOnCloud])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([hunyuanOnCloud])
      wrapper.findComponent(ChooserCloudBuildTile).vm.$emit('action', hunyuanOnCloud, 'delete')
      await flushPromises()
      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(false)

      api.comfybuilder.listCloudBuilds.mockResolvedValue([{ ...hunyuanOnCloud, status: 'failed' }])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()

      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(true)
      expect(mockModal.alert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Its Cloud server couldn't be shut down. Try again, or check it on Platform."
        })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a failed Cloud build again when its retried delete moves on and then fails', async () => {
    vi.useFakeTimers()
    try {
      const failed = { ...hunyuanOnCloud, status: 'failed' as const }
      const api = installManagedApi(true, [failed])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([failed])
      wrapper.findComponent(ChooserCloudBuildTile).vm.$emit('action', failed, 'delete')
      await flushPromises()
      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(false)

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'stopping' }
      ])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()
      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(false)

      api.comfybuilder.listCloudBuilds.mockResolvedValue([failed])
      await vi.advanceTimersByTimeAsync(3000)
      await flushPromises()

      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(true)
      expect(mockModal.alert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Its Cloud server couldn't be shut down. Try again, or check it on Platform."
        })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows a deleted Cloud build again and says so when Cloud still lists it at the deadline', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [hunyuanOnCloud])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'stopping' }
      ])
      wrapper.findComponent(ChooserCloudBuildTile).vm.$emit('action', hunyuanOnCloud, 'delete')
      await flushPromises()

      await vi.advanceTimersByTimeAsync(TRANSITION_HOLD_MS + 6000)
      await flushPromises()

      expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(true)
      expect(mockModal.alert).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "We couldn't confirm it was deleted. Check it on Platform."
        })
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the Cloud cards when a refresh fails', async () => {
    const api = installManagedApi(true, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    api.comfybuilder.listCloudBuilds.mockRejectedValue(
      new Error('Could not list Comfy Cloud deployments')
    )
    await useManagedBuildsStore().fetchCloudBuilds()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(true)
  })

  it('sorts Cloud cards and available builds by name on request', async () => {
    installManagedApi(true, [
      { ...hunyuanOnCloud, deploymentId: 'd1', name: 'Zebra stills', status: 'running' },
      { ...hunyuanOnCloud, deploymentId: 'd2', name: 'Anime loop', status: 'stopped' }
    ])
    const wrapper = mountChooser()
    await flushPromises()
    const cloudNames = () =>
      wrapper.findAllComponents(ChooserCloudBuildTile).map((tile) => tile.props('cloudBuild').name)
    expect(cloudNames()).toEqual(['Zebra stills', 'Anime loop'])

    wrapper.findComponent(SortMenu).vm.$emit('update:modelValue', 'name')
    await flushPromises()

    expect(cloudNames()).toEqual(['Anime loop', 'Zebra stills'])
  })

  it('says it did not start, and opens nothing, when a started Cloud build never runs', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'starting' }
      ])
      await wrapper
        .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
        .trigger('click')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
      await flushPromises()

      expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()
      expect(mockModal.alert).toHaveBeenCalledWith({
        title: expect.stringContaining('Hunyuan video'),
        message: "It didn't start. Try again, or check it on Platform."
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens nothing after the page closes while a started Cloud build is still starting', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
      const wrapper = mountChooser()
      await flushPromises()

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, status: 'starting' }
      ])
      await wrapper
        .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
        .trigger('click')
      await flushPromises()
      wrapper.unmount()
      api.comfybuilder.listCloudBuilds.mockClear()
      api.comfybuilder.listCloudBuilds.mockResolvedValue([hunyuanOnCloud])
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
      await flushPromises()

      expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()
      expect(mockModal.alert).not.toHaveBeenCalled()
      expect(api.comfybuilder.listCloudBuilds).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the real status again when a start is refused', async () => {
    const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
    api.comfybuilder.runCloudBuildAction.mockResolvedValue({ ok: false, message: 'No credits' })
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
      .trigger('click')
    await flushPromises()

    expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()
    expect(wrapper.get('[data-testid="managed-build-cloud-d1"]').text()).not.toContain('Starting')
  })

  it('opens a deployment that needs attention on Platform, not in Cloud', async () => {
    const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'failed' }])
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
      .trigger('click')
    await flushPromises()

    expect(api.comfybuilder.openCloudBuild).not.toHaveBeenCalled()
    expect(api.comfybuilder.openOnPlatform).toHaveBeenCalledWith({
      kind: 'deployment',
      deploymentId: 'd1'
    })
  })

  it('hides Start and Run on Cloud for a workspace member, and keeps Install', async () => {
    installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }], 'member')
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-start"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="managed-build-run-on-cloud"]').exists()).toBe(false)
    expect(
      wrapper
        .get('[data-testid="managed-build-available-b-available"]')
        .find('[data-testid="managed-build-install"]')
        .exists()
    ).toBe(true)
  })

  it('shows a member only the Cloud deployments they can use', async () => {
    const api = installManagedApi(
      true,
      [
        { ...hunyuanOnCloud, status: 'stopped' },
        { ...hunyuanOnCloud, deploymentId: 'd2', buildId: 'b2' },
        { ...hunyuanOnCloud, deploymentId: 'd3', buildId: 'b3', status: 'deploying' },
        { ...hunyuanOnCloud, deploymentId: 'd4', buildId: 'b4', status: 'failed' }
      ],
      'member'
    )
    api.comfybuilder.listBuilds.mockResolvedValue([
      makeBuild({ id: 'b-installed', name: 'Product shots', installedVersion: 3 }),
      makeBuild({ id: 'b-deployed', name: 'Hunyuan video' }),
      makeBuild({
        id: 'b-cloud-only',
        name: 'Flux pro',
        state: 'platform-mismatch',
        runsOnCloud: true
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    const shown = (id: string) => wrapper.find(`[data-testid="${id}"]`).exists()
    expect(shown('managed-build-cloud-d1')).toBe(false)
    expect(shown('managed-build-cloud-d4')).toBe(false)
    expect(shown('managed-build-cloud-d2')).toBe(true)
    expect(shown('managed-build-cloud-d3')).toBe(true)
    expect(shown('managed-build-available-b-cloud-only')).toBe(false)
    expect(shown('managed-build-available-b-deployed')).toBe(true)

    await wrapper
      .get('[data-testid="managed-build-cloud-d2"] [data-testid="managed-build-cloud-open"]')
      .trigger('click')
    await flushPromises()
    expect(api.comfybuilder.runCloudBuildAction).not.toHaveBeenCalled()
    expect(api.comfybuilder.openCloudBuild).toHaveBeenCalledExactlyOnceWith('d2', 'Hunyuan video')
  })

  it('shows an owner every Cloud deployment, stopped ones too', async () => {
    installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopped' }])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-d1"]').exists()).toBe(true)
  })

  it('sends the deployment name for the Cloud window title', async () => {
    const api = installManagedApi(true, [{ ...hunyuanOnCloud, deploymentName: 'hunyuan-prod' }])
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
      .trigger('click')
    await flushPromises()

    expect(api.comfybuilder.openCloudBuild).toHaveBeenCalledWith('d1', 'hunyuan-prod')
  })

  it('puts a not-deployed Cloud-only build in Cloud with the Cloud art, and an uninstalled build in Local', async () => {
    const api = installManagedApi(true, [hunyuanOnCloud])
    api.comfybuilder.listBuilds.mockResolvedValue([
      makeBuild({ id: 'b-installed', name: 'Product shots', installedVersion: 3 }),
      makeBuild({ id: 'b-available', name: 'Video upscale', targetOs: ['linux', 'windows'] }),
      makeBuild({ id: 'b-deployed', name: 'Hunyuan video' }),
      makeBuild({
        id: 'b-cloud-only',
        name: 'Flux pro',
        state: 'platform-mismatch',
        runsOnCloud: true
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    const local = wrapper.get('[data-testid="managed-builds-section-local"]')
    const cloud = wrapper.get('[data-testid="managed-builds-section-cloud"]')
    expect(local.find('[data-testid="managed-build-available-b-available"]').exists()).toBe(true)
    expect(cloud.find('[data-testid="managed-build-available-b-cloud-only"]').exists()).toBe(true)
    expect(local.get('[data-testid="managed-builds-section-title"]').text()).toBe('Local')
    expect(cloud.get('[data-testid="managed-builds-section-title"]').text()).toBe('Cloud')
    const artOf = (id: string) =>
      wrapper
        .get(`[data-testid="managed-build-available-${id}"]`)
        .findComponent(BuildDeviceArt)
        .props('kind')
    expect(artOf('b-cloud-only')).toBe('cloud')
    expect(artOf('b-available')).not.toBe('cloud')
  })

  it('leaves out a build with no built artifact for any computer or for Cloud', async () => {
    const api = installManagedApi(true)
    api.comfybuilder.listBuilds.mockResolvedValue([
      makeBuild({ id: 'b-available', name: 'Video upscale' }),
      makeBuild({ id: 'b-never-built', name: 'Bad pin', state: 'platform-mismatch' }),
      makeBuild({
        id: 'b-mac-only',
        name: 'Mac only',
        state: 'platform-mismatch',
        targetOs: ['mac']
      })
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-available-b-never-built"]').exists()).toBe(
      false
    )
    expect(wrapper.find('[data-testid="managed-build-available-b-mac-only"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="managed-build-available-b-available"]').exists()).toBe(true)
  })

  it('shows Deploying with the amber dot while a new deployment is being set up', async () => {
    installManagedApi(true, [{ ...hunyuanOnCloud, status: 'deploying' }])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.get('[data-testid="managed-build-cloud-status"]').text()).toBe('Deploying')
    expect(wrapper.find('[data-testid="managed-build-cloud-changing"]').exists()).toBe(true)
  })

  it('checks Cloud again when Desktop comes back into focus', async () => {
    const api = installManagedApi(true)
    mountChooser()
    await flushPromises()
    const fetchesBefore = api.comfybuilder.listCloudBuilds.mock.calls.length

    api.comfybuilder.listCloudBuilds.mockResolvedValue([{ ...hunyuanOnCloud, status: 'deploying' }])
    window.dispatchEvent(new Event('focus'))
    await flushPromises()

    expect(api.comfybuilder.listCloudBuilds).toHaveBeenCalledTimes(fetchesBefore + 1)
  })

  it('looks for the new deployment after sending a build to Platform to run on Cloud', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true)
      const wrapper = mountChooser()
      await flushPromises()

      await wrapper
        .get('[data-testid="managed-build-available-b-available"]')
        .get('[data-testid="managed-build-run-on-cloud"]')
        .trigger('click')
      await flushPromises()
      const fetchesBefore = api.comfybuilder.listCloudBuilds.mock.calls.length

      api.comfybuilder.listCloudBuilds.mockResolvedValue([
        { ...hunyuanOnCloud, buildId: 'b-available', status: 'deploying' }
      ])
      await vi.advanceTimersByTimeAsync(10_000)
      await flushPromises()

      expect(api.comfybuilder.listCloudBuilds).toHaveBeenCalledTimes(fetchesBefore + 1)
      expect(wrapper.get('[data-testid="managed-build-cloud-status"]').text()).toBe('Deploying')
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the workspace avatar off Cloud deployment cards', async () => {
    installManagedApi(true, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    expect(
      wrapper
        .get('[data-testid="managed-build-cloud-d1"]')
        .findComponent({ name: 'WorkspaceAvatar' })
        .exists()
    ).toBe(false)
  })

  it('names the deployment on every Cloud card under the build name', async () => {
    installManagedApi(true, [{ ...hunyuanOnCloud, deploymentName: 'hunyuan-prod' }])
    const wrapper = mountChooser()
    await flushPromises()

    const card = wrapper.get('[data-testid="managed-build-cloud-d1"]')
    expect(card.get('.chooser-tile-name').text()).toBe('Hunyuan video')
    expect(card.get('.chooser-tile-meta-line').text()).toContain('hunyuan-prod')
  })

  it('keeps one Builds grid while loading a workspace it has not seen yet', async () => {
    const api = installManagedApi(true)
    api.comfybuilder.listCloudBuilds.mockReturnValue(new Promise(() => {}))
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-builds-section-builds"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="managed-builds-section-title"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="managed-builds-section-cloud"]').exists()).toBe(false)
  })

  it('splits Local and Cloud while loading a workspace it knows has several Cloud builds', async () => {
    const cloudBuilds = Array.from({ length: 3 }, (_, index) => ({
      ...hunyuanOnCloud,
      deploymentId: `d${index}`,
      buildId: `cloud-only-${index}`
    }))
    const api = installManagedApi(true, cloudBuilds)
    const pinia = createPinia()
    const mountWithSharedStores = () => {
      const wrapper = mount(ChooserView, { attachTo: document.body, global: { plugins: [pinia] } })
      mountedRoots.add(wrapper)
      return wrapper
    }
    const first = mountWithSharedStores()
    await flushPromises()
    expect(first.find('[data-testid="managed-builds-section-cloud"]').exists()).toBe(true)
    first.unmount()

    useManagedBuildsStore(pinia).clearCloudBuilds()
    api.comfybuilder.listCloudBuilds.mockReturnValue(new Promise(() => {}))
    const wrapper = mountWithSharedStores()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-builds-section-local"]').exists()).toBe(true)
    expect(
      wrapper
        .find('[data-testid="managed-builds-section-cloud"] [data-testid="managed-build-loading"]')
        .exists()
    ).toBe(true)
  })

  it.each(['stopping', 'starting'])('shows the amber dot on a %s Cloud build', async (status) => {
    installManagedApi(true, [{ ...hunyuanOnCloud, status }])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-changing"]').exists()).toBe(true)
  })

  it('shows no amber dot on a running or stopped Cloud build', async () => {
    installManagedApi(true, [
      hunyuanOnCloud,
      { ...hunyuanOnCloud, deploymentId: 'd2', buildId: 'b2', status: 'stopped' }
    ])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-changing"]').exists()).toBe(false)
  })

  it('re-checks a stopping Cloud build until it shows Stopped, then stops checking', async () => {
    vi.useFakeTimers()
    try {
      const api = installManagedApi(true, [{ ...hunyuanOnCloud, status: 'stopping' }])
      const wrapper = mountChooser()
      await flushPromises()
      const status = () => wrapper.get('[data-testid="managed-build-cloud-status"]').text()
      expect(status()).toBe('Stopping')
      const fetchesBefore = api.comfybuilder.listCloudBuilds.mock.calls.length

      api.comfybuilder.listCloudBuilds.mockResolvedValue([{ ...hunyuanOnCloud, status: 'stopped' }])
      await vi.advanceTimersByTimeAsync(5000)
      await flushPromises()

      expect(status()).toBe('Stopped')
      expect(api.comfybuilder.listCloudBuilds).toHaveBeenCalledTimes(fetchesBefore + 1)
      await vi.advanceTimersByTimeAsync(20000)
      expect(api.comfybuilder.listCloudBuilds).toHaveBeenCalledTimes(fetchesBefore + 1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers Start on hover only for a stopped Cloud build', async () => {
    installManagedApi(true, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-cloud-start"]').exists()).toBe(false)
  })

  it('holds a loading card while the workspace builds are still arriving', async () => {
    const api = installManagedApi(true)
    let finishCloudBuilds!: (builds: unknown[]) => void
    api.comfybuilder.listCloudBuilds.mockReturnValue(
      new Promise((resolve) => {
        finishCloudBuilds = resolve
      })
    )
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="managed-build-loading"]')).toHaveLength(1)

    finishCloudBuilds([])
    await flushPromises()

    expect(wrapper.find('[data-testid="managed-build-loading"]').exists()).toBe(false)
  })

  it('fills the rest of the row with loading cards', async () => {
    const api = installManagedApi(true)
    api.comfybuilder.listBuilds.mockResolvedValue([
      makeBuild({ id: 'b-installed', name: 'Product shots', installedVersion: 3 }),
      makeBuild({ id: 'b-available', name: 'Video upscale' })
    ])
    api.comfybuilder.listCloudBuilds.mockReturnValue(new Promise(() => {}))
    const wrapper = mountChooser()
    await flushPromises()

    expect(wrapper.findAll('[data-testid="managed-build-loading"]')).toHaveLength(2)
  })

  it('opens a running Cloud build in Cloud', async () => {
    const api = installManagedApi(true, [hunyuanOnCloud])
    const wrapper = mountChooser()
    await flushPromises()

    await wrapper
      .get('[data-testid="managed-build-cloud-d1"] [data-testid="managed-build-cloud-open"]')
      .trigger('click')
    await flushPromises()

    expect(api.comfybuilder.runCloudBuildAction).not.toHaveBeenCalled()
    expect(api.comfybuilder.openCloudBuild).toHaveBeenCalledWith('d1', 'Hunyuan video')
  })
})
