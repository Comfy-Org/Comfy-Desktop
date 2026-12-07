import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import BuildDetailsView from './BuildDetailsView.vue'
import { NO_BUILD_PAGE_REQUEST, type BuildPageRequest } from './buildPageRequest'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore, type Operation } from '../stores/progressStore'
import { provideBuildLogs } from '../composables/useBuildProgress'
import type { Installation } from '../types/ipc'

vi.mock('../components/settings/ComfyUISettingsContent.vue', () => ({
  default: {
    name: 'ComfyUISettingsContent',
    props: {
      installation: Object,
      globalSettingsSnapshot: Object,
      pageActionsTarget: String,
      pageTitleTarget: String,
      initialTab: String,
      openEpoch: Number,
      autoAction: String,
      autoActionNonce: Number,
      activeOperation: Object,
      offersOperationLogs: Boolean
    },
    emits: [
      'show-progress',
      'navigate-list',
      'request-close',
      'request-dismiss',
      'primary-action',
      'auto-action-started'
    ],
    template:
      '<div data-testid="settings-content"><Teleport defer :to="pageTitleTarget">{{ installation.name }}</Teleport></div>'
  }
}))

const SNAPSHOT = {
  sharedDirectoriesFields: [],
  modelsDirs: [{ path: '/models', isPrimary: true }],
  modelsSystemDefault: '/models'
}

const INSTALL: Installation = {
  id: 'a',
  name: 'Video Lab',
  sourceLabel: 'Standalone',
  sourceCategory: 'local',
  version: 'v0.38.0'
}

const unsubscribeSettings = vi.fn()
const launchEvents: Record<string, (data: { installationId: string }) => void> = {}

beforeEach(() => {
  vi.clearAllMocks()
  ;(window as unknown as { api: unknown }).api = {
    getBuildStorageSnapshot: vi.fn().mockResolvedValue(SNAPSHOT),
    onSettingsChanged: vi.fn(() => unsubscribeSettings),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    onInstanceLaunching: vi.fn((cb) => {
      launchEvents.launching = cb
      return () => {}
    }),
    onInstanceStarted: vi.fn((cb) => {
      launchEvents.started = cb
      return () => {}
    })
  }
  setActivePinia(createPinia())
})

const viewBuildLogs = vi.fn()

function failStart(message = 'Port 8188 is in use'): void {
  useProgressStore().operations.set('a', {
    opKind: 'launch',
    finished: true,
    cancelRequested: false,
    error: message
  } as Operation)
  useSessionStore().errorInstances.set('a', {
    installationName: 'Video Lab',
    startFailed: true,
    message
  })
}

async function mountDetails(
  installation: Installation = INSTALL,
  request: BuildPageRequest = NO_BUILD_PAGE_REQUEST
) {
  const shown = shallowRef({ installation, request })
  const Host = defineComponent({
    setup() {
      provideBuildLogs(viewBuildLogs)
      return () => h(BuildDetailsView, shown.value)
    }
  })
  const host = mount(Host, { attachTo: document.body })
  const wrapper = host.getComponent(BuildDetailsView)
  await flushPromises()
  const currentContent = () => wrapper.findComponent({ name: 'ComfyUISettingsContent' })
  async function show(next: Installation, nextRequest: BuildPageRequest): Promise<void> {
    shown.value = { installation: next, request: nextRequest }
    await flushPromises()
  }
  async function startRequestedAction(): Promise<void> {
    currentContent().vm.$emit(
      'auto-action-started',
      shown.value.installation.id,
      shown.value.request.nonce
    )
    await flushPromises()
  }
  return { wrapper, host, content: currentContent(), currentContent, show, startRequestedAction }
}

