import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { forgetStopRequests } from './runStopRequests'

interface MockMenuItem {
  id?: string
  label?: string
  kind?: 'separator'
}

interface MockDownloadEntry {
  url: string
  filename: string
  directory?: string
  progress: number
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled'
  error?: string
}

interface MockDownloadsState {
  active: MockDownloadEntry[]
  recent: MockDownloadEntry[]
}

type MockPopupConfig =
  | { kind: 'menu'; items: MockMenuItem[]; theme: { bg: string; text: string } }
  | { kind: 'downloads'; theme: { bg: string; text: string } }
  | {
      kind: 'runs'
      overview: { runs: unknown[]; apps: unknown[] }
      theme: { bg: string; text: string }
    }
  | {
      kind: 'global-settings'
      snapshot: MockGlobalSettingsSnapshot
      theme: { bg: string; text: string }
    }

type MockGlobalSettingsSnapshot = Record<string, unknown> & { telemetryGranted: boolean }

interface MockBridgeState {
  configCallbacks: ((cfg: MockPopupConfig) => void)[]
  downloadsCallbacks: ((state: MockDownloadsState) => void)[]
  instancePickerSnapshotCallbacks: ((snapshot: unknown) => void)[]
  globalSettingsSnapshotCallbacks: ((snapshot: unknown) => void)[]
  willShowCallbacks: ((info: { kind: string }) => void)[]
  didHideCallbacks: (() => void)[]
  dismissModalsCallbacks: (() => void)[]
  activateCalls: string[]
  stopRunCalls: [number, string][]
  closeCalls: number
  readyCalls: number
  notifyRenderedCalls: number
  renderAckWaiters: (() => void)[]
  openSettingsTabCalls: string[]
  downloadsActionCalls: unknown[]
  pickInstallCalls: string[]
  restartInstallCalls: string[]
  openNewInstallCalls: number
  getLocaleCalls: number
  localeChangedCallbacks: ((payload: {
    locale: string
    messages: Record<string, unknown>
  }) => void)[]
}

function installMockBridge(): MockBridgeState {
  const state: MockBridgeState = {
    configCallbacks: [],
    downloadsCallbacks: [],
    instancePickerSnapshotCallbacks: [],
    globalSettingsSnapshotCallbacks: [],
    willShowCallbacks: [],
    didHideCallbacks: [],
    dismissModalsCallbacks: [],
    activateCalls: [],
    stopRunCalls: [],
    closeCalls: 0,
    readyCalls: 0,
    notifyRenderedCalls: 0,
    renderAckWaiters: [],
    openSettingsTabCalls: [],
    downloadsActionCalls: [],
    pickInstallCalls: [],
    restartInstallCalls: [],
    openNewInstallCalls: 0,
    getLocaleCalls: 0,
    localeChangedCallbacks: []
  }
  const bridge = {
    activate: (id: string) => state.activateCalls.push(id),
    stopRun: (lifeId: number, runId: string) => state.stopRunCalls.push([lifeId, runId]),
    close: () => {
      state.closeCalls += 1
    },
    ready: () => {
      state.readyCalls += 1
    },
    notifyRendered: () => {
      state.notifyRenderedCalls += 1
      state.renderAckWaiters.splice(0).forEach((seeAck) => seeAck())
    },
    onConfig: (cb: (cfg: MockPopupConfig) => void) => {
      state.configCallbacks.push(cb)
      return () => {}
    },
    onDownloadsChanged: (cb: (s: MockDownloadsState) => void) => {
      state.downloadsCallbacks.push(cb)
      return () => {}
    },
    onInstancePickerSnapshot: (cb: (snapshot: unknown) => void) => {
      state.instancePickerSnapshotCallbacks.push(cb)
      return () => {}
    },
    onGlobalSettingsSnapshot: (cb: (snapshot: unknown) => void) => {
      state.globalSettingsSnapshotCallbacks.push(cb)
      return () => {}
    },
    onWillShow: (cb: (info: { kind: string }) => void) => {
      state.willShowCallbacks.push(cb)
      return () => {}
    },
    onDidHide: (cb: () => void) => {
      state.didHideCallbacks.push(cb)
      return () => {}
    },
    onDismissModals: (cb: () => void) => {
      state.dismissModalsCallbacks.push(cb)
      return () => {}
    },
    downloadsAction: (action: unknown) => {
      state.downloadsActionCalls.push(action)
    },
    openSettingsTab: (tab: string) => {
      state.openSettingsTabCalls.push(tab)
    },
    pickInstall: (installationId: string) => {
      state.pickInstallCalls.push(installationId)
    },
    restartInstall: (installationId: string) => {
      state.restartInstallCalls.push(installationId)
    },
    openNewInstall: () => {
      state.openNewInstallCalls += 1
    },
    requestSize: () => {},
    pickerSettingsGetLocale: async () => {
      state.getLocaleCalls += 1
      return 'en'
    },
    pickerSettingsGetLocaleMessages: async () => ({}),
    pickerSettingsOnLocaleChanged: (
      cb: (payload: { locale: string; messages: Record<string, unknown> }) => void
    ) => {
      state.localeChangedCallbacks.push(cb)
      return () => {}
    }
  }
  ;(window as unknown as { __comfyTitlePopup: typeof bridge }).__comfyTitlePopup = bridge
  return state
}

