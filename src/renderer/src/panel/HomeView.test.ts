import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { defineComponent, h } from 'vue'
import HomeView from './HomeView.vue'
import { HOME_BUILD_TONES } from './home/homeBuild'
import { provideBuildLogs } from '../composables/useBuildProgress'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useProgressStore } from '../stores/progressStore'
import { useAuthStore } from '../stores/authStore'
import { useSessionStore } from '../stores/sessionStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import type {
  AppCard,
  DevPlatformCloudBuild,
  Installation,
  RecentWorkflow,
  RecentWorkflowOpen
} from '../types/ipc'

vi.mock('@comfyorg/desktop-host-contract/src/shared/catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => true
}))

const listApps = vi.fn<() => Promise<AppCard[]>>()
const getInstallations = vi.fn<() => Promise<Installation[]>>()
const getAuthStatus = vi.fn<() => Promise<{ signedIn: boolean }>>()
const listRecentWorkflows =
  vi.fn<(buildIds: string[], workspaceId: string) => Promise<RecentWorkflow[]>>()
const openRecentWorkflow =
  vi.fn<(workflow: RecentWorkflowOpen) => Promise<{ opened: boolean; error?: string }>>()

function app(id: string, title: string): AppCard {
  return { id, title, description: '', covers: [] }
}

function pictured(card: AppCard, url: string): AppCard {
  return { ...card, covers: [{ url, stillUrl: url }] }
}

function build(over: Partial<Installation> & { id: string; name: string }): Installation {
  return { sourceLabel: 'Standalone', sourceCategory: 'local', status: 'installed', ...over }
}

const UPSCALE_PICTURE =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const UPSCALE: AppCard = {
  id: 'upscale',
  title: 'Upscale and restore detail',
  description: 'Enlarge an image and restore fine detail.',
  covers: [{ url: UPSCALE_PICTURE, stillUrl: UPSCALE_PICTURE }]
}
const TALK = app('talk', 'Make your character talk')
const SEVEN_APPS = Array.from({ length: 7 }, (_, index) => app(`app-${index}`, `App ${index}`))

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
const NOW = new Date(2026, 10, 20, 15, 0).getTime()

const OLDEST = build({
  id: 'oldest',
  name: 'Flux Sandbox',
  lastLaunchedAt: NOW - 3 * DAY_MS,
  version: 'v0.42.4',
  installPath: '/Users/pablo/ComfyUI-Installs/Flux'
})
const CLOUD = build({
  id: 'cloud',
  name: 'Comfy Cloud',
  sourceId: 'cloud',
  sourceLabel: 'Cloud',
  sourceCategory: 'cloud',
  listPreview: 'https://cloud.comfy.org/',
  lastLaunchedAt: NOW - DAY_MS - HOUR_MS
})
const RUNNING = build({ id: 'running', name: 'Video Lab', lastLaunchedAt: NOW - 2 * HOUR_MS })
const NEWEST = build({
  id: 'newest',
  name: 'My Local 1',
  lastLaunchedAt: NOW - 5 * MINUTE_MS,
  statusTag: { style: 'update', label: 'Update available' }
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.clearAllMocks()
  listApps.mockResolvedValue([])
  getInstallations.mockResolvedValue([])
  getAuthStatus.mockResolvedValue({ signedIn: false })
  listRecentWorkflows.mockResolvedValue([])
  openRecentWorkflow.mockResolvedValue({ opened: true })
  ;(window as unknown as { api: unknown }).api = {
    listApps,
    listRecentWorkflows,
    openRecentWorkflow,
    listHomeWorkflows: vi.fn().mockResolvedValue([]),
    getInstallations,
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    getSetting: vi.fn().mockResolvedValue(undefined),
    setSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    comfybuilder: {
      getAuthStatus,
      onAuthChanged: vi.fn(() => () => {})
    }
  }
  setActivePinia(createPinia())
})

const mounted: VueWrapper[] = []

afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function openHome() {
  const wrapper = mount(HomeView, { attachTo: document.body })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

function appCards(wrapper: VueWrapper) {
  return wrapper.findAll('[data-testid="home-apps"] [data-testid="home-row-card"]')
}

describe('Home Apps row', () => {
  it('shows every app in the row, in the order the website lists them', async () => {
    listApps.mockResolvedValue(SEVEN_APPS)
    const wrapper = await openHome()

    expect(appCards(wrapper).map((card) => card.text())).toEqual(
      SEVEN_APPS.map((entry) => entry.title)
    )
  })

  it('keeps every card in reach of the keyboard', async () => {
    listApps.mockResolvedValue(SEVEN_APPS)
    const wrapper = await openHome()

    expect(appCards(wrapper).map((card) => card.attributes('tabindex'))).toEqual(
      SEVEN_APPS.map(() => undefined)
    )
    expect(appCards(wrapper).map((card) => card.attributes('aria-hidden'))).toEqual(
      SEVEN_APPS.map(() => undefined)
    )
  })

  it('shows a still picture on each card and fades each in once it has loaded', async () => {
    listApps.mockResolvedValue(
      SEVEN_APPS.map((entry) => pictured(entry, `https://comfy.org/apps-media/${entry.id}/v1`))
    )
    const wrapper = await openHome()
    const pictures = wrapper.findAll('[data-testid="home-apps"] [data-testid="home-row-card"] img')

    expect(pictures).toHaveLength(7)
    expect(pictures[4]!.attributes('data-loaded')).toBe('false')

    await pictures[4]!.trigger('load')

    expect(pictures[4]!.attributes('data-loaded')).toBe('true')
    expect(pictures[5]!.attributes('data-loaded')).toBe('false')
  })

  it('opens the app that is clicked, wherever it sits in the row', async () => {
    listApps.mockResolvedValue(SEVEN_APPS)
    const wrapper = await openHome()

    await appCards(wrapper)[6]!.trigger('click')

    expect(wrapper.emitted('open-app')).toEqual([[SEVEN_APPS[6]]])
  })

  it('shows the open arrow on hover of a card, and opens that app from it', async () => {
    listApps.mockResolvedValue(SEVEN_APPS)
    const wrapper = await openHome()
    const arrow = appCards(wrapper)[1]!.get('[data-testid="home-row-cta"]')

    expect(arrow.classes()).toContain('group-hover/card:opacity-100')
    expect(arrow.attributes('aria-hidden')).toBe('true')

    await arrow.trigger('click')

    expect(wrapper.emitted('open-app')).toEqual([[SEVEN_APPS[1]]])
  })

  it('shows the picture when reduced motion is preferred', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {}
    }))
    listApps.mockResolvedValue([UPSCALE])
    const wrapper = await openHome()

    expect(appCards(wrapper)[0]!.get('img').attributes('src')).toBe(UPSCALE_PICTURE)
  })

  it('shows the picture on a card and a plain card when there is none', async () => {
    listApps.mockResolvedValue([UPSCALE, TALK])
    const wrapper = await openHome()

    expect(appCards(wrapper)[0]!.get('img').attributes('src')).toBe(UPSCALE_PICTURE)
    expect(appCards(wrapper)[1]!.find('img').exists()).toBe(false)
    expect(appCards(wrapper)[0]!.text()).toContain('Upscale and restore detail')
  })
})

