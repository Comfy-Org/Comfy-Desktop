import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { stubWindowApi } from '@renderer/lib/stubWindowApi'
import { useProgressStore } from '@renderer/stores/progressStore'
import { useSessionStore } from '@renderer/stores/sessionStore'
import type { ActionResult, ProgressData } from '@renderer/types/ipc'
import BuildProgressDialog from '@renderer/panel/BuildProgressDialog.vue'
import { FAILED_THEN_INSTALLED_CUSTOM_NODES } from '../../../main/sources/standalone/__fixtures__/failedThenInstalledCustomNodes'

vi.mock('@renderer/composables/useModal', () => ({
  useModal: () => ({ confirm: vi.fn(), alert: vi.fn() })
}))
vi.mock('@renderer/lib/telemetry', () => ({
  emitTelemetryAction: vi.fn(),
  toErrorBucket: vi.fn()
}))
vi.mock('@renderer/components/ui/DesktopDialogSurface.vue', () => ({
  default: {
    props: ['ariaLabel'],
    emits: ['close'],
    template: '<div role="dialog" :aria-label="ariaLabel"><slot /></div>'
  }
}))

const ID = 'inst-new'
const SETUP_STEP = { phase: 'setup', label: 'Set up environment' }
const scenario = FAILED_THEN_INSTALLED_CUSTOM_NODES

let progress: (data: Partial<ProgressData>) => void = () => {}
let settle: (result: ActionResult) => void = () => {}

beforeEach(() => {
  setActivePinia(createPinia())
  stubWindowApi({
    onInstallProgress: vi.fn((cb: (data: ProgressData) => void) => {
      progress = (data) => cb({ installationId: ID, ...data } as ProgressData)
      return () => {}
    }),
    onComfyOutput: vi.fn(() => () => {}),
    onErrorDetail: vi.fn(() => () => {}),
    onInstanceStarted: vi.fn(() => () => {}),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    cancelOperation: vi.fn(async () => {}),
    stopComfyUI: vi.fn(async () => {}),
    getCloudFreeRunsEnabled: vi.fn(async () => true),
    getCloudUserTier: vi.fn(async () => 'free'),
    getInstallations: vi.fn(async () => []),
    getInstallFailure: vi.fn(async () => null)
  })
})

async function installChosenNodes() {
  const dialog = mount(BuildProgressDialog, { props: { installationId: ID } })
  useProgressStore().startOperation({
    installationId: ID,
    title: 'Installing — ComfyUI',
    opKind: 'install',
    apiCall: () =>
      new Promise<ActionResult>((resolve) => {
        settle = resolve
      })
  })
  progress({ phase: 'steps', steps: [SETUP_STEP, ...scenario.steps] })
  progress({ phase: 'setup', percent: 100, status: 'Environment ready' })
  for (const event of scenario.progress) progress(event)
  await flushPromises()
  return dialog
}

describe('the install progress screen after chosen custom nodes install', () => {
  it('stays open and names the node that failed when a node installed after it', async () => {
    const dialog = await installChosenNodes()

    settle(scenario.result)
    await flushPromises()

    expect(dialog.emitted('close'), 'the screen stays open').toBeUndefined()
    const shown = dialog.get('[role="dialog"]').text()
    expect(shown).toContain("ComfyUI is installed, but these custom nodes couldn't be installed:")
    expect(shown).toContain('Broken Pack: Failed to get install info for broken-pack@latest')
    expect(
      useSessionStore().errorInstances.has(ID),
      'the build is not marked as Error after the screen closes'
    ).toBe(false)
    expect(
      useSessionStore().warningInstances.get(ID)?.message,
      'the build keeps the warning after the screen closes'
    ).toBe(scenario.result.message)
  })

  it('closes on its own when every chosen node installed', async () => {
    const dialog = await installChosenNodes()

    settle({ ok: true })
    await flushPromises()

    expect(dialog.emitted('close')).toHaveLength(1)
  })
})