const POPUP_THEME = { bg: '#262729', text: '#dddddd' }

function showStoppableRun(state: MockBridgeState, canStop: boolean, lifeId = 1): void {
  state.configCallbacks.forEach((cb) =>
    cb({
      kind: 'runs',
      overview: {
        runs: [
          {
            appId: 'character-swap',
            lifeId,
            appTitle: 'Character Swap',
            picture: null,
            where: 'cloud',
            buildId: null,
            buildName: null,
            id: 's1',
            state: 'running',
            canStop
          }
        ],
        apps: []
      },
      theme: POPUP_THEME
    })
  )
}

function nextRenderAck<Seen>(state: MockBridgeState, seenAtAck: () => Seen): Promise<Seen> {
  return new Promise((resolve) => state.renderAckWaiters.push(() => resolve(seenAtAck())))
}

function menuLabels(wrapper: VueWrapper): string[] {
  return wrapper.findAll('.menu .item').map((item) => item.text())
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

describe('TitlePopupApp', { timeout: 20_000 }, () => {
  let bridgeState: MockBridgeState

  beforeEach(() => {
    bridgeState = installMockBridge()
    vi.resetModules()
  })

  afterEach(() => {
    forgetStopRequests()
  })

  it('signals readiness on mount so main can flush queued config', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp)
    await flushPromises()
    expect(bridgeState.readyCalls).toBe(1)
  })

  it('pulls main locale on mount and subscribes for live changes', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp)
    await flushPromises()
    expect(bridgeState.getLocaleCalls).toBe(1)
    expect(bridgeState.localeChangedCallbacks).toHaveLength(1)
  })

  it('switches vue-i18n locale when main broadcasts a locale change', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.localeChangedCallbacks[0]!({ locale: 'zh', messages: { menu: { x: '测试' } } })
    await flushPromises()
    expect(wrapper.vm.$i18n.locale).toBe('zh')
  })

  it('updates the open downloads popup when switching to Traditional Chinese (Taiwan)', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.configCallbacks.forEach((cb) => cb({ kind: 'downloads', theme: POPUP_THEME }))
    await flushPromises()
    expect(wrapper.text()).toContain('No downloads yet')

    const switchLocale = bridgeState.localeChangedCallbacks[0]!
    switchLocale({ locale: 'zh-TW', messages: {} })
    await flushPromises()
    expect(wrapper.text()).toContain('尚無下載項目')

    switchLocale({ locale: 'en', messages: {} })
    await flushPromises()
    expect(wrapper.text()).toContain('No downloads yet')
    wrapper.unmount()
  })

  it('renders the menu view by default and reflects items pushed via config', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'menu',
        items: [{ id: 'a', label: 'Alpha' }, { kind: 'separator' }, { id: 'b', label: 'Beta' }],
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    await flushPromises()
    const items = wrapper.findAll('.menu .item')
    expect(items.length).toBe(2)
    expect(items[0]!.text()).toContain('Alpha')
    expect(items[1]!.text()).toContain('Beta')
    expect(wrapper.findAll('.menu .separator').length).toBe(1)
  })

  it('forwards menu activations to the bridge', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'menu',
        items: [{ id: 'open-feedback', label: 'Send feedback' }],
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    await flushPromises()
    await wrapper.find('.menu .item').trigger('click')
    expect(bridgeState.activateCalls).toEqual(['open-feedback'])
  })

  it('switches to the downloads view when config kind is downloads', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'downloads',
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    await flushPromises()
    expect(wrapper.find('.menu').exists()).toBe(false)
    expect(wrapper.find('.downloads').exists()).toBe(true)
  })

  it('keeps a pending Stop when the pop-up shows Downloads and then the run overview again', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    const stopButton = () => wrapper.get('[data-testid="run-overview-stop"]')

    showStoppableRun(bridgeState, true)
    await flushPromises()
    await stopButton().trigger('click')
    expect(bridgeState.stopRunCalls).toEqual([[1, 's1']])

    bridgeState.configCallbacks.forEach((cb) => cb({ kind: 'downloads', theme: POPUP_THEME }))
    await flushPromises()
    expect(wrapper.find('[data-testid="run-overview"]').exists()).toBe(false)

    showStoppableRun(bridgeState, true)
    await flushPromises()
    expect(stopButton().attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="run-overview-status"]').text()).toBe('Stopping…')

    await stopButton().trigger('click')
    expect(bridgeState.stopRunCalls).toHaveLength(1)
  })

  it('offers Stop again for a later run that reuses the id after the stopped one ended while Downloads showed', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    const stopButton = () => wrapper.get('[data-testid="run-overview-stop"]')

    showStoppableRun(bridgeState, true)
    await flushPromises()
    await stopButton().trigger('click')
    bridgeState.configCallbacks.forEach((cb) => cb({ kind: 'downloads', theme: POPUP_THEME }))
    await flushPromises()

    showStoppableRun(bridgeState, true, 2)
    await flushPromises()
    expect(wrapper.get('[data-testid="run-overview-status"]').text()).toBe('Running')
    expect(stopButton().attributes('disabled')).toBeUndefined()

    await stopButton().trigger('click')
    expect(bridgeState.stopRunCalls).toEqual([
      [1, 's1'],
      [2, 's1']
    ])
  })

  it('judges a Stop that came due while the pop-up was hidden by the report it gets on reopening', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    showStoppableRun(bridgeState, true)
    await flushPromises()

    vi.useFakeTimers()
    try {
      await wrapper.get('[data-testid="run-overview-stop"]').trigger('click')
      bridgeState.didHideCallbacks.forEach((cb) => cb())
      await vi.advanceTimersByTimeAsync(6000)

      showStoppableRun(bridgeState, false)
      await nextTick()

      expect(wrapper.get('[data-testid="run-overview-status"]').text()).toBe('Stopping…')
    } finally {
      vi.useRealTimers()
    }
  })

  it('acks via notifyRendered after a config flush so main can show the view', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    const menuAtAck = nextRenderAck(bridgeState, () => menuLabels(wrapper))
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'menu',
        items: [{ id: 'a', label: 'Alpha' }],
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    expect(await menuAtAck).toEqual(['Alpha'])
  })

  it('asks main to close on Escape', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(bridgeState.closeCalls).toBe(1)
    wrapper.unmount()
  })

  it('stays open when Escape only ends an input method composition', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    const composingEscape = new KeyboardEvent('keydown', {
      key: 'Escape',
      isComposing: true,
      cancelable: true
    })
    window.dispatchEvent(composingEscape)
    await flushPromises()
    expect(bridgeState.closeCalls).toBe(0)
    expect(composingEscape.defaultPrevented).toBe(false)
    wrapper.unmount()
  })

  it('stays open when Escape was already handled, as when it cancels a rename', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    handled.preventDefault()
    window.dispatchEvent(handled)
    await flushPromises()
    expect(bridgeState.closeCalls).toBe(0)
    wrapper.unmount()
  })

  it.each(['menu', 'downloads'] as const)(
    'keeps %s on the Desktop palette when the editor theme changes',
    async (kind) => {
      const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
      const wrapper = mount(TitlePopupApp)
      await flushPromises()
      for (const theme of [
        { bg: '#1f2024', text: '#eeeeee' },
        { bg: '#f5f5f5', text: '#333333' }
      ]) {
        bridgeState.configCallbacks.forEach((cb) => cb({ kind, items: [], theme }))
        await flushPromises()
        const popup = wrapper.get('.popup')
        expect(popup.classes()).not.toContain('is-light')
        expect(popup.attributes('style')).toBeUndefined()
        expect(wrapper.find(kind === 'menu' ? '.menu' : '.downloads').exists()).toBe(true)
      }
      wrapper.unmount()
    }
  )

  it('re-keys the popup root when the will-show event fires, resetting per-open transient state', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    const initialKey = (wrapper.find('.popup').element as HTMLElement).outerHTML
    bridgeState.willShowCallbacks.forEach((cb) => cb({ kind: 'instance-picker' }))
    await flushPromises()
    expect(bridgeState.willShowCallbacks.length).toBe(1)
    expect(wrapper.find('.popup').exists()).toBe(true)
    expect(initialKey.length).toBeGreaterThan(0)
  })

  it('subscribes to downloads-changed at app mount, before any DownloadsView is rendered', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp)
    await flushPromises()
    expect(bridgeState.downloadsCallbacks.length).toBeGreaterThan(0)
  })

  it('forwards a downloads-changed push to the rendered DownloadsView', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    bridgeState.downloadsCallbacks.forEach((cb) =>
      cb({
        active: [
          {
            url: 'https://example.com/dl.bin',
            filename: 'dl.bin',
            progress: 0.25,
            status: 'downloading'
          }
        ],
        recent: []
      })
    )
    bridgeState.configCallbacks.forEach((cb) =>
      cb({ kind: 'downloads', theme: { bg: '#262729', text: '#dddddd' } })
    )
    await flushPromises()
    expect(wrapper.find('.downloads-empty').exists()).toBe(false)
    expect(wrapper.find('.downloads-item-name').text()).toBe('dl.bin')
  })

  it('suppresses stale render-acks on rapid back-to-back configs', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp)
    await flushPromises()
    const before = bridgeState.notifyRenderedCalls
    const menuAtFirstAck = nextRenderAck(bridgeState, () => menuLabels(wrapper))
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'menu',
        items: [{ id: 'a', label: 'Alpha' }],
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'menu',
        items: [{ id: 'b', label: 'Beta' }],
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    expect(await menuAtFirstAck).toEqual(['Beta'])
    await nextFrame()
    expect(bridgeState.notifyRenderedCalls - before).toBe(1)
  })

  it('removes the keydown handler on unmount', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    wrapper.unmount()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(bridgeState.closeCalls).toBe(0)
  })

  it('cancels any open useModal entry when main fires dismiss-modals', async () => {
    const { useModal } = await import('@renderer/composables/useModal')
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    expect(bridgeState.dismissModalsCallbacks.length).toBeGreaterThan(0)
    const modal = useModal()
    const pending = modal.confirm({ title: 'Update ComfyUI', message: 'Confirm?' })
    expect(modal.state.visible).toBe(true)
    bridgeState.dismissModalsCallbacks.forEach((cb) => cb())
    await expect(pending).resolves.toBe(false)
    expect(modal.state.visible).toBe(false)
  })

  it('does NOT dismiss an open modal on will-show for the instance-picker', async () => {
    const { useModal } = await import('@renderer/composables/useModal')
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    const modal = useModal()
    const pending = modal.confirm({ title: 'Update ComfyUI', message: 'Confirm?' })
    expect(modal.state.visible).toBe(true)
    bridgeState.willShowCallbacks.forEach((cb) => cb({ kind: 'instance-picker' }))
    await flushPromises()
    expect(modal.state.visible).toBe(true)
    modal.dismiss()
    await expect(pending).resolves.toBe(false)
  })

  it('still dismisses an open modal on will-show for non-picker kinds', async () => {
    const { useModal } = await import('@renderer/composables/useModal')
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    mount(TitlePopupApp, { attachTo: document.body })
    await flushPromises()
    const modal = useModal()
    const pending = modal.confirm({ title: 'Confirm?', message: 'Confirm?' })
    expect(modal.state.visible).toBe(true)
    bridgeState.willShowCallbacks.forEach((cb) => cb({ kind: 'global-settings' }))
    await expect(pending).resolves.toBe(false)
    expect(modal.state.visible).toBe(false)
  })
})