describe('Home builds', () => {
  function deployment(
    id: string,
    status: DevPlatformCloudBuild['status'] = 'running'
  ): DevPlatformCloudBuild {
    return {
      deploymentId: id,
      buildId: `build-${id}`,
      name: `Build ${id}`,
      deploymentName: `deploy-${id}`,
      status,
      updatedAt: '2026-12-01T00:00:00Z'
    }
  }

  async function openHomeWithDeployments(
    installs: Installation[],
    deployments: DevPlatformCloudBuild[]
  ) {
    getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'ws-me',
      workspaceType: 'personal',
      role: 'owner'
    } as { signedIn: boolean })
    const openCloudBuild = vi.fn().mockResolvedValue(undefined)
    Object.assign(window.api, { getManagedBuildsEnabled: vi.fn().mockResolvedValue(true) })
    Object.assign(window.api.comfybuilder, { openCloudBuild })
    getInstallations.mockResolvedValue(installs)
    const wrapper = await openHome()
    useManagedBuildsStore().cloudBuilds = deployments
    await flushPromises()
    return { wrapper, openCloudBuild }
  }

  const deploymentNames = (wrapper: VueWrapper) =>
    wrapper.findAll('[data-testid="home-cloud-deployment"]').map((card) => card.text())

  it('fills a free slot with a Cloud deployment after the installed builds', async () => {
    const { wrapper } = await openHomeWithDeployments(
      [NEWEST, CLOUD],
      [deployment('a'), deployment('b')]
    )

    expect(deploymentNames(wrapper)).toHaveLength(1)
    expect(deploymentNames(wrapper)[0]).toContain('Build a')
    expect(wrapper.find('[data-testid="home-new-build"]').exists()).toBe(false)
  })

  it('keeps New build ahead of a Cloud deployment when Comfy Cloud is the only build', async () => {
    const { wrapper } = await openHomeWithDeployments([CLOUD], [deployment('a'), deployment('b')])

    const row = wrapper
      .findAll('[data-testid="home-builds"] li')
      .map((item) =>
        item.find('[data-testid="home-new-build"]').exists()
          ? 'new-build'
          : (item.attributes('data-testid') ?? 'build')
      )
    expect(row).toEqual(['build', 'new-build', 'home-cloud-deployment'])
  })

  it('shows no Cloud deployment when installed builds fill the row', async () => {
    const { wrapper } = await openHomeWithDeployments([OLDEST, NEWEST, RUNNING], [deployment('a')])

    expect(deploymentNames(wrapper)).toEqual([])
  })

  it('opens a running Cloud deployment from Home', async () => {
    const { wrapper, openCloudBuild } = await openHomeWithDeployments(
      [NEWEST, CLOUD],
      [deployment('a')]
    )

    await wrapper.get('[data-testid="managed-build-cloud-open"]').trigger('click')
    await flushPromises()

    expect(openCloudBuild).toHaveBeenCalledWith('a', 'deploy-a')
  })

  it('opens a Cloud deployment once when its card is clicked twice', async () => {
    const { wrapper, openCloudBuild } = await openHomeWithDeployments(
      [NEWEST, CLOUD],
      [deployment('a')]
    )
    openCloudBuild.mockReturnValue(new Promise(() => {}))

    const open = wrapper.get('[data-testid="managed-build-cloud-open"]')
    await open.trigger('click')
    await open.trigger('click')
    await flushPromises()

    expect(openCloudBuild).toHaveBeenCalledTimes(1)
  })

  it('leaves checking Cloud on focus to the Builds page', async () => {
    const listCloudBuilds = vi.fn().mockResolvedValue([])
    Object.assign(window.api.comfybuilder, { listCloudBuilds })
    await openHomeWithDeployments([NEWEST, CLOUD], [deployment('a', 'starting')])

    window.dispatchEvent(new Event('focus'))
    await flushPromises()

    expect(listCloudBuilds).not.toHaveBeenCalled()
  })

  it('marks a team build with the workspace avatar, and not Comfy Cloud', async () => {
    getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'personal',
      workspaceType: 'personal',
      role: 'owner'
    } as { signedIn: boolean })
    Object.assign(window.api, { getManagedBuildsEnabled: vi.fn().mockResolvedValue(true) })
    const team = build({
      id: 'team',
      name: 'Product shots',
      sourceId: 'comfybuilder',
      distributionId: 'b1',
      lastLaunchedAt: NOW - MINUTE_MS
    })
    getInstallations.mockResolvedValue([team, CLOUD])
    useAuthStore().workspaces = [
      { id: 'personal', name: 'Silverside', type: 'personal', role: 'owner' }
    ]
    const wrapper = await openHome()

    const badgeOn = (name: string) =>
      wrapper
        .findAll('[data-testid="home-build"]')
        .find((card) => card.text().includes(name))!
        .find('[data-testid="home-build-workspace-badge"]')
        .exists()
    expect(badgeOn('Product shots')).toBe(true)
    expect(badgeOn('Comfy Cloud')).toBe(false)
  })

  it('lists the three most recently used builds with what each is doing', async () => {
    getAuthStatus.mockResolvedValue({ signedIn: true })
    getInstallations.mockResolvedValue([OLDEST, CLOUD, RUNNING, NEWEST])
    const wrapper = await openHome()
    useSessionStore().runningInstances.set(RUNNING.id, {
      installationId: RUNNING.id,
      installationName: RUNNING.name,
      mode: 'window'
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid="home-build"]').map((card) => card.text())).toEqual([
      'Used 5m agoMy Local 1Standalone · Update available',
      'RunningVideo LabStandalone',
      'Used yesterdayComfy CloudRTX 6000 Pro · 96 GB'
    ])
  })

  it('keeps a running build in the row after more recently stopped builds pass it', async () => {
    getAuthStatus.mockResolvedValue({ signedIn: true })
    const stillRunning = build({
      id: 'still-running',
      name: 'ComfyUI',
      lastLaunchedAt: NOW - 3 * HOUR_MS
    })
    const stoppedNightly = build({
      id: 'nightly',
      name: 'ComfyUI Nightly',
      lastLaunchedAt: NOW - 4 * HOUR_MS,
      lastStoppedAt: NOW - 2 * MINUTE_MS
    })
    const stoppedPrivate = build({
      id: 'private',
      name: 'ComfyUI Private',
      lastLaunchedAt: NOW - 4 * HOUR_MS,
      lastStoppedAt: NOW - 1 * MINUTE_MS
    })
    getInstallations.mockResolvedValue([
      stillRunning,
      stoppedNightly,
      stoppedPrivate,
      { ...CLOUD, lastLaunchedAt: NOW - 10 * MINUTE_MS }
    ])
    const wrapper = await openHome()
    useSessionStore().runningInstances.set(stillRunning.id, {
      installationId: stillRunning.id,
      installationName: stillRunning.name,
      mode: 'window'
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid="home-build-name"]').map((name) => name.text())).toEqual([
      'ComfyUI Private',
      'ComfyUI Nightly',
      'ComfyUI'
    ])
    const hiddenWhenNarrow = wrapper
      .findAll('[data-narrow-hidden="true"]')
      .map((card) => card.get('[data-testid="home-build-name"]').text())
    expect(hiddenWhenNarrow, 'a narrow window still shows the running build').toEqual([
      'ComfyUI Nightly'
    ])
  })

  it('shows Running with the green dot while Comfy Cloud is open, like a local build', async () => {
    getAuthStatus.mockResolvedValue({ signedIn: true })
    getInstallations.mockResolvedValue([CLOUD])
    const wrapper = await openHome()
    useSessionStore().runningInstances.set(CLOUD.id, {
      installationId: CLOUD.id,
      installationName: CLOUD.name,
      mode: 'window'
    })
    await flushPromises()

    const status = wrapper.get('[data-testid="home-build-status"]')
    expect(status.text()).toBe('Running')
    expect(status.find('.rounded-full').exists()).toBe(true)
  })

  it('shows Running with the green dot while a remote build is connected', async () => {
    const studio = build({
      id: 'studio',
      name: 'Studio server',
      sourceId: 'remote',
      sourceCategory: 'remote',
      listPreview: 'http://studio.local:8188/',
      lastLaunchedAt: NOW - 3 * HOUR_MS
    })
    getInstallations.mockResolvedValue([studio])
    const wrapper = await openHome()
    useSessionStore().runningInstances.set(studio.id, {
      installationId: studio.id,
      installationName: studio.name,
      mode: 'window'
    })
    await flushPromises()

    const status = wrapper.get('[data-testid="home-build-status"]')
    expect(status.text()).toBe('Running')
    expect(status.find('.rounded-full').exists()).toBe(true)
  })

  it('asks a logged-out user to log in to use Comfy Cloud, with no icon, while local builds say when they were last used', async () => {
    getInstallations.mockResolvedValue([OLDEST, CLOUD])
    const wrapper = await openHome()

    const statusOn = (name: string) =>
      wrapper
        .findAll('[data-testid="home-build"]')
        .find((card) => card.get('[data-testid="home-build-name"]').text() === name)!
        .get('[data-testid="home-build-status"]')
    const local = statusOn(OLDEST.name)
    const cloud = statusOn(CLOUD.name)
    expect(local.text()).toBe('Used 3d ago')
    expect(cloud.text()).toBe('Log in to use')
    expect(cloud.find('svg').exists(), 'no icon next to Log in to use').toBe(false)
  })

  it('says when Comfy Cloud was last used once the user logs in, with no check icon', async () => {
    getInstallations.mockResolvedValue([CLOUD])
    const wrapper = await openHome()
    expect(wrapper.get('[data-testid="home-build-status"]').text()).toBe('Log in to use')

    useAuthStore().status = { signedIn: true }
    await flushPromises()

    const status = wrapper.get('[data-testid="home-build-status"]')
    expect(status.text()).toBe('Used yesterday')
    expect(status.find('svg').exists()).toBe(false)
  })

  it('keeps Running on top of a running build with an update, and names the update at the bottom', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    const wrapper = await openHome()
    useSessionStore().runningInstances.set(NEWEST.id, {
      installationId: NEWEST.id,
      installationName: NEWEST.name,
      mode: 'window'
    })
    await flushPromises()

    const card = wrapper.get('[data-testid="home-build"]')
    expect(card.get('[data-testid="home-build-status"]').text()).toBe('Running')
    expect(card.get('[data-testid="home-build-detail"]').text()).toBe(
      'Standalone · Update available'
    )
    expect(card.get('[data-testid="home-build-open"]').attributes('aria-label')).toBe(
      'My Local 1, Running'
    )
  })

  it('keeps the update note short so the bottom line fits a narrow card', async () => {
    getInstallations.mockResolvedValue([
      {
        ...NEWEST,
        version: 'v0.3.68',
        statusTag: { style: 'update', label: 'Update available: v0.45.4' }
      }
    ])
    const wrapper = await openHome()

    expect(wrapper.get('[data-testid="home-build-detail"]').text()).toBe(
      'v0.3.68 · Update available'
    )
  })

  it('starts a build with an update from its card, saying when it was last used on top', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    const wrapper = await openHome()

    const card = wrapper.get('[data-testid="home-build"]')
    expect(card.get('[data-testid="home-build-status"]').text()).toBe('Used 5m ago')
    await card.get('[data-testid="home-build-open"]').trigger('click')

    expect(wrapper.emitted('pick')?.[0]?.[0]).toMatchObject({ id: NEWEST.id })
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
      const openInstancePicker = vi.fn()
      Object.assign(window.api, { openInstancePicker })
      getInstallations.mockResolvedValue([NEWEST])
      const wrapper = await openHome()

      const link = wrapper.get<HTMLButtonElement>('[data-testid="build-update-open"]')
      expect(link.attributes('type')).toBe('button')
      expect(link.attributes('aria-label')).toBe('Update available: open My Local 1')
      expect(link.text()).toBe('Update available')
      expect(link.find('svg').exists()).toBe(false)
      await activate(link.element)
      await flushPromises()

      expect(wrapper.emitted('open-build')).toEqual([[expect.objectContaining({ id: NEWEST.id })]])
      expect(openInstancePicker).not.toHaveBeenCalled()
      expect(wrapper.emitted('pick')).toBeUndefined()
    }
  )

  it('hides Update available while the build updates in place', async () => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {})
    })
    getInstallations.mockResolvedValue([NEWEST])
    const wrapper = await openHome()
    expect(wrapper.find('[data-testid="build-update-open"]').exists()).toBe(true)

    useProgressStore().startOperation({
      installationId: NEWEST.id,
      title: 'Updating',
      opKind: 'update',
      apiCall: () => new Promise(() => {})
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="build-update-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="build-update-note"]').exists()).toBe(false)
  })

  it('names the ComfyUI version the first install is getting, not the bundled one', async () => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {})
    })
    getInstallations.mockResolvedValue([
      {
        ...NEWEST,
        status: 'installing',
        version: 'v0.42.1',
        autoUpdateComfyUI: true,
        comfyVersionTag: 'v0.46.3'
      }
    ])
    const wrapper = await openHome()

    useProgressStore().startOperation({
      installationId: NEWEST.id,
      title: 'Installing',
      opKind: 'install',
      apiCall: () => new Promise(() => {})
    })
    await flushPromises()

    const card = wrapper.get(`[data-testid="home-build-installing"][data-build-id="${NEWEST.id}"]`)
    expect(card.get('[data-testid="home-build-detail"]').text()).toBe('Getting ComfyUI v0.46.3')
  })

  it('hides Update available while the build is still installing', async () => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {})
    })
    getInstallations.mockResolvedValue([
      {
        ...NEWEST,
        status: 'installing',
        version: 'v0.42.1',
        statusTag: { style: 'update', label: 'Update available: v0.46.3' }
      }
    ])
    const wrapper = await openHome()

    useProgressStore().startOperation({
      installationId: NEWEST.id,
      title: 'Installing',
      opKind: 'install',
      apiCall: () => new Promise(() => {})
    })
    await flushPromises()

    const card = wrapper.get(`[data-testid="home-build-installing"][data-build-id="${NEWEST.id}"]`)
    expect(card.get('[data-testid="home-build-detail"]').text()).toBe('v0.42.1')
    expect(wrapper.find('[data-testid="build-update-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="build-update-note"]').exists()).toBe(false)
  })

  it('keeps only the latest build and Cloud when the window is narrow', async () => {
    getInstallations.mockResolvedValue([OLDEST, CLOUD, RUNNING, NEWEST])
    const wrapper = await openHome()
    const kept = wrapper
      .findAll('[data-testid="home-builds"] li:not([data-narrow-hidden])')
      .map((item) => item.get('[data-testid="home-build"] .font-semibold').text())

    expect(kept).toEqual(['My Local 1', 'Comfy Cloud'])
  })

  it('keeps the two latest builds when the window is narrow and there is no Cloud', async () => {
    getInstallations.mockResolvedValue([OLDEST, RUNNING, NEWEST])
    const wrapper = await openHome()
    const kept = wrapper
      .findAll('[data-testid="home-builds"] li:not([data-narrow-hidden])')
      .map((item) => item.get('[data-testid="home-build"] .font-semibold').text())

    expect(kept).toEqual(['My Local 1', 'Video Lab'])
  })

  it('shows a stopped local build by when it was last used, with its version and no folder path', async () => {
    getInstallations.mockResolvedValue([OLDEST])
    const wrapper = await openHome()

    expect(wrapper.get('[data-testid="home-build"]').text()).toBe('Used 3d agoFlux Sandboxv0.42.4')
    expect(wrapper.get('[data-testid="home-build-status"]').find('svg').exists()).toBe(false)
  })

  it('shows the address of a remote ComfyUI instead of hardware, and Never used before it is opened', async () => {
    getInstallations.mockResolvedValue([
      build({
        id: 'studio',
        name: 'Studio server',
        sourceId: 'remote',
        sourceCategory: 'remote',
        listPreview: 'http://studio.local:8188/'
      })
    ])
    const wrapper = await openHome()

    expect(wrapper.get('[data-testid="home-build"]').text()).toBe(
      'Never usedStudio serverstudio.local:8188'
    )
  })

  it('says No setup needed on a Comfy Cloud that was never opened, once signed in', async () => {
    getAuthStatus.mockResolvedValue({ signedIn: true })
    getInstallations.mockResolvedValue([{ ...CLOUD, lastLaunchedAt: undefined }])
    const wrapper = await openHome()

    expect(wrapper.get('[data-testid="home-build-status"]').text()).toBe('No setup needed')
  })

  it('lists only the builds of the workspace picked in the sidebar', async () => {
    const teamBuild = build({
      id: 'team-build',
      name: 'Studio pipeline',
      workspaceId: 'team-1',
      lastLaunchedAt: 50
    })
    getInstallations.mockResolvedValue([OLDEST, NEWEST, teamBuild])
    const wrapper = await openHome()
    const names = () =>
      wrapper.findAll('[data-testid="home-build"] .font-semibold').map((name) => name.text())

    expect(names()).toEqual(['My Local 1', 'Flux Sandbox'])

    useDashboardScopeStore().selectedWorkspaceId = 'team-1'
    await flushPromises()

    expect(names()).toEqual(['Studio pipeline'])
  })

  it('opens the build that is clicked', async () => {
    getInstallations.mockResolvedValue([OLDEST, CLOUD])
    const wrapper = await openHome()

    await wrapper.findAll('[data-testid="home-build"]')[1]!.trigger('click')

    expect(wrapper.emitted('pick')).toEqual([[OLDEST]])
  })

  it('keeps Comfy Cloud available when moving between Personal and team workspaces', async () => {
    const teamBuild = build({ id: 'team', name: 'Team build', workspaceId: 'team-a' })
    getInstallations.mockResolvedValue([CLOUD, OLDEST, teamBuild])
    const wrapper = await openHome()
    const names = () =>
      wrapper.findAll('[data-testid="home-build"] .font-semibold').map((name) => name.text())

    expect(names()).toEqual(['Comfy Cloud', 'Flux Sandbox'])
    useDashboardScopeStore().selectedWorkspaceId = 'team-a'
    await flushPromises()
    expect(names()).toEqual(['Comfy Cloud', 'Team build'])
    await wrapper.findAll('[data-testid="home-build"]')[0]!.trigger('click')
    expect(wrapper.emitted('pick')).toEqual([[CLOUD]])

    useDashboardScopeStore().selectedWorkspaceId = 'personal'
    await flushPromises()
    expect(names()).toEqual(['Comfy Cloud', 'Flux Sandbox'])
  })

  it('goes to the full list from All builds', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    const wrapper = await openHome()

    await wrapper.get('[data-testid="home-all-builds"]').trigger('click')

    expect(wrapper.emitted('show-builds')).toHaveLength(1)
  })

  it('goes to the full list from See all builds under the builds row', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    const wrapper = await openHome()

    const seeAll = wrapper.get('[data-testid="home-see-all-builds"]')
    expect(seeAll.text()).toBe('See all builds')
    await seeAll.trigger('click')

    expect(wrapper.emitted('show-builds')).toHaveLength(1)
  })

  it('offers New build in the builds row when there is no build', async () => {
    const wrapper = await openHome()

    expect(
      wrapper.find('[data-testid="home-builds"] [data-testid="home-new-build"]').exists()
    ).toBe(true)
    expect(wrapper.find('[data-testid="home-build"]').exists()).toBe(false)

    await wrapper.find('[data-testid="home-new-build"]').trigger('click')
    expect(wrapper.emitted('new-build')).toHaveLength(1)
  })
})

