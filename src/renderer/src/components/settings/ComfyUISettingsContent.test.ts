import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import zh from '@locales/zh.json'
import { resetAppLocale, switchAppLocaleToChinese } from '../../lib/switchAppLocale'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { computed, ref, nextTick } from 'vue'

import type { Installation } from '../../types/ipc'
import { useSessionStore } from '../../stores/sessionStore'
import { useAuthStore } from '../../stores/authStore'
import { closeDeployToCloud, deployToCloudTarget } from '../../composables/useDeployToCloud'
import { TELEMETRY_ACTION_EVENT_NAME, type TelemetryActionEventDetail } from '../../lib/telemetry'
import '../../assets/main.css'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
import '../../assets/main.css'
import ComfyUISettingsContent from './ComfyUISettingsContent.vue'

const useComfyUISettingsState = {
  pinBottomActions: ref<{ id: string; label: string }[]>([{ id: 'untrack', label: 'Forget' }]),
  sections: ref<unknown[]>([
    { tab: 'update', fields: [] },
    { tab: 'status', fields: [] },
    { tab: 'snapshots' }
  ]),
  loading: ref(false),
  error: ref<null>(null),
  sectionsFresh: ref<boolean>(true),
  runningActionIds: ref<Set<string>>(new Set()),
  pendingRestartFieldIds: ref<Set<string>>(new Set()),
  fieldErrorMessages: ref<Record<string, string>>({}),
  diskUsageItem: ref(null),
  diskSpace: ref(null),
  runActionStub: vi.fn(),
  renameStub: vi.fn().mockResolvedValue(true),
  clearPendingRestartStub: vi.fn()
}
vi.mock('../../composables/useComfyUISettings', () => ({
  useComfyUISettings: () => ({
    ...useComfyUISettingsState,
    updateField: vi.fn(),
    renameInstallation: useComfyUISettingsState.renameStub,
    clearPendingRestart: useComfyUISettingsState.clearPendingRestartStub,
    runAction: useComfyUISettingsState.runActionStub,
    sectionsForTab: (tab: string) =>
      computed(() =>
        (useComfyUISettingsState.sections.value as { tab?: string; fields?: unknown[] }[])
          .filter((s) => s.tab === tab)
          .map((s) => ({ ...s, fields: s.fields ?? [] }))
      ),
    reload: vi.fn()
  })
}))

vi.mock('../../views/comfyUISettings/SnapshotsView.vue', () => ({
  default: {
    name: 'SnapshotsView',
    emits: ['op-cancel', 'op-retry', 'op-dismiss', 'run-action', 'refresh-all'],
    template: '<div data-testid="snapshots-view-stub"></div>'
  }
}))
vi.mock('../../views/comfyUISettings/SettingsSectionList.vue', () => ({
  default: {
    name: 'SettingsSectionList',
    props: ['stacked'],
    template: '<div data-testid="settings-section-list-stub"></div>'
  }
}))
vi.mock('../../views/comfyUISettings/StatusFactPanel.vue', () => ({
  default: { name: 'StatusFactPanel', props: ['hideHero', 'onRename'], template: '<div />' }
}))
vi.mock('../../views/comfyUISettings/StoragePane.vue', () => ({
  default: { template: '<div />' }
}))
vi.mock('../../views/comfyUISettings/ConsoleTerminalPane.vue', () => ({
  default: {
    name: 'ConsoleTerminalPane',
    props: ['installationId'],
    template: '<div data-testid="console-terminal-pane-stub" />'
  }
}))
vi.mock('../../views/comfyUISettings/ArgsBuilderPage.vue', () => ({
  default: { template: '<div />' }
}))
vi.mock('../../views/comfyUISettings/MoreMenu.vue', () => ({
  default: {
    name: 'MoreMenu',
    props: ['open', 'actions'],
    emits: ['pick', 'close'],
    template:
      '<div v-if="open" class="more-menu" data-testid="more-menu"><button v-for="action in actions" :key="action.id" type="button">{{ action.label }}</button></div>'
  }
}))

const SAMPLE_INSTALL: Installation = {
  id: 'inst-1',
  name: 'My Install',
  sourceId: 'standalone',
  sourceLabel: 'Standalone',
  sourceCategory: 'local',
  status: 'installed'
} as unknown as Installation

async function mountContent(props: Record<string, unknown> = {}): Promise<VueWrapper> {
  const pinia = getActivePinia() ?? createPinia()
  const wrapper = mount(ComfyUISettingsContent, {
    props: {
      installation: SAMPLE_INSTALL,
      initialTab: 'update',
      activeOperation: null,
      ...props
    },
    global: { plugins: [pinia] }
  }) as VueWrapper
  await flushPromises()
  return wrapper
}