describe('BuildDetailsView', () => {
  it('says what the build is and where it runs', async () => {
    const { wrapper } = await mountDetails()

    expect(wrapper.get('h1').text()).toBe('Video Lab')
    expect(wrapper.get('.build-details-meta').text()).toBe('This computer · v0.38.0')
    expect(wrapper.find('.build-details-status').exists()).toBe(false)
  })

  it('names the ComfyUI version a first install is getting, not the bundled one', async () => {
    const { wrapper } = await mountDetails({
      ...INSTALL,
      status: 'installing',
      version: 'v0.42.1',
      autoUpdateComfyUI: true,
      comfyVersionTag: 'v0.46.3'
    })

    expect(wrapper.get('.build-details-meta').text()).toBe(
      'This computer · Getting ComfyUI v0.46.3'
    )
  })

  it('still names the install type when it is not the usual one', async () => {
    const { wrapper } = await mountDetails({
      id: 'a',
      name: 'Old Desktop',
      sourceId: 'desktop',
      sourceLabel: 'Legacy Desktop',
      sourceCategory: 'local',
      version: 'v0.30.0'
    })

    expect(wrapper.get('.build-details-meta').text()).toBe(
      'This computer · Legacy Desktop · v0.30.0'
    )
  })

  it('names Cloud once when where it runs and what it is are both Cloud', async () => {
    const { wrapper } = await mountDetails({
      id: 'a',
      name: 'Comfy Cloud',
      sourceId: 'cloud',
      sourceLabel: 'Comfy Cloud',
      sourceCategory: 'cloud'
    })

    expect(wrapper.get('.build-details-meta').text()).toBe('Cloud')
  })

  it('shows a running build as running', async () => {
    const { wrapper } = await mountDetails()

    useSessionStore().runningInstances.set('a', {
      installationId: 'a',
      installationName: 'Video Lab',
      mode: 'window'
    })
    await flushPromises()

    expect(wrapper.get('.build-details-status').text()).toBe('Running')
  })

  it.each([
    ["Didn't start", { startFailed: true, message: 'Port 8188 is in use' }],
    ['Crashed', { exitCode: 1 }],
    ['Error', { message: 'Could not install the new dependencies' }]
  ] as const)('names a build that went wrong %s, like its tile', async (label, error) => {
    const { wrapper } = await mountDetails()

    useSessionStore().errorInstances.set('a', { installationName: 'Video Lab', ...error })
    await flushPromises()

    expect(wrapper.get('.build-details-status').text()).toBe(label)
  })

  it("opens the start logs from the Didn't start chip, like the Home tile", async () => {
    const { wrapper } = await mountDetails()
    failStart()
    await flushPromises()

    await wrapper.get('[data-testid="build-details-failure"]').trigger('click')

    expect(viewBuildLogs).toHaveBeenCalledWith('a')
    expect(wrapper.emitted('view-error')).toBeUndefined()
  })

  it("opens the error details from the Didn't start chip when this window has no start logs", async () => {
    const { wrapper } = await mountDetails()
    useSessionStore().errorInstances.set('a', {
      installationName: 'Video Lab',
      startFailed: true,
      message: 'Port 8188 is in use'
    })
    await flushPromises()

    expect(wrapper.get('.build-details-status').text()).toBe("Didn't start")
    await wrapper.get('[data-testid="build-details-failure"]').trigger('click')

    expect(wrapper.emitted('view-error')).toEqual([[INSTALL]])
    expect(viewBuildLogs).not.toHaveBeenCalled()
  })

  it.each(['launching', 'started'])(
    "stops saying Didn't start once the build is %s again from any window",
    async (event) => {
      const { wrapper } = await mountDetails()
      failStart()
      await flushPromises()
      expect(wrapper.get('.build-details-status').text()).toBe("Didn't start")

      const sessions = useSessionStore()
      sessions.errorInstances.delete('a')
      if (event === 'started') {
        sessions.runningInstances.set('a', {
          installationId: 'a',
          installationName: 'Video Lab',
          mode: 'window'
        })
      } else {
        sessions.launchingInstances.set('a', { installationName: 'Video Lab' })
      }
      launchEvents[event]!({ installationId: 'a' })
      await flushPromises()

      expect(wrapper.get('.build-details-status').text()).toBe(
        event === 'started' ? 'Running' : 'Starting…'
      )
      expect(wrapper.find('[data-testid="build-start-failed"]').exists()).toBe(false)
      expect(useProgressStore().operations.get('a')?.error).toBe('Port 8188 is in use')
    }
  )

  it('opens the crash details from the Crashed chip, like the Builds tile', async () => {
    const { wrapper } = await mountDetails()
    useSessionStore().errorInstances.set('a', { installationName: 'Video Lab', exitCode: 1 })
    await flushPromises()

    await wrapper.get('[data-testid="build-details-failure"]').trigger('click')

    expect(wrapper.emitted('view-error')).toEqual([[INSTALL]])
    expect(viewBuildLogs).not.toHaveBeenCalled()
  })

  it("keeps a running build's chip as plain text", async () => {
    const { wrapper } = await mountDetails()
    useSessionStore().runningInstances.set('a', {
      installationId: 'a',
      installationName: 'Video Lab',
      mode: 'window'
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details-failure"]').exists()).toBe(false)
  })

  describe('the notice when the build did not start', () => {
    const notice = (wrapper: Awaited<ReturnType<typeof mountDetails>>['wrapper']) =>
      wrapper.find('[data-testid="build-start-failed"]')

    it('names the failure and its reason above the tabs, with View logs as its one action', async () => {
      const { wrapper } = await mountDetails()
      failStart()
      await flushPromises()

      expect(notice(wrapper).get('h2').text()).toBe("ComfyUI didn't start")
      expect(notice(wrapper).get('[data-testid="build-start-failed-reason"]').text()).toBe(
        'Port 8188 is in use'
      )
      expect(
        notice(wrapper)
          .findAll('button')
          .map((b) => b.text())
      ).toEqual(['View logs'])
      expect(wrapper.find('[data-testid="settings-content"]').exists()).toBe(true)
      expect(
        notice(wrapper).element.compareDocumentPosition(
          wrapper.get('[data-testid="settings-content"]').element
        ) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })

    it('shows the title alone when the reason is unknown', async () => {
      const { wrapper } = await mountDetails()
      useSessionStore().errorInstances.set('a', {
        installationName: 'Video Lab',
        startFailed: true
      })
      await flushPromises()

      expect(notice(wrapper).get('h2').text()).toBe("ComfyUI didn't start")
      expect(notice(wrapper).find('[data-testid="build-start-failed-reason"]').exists()).toBe(false)
    })

    it('opens the start logs from View logs', async () => {
      const { wrapper } = await mountDetails()
      failStart()
      await flushPromises()

      await notice(wrapper).get('[data-testid="build-start-retry"]').trigger('click')

      expect(viewBuildLogs).toHaveBeenCalledWith('a')
    })

    it('offers View error, not an empty logs window, after an Auto start or earlier start failed', async () => {
      const { wrapper } = await mountDetails()
      useSessionStore().errorInstances.set('a', {
        installationName: 'Video Lab',
        startFailed: true,
        message: 'Port 8188 is in use'
      })
      await flushPromises()

      const action = notice(wrapper).get('[data-testid="build-start-retry"]')
      expect(action.text()).toBe('View error')
      await action.trigger('click')

      expect(wrapper.emitted('view-error')).toEqual([[INSTALL]])
      expect(viewBuildLogs).not.toHaveBeenCalled()
    })

    it('opens the crash details from View logs on a build that crashed', async () => {
      const { wrapper } = await mountDetails()
      useSessionStore().errorInstances.set('a', { installationName: 'Video Lab', exitCode: 1 })
      await flushPromises()

      expect(notice(wrapper).get('h2').text()).toBe('ComfyUI exited unexpectedly')
      await notice(wrapper).get('[data-testid="build-start-retry"]').trigger('click')

      expect(wrapper.emitted('view-error')).toEqual([[INSTALL]])
      expect(viewBuildLogs).not.toHaveBeenCalled()
    })

    it('goes away when the build starts again', async () => {
      const { wrapper } = await mountDetails()
      const sessions = useSessionStore()
      sessions.errorInstances.set('a', { installationName: 'Video Lab', startFailed: true })
      await flushPromises()
      expect(notice(wrapper).exists()).toBe(true)

      sessions.errorInstances.delete('a')
      sessions.launchingInstances.set('a', { installationName: 'Video Lab' })
      await flushPromises()

      expect(notice(wrapper).exists()).toBe(false)
      expect(wrapper.get('.build-details-status').text()).toBe('Starting…')
    })
  })

  it('hands the settings body its build, shared storage, title and action slots', async () => {
    const { content } = await mountDetails()

    expect(content.props('installation')).toEqual(INSTALL)
    expect(content.props('globalSettingsSnapshot')).toEqual(SNAPSHOT)
    expect(content.props('pageActionsTarget')).toBe('#build-details-actions')
    expect(content.props('pageTitleTarget')).toBe('#build-details-title')
  })

  it('opens the settings body on the requested tab and runs the requested action', async () => {
    const plain = await mountDetails()
    expect(plain.content.props('autoAction')).toBeNull()
    expect(plain.content.props('initialTab')).toBe('update')
    plain.host.unmount()

    const { content } = await mountDetails(INSTALL, {
      initialTab: 'snapshots',
      tabNonce: 2,
      autoAction: 'copy',
      nonce: 3
    })
    expect(content.props('initialTab')).toBe('snapshots')
    expect(content.props('openEpoch')).toBe(2)
    expect(content.props('autoAction')).toBe('copy')
    expect(content.props('autoActionNonce')).toBe(3)
  })

  describe('the action a build page request asks for', () => {
    const OTHER: Installation = { ...INSTALL, id: 'b', name: 'Portrait Lab' }
    const COPY_REQUEST: BuildPageRequest = {
      initialTab: 'update',
      tabNonce: 1,
      autoAction: 'copy',
      nonce: 1
    }

    function setOperation(id: string, op: Partial<Operation>): void {
      useProgressStore().operations.set(id, {
        opKind: 'copy',
        title: 'Duplicate',
        finished: false,
        cancelRequested: false,
        cancellable: true,
        error: null,
        ...op
      } as unknown as Operation)
    }

    it('does not run the requested action again when the settings come back after its task', async () => {
      const { currentContent, startRequestedAction } = await mountDetails(INSTALL, COPY_REQUEST)
      expect(currentContent().props('autoAction')).toBe('copy')
      await startRequestedAction()

      setOperation('a', {})
      await flushPromises()
      expect(currentContent().exists(), 'the task replaces the settings').toBe(false)

      useProgressStore().operations.delete('a')
      await flushPromises()

      expect(currentContent().exists()).toBe(true)
      expect(currentContent().props('autoAction'), 'Copy does not ask for a name again').toBeNull()
    })

    it('keeps the build page and shows the update on it while ComfyUI updates', async () => {
      const { wrapper, currentContent } = await mountDetails(INSTALL, NO_BUILD_PAGE_REQUEST)

      setOperation('a', {
        opKind: 'update',
        actionId: 'update-comfyui',
        title: 'Update ComfyUI',
        flatStatus: 'Downloading…',
        flatPercent: 40,
        activePercent: 40
      })
      await flushPromises()

      expect(currentContent().exists(), 'the settings stay on the page').toBe(true)
      expect(wrapper.find('[data-testid="home-build-updating"]').exists()).toBe(false)
      expect(currentContent().props('activeOperation')).toMatchObject({
        done: false,
        actionId: 'update-comfyui',
        title: 'Update ComfyUI',
        cancellable: true
      })

      useProgressStore().operations.delete('a')
      await flushPromises()

      expect(currentContent().props('activeOperation')).toBeNull()
    })

    it('says Cancelling and offers no second Cancel once the update is being cancelled', async () => {
      const { currentContent } = await mountDetails(INSTALL, NO_BUILD_PAGE_REQUEST)

      setOperation('a', {
        opKind: 'update',
        actionId: 'update-comfyui',
        title: 'Update ComfyUI',
        flatStatus: 'Downloading…',
        cancelRequested: true
      })
      await flushPromises()

      expect(currentContent().props('activeOperation')).toMatchObject({
        status: 'Cancelling…',
        cancellable: false
      })
    })

    it('opens the build logs from the update on the build page', async () => {
      const { currentContent } = await mountDetails(INSTALL, NO_BUILD_PAGE_REQUEST)
      setOperation('a', { opKind: 'update', actionId: 'update-comfyui', title: 'Update ComfyUI' })
      await flushPromises()

      expect(currentContent().props('offersOperationLogs')).toBe(true)
      currentContent().vm.$emit('op-view-logs')

      expect(viewBuildLogs).toHaveBeenCalledWith('a')
    })

    it('does not ask for the Copy name again after the name prompt was cancelled', async () => {
      const { currentContent, startRequestedAction } = await mountDetails(INSTALL, COPY_REQUEST)
      await startRequestedAction()
      expect(currentContent().props('autoAction'), 'the cancelled prompt stays closed').toBeNull()

      setOperation('a', { opKind: 'update', title: 'Update' })
      await flushPromises()
      useProgressStore().operations.delete('a')
      await flushPromises()

      expect(
        currentContent().props('autoAction'),
        'a later task does not reopen the prompt'
      ).toBeNull()
    })

    it('does not ask for the Copy name again once its failure is dismissed', async () => {
      const { wrapper, currentContent, startRequestedAction } = await mountDetails(
        INSTALL,
        COPY_REQUEST
      )
      await startRequestedAction()

      setOperation('a', { finished: true, error: 'Not enough disk space' })
      await flushPromises()
      expect(currentContent().exists(), 'the failure replaces the settings').toBe(false)

      await wrapper.get('[data-testid="build-operation-dismiss"]').trigger('click')

      expect(currentContent().exists()).toBe(true)
      expect(currentContent().props('autoAction'), 'Copy does not ask for a name again').toBeNull()
    })

    it('keeps the requested action until the settings that start it are shown', async () => {
      const { wrapper, currentContent, show } = await mountDetails(INSTALL, NO_BUILD_PAGE_REQUEST)
      setOperation('a', { finished: true, error: 'Not enough disk space' })
      await show(INSTALL, COPY_REQUEST)
      expect(currentContent().exists()).toBe(false)

      await wrapper.get('[data-testid="build-operation-dismiss"]').trigger('click')

      expect(currentContent().props('autoAction')).toBe('copy')
      expect(currentContent().props('autoActionNonce')).toBe(1)
    })

    it.each([
      ['a failure', { finished: true, error: 'Not enough disk space' }],
      ['a running task', {}]
    ])(
      'opens the name editor on another build that shows %s once it clears',
      async (_label, op) => {
        const { wrapper, currentContent, show, startRequestedAction } = await mountDetails(
          INSTALL,
          COPY_REQUEST
        )
        await startRequestedAction()
        setOperation('b', op)

        await show(OTHER, { initialTab: 'update', tabNonce: 1, autoAction: 'rename', nonce: 2 })
        expect(currentContent().exists(), 'the other build shows its task first').toBe(false)

        if (op.finished) {
          await wrapper.get('[data-testid="build-operation-dismiss"]').trigger('click')
        } else {
          useProgressStore().operations.delete('b')
          await flushPromises()
        }

        expect(currentContent().props('installation')).toEqual(OTHER)
        expect(currentContent().props('autoAction')).toBe('rename')
        expect(currentContent().props('autoActionNonce')).toBe(2)

        await startRequestedAction()
        expect(currentContent().props('autoAction')).toBeNull()
      }
    )

    it('runs a new request on another build that was started on the first one', async () => {
      const { currentContent, show, startRequestedAction } = await mountDetails(INSTALL, {
        ...COPY_REQUEST,
        autoAction: 'rename'
      })
      await startRequestedAction()
      expect(currentContent().props('autoAction')).toBeNull()

      await show(OTHER, { initialTab: 'update', tabNonce: 1, autoAction: 'rename', nonce: 2 })

      expect(currentContent().props('autoAction')).toBe('rename')
      expect(currentContent().props('autoActionNonce')).toBe(2)
    })
  })

  it('launches the build from the primary action', async () => {
    const { wrapper, content } = await mountDetails()

    content.vm.$emit('primary-action', { verb: 'start' })

    expect(wrapper.emitted('launch')).toEqual([[INSTALL]])
  })

  it.each(['navigate-list', 'request-close'])('returns to the list on %s', async (event) => {
    const { wrapper, content } = await mountDetails()

    content.vm.$emit(event)

    expect(wrapper.emitted('back')).toHaveLength(1)
  })

  it('stays on the build page after the build is stopped from its menu', async () => {
    const sessionStore = useSessionStore()
    sessionStore.runningInstances.set('a', {
      installationId: 'a',
      installationName: 'Video Lab',
      mode: 'window'
    })
    const { wrapper, content } = await mountDetails()
    expect(wrapper.get('.build-details-status').text()).toBe('Running')

    sessionStore.runningInstances.delete('a')
    content.vm.$emit('request-dismiss')
    await flushPromises()

    expect(wrapper.emitted('back'), 'stopping the build leaves its page open').toBeUndefined()
    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(true)
    expect(wrapper.find('.build-details-status').exists()).toBe(false)
  })

  it('has no back link, since the sidebar returns to the list', async () => {
    const { wrapper } = await mountDetails()

    expect(wrapper.find('.build-details-back').exists()).toBe(false)
  })

  it('stops listening for settings changes when closed', async () => {
    const { host } = await mountDetails()

    host.unmount()

    expect(unsubscribeSettings).toHaveBeenCalledOnce()
  })
})