describe('Home build cards during a stop or update', () => {
  it.each([
    ['Stopping…', 'stop'],
    ['Updating…', 'update']
  ] as const)('shows %s and blocks opening until the operation finishes', async (label, action) => {
    getInstallations.mockResolvedValue([RUNNING])
    const session = useSessionStore()
    if (action === 'stop') {
      session.runningInstances.set(RUNNING.id, {
        installationId: RUNNING.id,
        installationName: RUNNING.name,
        mode: 'window'
      })
      session.stoppingInstances.add(RUNNING.id)
    } else {
      session.operationInstances.set(RUNNING.id, { actionId: 'update-comfyui' })
    }
    const wrapper = await openHome()
    const card = wrapper.get('[data-testid="home-build"]')
    const open = card.get<HTMLButtonElement>('[data-testid="home-build-open"]')

    expect(card.get('[data-testid="home-build-status"]').text()).toBe(label)
    expect(open.element.disabled).toBe(true)
    await card.trigger('click')
    expect(wrapper.emitted('pick')).toBeUndefined()

    session.runningInstances.delete(RUNNING.id)
    session.stoppingInstances.delete(RUNNING.id)
    session.operationInstances.delete(RUNNING.id)
    await flushPromises()

    expect(open.element.disabled).toBe(false)
    await open.trigger('click')
    expect(wrapper.emitted('pick')).toEqual([[RUNNING]])
  })
})