describe('ComfyUISettingsContent', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    ;(window as unknown as { api: Record<string, unknown> }).api = {
      onErrorDetail: vi.fn(() => () => {}),
      onInstanceProgress: vi.fn(() => () => {}),
      getDiskSpace: vi.fn().mockResolvedValue(null),
      getSetting: vi.fn().mockResolvedValue(undefined),
      onSettingsChanged: vi.fn(() => () => {}),
      comfybuilder: {
        getAuthStatus: vi.fn().mockResolvedValue({ signedIn: false }),
        onAuthChanged: vi.fn(() => () => {})
      }
    }
    useComfyUISettingsState.pinBottomActions.value = [{ id: 'untrack', label: 'Forget' }]
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('overlay title — isDowngrade branch', () => {
    it('moves its actions into the page header when hosted as a page', async () => {
      const target = document.createElement('div')
      target.id = 'page-actions'
      document.body.append(target)

      const wrapper = await mountContent({ pageActionsTarget: '#page-actions' })
      await flushPromises()

      expect(target.querySelector('.settings-v2-footer')).not.toBeNull()
      expect(wrapper.find('.settings-v2-footer').exists()).toBe(false)

      wrapper.unmount()
      target.remove()
    })

    it('wraps the tab tools under the tabs when the page is too narrow', async () => {
      const target = document.createElement('div')
      target.id = 'page-actions'
      document.body.append(target)
      const host = document.createElement('div')
      host.style.width = '452px'
      document.body.append(host)

      const wrapper = mount(ComfyUISettingsContent, {
        props: {
          installation: SAMPLE_INSTALL,
          initialTab: 'snapshots',
          activeOperation: null,
          pageActionsTarget: '#page-actions'
        },
        global: { plugins: [getActivePinia() ?? createPinia()] },
        attachTo: host
      })
      await flushPromises()
      const tools = document.getElementById('settings-v2-tab-tools')!
      const filler = document.createElement('div')
      filler.style.width = '200px'
      filler.style.height = '32px'
      tools.append(filler)
      await nextTick()

      const row = host.querySelector<HTMLElement>('.settings-v2-tabrow')!.getBoundingClientRect()
      const placed = filler.getBoundingClientRect()
      expect(placed.right).toBeLessThanOrEqual(row.right + 0.5)
      expect(placed.left).toBeGreaterThanOrEqual(row.left - 0.5)
      const tabs = host.querySelector<HTMLElement>('.settings-v2-tabs')!.getBoundingClientRect()
      expect(tabs.width + 200, 'the fixture is too narrow for one line').toBeGreaterThan(row.width)
      expect(placed.top, 'the tools wrap below the tabs').toBeGreaterThanOrEqual(tabs.bottom - 0.5)

      wrapper.unmount()
      host.remove()
      target.remove()
    })

    it('leaves room around the page body so focus rings at its edges are not clipped', async () => {
      const target = document.createElement('div')
      target.id = 'page-actions'
      document.body.append(target)

      const wrapper = await mountContent({ pageActionsTarget: '#page-actions' })
      expect(wrapper.find('.settings-v2-body').classes()).toEqual(
        expect.arrayContaining(['-mx-1', 'px-1'])
      )

      wrapper.unmount()
      target.remove()
    })

    it('renders "Updating…" when actionData.isDowngrade is false', async () => {
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: { isDowngrade: false },
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: 'Fetching…',
          cancellable: false,
          title: ''
        }
      })
      expect(w.find('.op-title').text()).toBe('Updating…')
    })

    it('renders "Downgrading…" when actionData.isDowngrade is true', async () => {
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: { isDowngrade: true },
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: 'Fetching…',
          cancellable: false,
          title: ''
        }
      })
      expect(w.find('.op-title').text()).toBe('Downgrading…')
    })

    it('success title says "Downgrade complete" when isDowngrade is true', async () => {
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: { isDowngrade: true },
          done: true,
          ok: true,
          error: null,
          percent: 100,
          status: 'Complete',
          cancellable: false,
          title: ''
        }
      })
      expect(w.find('.op-title').text()).toBe('Downgrade complete')
    })

    it('success title says "Update complete" when isDowngrade is false', async () => {
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: { isDowngrade: false },
          done: true,
          ok: true,
          error: null,
          percent: 100,
          status: 'Complete',
          cancellable: false,
          title: ''
        }
      })
      expect(w.find('.op-title').text()).toBe('Update complete')
    })
  })

  describe('error overlay', () => {
    it('renders the full multi-line error message with a copy button', async () => {
      const detail = [
        'Update process failed with exit code 1.',
        '',
        'Traceback (most recent call last):',
        '  File "main.py", line 42, in <module>',
        'ModuleNotFoundError: No module named "foo"'
      ].join('\n')
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: {},
          done: true,
          ok: false,
          error: detail,
          percent: 100,
          status: '',
          cancellable: false,
          title: ''
        }
      })
      const msg = w.find(`[data-testid="${TID.pickerOpErrorMessage}"]`)
      expect(msg.exists()).toBe(true)
      expect(msg.text()).toContain('Update process failed with exit code 1.')
      expect(msg.text()).toContain('ModuleNotFoundError: No module named "foo"')
      expect(w.find(`[data-testid="${TID.pickerOpErrorCopy}"]`).exists()).toBe(true)
    })
  })

  describe('explicit reopen', () => {
    it('returns to the requested tab when the same build reopens on the same tab', async () => {
      const w = await mountContent({ initialTab: 'update', openEpoch: 1 })
      await w.find(`[data-testid="${TID.settingsTab('snapshots')}"]`).trigger('click')
      await flushPromises()
      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(true)

      await w.setProps({ openEpoch: 2 })
      await flushPromises()

      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(false)
      expect(w.find(`[data-testid="${TID.settingsTab('update')}"]`).classes()).toContain(
        'is-active'
      )
    })

    it('falls back to an available tab when the same build reopens on a tab it lacks', async () => {
      const sections = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = sections.filter(
        (section) => (section as { tab?: string }).tab !== 'snapshots'
      )
      try {
        const w = await mountContent({ initialTab: 'snapshots', openEpoch: 1 })
        expect(w.find(`[data-testid="${TID.settingsTab('snapshots')}"]`).exists()).toBe(false)

        await w.setProps({ openEpoch: 2 })
        await flushPromises()

        expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(false)
        expect(w.find(`[data-testid="${TID.settingsTab('update')}"]`).classes()).toContain(
          'is-active'
        )
      } finally {
        useComfyUISettingsState.sections.value = sections
      }
    })
  })

  describe('overlay routing', () => {
    it('leaves the launch arguments page to show an operation that starts while it is open', async () => {
      const w = await mountContent({ initialTab: 'settings' })
      w.findComponent({ name: 'SettingsSectionList' }).vm.$emit('open-args-page')
      await flushPromises()
      expect(w.find('[data-testid="settings-section-list-stub"]').exists()).toBe(false)

      await w.setProps({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 20,
          status: 'Downloading',
          cancellable: true,
          title: ''
        }
      })
      await flushPromises()
      expect(w.find('.op-overlay').exists()).toBe(true)
    })

    it('offers View logs on an operation in flight when the page has logs to show', async () => {
      const w = await mountContent({
        offersOperationLogs: true,
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 40,
          status: 'Cancelling…',
          cancellable: false,
          title: ''
        }
      })
      const viewLogs = w.find('[data-testid="op-view-logs"]')
      expect(viewLogs.exists()).toBe(true)
      await viewLogs.trigger('click')
      expect(w.emitted('op-view-logs')).toHaveLength(1)
    })

    it('does NOT render the overlay for snapshot-restore on the snapshots tab', async () => {
      const w = await mountContent({
        initialTab: 'snapshots',
        activeOperation: {
          actionId: 'snapshot-restore',
          actionData: { file: 'snap-1.json' },
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: 'Loading snapshot…',
          cancellable: true,
          title: ''
        }
      })
      expect(w.find('.op-overlay').exists()).toBe(false)
    })

    it('auto-switches to the snapshots tab when a snapshot-restore op starts on another tab', async () => {
      const w = await mountContent({
        initialTab: 'update',
        activeOperation: {
          actionId: 'snapshot-restore',
          actionData: { file: 'snap-1.json' },
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: 'Loading snapshot…',
          cancellable: true,
          title: ''
        }
      })
      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(true)
      expect(w.find('.op-overlay').exists()).toBe(false)
    })

    it('auto-switches to the Update tab when a non-snapshot op starts on the snapshots tab', async () => {
      const w = await mountContent({
        initialTab: 'snapshots',
        activeOperation: {
          actionId: 'copy',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: '',
          cancellable: true,
          title: ''
        }
      })
      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(false)
      expect(w.find('.op-overlay').exists()).toBe(true)
      expect(w.find('.op-title').text()).toBe('Duplicating…')
    })

    it('switches to the op home tab when selecting an already-operating install', async () => {
      const w = await mountContent({ initialTab: 'snapshots', activeOperation: null })
      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(true)

      await w.setProps({
        installation: { ...SAMPLE_INSTALL, id: 'inst-2' },
        activeOperation: {
          actionId: 'release-update',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: '',
          cancellable: true,
          title: ''
        }
      })
      await flushPromises()
      expect(w.find('[data-testid="snapshots-view-stub"]').exists()).toBe(false)
      expect(w.find('.op-overlay').exists()).toBe(true)
      expect(w.find('.op-title').text()).toBe('Updating…')
    })

    it('renders the overlay on the Update tab when a copy op is in flight', async () => {
      const w = await mountContent({
        initialTab: 'update',
        activeOperation: {
          actionId: 'copy',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: '',
          cancellable: true,
          title: ''
        }
      })
      expect(w.find('.op-overlay').exists()).toBe(true)
      expect(w.find('.op-title').text()).toBe('Duplicating…')
    })
  })

  describe('overlay title — per-action labels', () => {
    it.each([
      ['copy', { actionData: {} }, 'Duplicating…', 'Duplicate complete'],
      ['copy-update', { actionData: {} }, 'Duplicating & updating…', 'Duplicate complete'],
      ['delete', { actionData: {} }, 'Deleting…', 'Deleted'],
      ['release-update', { actionData: {} }, 'Updating…', 'Update complete'],
      ['migrate-to-standalone', { actionData: {} }, 'Migrating…', 'Migration complete']
    ])('actionId=%s → in-flight %s / success %s', async (actionId, extras, inflight, success) => {
      const wIn = await mountContent({
        activeOperation: {
          actionId,
          ...extras,
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: '',
          cancellable: false,
          title: ''
        }
      })
      expect(wIn.find('.op-title').text()).toBe(inflight)

      const wDone = await mountContent({
        activeOperation: {
          actionId,
          ...extras,
          done: true,
          ok: true,
          error: null,
          percent: 100,
          status: 'Complete',
          cancellable: false,
          title: ''
        }
      })
      expect(wDone.find('.op-title').text()).toBe(success)
    })
  })

  describe('More button', () => {
    it('is enabled when no op is in flight', async () => {
      const w = await mountContent()
      const moreBtn = w.find('.settings-v2-more')
      expect(moreBtn.exists()).toBe(true)
      expect(moreBtn.attributes('disabled')).toBeUndefined()
    })

    it('disables when an op is in flight', async () => {
      const w = await mountContent({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 30,
          status: '',
          cancellable: false,
          title: ''
        }
      })
      const moreBtn = w.find('.settings-v2-more')
      expect(moreBtn.attributes('disabled')).toBeDefined()
    })

    it('auto-closes an open menu when an op begins mid-interaction', async () => {
      const w = await mountContent()
      await w.find('.settings-v2-more').trigger('click')
      await nextTick()
      expect(w.find('[data-testid="more-menu"]').exists()).toBe(true)

      await w.setProps({
        activeOperation: {
          actionId: 'update-comfyui',
          actionData: {},
          done: false,
          ok: null,
          error: null,
          percent: 0,
          status: '',
          cancellable: false,
          title: ''
        }
      })
      await flushPromises()
      expect(w.find('[data-testid="more-menu"]').exists()).toBe(false)
    })
  })

  describe('tab tooltips (#702 concept tooltips + #713 — no redundant label echo)', () => {
    type ResizeCb = (entries: ResizeObserverEntry[], obs: ResizeObserver) => void
    interface RoHandle {
      el: Element
      fire(width: number): void
    }
    let roHandles: RoHandle[]
    let originalRo: typeof globalThis.ResizeObserver | undefined

    beforeEach(() => {
      roHandles = []
      class StubRo {
        cb: ResizeCb
        constructor(cb: ResizeCb) {
          this.cb = cb
        }
        observe(el: Element): void {
          roHandles.push({
            el,
            fire: (width: number) => {
              this.cb(
                [{ contentRect: { width, height: 44 } as DOMRectReadOnly } as ResizeObserverEntry],
                this as unknown as ResizeObserver
              )
            }
          })
        }
        disconnect(): void {}
        unobserve(): void {}
      }
      originalRo = (globalThis as { ResizeObserver?: typeof globalThis.ResizeObserver })
        .ResizeObserver
      ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver =
        StubRo as unknown as typeof globalThis.ResizeObserver
    })
    afterEach(() => {
      if (originalRo) {
        ;(globalThis as { ResizeObserver?: typeof globalThis.ResizeObserver }).ResizeObserver =
          originalRo
      } else {
        delete (globalThis as { ResizeObserver?: typeof globalThis.ResizeObserver }).ResizeObserver
      }
    })

    const SNAPSHOTS_TOOLTIP =
      'A saved point-in-time state of a build (versions + custom nodes) you can restore later.'
    const CONSOLE_TOOLTIP =
      "An interactive shell running in this build's folder. Works whether ComfyUI is running or stopped."

    const TAB_LABELS = new Set(['Overview', 'Startup Args', 'Snapshots', 'Folders', 'Terminal'])

    function tabTooltips(w: VueWrapper) {
      return w
        .findAllComponents({ name: 'Tooltip' })
        .filter((tt) => !TAB_LABELS.has(tt.props('text') as string))
    }

    it('wires a concept tooltip on every install-settings tab (no label-echo fallback in use)', async () => {
      const w = await mountContent()
      roHandles.forEach((h) => h.fire(900))
      await nextTick()
      const allTabTooltips = w.findAllComponents({ name: 'Tooltip' })
      const concept = tabTooltips(w)
      expect(concept.length).toBe(allTabTooltips.length)
      expect(concept.length).toBeGreaterThan(0)
      const texts = concept.map((tt) => tt.props('text') as string)
      expect(texts).toContain(SNAPSHOTS_TOOLTIP)
      expect(texts).toContain(CONSOLE_TOOLTIP)
      expect(concept.every((tt) => tt.props('disabled') === false)).toBe(true)
    })

    it('always shows the Snapshots concept tooltip regardless of strip width', async () => {
      const w = await mountContent({ initialTab: 'snapshots' })
      const snapshotTip = () =>
        w
          .findAllComponents({ name: 'Tooltip' })
          .find((tt) => tt.props('text') === SNAPSHOTS_TOOLTIP)
      roHandles.forEach((h) => h.fire(900))
      await nextTick()
      expect(snapshotTip()?.props('disabled')).toBe(false)
      roHandles.forEach((h) => h.fire(300))
      await nextTick()
      expect(snapshotTip()?.props('disabled')).toBe(false)
    })

    it('keeps every tab tooltip live when the strip collapses to icon-only', async () => {
      const w = await mountContent({ initialTab: 'update' })
      roHandles.forEach((h) => h.fire(300))
      await nextTick()
      const tips = tabTooltips(w)
      expect(tips.length).toBeGreaterThan(0)
      expect(tips.every((tt) => tt.props('disabled') === false)).toBe(true)
    })
  })

  describe('footer primary action — running scope (issue #749)', () => {
    function markRunning(installId: string): void {
      const store = useSessionStore()
      store.runningInstances.set(installId, {
        installationId: installId,
        installationName: 'X',
        mode: ''
      })
    }

    function emittedDecision(wrapper: VueWrapper) {
      const calls = wrapper.emitted('primary-action') as unknown[][] | undefined
      return calls?.[0]?.[0] as { verb: string } | undefined
    }

    it('labels "Start" and emits a start decision when not running', async () => {
      const w = await mountContent({
        currentView: 'dashboard',
        currentCategory: null,
        activeInstallationId: null
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Start')
      await w.find('.settings-v2-relaunch').trigger('click')
      expect(emittedDecision(w)).toMatchObject({ verb: 'start' })
    })

    it('labels "Restart" and emits a restart decision when running in THIS window', async () => {
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'instance',
        currentCategory: 'local',
        activeInstallationId: 'inst-1'
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Restart')
      await w.find('.settings-v2-relaunch').trigger('click')
      expect(emittedDecision(w)).toMatchObject({ verb: 'restart' })
    })

    it('labels "Open" and emits a focus decision when running in ANOTHER window', async () => {
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'instance',
        currentCategory: 'local',
        activeInstallationId: 'other'
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Open')
      await w.find('.settings-v2-relaunch').trigger('click')
      expect(emittedDecision(w)).toMatchObject({ verb: 'focus' })
    })

    it('on the build page, offers Restart to apply for a build running in another window, with Open beside it', async () => {
      markRunning('inst-1')
      useComfyUISettingsState.pendingRestartFieldIds.value = new Set(['launchArgs'])
      const target = document.createElement('div')
      target.id = 'restart-page-actions'
      document.body.append(target)
      try {
        const w = await mountContent({
          currentView: 'dashboard',
          currentCategory: null,
          activeInstallationId: null,
          pageActionsTarget: '#restart-page-actions'
        })
        await flushPromises()
        const primary = target.querySelector<HTMLButtonElement>('.settings-v2-relaunch')!
        const open = target.querySelector<HTMLButtonElement>(
          '[data-testid="picker-open-beside-restart"]'
        )!

        expect(primary.textContent?.trim()).toBe('Restart to apply')
        expect(open.textContent?.trim()).toBe('Open')

        primary.click()
        open.click()
        const decisions = (w.emitted('primary-action') as unknown[][]).map((call) => call[0])
        expect(decisions).toEqual([
          expect.objectContaining({ verb: 'restart' }),
          expect.objectContaining({ verb: 'focus' })
        ])
        w.unmount()
      } finally {
        useComfyUISettingsState.pendingRestartFieldIds.value = new Set()
        target.remove()
      }
    })

    it('keeps Restart to apply after switching to another build and back', async () => {
      markRunning('inst-1')
      useComfyUISettingsState.pendingRestartFieldIds.value = new Set(['launchArgs'])
      useComfyUISettingsState.clearPendingRestartStub.mockClear()
      try {
        const w = await mountContent({
          currentView: 'dashboard',
          currentCategory: null,
          activeInstallationId: null
        })
        await w.setProps({ installation: { ...SAMPLE_INSTALL, id: 'stopped-build' } })
        await flushPromises()
        await w.setProps({ installation: SAMPLE_INSTALL })
        await flushPromises()

        expect(useComfyUISettingsState.clearPendingRestartStub).not.toHaveBeenCalled()
      } finally {
        useComfyUISettingsState.pendingRestartFieldIds.value = new Set()
      }
    })

    it('keeps Open on the build page while the build is still starting in another window', async () => {
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'X' })
      useComfyUISettingsState.pendingRestartFieldIds.value = new Set(['launchArgs'])
      const target = document.createElement('div')
      target.id = 'starting-page-actions'
      document.body.append(target)
      try {
        const w = await mountContent({
          currentView: 'dashboard',
          currentCategory: null,
          activeInstallationId: null,
          pageActionsTarget: '#starting-page-actions'
        })
        await flushPromises()

        const primary = target.querySelector<HTMLButtonElement>('.settings-v2-relaunch')!
        expect(primary.textContent?.trim()).toBe('Open')
        expect(target.querySelector('[data-testid="picker-open-beside-restart"]')).toBeNull()
        w.unmount()
      } finally {
        useSessionStore().launchingInstances.delete('inst-1')
        useComfyUISettingsState.pendingRestartFieldIds.value = new Set()
        target.remove()
      }
    })

    it('treats a running install as "Open" on an install-less (dashboard) host', async () => {
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'dashboard',
        currentCategory: null,
        activeInstallationId: null
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Open')
      await w.find('.settings-v2-relaunch').trigger('click')
      expect(emittedDecision(w)).toMatchObject({ verb: 'focus' })
    })

    it('labels "Restart to apply" on the dashboard when a build starting with no window has edited args', async () => {
      useSessionStore().launchingInstances.set('inst-1', { installationName: 'X' })
      useComfyUISettingsState.pendingRestartFieldIds.value = new Set(['launchArgs'])
      try {
        const w = await mountContent({
          currentView: 'dashboard',
          currentCategory: null,
          activeInstallationId: null,
          startingWithoutWindow: true
        })
        expect(w.find('.settings-v2-relaunch').text()).toBe('Restart to apply')
        await w.find('.settings-v2-relaunch').trigger('click')
        expect(emittedDecision(w)).toMatchObject({ verb: 'restart' })
      } finally {
        useComfyUISettingsState.pendingRestartFieldIds.value = new Set()
      }
    })
  })

  describe('Stop for a running target', () => {
    function markRunning(installId: string): void {
      useSessionStore().runningInstances.set(installId, {
        installationId: installId,
        installationName: 'X',
        mode: ''
      })
    }
    function menusOfferingStop(wrapper: VueWrapper): number {
      return wrapper
        .findAllComponents({ name: 'MoreMenu' })
        .map((m) => m.props('actions') as { id: string }[] | undefined)
        .filter((acts) => acts?.some((a) => a.id === 'stop')).length
    }
    function stopRows(wrapper: VueWrapper): number {
      return wrapper
        .findAllComponents({ name: 'MoreMenu' })
        .flatMap((m) => (m.props('actions') as { id: string }[] | undefined) ?? [])
        .filter((a) => a.id === 'stop').length
    }
    function moreMenuActions(wrapper: VueWrapper): { id: string }[] {
      return (
        (wrapper.findComponent({ name: 'MoreMenu' }).props('actions') as
          { id: string }[] | undefined) ?? []
      )
    }

    it('running elsewhere → Open with no caret, and Stop only in the more menu', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'stop', label: 'Stop' }]
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'instance',
        currentCategory: 'local',
        activeInstallationId: 'other',
        installation: { ...SAMPLE_INSTALL, sourceCategory: 'remote' }
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Open')
      expect(w.find('.settings-v2-cta-caret').exists()).toBe(false)
      expect(menusOfferingStop(w)).toBe(1)
      expect(stopRows(w)).toBe(1)
    })

    it('running in this window → Restart with no caret, and Stop only in the more menu', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'stop', label: 'Stop' }]
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'instance',
        currentCategory: 'local',
        activeInstallationId: 'inst-1',
        installation: SAMPLE_INSTALL
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Restart')
      expect(w.find('.settings-v2-cta-caret').exists()).toBe(false)
      expect(menusOfferingStop(w)).toBe(1)
      expect(stopRows(w)).toBe(1)
    })

    it('orders the more menu like Home: Stop first in neutral, Uninstall last and the only red row', async () => {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'delete', label: 'Uninstall', style: 'danger' },
        { id: 'rename', label: 'Rename' },
        { id: 'stop', label: 'Stop' },
        { id: 'share', label: 'Export snapshot' },
        { id: 'remove', label: 'Forget', style: 'danger' }
      ] as never
      markRunning('inst-1')
      const w = await mountContent({
        currentView: 'instance',
        currentCategory: 'local',
        activeInstallationId: 'inst-1',
        installation: SAMPLE_INSTALL
      })
      const actions = w
        .findAllComponents({ name: 'MoreMenu' })
        .map((m) => m.props('actions') as { id: string; style?: string; separator?: boolean }[])
        .find((acts) => acts.some((a) => a.id === 'stop'))!
      expect(actions.map((a) => a.id)).toEqual(['stop', 'rename', 'share', 'remove', 'delete'])
      expect(actions.filter((a) => a.style === 'danger').map((a) => a.id)).toEqual(['delete'])
      expect(actions.filter((a) => a.separator).map((a) => a.id)).toEqual(['rename', 'delete'])
    })

    it('keeps Stop in the more menu when the build details fail to load, and hides stale actions', async () => {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'rename', label: 'Rename' },
        { id: 'stop', label: 'Stop' },
        { id: 'delete', label: 'Uninstall', style: 'danger' }
      ] as never
      useComfyUISettingsState.sectionsFresh.value = false
      markRunning('inst-1')
      try {
        const w = await mountContent({
          currentView: 'instance',
          currentCategory: 'local',
          activeInstallationId: 'inst-1',
          installation: SAMPLE_INSTALL
        })
        const trigger = w.find('[data-testid="picker-more-trigger"]')
        expect(trigger.attributes('disabled')).toBeUndefined()
        expect(moreMenuActions(w).map((a) => a.id)).toEqual(['stop'])
      } finally {
        useComfyUISettingsState.sectionsFresh.value = true
      }
    })

    it('closes the more menu when its last action goes away', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'stop', label: 'Stop' }] as never
      useComfyUISettingsState.sectionsFresh.value = false
      markRunning('inst-1')
      try {
        const w = await mountContent({
          currentView: 'instance',
          currentCategory: 'local',
          activeInstallationId: 'inst-1',
          installation: SAMPLE_INSTALL
        })
        const trigger = w.find('[data-testid="picker-more-trigger"]')
        await trigger.trigger('click')
        expect(trigger.attributes('aria-expanded')).toBe('true')

        useComfyUISettingsState.pinBottomActions.value = []
        await nextTick()
        expect(trigger.attributes('aria-expanded')).toBe('false')
        expect(w.findComponent({ name: 'MoreMenu' }).props('open')).toBe(false)

        useComfyUISettingsState.pinBottomActions.value = [{ id: 'stop', label: 'Stop' }] as never
        await nextTick()
        expect(w.findComponent({ name: 'MoreMenu' }).props('open')).toBe(false)
      } finally {
        useComfyUISettingsState.sectionsFresh.value = true
      }
    })

    it('moves focus to the main button when the last more menu action goes away', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'stop', label: 'Stop' }] as never
      useComfyUISettingsState.sectionsFresh.value = false
      markRunning('inst-1')
      try {
        const w = await mountContent({
          currentView: 'instance',
          currentCategory: 'local',
          activeInstallationId: 'inst-1',
          installation: SAMPLE_INSTALL
        })
        document.body.appendChild(w.element)
        await w.find('[data-testid="picker-more-trigger"]').trigger('click')
        await flushPromises()
        const stopRow = [...document.querySelectorAll<HTMLElement>('.more-menu button')].find(
          (row) => row.textContent?.trim() === 'Stop'
        )
        expect(stopRow, 'the open more menu shows a Stop row').toBeDefined()
        stopRow!.focus()
        expect(document.activeElement).toBe(stopRow)

        useComfyUISettingsState.pinBottomActions.value = []
        await flushPromises()

        expect(document.activeElement).toBe(w.find('.settings-v2-relaunch').element)
        w.unmount()
      } finally {
        useComfyUISettingsState.sectionsFresh.value = true
      }
    })

    it('disables the more menu while details are stale and the build is not running', async () => {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'rename', label: 'Rename' },
        { id: 'delete', label: 'Uninstall', style: 'danger' }
      ] as never
      useComfyUISettingsState.sectionsFresh.value = false
      try {
        const w = await mountContent({
          currentView: 'instance',
          currentCategory: 'local',
          activeInstallationId: null,
          installation: SAMPLE_INSTALL
        })
        const trigger = w.find('[data-testid="picker-more-trigger"]')
        expect(trigger.attributes('disabled')).toBeDefined()
      } finally {
        useComfyUISettingsState.sectionsFresh.value = true
      }
    })

    it('stopped cloud target (dashboard host) → Open Cloud with no caret', async () => {
      useComfyUISettingsState.pinBottomActions.value = []
      const w = await mountContent({
        currentView: 'dashboard',
        currentCategory: null,
        activeInstallationId: null,
        installation: { ...SAMPLE_INSTALL, sourceCategory: 'cloud' }
      })
      expect(w.find('.settings-v2-relaunch').text()).toBe('Open Cloud')
      expect(w.find('.settings-v2-cta-caret').exists()).toBe(false)
    })
  })

  describe('switch staleness (#782)', () => {
    function setStale(value: boolean): void {
      useComfyUISettingsState.sectionsFresh.value = !value
    }

    it('does NOT show the "Loading…" placeholder when sections are still painted (fresh OR stale)', async () => {
      setStale(true)
      useComfyUISettingsState.loading.value = true
      const w = await mountContent()
      expect(w.find('[data-testid="picker-settings-loading"]').exists()).toBe(false)
      expect(w.find('[data-testid="picker-settings-sections"]').exists()).toBe(true)
      useComfyUISettingsState.loading.value = false
    })

    it('still shows the "Loading…" placeholder on a true first load (no prior sections)', async () => {
      const priorSections = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = []
      useComfyUISettingsState.loading.value = true
      const w = await mountContent()
      expect(w.find('[data-testid="picker-settings-loading"]').exists()).toBe(true)
      useComfyUISettingsState.sections.value = priorSections
      useComfyUISettingsState.loading.value = false
    })

    it("marks the body root .is-stale while the new install's sections are still in flight", async () => {
      setStale(true)
      const w = await mountContent()
      const root = w.find('[data-testid="picker-settings-sections"]')
      expect(root.classes()).toContain('is-stale')
      setStale(false)
      await nextTick()
      expect(root.classes()).not.toContain('is-stale')
    })

    it('disables the footer More menu while sections are stale, re-enables when fresh', async () => {
      setStale(true)
      const w = await mountContent()
      const more = w.find('.settings-v2-more')
      expect((more.element as HTMLButtonElement).disabled).toBe(true)
      setStale(false)
      await nextTick()
      expect((more.element as HTMLButtonElement).disabled).toBe(false)
    })

    it('does NOT auto-fire `check-update` against the new install while sections are still stale', async () => {
      const priorSections = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        {
          tab: 'update',
          fields: [{ id: 'channel', editType: 'channel-cards', value: 'stable' }],
          actions: [{ id: 'check-update', label: 'Check for update', data: {} }]
        }
      ]
      setStale(true)
      useComfyUISettingsState.runActionStub.mockClear()

      await mountContent({ initialTab: 'update' })

      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()

      useComfyUISettingsState.sections.value = priorSections
    })

    it('does NOT latch onto the Console tab when a local install retargets through stale/empty sections', async () => {
      const priorSections = useComfyUISettingsState.sections.value
      const fullSections = [
        { tab: 'update', fields: [] },
        { tab: 'settings', fields: [] },
        { tab: 'storage', fields: [] },
        { tab: 'status', fields: [] }
      ]
      useComfyUISettingsState.sectionsFresh.value = true
      useComfyUISettingsState.sections.value = fullSections
      const w = await mountContent({ initialTab: 'update' })
      expect(w.find('[data-testid="console-terminal-pane-stub"]').exists()).toBe(false)

      useComfyUISettingsState.sections.value = []
      useComfyUISettingsState.sectionsFresh.value = false
      await nextTick()
      expect(w.find('[data-testid="console-terminal-pane-stub"]').exists()).toBe(false)

      useComfyUISettingsState.sections.value = fullSections
      useComfyUISettingsState.sectionsFresh.value = true
      await nextTick()
      expect(w.find('[data-testid="console-terminal-pane-stub"]').exists()).toBe(false)

      useComfyUISettingsState.sections.value = priorSections
      useComfyUISettingsState.sectionsFresh.value = true
    })
  })

  describe('tab strip in a narrow pane', () => {
    let priorSections: unknown[]
    let priorFresh: boolean
    let pane: HTMLElement
    let w: VueWrapper | undefined

    beforeEach(() => {
      priorSections = useComfyUISettingsState.sections.value
      priorFresh = useComfyUISettingsState.sectionsFresh.value
      useComfyUISettingsState.sectionsFresh.value = true
      useComfyUISettingsState.sections.value = [
        { tab: 'update', fields: [] },
        { tab: 'storage', fields: [] },
        { tab: 'settings', fields: [] },
        { tab: 'snapshots', fields: [] }
      ]
      pane = document.createElement('div')
      pane.style.width = '260px'
      document.body.append(pane)
    })

    afterEach(() => {
      w?.unmount()
      w = undefined
      pane.remove()
      useComfyUISettingsState.sections.value = priorSections
      useComfyUISettingsState.sectionsFresh.value = priorFresh
    })

    async function mountNarrow(initialTab: string): Promise<VueWrapper> {
      w = mount(ComfyUISettingsContent, {
        props: { installation: SAMPLE_INSTALL, initialTab, activeOperation: null },
        global: { plugins: [getActivePinia() ?? createPinia()] },
        attachTo: pane
      }) as VueWrapper
      await flushPromises()
      return w
    }

    function tabTrigger(wrapper: VueWrapper, key: string): HTMLElement {
      return wrapper.get<HTMLElement>(`[data-testid="${TID.settingsTab(key)}"]`).element
    }

    function isInsideStrip(strip: HTMLElement, tab: HTMLElement): boolean {
      return tab.getBoundingClientRect().right <= strip.getBoundingClientRect().right + 1
    }

    it('scrolls instead of clipping, fades the hidden edge, and brings the chosen tab into view', async () => {
      const wrapper = await mountNarrow('update')
      const strip = wrapper.get<HTMLElement>('.settings-v2-tabs').element
      expect(getComputedStyle(strip).overflowX).toBe('auto')
      expect(strip.scrollWidth).toBeGreaterThan(strip.clientWidth)
      await expect.poll(() => getComputedStyle(strip).maskImage).not.toBe('none')

      await wrapper.get(`[data-testid="${TID.settingsTab('snapshots')}"]`).trigger('click')
      await flushPromises()
      await expect.poll(() => isInsideStrip(strip, tabTrigger(wrapper, 'snapshots'))).toBe(true)
    })

    it('fades the edge once a wider tab label pushes the last tab out of view', async () => {
      pane.style.width = '1200px'
      const wrapper = await mountNarrow('update')
      const strip = wrapper.get<HTMLElement>('.settings-v2-tabs').element
      await expect.poll(() => getComputedStyle(strip).maskImage).toBe('none')

      strip.style.width = `${strip.getBoundingClientRect().width}px`
      await expect.poll(() => getComputedStyle(strip).maskImage).toBe('none')
      tabTrigger(wrapper, 'storage').style.paddingInline = '80px'
      await expect.poll(() => getComputedStyle(strip).maskImage).not.toBe('none')
    })

    it('shows the chosen tab when the pane opens straight onto a later tab', async () => {
      const wrapper = await mountNarrow('snapshots')
      const strip = wrapper.get<HTMLElement>('.settings-v2-tabs').element
      await expect.poll(() => isInsideStrip(strip, tabTrigger(wrapper, 'snapshots'))).toBe(true)
    })
  })

  describe('Overview tab when an update is available', () => {
    const UPDATE_INSTALL = {
      ...SAMPLE_INSTALL,
      status: 'update-available',
      statusTag: { style: 'update', label: 'Update' }
    } as unknown as Installation
    let host: HTMLElement
    const mounted: VueWrapper[] = []

    beforeEach(() => {
      host = document.createElement('div')
      host.style.width = '1200px'
      document.body.append(host)
    })

    afterEach(() => {
      mounted.splice(0).forEach((wrapper) => wrapper.unmount())
      host.remove()
    })

    async function mountOn(installation: Installation): Promise<VueWrapper> {
      const wrapper = mount(ComfyUISettingsContent, {
        props: { installation, initialTab: 'update', activeOperation: null },
        global: { plugins: [getActivePinia() ?? createPinia()] },
        attachTo: host
      }) as VueWrapper
      mounted.push(wrapper)
      await flushPromises()
      return wrapper
    }

    function tabEdges(wrapper: VueWrapper): string[] {
      return wrapper.findAll<HTMLElement>('.settings-v2-tab').map(({ element }) => {
        const rect = element.getBoundingClientRect()
        return `${element.dataset.testid}:${rect.left}-${rect.right}`
      })
    }

    it('shows only the label on the Overview tab, with no update dot', async () => {
      const wrapper = await mountOn(UPDATE_INSTALL)
      const overview = wrapper.get(`[data-testid="${TID.settingsTab('update')}"]`)
      expect(overview.findAll('[aria-hidden="true"]')).toHaveLength(0)
      expect(overview.element.children).toHaveLength(1)
      expect(overview.text()).toBe('Overview')
    })

    it('keeps every tab in the same place whether or not an update is available', async () => {
      const without = tabEdges(await mountOn(SAMPLE_INSTALL))
      mounted.splice(0).forEach((wrapper) => wrapper.unmount())
      const withUpdate = tabEdges(await mountOn(UPDATE_INSTALL))
      expect(withUpdate.length).toBeGreaterThan(1)
      expect(withUpdate).toEqual(without)
    })
  })

  describe('Startup Args stacked layout', () => {
    let priorSections: unknown[]
    let target: HTMLElement

    beforeEach(() => {
      priorSections = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        { tab: 'update', fields: [] },
        { tab: 'settings', fields: [] },
        { tab: 'status', fields: [] }
      ]
      target = document.createElement('div')
      target.id = 'page-actions'
      document.body.append(target)
    })

    afterEach(() => {
      useComfyUISettingsState.sections.value = priorSections
      target.remove()
    })

    async function stackedFor(props: Record<string, unknown>): Promise<unknown> {
      const w = await mountContent({ initialTab: 'config', ...props })
      const stacked = w.findComponent({ name: 'SettingsSectionList' }).props('stacked')
      w.unmount()
      return stacked
    }

    it('stacks the Startup Args settings under their section title on the build page', async () => {
      expect(await stackedFor({ pageActionsTarget: '#page-actions' })).toBe(true)
    })

    it('keeps the settings modal in its own compact layout', async () => {
      expect(await stackedFor({})).toBe(false)
    })

    it('gives a cloud build a Folders tab in the Folders layout instead of the settings list', async () => {
      const w = await mountContent({
        initialTab: 'config',
        pageActionsTarget: '#page-actions',
        installation: { ...SAMPLE_INSTALL, sourceCategory: 'cloud' }
      })
      expect(w.get(`[data-testid="${TID.settingsTab('config')}"]`).text()).toBe('Folders')
      const pane = w.findComponent({ name: 'CloudStoragePane' })
      expect(pane.exists()).toBe(true)
      expect(pane.props('sections')).toEqual([{ tab: 'settings', fields: [] }])
      expect(w.findComponent({ name: 'SettingsSectionList' }).exists()).toBe(false)
      w.unmount()
    })

    it('gives a remote build the same Folders tab and layout as a cloud build', async () => {
      const w = await mountContent({
        initialTab: 'config',
        pageActionsTarget: '#page-actions',
        installation: { ...SAMPLE_INSTALL, sourceCategory: 'remote' }
      })
      expect(w.get(`[data-testid="${TID.settingsTab('config')}"]`).text()).toBe('Folders')
      expect(w.findComponent({ name: 'CloudStoragePane' }).exists()).toBe(true)
      expect(w.findComponent({ name: 'SettingsSectionList' }).exists()).toBe(false)
      w.unmount()
    })

    it('keeps the Update tab out of the stacked layout on the build page', async () => {
      expect(await stackedFor({ pageActionsTarget: '#page-actions', initialTab: 'update' })).toBe(
        false
      )
    })
  })

  describe('Update-tab auto-refresh staleness gate', () => {
    async function checkUpdateFireCount(lastCheckedAt?: number): Promise<number> {
      const priorSections = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        {
          tab: 'update',
          fields: [
            {
              id: 'channel',
              editType: 'channel-cards',
              value: 'stable',
              options: [{ value: 'stable', label: 'Stable', data: { lastCheckedAt } }]
            }
          ],
          actions: [{ id: 'check-update', label: 'Check for update', data: {} }]
        }
      ]
      useComfyUISettingsState.sectionsFresh.value = true
      useComfyUISettingsState.runActionStub.mockClear()

      await mountContent({ initialTab: 'update' })

      const count = useComfyUISettingsState.runActionStub.mock.calls.filter(
        (c) => (c[0] as { id?: string } | undefined)?.id === 'check-update'
      ).length
      useComfyUISettingsState.sections.value = priorSections
      return count
    }

    it('does NOT fire check-update when the selected card is fresh', async () => {
      expect(await checkUpdateFireCount(Date.now())).toBe(0)
    })

    it('fires check-update when the selected card is older than the staleness window', async () => {
      expect(await checkUpdateFireCount(Date.now() - 16 * 60 * 1000)).toBeGreaterThanOrEqual(1)
    })

    it('fires check-update when the selected card has never been checked', async () => {
      expect(await checkUpdateFireCount(undefined)).toBeGreaterThanOrEqual(1)
    })
  })

  describe('Overview cards', () => {
    let priorSections: unknown[] = []
    beforeEach(() => {
      priorSections = useComfyUISettingsState.sections.value
    })
    afterEach(() => {
      useComfyUISettingsState.sections.value = priorSections
    })

    async function mountWithChannelCards(installation: Installation): Promise<VueWrapper> {
      useComfyUISettingsState.sections.value = [
        {
          tab: 'update',
          fields: [
            {
              id: 'updateChannel',
              label: 'Update channel',
              editType: 'channel-cards',
              value: 'stable',
              options: [{ value: 'stable', label: 'Stable', data: { lastCheckedAt: Date.now() } }]
            }
          ]
        },
        { tab: 'status', fields: [{ label: 'Install method', value: 'Portable' }] }
      ]
      useComfyUISettingsState.sectionsFresh.value = true
      return mountContent({ installation, initialTab: 'update' })
    }

    it('shows the cards for a Standalone build', async () => {
      const wrapper = await mountWithChannelCards(SAMPLE_INSTALL)
      expect(wrapper.find('[data-testid="build-overview"]').exists()).toBe(true)
    })

    it('keeps the Update sections for a Portable build', async () => {
      const wrapper = await mountWithChannelCards({
        ...SAMPLE_INSTALL,
        sourceId: 'portable',
        sourceLabel: 'Portable'
      } as Installation)
      expect(wrapper.find('[data-testid="build-overview"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="settings-section-list-stub"]').exists()).toBe(true)
      expect(wrapper.findComponent({ name: 'StatusFactPanel' }).exists()).toBe(true)
    })
  })

  describe('tab language', () => {
    afterEach(resetAppLocale)

    it('renames the tabs when the app language changes while the page is open', async () => {
      const w = await mountContent()
      const overviewTab = () => w.get(`[data-testid="${TID.settingsTab('update')}"]`)
      expect(overviewTab().text()).toBe('Overview')

      switchAppLocaleToChinese()
      await nextTick()

      expect(overviewTab().text()).toBe(zh.comfyUISettings.tabOverview)
      expect(w.get(`[data-testid="${TID.settingsTab('snapshots')}"]`).text()).toBe(
        zh.comfyUISettings.tabSnapshots
      )
    })
  })

  describe('install-switch transition cue', () => {
    it('remounts the inner tab pane when the installation changes (same tab)', async () => {
      const w = await mountContent({ initialTab: 'status' })
      const paneBefore = w.find('.settings-v2-tab-pane').element
      expect(paneBefore).toBeTruthy()

      const other = {
        ...SAMPLE_INSTALL,
        id: 'inst-2',
        name: 'Other Install'
      } as unknown as Installation
      await w.setProps({ installation: other })
      await flushPromises()

      const paneAfter = w.find('.settings-v2-tab-pane').element
      expect(paneAfter).toBeTruthy()
      expect(paneAfter).not.toBe(paneBefore)
    })
  })

  describe('op-event relay from SnapshotsView', () => {
    it('forwards op-cancel / op-retry / op-dismiss up to the host', async () => {
      const w = await mountContent({ initialTab: 'snapshots' })
      const snapshotsStub = w.findComponent({ name: 'SnapshotsView' })
      expect(snapshotsStub.exists()).toBe(true)

      snapshotsStub.vm.$emit('op-cancel')
      snapshotsStub.vm.$emit('op-retry')
      snapshotsStub.vm.$emit('op-dismiss')
      await flushPromises()

      expect(w.emitted('op-cancel')).toHaveLength(1)
      expect(w.emitted('op-retry')).toHaveLength(1)
      expect(w.emitted('op-dismiss')).toHaveLength(1)
    })
  })

  describe('rename from the page title', () => {
    let titleTarget: HTMLElement | null = null

    function mountTitleTarget(): HTMLElement {
      titleTarget = document.createElement('div')
      titleTarget.innerHTML = '<h1 id="page-title"></h1><div id="page-actions-slot"></div>'
      document.body.append(titleTarget)
      return titleTarget
    }

    afterEach(() => {
      titleTarget?.remove()
      titleTarget = null
    })

    function moreMenu(w: VueWrapper) {
      return w
        .findAllComponents({ name: 'MoreMenu' })
        .find((m) => (m.props('actions') as { id: string }[]).some((a) => a.id === 'rename'))!
    }

    function mountOnPage() {
      return mountContent({
        pageActionsTarget: '#page-actions-slot',
        pageTitleTarget: '#page-title',
        initialTab: 'status'
      })
    }

    it('edits the name in the page title and points the Rename item at it', async () => {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'rename', label: 'Rename' },
        { id: 'remove', label: 'Forget' }
      ]
      useComfyUISettingsState.runActionStub.mockClear()
      const target = mountTitleTarget()
      const w = await mountOnPage()
      await flushPromises()

      const name = target.querySelector<HTMLElement>('.build-details-title-name')!
      expect(name.textContent).toBe('My Install')
      expect(name.getAttribute('contenteditable')).toBe('plaintext-only')
      expect(w.findComponent({ name: 'StatusFactPanel' }).props('hideHero')).toBe(true)

      moreMenu(w).vm.$emit('pick', { id: 'rename', label: 'Rename' })
      await flushPromises()
      expect(document.activeElement).toBe(name)
      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()

      moreMenu(w).vm.$emit('pick', { id: 'remove', label: 'Forget' })
      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith({
        id: 'remove',
        label: 'Forget'
      })
    })

    it('drops a rename draft when the selected build changes under it', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'rename', label: 'Rename' }]
      useComfyUISettingsState.renameStub.mockClear()
      const target = mountTitleTarget()
      const w = await mountOnPage()
      await flushPromises()

      const draftName = target.querySelector<HTMLElement>('.build-details-title-name')!
      draftName.focus()
      draftName.textContent = 'Draft for My Install'
      const renameForFirstBuild = w.findComponent({ name: 'InlineNameEdit' }).props('onRename') as (
        next: string
      ) => Promise<boolean>

      await w.setProps({ installation: { ...SAMPLE_INSTALL, id: 'inst-2', name: 'Other Build' } })
      await flushPromises()

      expect(target.querySelector('.build-details-title-name')!.textContent).toBe('Other Build')
      expect(await renameForFirstBuild('Draft for My Install')).toBe(false)
      expect(useComfyUISettingsState.renameStub).not.toHaveBeenCalled()
    })

    it('offers no rename until the settings of the selected build have loaded', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'rename', label: 'Rename' }]
      useComfyUISettingsState.sectionsFresh.value = false
      try {
        mountTitleTarget()
        const w = await mountOnPage()
        await flushPromises()
        expect(w.findComponent({ name: 'InlineNameEdit' }).props('onRename')).toBeUndefined()
      } finally {
        useComfyUISettingsState.sectionsFresh.value = true
      }
    })

    it('shows a read-only title when the build offers no Rename action', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'untrack', label: 'Forget' }]
      const target = mountTitleTarget()
      const w = await mountOnPage()
      await flushPromises()

      const name = target.querySelector<HTMLElement>('.build-details-title-name')!
      expect(name.textContent).toBe('My Install')
      expect(name.getAttribute('contenteditable')).toBeNull()
      expect(target.querySelector('.build-details-title-edit-btn')).toBeNull()
      expect(w.findComponent({ name: 'StatusFactPanel' }).props('onRename')).toBeUndefined()
    })

    it('keeps the About name and the Rename prompt outside the page', async () => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'rename', label: 'Rename' }]
      useComfyUISettingsState.runActionStub.mockClear()
      const w = await mountContent({ initialTab: 'status' })

      const panel = w.findComponent({ name: 'StatusFactPanel' })
      expect(panel.props('hideHero')).toBe(false)
      expect(panel.props('onRename')).toBeTypeOf('function')
      expect(document.querySelector('.build-details-title-name')).toBeNull()

      moreMenu(w).vm.$emit('pick', { id: 'rename', label: 'Rename' })
      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith({
        id: 'rename',
        label: 'Rename'
      })
    })
  })
  describe('one build menu on the build page', () => {
    const RUNNING_INSTALL = {
      ...SAMPLE_INSTALL,
      installPath: '/builds/my-install'
    } as unknown as Installation

    function pageMenu(w: VueWrapper) {
      return w.findAllComponents({ name: 'MoreMenu' })[0]!
    }

    async function mountRunningPage(props: Record<string, unknown> = {}) {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'rename', label: 'Rename' },
        { id: 'copy', label: 'Duplicate' },
        { id: 'open-folder', label: 'Show in folder' },
        { id: 'share', label: 'Export snapshot' },
        { id: 'git-pull', label: 'Pull latest' },
        { id: 'remove', label: 'Forget' },
        { id: 'delete', label: 'Uninstall' }
      ]
      useSessionStore().runningInstances.set(RUNNING_INSTALL.id, {
        installationId: RUNNING_INSTALL.id,
        installationName: RUNNING_INSTALL.name,
        mode: 'window'
      } as never)
      const target = document.createElement('div')
      target.innerHTML = '<h1 id="page-title"></h1><div id="page-actions-slot"></div>'
      document.body.append(target)
      const w = await mountContent({
        installation: RUNNING_INSTALL,
        pageActionsTarget: '#page-actions-slot',
        pageTitleTarget: '#page-title',
        initialTab: 'status',
        ...props
      })
      await flushPromises()
      return { w, target }
    }

    it('lists the same actions in the same order as the sidebar, without Manage and Launch', async () => {
      const { w, target } = await mountRunningPage()
      const actions = pageMenu(w).props('actions') as {
        id: string
        separator?: boolean
        enabled?: boolean
      }[]

      expect(actions.map(({ id, separator }) => (separator ? `| ${id}` : id))).toEqual([
        'view-logs',
        'restart',
        'stop',
        '| auto-start',
        '| rename',
        'copy-install',
        'reveal-in-folder',
        'git-pull',
        '| share',
        'restore-snapshot',
        '| remove',
        'delete'
      ])
      const off = actions.filter((action) => action.enabled === false).map(({ id }) => id)
      expect(off, 'Duplicate, Restore snapshot and Uninstall stop the build first').toEqual([])

      w.unmount()
      target.remove()
    })

    it('runs the build page action behind a shared item', async () => {
      const { w, target } = await mountRunningPage()
      useComfyUISettingsState.runActionStub.mockClear()

      pageMenu(w).vm.$emit('pick', { id: 'reveal-in-folder', label: 'Show in Explorer' })

      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith({
        id: 'open-folder',
        label: 'Show in folder'
      })

      w.unmount()
      target.remove()
    })

    it('puts the name in edit mode when Rename was picked from the sidebar', async () => {
      const { w, target } = await mountRunningPage({ autoAction: 'rename', autoActionNonce: 1 })
      await flushPromises()

      expect(document.activeElement).toBe(target.querySelector('.build-details-title-name'))
      expect(w.emitted('auto-action-started')).toEqual([[RUNNING_INSTALL.id, 1]])

      w.unmount()
      target.remove()
    })
    it('keeps the source Uninstall for a build whose install failed', async () => {
      useComfyUISettingsState.pinBottomActions.value = [
        { id: 'remove', label: 'Forget' },
        { id: 'delete', label: 'Uninstall' }
      ]
      const target = document.createElement('div')
      target.innerHTML = '<h1 id="page-title"></h1><div id="page-actions-slot"></div>'
      document.body.append(target)
      const w = await mountContent({
        installation: { ...SAMPLE_INSTALL, status: 'failed', installPath: '/builds/failed' },
        pageActionsTarget: '#page-actions-slot',
        pageTitleTarget: '#page-title',
        initialTab: 'status'
      })
      await flushPromises()

      const actions = pageMenu(w).props('actions') as { id: string; style?: string }[]
      expect(actions.at(-1)).toMatchObject({ id: 'delete', style: 'danger' })

      w.unmount()
      target.remove()
    })

    it('forgets a build when Forget was picked from the sidebar', async () => {
      useComfyUISettingsState.runActionStub.mockClear()
      const sectionsBefore = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        ...sectionsBefore,
        { pinBottom: true, actions: [{ id: 'remove', label: 'Forget' }] }
      ]
      onTestFinished(() => {
        useComfyUISettingsState.sections.value = sectionsBefore
      })
      const { w, target } = await mountRunningPage({ autoAction: 'remove', autoActionNonce: 1 })
      await flushPromises()

      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'remove' })
      )
      expect(w.emitted('auto-action-started')).toEqual([[RUNNING_INSTALL.id, 1]])

      w.unmount()
      target.remove()
    })

    it('does not forget a build from the sidebar while an operation runs on it', async () => {
      useComfyUISettingsState.runActionStub.mockClear()
      const sectionsBefore = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        ...sectionsBefore,
        { pinBottom: true, actions: [{ id: 'remove', label: 'Forget' }] }
      ]
      onTestFinished(() => {
        useComfyUISettingsState.sections.value = sectionsBefore
      })
      const { w, target } = await mountRunningPage({
        autoAction: 'remove',
        autoActionNonce: 1,
        activeOperation: {
          percent: 10,
          status: 'Updating',
          done: false,
          ok: null,
          error: null,
          cancellable: true,
          title: 'Updating',
          actionId: 'update-comfyui'
        }
      })
      await flushPromises()

      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()
      expect(
        w.emitted('auto-action-started'),
        'Forget waits for the operation, so the request stays pending'
      ).toBeUndefined()

      w.unmount()
      target.remove()
    })

    it('does not forget a build from the sidebar while the host reports an update on it', async () => {
      useComfyUISettingsState.runActionStub.mockClear()
      const sectionsBefore = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        ...sectionsBefore,
        { pinBottom: true, actions: [{ id: 'remove', label: 'Forget' }] }
      ]
      onTestFinished(() => {
        useComfyUISettingsState.sections.value = sectionsBefore
      })
      useSessionStore().operationInstances.set(RUNNING_INSTALL.id, { actionId: 'update-comfyui' })
      const { w, target } = await mountRunningPage({ autoAction: 'remove', autoActionNonce: 1 })
      await flushPromises()

      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()
      expect(w.emitted('auto-action-started')).toBeUndefined()

      w.unmount()
      target.remove()
    })

    it('forgets a build once the host update that held a sidebar Forget ends', async () => {
      useComfyUISettingsState.runActionStub.mockClear()
      const sectionsBefore = useComfyUISettingsState.sections.value
      useComfyUISettingsState.sections.value = [
        ...sectionsBefore,
        { pinBottom: true, actions: [{ id: 'remove', label: 'Forget' }] }
      ]
      onTestFinished(() => {
        useComfyUISettingsState.sections.value = sectionsBefore
      })
      const sessionStore = useSessionStore()
      sessionStore.operationInstances.set(RUNNING_INSTALL.id, { actionId: 'update-comfyui' })
      const { w, target } = await mountRunningPage({ autoAction: 'remove', autoActionNonce: 1 })
      await flushPromises()
      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()

      sessionStore.operationInstances.delete(RUNNING_INSTALL.id)
      await flushPromises()
      sessionStore.operationInstances.set(RUNNING_INSTALL.id, { actionId: 'check-update' })
      await flushPromises()
      sessionStore.operationInstances.delete(RUNNING_INSTALL.id)
      await flushPromises()

      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledTimes(1)
      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'remove' })
      )
      expect(w.emitted('auto-action-started')).toEqual([[RUNNING_INSTALL.id, 1]])

      w.unmount()
      target.remove()
    })

    it('turns Forget off in the page menu while the host updates the build', async () => {
      const sessionStore = useSessionStore()
      sessionStore.operationInstances.set(RUNNING_INSTALL.id, { actionId: 'update-comfyui' })
      const { w, target } = await mountRunningPage()
      useComfyUISettingsState.runActionStub.mockClear()

      const actions = pageMenu(w).props('actions') as { id: string; enabled?: boolean }[]
      expect(actions.find((action) => action.id === 'remove')?.enabled).toBe(false)

      pageMenu(w).vm.$emit('pick', { id: 'remove', label: 'Forget' })
      await flushPromises()
      expect(useComfyUISettingsState.runActionStub).not.toHaveBeenCalled()

      sessionStore.operationInstances.set(RUNNING_INSTALL.id, { actionId: 'check-update' })
      await flushPromises()
      const whileChecking = pageMenu(w).props('actions') as { id: string; enabled?: boolean }[]
      expect(whileChecking.find((action) => action.id === 'remove')?.enabled).not.toBe(false)

      pageMenu(w).vm.$emit('pick', { id: 'remove', label: 'Forget' })
      await flushPromises()
      expect(useComfyUISettingsState.runActionStub).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'remove' })
      )

      w.unmount()
      target.remove()
    })
  })

  describe('Deploy to Cloud on the build page', () => {
    const LOCAL_BUILD = {
      ...SAMPLE_INSTALL,
      installPath: '/builds/my-install'
    } as unknown as Installation

    beforeEach(() => {
      useComfyUISettingsState.pinBottomActions.value = [{ id: 'remove', label: 'Forget' }]
    })

    afterEach(() => {
      closeDeployToCloud()
    })

    async function mountPage(signedInToWorkspace: boolean) {
      if (signedInToWorkspace) {
        const status = { signedIn: true, workspaceId: 'ws-1' }
        const api = (window as unknown as { api: { comfybuilder: Record<string, unknown> } }).api
        api.comfybuilder.getAuthStatus = vi.fn().mockResolvedValue(status)
        useAuthStore().status = status
      }
      const target = document.createElement('div')
      target.innerHTML = '<h1 id="page-title"></h1><div id="page-actions-slot"></div>'
      document.body.append(target)
      const w = await mountContent({
        installation: LOCAL_BUILD,
        pageActionsTarget: '#page-actions-slot',
        pageTitleTarget: '#page-title',
        initialTab: 'status'
      })
      onTestFinished(() => {
        w.unmount()
        target.remove()
      })
      return { w, target }
    }

    function deployButton(target: HTMLElement): HTMLButtonElement | null {
      return target.querySelector('[data-testid="build-page-deploy-to-cloud"]')
    }

    it('sits beside Start and leaves the page menu', async () => {
      const { w, target } = await mountPage(true)

      const button = deployButton(target)
      expect(button?.textContent?.trim()).toBe('Deploy to Cloud')
      expect(button?.nextElementSibling?.getAttribute('data-testid')).toBe(TID.pickerPrimaryCta)
      const actions = w.findAllComponents({ name: 'MoreMenu' })[0]!.props('actions') as {
        id: string
      }[]
      expect(actions.map(({ id }) => id)).not.toContain('promote-to-workspace')
    })

    it('opens the Deploy to Cloud dialog for this build', async () => {
      const { target } = await mountPage(true)

      deployButton(target)!.click()
      await flushPromises()

      expect(deployToCloudTarget.value).toMatchObject({ id: LOCAL_BUILD.id })
    })

    it('reports the dialog as opened from the build page button', async () => {
      const { target } = await mountPage(true)
      const actions: TelemetryActionEventDetail[] = []
      const listen = (event: Event) =>
        actions.push((event as CustomEvent<TelemetryActionEventDetail>).detail)
      window.addEventListener(TELEMETRY_ACTION_EVENT_NAME, listen)
      onTestFinished(() => window.removeEventListener(TELEMETRY_ACTION_EVENT_NAME, listen))

      deployButton(target)!.click()
      await flushPromises()

      expect(
        actions.filter(({ actionName }) => actionName === 'comfy.desktop.deploy_to_cloud.opened')
      ).toEqual([
        {
          actionName: 'comfy.desktop.deploy_to_cloud.opened',
          context: { deploy_session_id: expect.any(String), entry: 'build_page_button' }
        }
      ])
    })

    it('is not offered when signed out', async () => {
      const { target } = await mountPage(false)

      expect(deployButton(target)).toBeNull()
    })
  })
})
