import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import ComfyLifecycleView from './ComfyLifecycleView.vue'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore, type Operation } from '../stores/progressStore'
import { provideBuildLogs } from '../composables/useBuildProgress'
import type { Installation } from '../types/ipc'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'

const SAMPLE_INSTALL: Installation = {
  id: 'inst-1',
  name: 'My Local Install',
  sourceId: 'standalone',
  sourceLabel: 'Standalone',
  sourceCategory: 'local',
  status: 'installed'
} as unknown as Installation

interface MockApi {
  runAction: ReturnType<typeof vi.fn>
  getRunningInstances: ReturnType<typeof vi.fn>
  getLastCrashError: ReturnType<typeof vi.fn>
  returnToDashboard: ReturnType<typeof vi.fn>
  openLogsWindow: ReturnType<typeof vi.fn>
  onInstanceLaunching: ReturnType<typeof vi.fn>
  onInstanceLaunchFailed: ReturnType<typeof vi.fn>
  onInstanceStarted: ReturnType<typeof vi.fn>
  onInstanceStopped: ReturnType<typeof vi.fn>
  onInstanceStopping: ReturnType<typeof vi.fn>
  onComfyOutput: ReturnType<typeof vi.fn>
  onComfyExited: ReturnType<typeof vi.fn>
  onInstanceCrashed: ReturnType<typeof vi.fn>
}

function installMockApi(overrides: Partial<MockApi> = {}): MockApi {
  const api: MockApi = {
    runAction: vi.fn().mockResolvedValue({ ok: true }),
    getRunningInstances: vi.fn().mockResolvedValue([]),
    getLastCrashError: vi.fn().mockResolvedValue(null),
    returnToDashboard: vi.fn().mockResolvedValue(true),
    openLogsWindow: vi.fn().mockResolvedValue(undefined),
    onInstanceLaunching: vi.fn(() => () => {}),
    onInstanceLaunchFailed: vi.fn(() => () => {}),
    onInstanceStarted: vi.fn(() => () => {}),
    onInstanceStopped: vi.fn(() => () => {}),
    onInstanceStopping: vi.fn(() => () => {}),
    onComfyOutput: vi.fn(() => () => {}),
    onComfyExited: vi.fn(() => () => {}),
    onInstanceCrashed: vi.fn(() => () => {}),
    ...overrides
  }
  ;(window as unknown as { api: MockApi }).api = api
  return api
}

const brandTakeoverStub = {
  name: 'BrandTakeoverLayout',
  template: '<div class="brand-takeover-stub"><slot /><slot name="footer" /></div>'
}

function mountView(installationId = 'inst-1', installation: Installation | null = SAMPLE_INSTALL) {
  return mount(ComfyLifecycleView, {
    props: { installationId, installation },
    global: {
      stubs: { BrandTakeoverLayout: brandTakeoverStub }
    }
  })
}