describe('Home build card while a build starts', () => {
  beforeEach(() => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {}),
      cancelOperation: vi.fn(),
      stopComfyUI: vi.fn()
    })
  })

  it('beside two other builds, keeps its status and name with no buttons inside, and Cancel lives in its ⋯ menu', async () => {
    getInstallations.mockResolvedValue([OLDEST, CLOUD, NEWEST])
    const wrapper = await openHome()
    useProgressStore().startOperation({
      installationId: NEWEST.id,
      title: 'Starting',
      opKind: 'launch',
      apiCall: () => new Promise(() => {})
    })
    await flushPromises()

    const starting = wrapper.get(
      `[data-testid="home-build-starting"][data-build-id="${NEWEST.id}"]`
    )
    expect(starting.text()).toContain('Starting…')
    expect(starting.text()).toContain(NEWEST.name)
    expect(starting.find('[data-testid="home-build-cancel"]').exists()).toBe(false)
    expect(starting.find('[data-testid="home-build-view-logs"]').exists()).toBe(false)

    await starting.get('[data-testid="home-build-more"]').trigger('click')
    await flushPromises()
    document.querySelector<HTMLElement>('[data-testid="build-menu-cancel"]')!.click()
    await flushPromises()
    expect(window.api.cancelOperation).toHaveBeenCalledWith(NEWEST.id)
  })
})