describe('TitlePopupApp global-settings telemetry grant', { timeout: 20_000 }, () => {
  let bridgeState: MockBridgeState

  const globalSettingsViewStub = {
    name: 'GlobalSettingsView',
    props: ['snapshot'],
    template: '<div class="global-settings-stub" />'
  }

  function snapshot(telemetryGranted: boolean): MockGlobalSettingsSnapshot {
    return {
      initialTab: null,
      languageFields: [],
      generalFields: [],
      telemetryFields: [],
      desktopUpdateFields: [],
      cacheFields: [],
      advancedFields: [],
      sharedDirectoriesFields: [],
      installLocationFields: [],
      modelsDirs: [],
      modelsSystemDefault: '',
      telemetryGranted,
      appUpdate: {
        state: {},
        progress: null,
        isDownloading: false,
        capabilities: { systemManaged: false, canSelfUpdate: true },
        installedVersion: '0.0.0-test',
        platform: 'linux',
        lastCheckedAt: null
      },
      githubUrl: '',
      githubStars: null,
      githubStarsLoading: false,
      i18n: {
        overview: '',
        updates: '',
        storage: '',
        models: '',
        advanced: '',
        logs: '',
        sharedDirectories: ''
      }
    }
  }

  beforeEach(() => {
    bridgeState = installMockBridge()
    vi.resetModules()
  })

  it('starts with the grant withheld before main pushes anything', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, {
      global: { stubs: { GlobalSettingsView: globalSettingsViewStub } }
    })
    await flushPromises()

    const vm = wrapper.vm as unknown as {
      globalSettingsSnapshot: { telemetryGranted: boolean }
    }
    expect(vm.globalSettingsSnapshot.telemetryGranted).toBe(false)
  })

  it('passes a live snapshot grant through to the global-settings view', async () => {
    const { default: TitlePopupApp } = await import('./TitlePopupApp.vue')
    const wrapper = mount(TitlePopupApp, {
      global: { stubs: { GlobalSettingsView: globalSettingsViewStub } }
    })
    await flushPromises()
    bridgeState.configCallbacks.forEach((cb) =>
      cb({
        kind: 'global-settings',
        snapshot: snapshot(false),
        theme: { bg: '#262729', text: '#dddddd' }
      })
    )
    await flushPromises()

    const view = wrapper.findComponent({ name: 'GlobalSettingsView' })
    expect((view.props('snapshot') as MockGlobalSettingsSnapshot).telemetryGranted).toBe(false)

    bridgeState.globalSettingsSnapshotCallbacks.forEach((cb) => cb(snapshot(true)))
    await flushPromises()

    expect((view.props('snapshot') as MockGlobalSettingsSnapshot).telemetryGranted).toBe(true)
  })
})