describe('ComfyLifecycleView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    installMockApi()
    useSessionStore().ready = true
  })

  it('renders the stopped surface in the not-running state so a clean stop is not a black window', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('ComfyUI is stopped')
    expect(wrapper.find('.brand-progress__banner--error').exists()).toBe(false)
    expect(wrapper.find('.lifecycle-placeholder').exists()).toBe(false)
    const button = wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`)
    expect(button.exists()).toBe(true)
    expect(button.text()).toContain('Restart ComfyUI')
  })

  it('labels the stopped-surface back button "Back to Home" and routes to the dashboard', async () => {
    const wrapper = mountView()
    await flushPromises()
    const back = wrapper.findAll('button').find((b) => b.text().includes('Back to Home'))
    expect(back?.exists()).toBe(true)
    expect(back!.attributes('data-testid')).toBe(TID.lifecycleReturnDashboard)
    await back!.trigger('click')
    await flushPromises()
    const api = (window as unknown as { api: MockApi }).api
    expect(api.returnToDashboard).toHaveBeenCalled()
  })

  it('relaunches from the stopped surface via a launch show-progress', async () => {
    const wrapper = mountView()
    await flushPromises()
    await wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`).trigger('click')
    const evts = wrapper.emitted('show-progress')
    expect(evts).toBeTruthy()
    const opts = evts![0]![0] as { opKind: string; apiCall: () => unknown }
    expect(opts.opKind).toBe('launch')
  })

  it('shows the in-flight placeholder while sessionStore reports the install as launching', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.launchingInstances.set('inst-1', { installationName: 'My Local Install' })
    await flushPromises()
    expect(wrapper.text()).toContain('Starting ComfyUI')
    expect(wrapper.find('.lifecycle-placeholder').exists()).toBe(true)
    expect(wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`).exists()).toBe(false)
  })

  it('shows the in-flight placeholder while sessionStore reports the install as stopping', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.stoppingInstances.add('inst-1')
    await flushPromises()
    expect(wrapper.text()).toContain('Stopping ComfyUI')
    expect(wrapper.find('.lifecycle-placeholder').exists()).toBe(true)
    expect(wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`).exists()).toBe(false)
  })

  it('renders the crashed state in brand-error chrome with exit code', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 137
    })
    await flushPromises()
    expect(wrapper.text()).toContain('ComfyUI exited unexpectedly')
    expect(wrapper.text()).toContain('exit code 137')
    expect(wrapper.find('.brand-progress__banner--error').exists()).toBe(true)
    const button = wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`)
    expect(button.exists()).toBe(true)
    expect(button.text()).toContain('Restart ComfyUI')
  })

  it('decodes an access-violation crash into human-readable copy with hex', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 3221225477,
      exitCodeHex: '0xC0000005',
      crashKind: 'access-violation'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('memory access violation')
    expect(wrapper.text()).toContain('0xC0000005')
    expect(wrapper.text()).not.toContain('Visual C++ Redistributable')
  })

  it('appends the VC++ repair hint when runtime DLLs are missing', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 3221225477,
      exitCodeHex: '0xC0000005',
      crashKind: 'access-violation',
      vcRuntimeMissing: ['vcruntime140_1.dll']
    })
    await flushPromises()
    expect(wrapper.text()).toContain('memory access violation')
    expect(wrapper.text()).toContain('Visual C++ Redistributable')
  })

  it('renders the POSIX signal in the crashed message when signal alone is present', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      signal: 'SIGKILL'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('terminated by SIGKILL')
    expect(wrapper.text()).not.toContain('exit code')
  })

  it('falls back to the generic crashed copy when neither exit code nor signal is recorded', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('The ComfyUI process exited.')
    expect(wrapper.text()).not.toContain('exit code')
    expect(wrapper.text()).not.toContain('terminated by')
  })

  it('shows a refused launch as a failed start with its own message, not as a crash', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      message: 'An earlier ComfyUI for this installation (PID 11944, 17348) did not exit.'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('ComfyUI could not start')
    expect(wrapper.text()).toContain('(PID 11944, 17348) did not exit.')
    expect(wrapper.text()).not.toContain('ComfyUI exited unexpectedly')
    expect(wrapper.text()).not.toContain('The ComfyUI process exited')
    expect(wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`).exists()).toBe(true)
  })

  it('keeps crash copy for a crash even when a message is also recorded', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1,
      message: 'irrelevant'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('ComfyUI exited unexpectedly')
    expect(wrapper.text()).not.toContain('ComfyUI could not start')
  })

  it('renders both signal and exit code in the crashed message when both are present', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 137,
      signal: 'SIGKILL'
    })
    await flushPromises()
    expect(wrapper.text()).toContain('terminated by SIGKILL')
    expect(wrapper.text()).toContain('exit code 137')
  })

  it('renders the stderr tail in the brand logs accordion when present', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1,
      lastStderr: "ImportError: No module named 'torch'\n  at /path/to/main.py:42"
    })
    await flushPromises()
    const logs = wrapper.find('.brand-progress__logs')
    expect(logs.exists()).toBe(true)
    expect(logs.text()).toContain('ImportError: No module named')
    expect(logs.text()).toContain('main.py:42')
    expect(wrapper.text()).toContain('View logs')
  })

  it('renders user home paths in stderr verbatim — local logs must not be PII-scrubbed', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1,
      lastStderr:
        'Traceback (most recent call last):\n' +
        '  File "C:\\Users\\alice\\ComfyUI\\main.py", line 1, in <module>\n' +
        '  File "/Users/bob/ComfyUI/main.py", line 1, in <module>\n' +
        '  File "/home/carol/ComfyUI/main.py", line 1, in <module>\n' +
        "ImportError: No module named 'torch'"
    })
    await flushPromises()
    const logs = wrapper.find('.brand-progress__logs')
    expect(logs.exists()).toBe(true)
    expect(logs.text()).toContain('C:\\Users\\alice\\ComfyUI\\main.py')
    expect(logs.text()).toContain('/Users/bob/ComfyUI/main.py')
    expect(logs.text()).toContain('/home/carol/ComfyUI/main.py')
    expect(logs.text()).not.toContain('[REDACTED]')
  })

  it('omits the logs accordion when no lastStderr is recorded', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1
    })
    await flushPromises()
    expect(wrapper.find('.brand-progress__logs').exists()).toBe(false)
    expect(wrapper.find('.brand-progress__logs-toggle').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('See the logs for details.')
  })

  it('appends the logs hint to the crashed message when stderr is captured', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1,
      lastStderr: "ImportError: No module named 'torch'"
    })
    await flushPromises()
    expect(wrapper.text()).toContain('exit code 1')
    expect(wrapper.text()).toContain('See the logs for details.')
  })

  it('hydrates the crashed state from getLastCrashError on mount when no live event has fired', async () => {
    const api = installMockApi({
      getLastCrashError: vi.fn().mockResolvedValue({
        installationId: 'inst-1',
        installationName: 'My Local Install',
        crashed: true,
        exitCode: 9,
        lastStderr: 'Killed by signal 9'
      })
    })
    const wrapper = mountView()
    await flushPromises()

    expect(api.getLastCrashError).toHaveBeenCalledWith('inst-1')
    expect(wrapper.text()).toContain('ComfyUI exited unexpectedly')
    expect(wrapper.text()).toContain('exit code 9')
    expect(wrapper.find('.brand-progress__logs').text()).toContain('Killed by signal 9')

    const sessionStore = useSessionStore()
    const stored = sessionStore.errorInstances.get('inst-1')
    expect(stored?.lastStderr).toBe('Killed by signal 9')
    expect(stored?.exitCode).toBe(9)
  })

  it('preserves the decoded access-violation detail when hydrating from getLastCrashError', async () => {
    const api = installMockApi({
      getLastCrashError: vi.fn().mockResolvedValue({
        installationId: 'inst-1',
        installationName: 'My Local Install',
        crashed: true,
        exitCode: 3221225477,
        exitCodeHex: '0xC0000005',
        crashKind: 'access-violation',
        vcRuntimeMissing: ['vcruntime140_1.dll']
      })
    })
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('memory access violation')
    expect(wrapper.text()).toContain('0xC0000005')
    expect(wrapper.text()).toContain('Visual C++ Redistributable')
  })

  it('does not overwrite an existing live error when getLastCrashError later resolves', async () => {
    let resolveCrash: ((data: unknown) => void) | undefined
    const api = installMockApi({
      getLastCrashError: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveCrash = resolve as (data: unknown) => void
          })
      )
    })

    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 137,
      lastStderr: 'live event stderr'
    })

    resolveCrash?.({
      installationId: 'inst-1',
      installationName: 'My Local Install',
      crashed: true,
      exitCode: 1,
      lastStderr: 'stale buffer stderr'
    })
    await flushPromises()

    expect(api.getLastCrashError).toHaveBeenCalledWith('inst-1')
    const stored = sessionStore.errorInstances.get('inst-1')
    expect(stored?.lastStderr).toBe('live event stderr')
    expect(stored?.exitCode).toBe(137)
    expect(wrapper.find('.brand-progress__logs').text()).toContain('live event stderr')
  })

  it('skips the IPC fetch when an error is already in the session store', async () => {
    const api = installMockApi()
    const pinia = createPinia()
    setActivePinia(pinia)
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1,
      lastStderr: 'preexisting'
    })
    mount(ComfyLifecycleView, {
      props: { installationId: 'inst-1', installation: SAMPLE_INSTALL },
      global: {
        plugins: [pinia],
        stubs: { BrandTakeoverLayout: brandTakeoverStub }
      }
    })
    await flushPromises()
    expect(api.getLastCrashError).not.toHaveBeenCalled()
  })

  it('emits show-progress with a launch apiCall when Restart is clicked from the crashed surface', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1
    })
    await flushPromises()
    await wrapper.find(`[data-testid="${TID.lifecycleRelaunch}"]`).trigger('click')
    const events = wrapper.emitted('show-progress')
    expect(events).toBeDefined()
    expect(events!.length).toBe(1)
    const payload = events![0]![0] as {
      installationId: string
      title: string
      apiCall: () => Promise<unknown>
      cancellable?: boolean
    }
    expect(payload.installationId).toBe('inst-1')
    expect(payload.title).toContain('Starting ComfyUI')
    expect(payload.title).toContain('My Local Install')
    expect(payload.cancellable).toBe(true)

    await payload.apiCall()
    const api = (window as unknown as { api: MockApi }).api
    expect(api.runAction).toHaveBeenCalledWith('inst-1', 'launch')
  })

  it('renders a Back ghost button in the crashed-state error-actions row and calls returnToDashboard without confirm', async () => {
    const wrapper = mountView()
    const sessionStore = useSessionStore()
    sessionStore.errorInstances.set('inst-1', {
      installationName: 'My Local Install',
      exitCode: 1
    })
    await flushPromises()
    const errorActions = wrapper.find('.brand-progress__error-actions')
    expect(errorActions.exists()).toBe(true)
    const buttons = errorActions.findAll('button')
    const back = buttons.find((b) => b.text().includes('Back'))
    expect(back?.exists()).toBe(true)
    expect(back!.attributes('data-testid')).toBe(TID.lifecycleReturnDashboard)
    expect(buttons[0]!.text()).toContain('Back')
    expect(buttons[1]!.text()).toContain('Restart')
    await back!.trigger('click')
    await flushPromises()
    const api = (window as unknown as { api: MockApi }).api
    expect(api.returnToDashboard).toHaveBeenCalled()
  })

  describe('starting placeholder', () => {
    function mountWithLogs(
      installation: Installation | null = SAMPLE_INSTALL,
      installationId = ref('inst-1')
    ) {
      const viewLogs = vi.fn()
      const Host = defineComponent({
        setup() {
          provideBuildLogs(viewLogs)
          return () => h(ComfyLifecycleView, { installationId: installationId.value, installation })
        }
      })
      return { wrapper: mount(Host), viewLogs }
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it('shows the build name and version under the title', async () => {
      const { wrapper } = mountWithLogs({ ...SAMPLE_INSTALL, version: 'v0.3.62' })
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      await flushPromises()
      expect(wrapper.find('.lifecycle-placeholder__build').text()).toBe(
        'My Local Install · v0.3.62'
      )
    })

    it('shows only the name when the version is missing or unknown', async () => {
      const { wrapper } = mountWithLogs({ ...SAMPLE_INSTALL, version: 'unknown' })
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      await flushPromises()
      expect(wrapper.find('.lifecycle-placeholder__build').text()).toBe('My Local Install')
    })

    it('shows no build line for an unnamed build, even with a version', async () => {
      const { wrapper } = mountWithLogs({ ...SAMPLE_INSTALL, name: '', version: 'v0.3.62' })
      useSessionStore().launchingInstances.set('inst-1', { installationName: '' })
      await flushPromises()
      expect(wrapper.find('.lifecycle-placeholder').exists()).toBe(true)
      expect(wrapper.find('.lifecycle-placeholder__build').exists()).toBe(false)
    })

    it('shows no build line when there is no installation', async () => {
      const { wrapper } = mountWithLogs(null)
      useSessionStore().launchingInstances.set('inst-1', { installationName: '' })
      await flushPromises()
      expect(wrapper.find('.lifecycle-placeholder').exists()).toBe(true)
      expect(wrapper.find('.lifecycle-placeholder__build').exists()).toBe(false)
    })

    function seedLocalOperation(opKind: Operation['opKind']): void {
      useProgressStore().operations.set('inst-1', {
        opKind,
        finished: false,
        steps: null,
        activePhase: null,
        flatPercent: -1,
        flatStatus: '',
        cancelRequested: false
      } as unknown as Operation)
    }

    function seedLocalLaunchOperation(): void {
      seedLocalOperation('launch')
    }

    it('offers View logs only after 15 seconds of starting, and opens the build logs', async () => {
      vi.useFakeTimers()
      const { wrapper, viewLogs } = mountWithLogs()
      seedLocalLaunchOperation()
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      await flushPromises()
      const logs = () => wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`)
      expect(logs().exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(14_999)
      expect(logs().exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(logs().exists()).toBe(true)
      expect(logs().text()).toBe('View logs')
      await logs().trigger('click')
      expect(viewLogs).toHaveBeenCalledWith('inst-1')
      const api = (window as unknown as { api: MockApi }).api
      expect(api.openLogsWindow).not.toHaveBeenCalled()
    })

    it('opens the log window when the launch has no local progress operation', async () => {
      vi.useFakeTimers()
      const { wrapper, viewLogs } = mountWithLogs()
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(15_000)
      const logs = wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`)
      expect(logs.exists()).toBe(true)
      await logs.trigger('click')
      await flushPromises()
      const api = (window as unknown as { api: MockApi }).api
      expect(api.openLogsWindow).toHaveBeenCalledExactlyOnceWith('inst-1')
      expect(viewLogs).not.toHaveBeenCalled()
    })

    it.each(['update', 'install'] as const)(
      'opens the log window, not the build logs, while an unfinished %s operation is running',
      async (opKind) => {
        vi.useFakeTimers()
        const { wrapper, viewLogs } = mountWithLogs()
        seedLocalOperation(opKind)
        useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
        await flushPromises()
        await vi.advanceTimersByTimeAsync(15_000)
        const logs = wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`)
        expect(logs.exists()).toBe(true)
        await logs.trigger('click')
        await flushPromises()
        const api = (window as unknown as { api: MockApi }).api
        expect(api.openLogsWindow).toHaveBeenCalledExactlyOnceWith('inst-1')
        expect(viewLogs).not.toHaveBeenCalled()
      }
    )

    it('announces View logs politely when it appears', async () => {
      vi.useFakeTimers()
      const { wrapper } = mountWithLogs()
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(15_000)
      const logs = wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`)
      expect(logs.element.closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite')
    })

    it('restarts the 15 second wait when the view switches to another starting build', async () => {
      vi.useFakeTimers()
      const installationId = ref('inst-1')
      const { wrapper } = mountWithLogs(SAMPLE_INSTALL, installationId)
      const sessionStore = useSessionStore()
      sessionStore.launchingInstances.set('inst-1', { installationName: 'My Local Install' })
      sessionStore.launchingInstances.set('inst-2', { installationName: 'Other build' })
      await flushPromises()
      const logs = () => wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`)
      await vi.advanceTimersByTimeAsync(10_000)
      installationId.value = 'inst-2'
      await nextTick()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(logs().exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(logs().exists()).toBe(true)
    })

    it('does not offer View logs while stopping, however long it takes', async () => {
      vi.useFakeTimers()
      const { wrapper } = mountWithLogs()
      useSessionStore().stoppingInstances.add('inst-1')
      await flushPromises()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(wrapper.find(`[data-testid="${TID.lifecycleViewLogs}"]`).exists()).toBe(false)
    })
  })
})