describe('Home build auto start', () => {
  let saved: unknown
  let settingsListeners: Array<(change: { key: string }) => void>
  const setSetting = vi.fn(async (_key: string, value: unknown) => {
    saved = value
  })

  beforeEach(() => {
    saved = 'none'
    settingsListeners = []
    Object.assign(window.api, {
      getSetting: vi.fn(async (key: string) => (key === 'autoLaunchOnStartup' ? saved : undefined)),
      setSetting,
      onSettingsChanged: vi.fn((callback: (change: { key: string }) => void) => {
        settingsListeners.push(callback)
        return () => {}
      })
    })
  })

  function cardOf(wrapper: VueWrapper, id: string) {
    return wrapper.get(`[data-build-id="${id}"][data-testid^="home-build"]`)
  }

  function statusOf(wrapper: VueWrapper, id: string): string {
    return cardOf(wrapper, id).get('[data-testid="home-build-status"]').text()
  }

  function startingWithDesktop(wrapper: VueWrapper): string[] {
    return wrapper
      .findAll('[data-testid="home-build-starts-with-desktop"]')
      .map((icon) => icon.element.closest('[data-build-id]')!.getAttribute('data-build-id')!)
  }

  it('says Auto start on the ready card of the build that starts when Desktop opens', async () => {
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    expect(wrapper.find('[role="checkbox"]').exists()).toBe(false)
    expect(statusOf(wrapper, OLDEST.id)).toBe('Auto start')
    expect(statusOf(wrapper, RUNNING.id)).toBe('Used 2h ago')
    expect(startingWithDesktop(wrapper)).toEqual([OLDEST.id])
    expect(
      cardOf(wrapper, OLDEST.id).get('[data-testid="home-build-open"]').attributes('aria-label')
    ).toBe(`${OLDEST.name}, Auto start`)
  })

  it("says Didn't start on the card of an Auto start build that failed to start in the background", async () => {
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    useSessionStore().errorInstances.set(OLDEST.id, {
      installationName: OLDEST.name,
      message: 'ComfyUI exited with code 1',
      startFailed: true
    })
    await flushPromises()

    expect(statusOf(wrapper, OLDEST.id)).toBe("Didn't start")
  })

  it("does not say Didn't start on the card of a build whose update failed", async () => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {})
    })
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    useProgressStore().startOperation({
      installationId: OLDEST.id,
      title: 'Updating',
      opKind: 'update',
      apiCall: async () => ({ ok: false, message: 'Could not install the new dependencies' })
    })
    await flushPromises()

    expect(useSessionStore().errorInstances.get(OLDEST.id)?.message).toBe(
      'Could not install the new dependencies'
    )
    expect(statusOf(wrapper, OLDEST.id)).not.toBe("Didn't start")
  })

  it("does not say Didn't start on the card of a build that ran and then crashed", async () => {
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    useSessionStore().errorInstances.set(OLDEST.id, {
      installationName: OLDEST.name,
      exitCode: 1
    })
    await flushPromises()

    expect(statusOf(wrapper, OLDEST.id)).not.toBe("Didn't start")
  })

  it('moves Auto start to the card whose menu says Auto start', async () => {
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    await cardOf(wrapper, RUNNING.id).get('[data-testid="home-build-more"]').trigger('click')
    await flushPromises()
    const line = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-testid="build-menu-auto-start"]')
      expect(found).not.toBeNull()
      return found!
    })
    expect(line.textContent?.trim()).toBe('Auto start')
    line.click()
    await flushPromises()

    expect(setSetting).toHaveBeenCalledWith('autoLaunchOnStartup', RUNNING.id)
    expect(startingWithDesktop(wrapper)).toEqual([RUNNING.id])
    expect(statusOf(wrapper, OLDEST.id)).toBe('Used 3d ago')
    expect(wrapper.emitted('open-build')).toBeUndefined()
  })

  it('says when Comfy Cloud was last used, never Auto start, when it is the one that starts with Desktop', async () => {
    getAuthStatus.mockResolvedValue({ signedIn: true })
    saved = CLOUD.id
    getInstallations.mockResolvedValue([OLDEST, CLOUD])
    const wrapper = await openHome()

    expect(statusOf(wrapper, CLOUD.id)).toBe('Used yesterday')
    expect(statusOf(wrapper, OLDEST.id)).toBe('Used 3d ago')
    expect(startingWithDesktop(wrapper)).toEqual([])
  })

  it('says when each build was last used on every card when Settings says Last used build', async () => {
    saved = 'last'
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    expect(statusOf(wrapper, OLDEST.id)).toBe('Used 3d ago')
    expect(statusOf(wrapper, RUNNING.id)).toBe('Used 2h ago')
    expect(startingWithDesktop(wrapper)).toEqual([])
  })

  it('follows a build picked in Settings without a restart', async () => {
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    saved = RUNNING.id
    for (const listener of settingsListeners) listener({ key: 'autoLaunchOnStartup' })
    await flushPromises()

    expect(startingWithDesktop(wrapper)).toEqual([RUNNING.id])
    expect(statusOf(wrapper, OLDEST.id)).toBe('Used 3d ago')
  })

  it('shows the install status, not Auto start, while that build installs', async () => {
    Object.assign(window.api, {
      onInstallProgress: vi.fn(() => () => {}),
      onComfyOutput: vi.fn(() => () => {})
    })
    saved = OLDEST.id
    getInstallations.mockResolvedValue([OLDEST, RUNNING])
    const wrapper = await openHome()

    useProgressStore().startOperation({
      installationId: OLDEST.id,
      title: 'Installing',
      opKind: 'install',
      apiCall: () => new Promise(() => {})
    })
    await flushPromises()

    expect(
      wrapper.find(`[data-testid="home-build-installing"][data-build-id="${OLDEST.id}"]`).exists()
    ).toBe(true)
    expect(statusOf(wrapper, OLDEST.id)).not.toContain('Auto start')
    expect(startingWithDesktop(wrapper)).toEqual([])
    expect(setSetting).not.toHaveBeenCalledWith('autoLaunchOnStartup', expect.anything())
  })
})

function recent(over: Partial<RecentWorkflow> & { title: string }): RecentWorkflow {
  return {
    id: `${over.installationId ?? 'newest'}:${over.title}.json`,
    path: `${over.title}.json`,
    installationId: 'newest',
    buildName: 'My Local 1',
    where: 'local',
    modifiedAt: NOW - 2 * HOUR_MS,
    workspaceId: 'personal',
    account: 'account-a',
    ...over
  }
}

function recentTitles(wrapper: VueWrapper): string[] {
  return wrapper.findAll('[data-testid="home-recent-workflow-title"]').map((title) => title.text())
}

describe('Home recent workflows', () => {
  it('shows the saved workflows of the builds in this workspace, with build and age', async () => {
    getInstallations.mockResolvedValue([NEWEST, CLOUD])
    listRecentWorkflows.mockResolvedValue([
      recent({ title: 'Wan loop', modifiedAt: NOW - 5 * MINUTE_MS }),
      recent({
        title: 'Upscale',
        installationId: 'cloud',
        buildName: 'Comfy Cloud',
        where: 'cloud'
      }),
      recent({ title: 'Elsewhere', installationId: 'uninstalled' })
    ])

    const wrapper = await openHome()

    expect(recentTitles(wrapper)).toEqual(['Wan loop', 'Upscale'])
    expect(listRecentWorkflows).toHaveBeenLastCalledWith(
      expect.arrayContaining(['newest', 'cloud']),
      'personal'
    )
    const first = wrapper.get('[data-testid="home-recent-workflow"]')
    expect(first.get('[data-testid="home-recent-workflow-meta"]').text()).toContain('My Local 1')
    expect(first.get('[data-testid="home-recent-workflow-age"]').text()).toBe('5m')
  })

  it('leads Home as Recently used, above the Workflows and Apps rows', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    listRecentWorkflows.mockResolvedValue([recent({ title: 'Wan loop' })])

    const wrapper = await openHome()

    expect(wrapper.get('#home-recent-workflows').text()).toBe('Recently used')
    const order = wrapper
      .findAll('[data-testid="home-view"] section')
      .map((section) => section.attributes('data-testid'))
    expect(order.slice(0, 3)).toEqual(['home-recent-workflows', 'home-workflows', 'home-apps'])
  })

  it('keeps up to ten workflows in one scrolling row', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    listRecentWorkflows.mockResolvedValue(
      Array.from({ length: 12 }, (_, index) =>
        recent({ title: `Flow ${index}`, modifiedAt: NOW - index * MINUTE_MS })
      )
    )

    const wrapper = await openHome()

    expect(recentTitles(wrapper)).toEqual(Array.from({ length: 10 }, (_, index) => `Flow ${index}`))
    expect(wrapper.get('[data-testid="home-recent-workflows-row"]').classes()).toContain(
      'overflow-x-auto'
    )
  })

  it('hides the section when there are no saved workflows', async () => {
    getInstallations.mockResolvedValue([NEWEST])

    const wrapper = await openHome()

    expect(wrapper.find('[data-testid="home-recent-workflows"]').exists()).toBe(false)
  })

  it('opens a saved workflow in its own build', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    listRecentWorkflows.mockResolvedValue([
      recent({ title: 'Wan loop', path: 'video/Wan loop.json' })
    ])

    const wrapper = await openHome()
    await wrapper.get('[data-testid="home-recent-workflow"]').trigger('click')
    await flushPromises()

    expect(openRecentWorkflow).toHaveBeenCalledExactlyOnceWith({
      installationId: 'newest',
      path: 'video/Wan loop.json',
      workspaceId: 'personal',
      account: 'account-a'
    })
  })

  it('drops the listed workflows when Home moves to another workspace, and lists that one', async () => {
    getInstallations.mockResolvedValue([NEWEST, CLOUD])
    listRecentWorkflows.mockResolvedValue([recent({ title: 'Personal portrait' })])
    const wrapper = await openHome()
    expect(recentTitles(wrapper)).toEqual(['Personal portrait'])

    let answerTeam: (rows: RecentWorkflow[]) => void = () => {}
    listRecentWorkflows.mockImplementation(() => new Promise((resolve) => (answerTeam = resolve)))
    useDashboardScopeStore().selectedWorkspaceId = 'team-a'
    await flushPromises()

    expect(recentTitles(wrapper)).toEqual([])
    expect(listRecentWorkflows).toHaveBeenLastCalledWith(['cloud'], 'team-a')

    answerTeam([
      recent({ title: 'Late personal row', installationId: 'cloud', workspaceId: 'personal' }),
      recent({ title: 'Team upscale', installationId: 'cloud', workspaceId: 'team-a' })
    ])
    await flushPromises()

    expect(recentTitles(wrapper)).toEqual(['Team upscale'])
  })

  it('drops the listed workflows when the signed-in account changes', async () => {
    getInstallations.mockResolvedValue([NEWEST])
    listRecentWorkflows.mockResolvedValue([recent({ title: 'Wan loop' })])
    const wrapper = await openHome()
    expect(recentTitles(wrapper)).toEqual(['Wan loop'])
    const calls = listRecentWorkflows.mock.calls.length

    listRecentWorkflows.mockReturnValue(new Promise(() => {}))
    useAuthStore().status = { signedIn: true, email: 'someone@example.com' }
    await flushPromises()

    expect(recentTitles(wrapper)).toEqual([])
    expect(listRecentWorkflows.mock.calls.length).toBeGreaterThan(calls)
  })

  it('paints no build tone on a workflow card, local or Cloud, leaving the icon as the cue', async () => {
    getInstallations.mockResolvedValue([NEWEST, CLOUD])
    listRecentWorkflows.mockResolvedValue([
      recent({ title: 'Wan loop' }),
      recent({
        title: 'Upscale',
        installationId: 'cloud',
        buildName: 'Comfy Cloud',
        where: 'cloud'
      })
    ])

    const wrapper = await openHome()
    const [local, cloud] = wrapper.findAll('[data-testid="home-recent-workflow"]')

    expect(local!.find('.lucide-laptop').exists()).toBe(true)
    expect(cloud!.find('.lucide-cloud').exists()).toBe(true)
    const toneColors = Object.values(HOME_BUILD_TONES).map(({ tint }) => tint.split(' ').join(', '))
    for (const card of [local!, cloud!]) {
      const painted = [card.element, ...card.element.querySelectorAll('*')].map((element) => {
        const style = getComputedStyle(element)
        return `${style.backgroundColor} ${style.backgroundImage}`
      })
      for (const tone of toneColors) {
        expect(painted.filter((paint) => paint.includes(tone))).toEqual([])
      }
    }
  })
})

describe('Home build whose install failed', () => {
  const FAILED_TAG = { style: 'danger', label: 'Install failed' }

  async function clickFailedBuild(failed: Installation) {
    const viewLogs = vi.fn()
    const openBuild = vi.fn()
    getInstallations.mockResolvedValue([failed])
    const Host = defineComponent({
      setup() {
        provideBuildLogs(viewLogs)
        return () => h(HomeView, { onOpenBuild: openBuild })
      }
    })
    const wrapper = mount(Host, { attachTo: document.body })
    mounted.push(wrapper)
    await flushPromises()
    await wrapper.get('[data-testid="home-build-open"]').trigger('click')
    return { viewLogs, openBuild }
  }

  it('opens why it failed when Desktop saved the failure', async () => {
    const failed = build({
      id: 'failed',
      name: 'Surface build',
      status: 'failed',
      statusTag: FAILED_TAG,
      installFailureSaved: true
    })

    const { viewLogs, openBuild } = await clickFailedBuild(failed)

    expect(viewLogs).toHaveBeenCalledWith('failed')
    expect(openBuild).not.toHaveBeenCalled()
  })

  it('opens the build page when nothing was saved, as before', async () => {
    const failed = build({
      id: 'failed',
      name: 'Old build',
      status: 'failed',
      statusTag: FAILED_TAG
    })

    const { viewLogs, openBuild } = await clickFailedBuild(failed)

    expect(viewLogs).not.toHaveBeenCalled()
    expect(openBuild).toHaveBeenCalledWith(expect.objectContaining({ id: 'failed' }))
  })
})
