import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { stubWindowApi } from '../lib/stubWindowApi'
import { useProgressStore } from '../stores/progressStore'
import type { ActionResult, InstallFailure, ProgressData } from '../types/ipc'
import {
  AGENT_REQUIREMENTS_PHASE,
  FRONTEND_RESTORE_PHASE,
  buildLaunchPhases
} from '@comfyorg/desktop-host-contract/src/shared/launchPhases'
import { createLaunchProgressTracker } from '@comfyorg/desktop-host-contract/src/shared/launchProgress'

const modal = vi.hoisted(() => ({ confirm: vi.fn(), alert: vi.fn() }))
vi.mock('../composables/useModal', () => ({ useModal: () => modal }))
vi.mock('../lib/telemetry', () => ({
  emitTelemetryAction: vi.fn(),
  toErrorBucket: vi.fn()
}))
vi.mock('../components/ui/DesktopDialogSurface.vue', () => ({
  default: {
    props: ['ariaLabel'],
    emits: ['close'],
    template: '<div role="dialog" :aria-label="ariaLabel"><slot /></div>'
  }
}))

import BuildProgressDialog from './BuildProgressDialog.vue'

const ID = 'inst-new'
const STEPS = [
  { phase: 'download', label: 'Download' },
  { phase: 'extract', label: 'Extract' },
  { phase: 'setup', label: 'Set up environment' }
]

let progress: (data: Partial<ProgressData>) => void = () => {}
let output: (text: string) => void = () => {}
let settle: (result: ActionResult) => void = () => {}
let startedElsewhere: () => void = () => {}
const getInstallFailure = vi.fn<(installationId: string) => Promise<InstallFailure | null>>()

const SAVED_FAILURE: InstallFailure = {
  message: 'pip exited with code 2',
  steps: STEPS,
  failedPhase: 'setup',
  log: "ERROR: ConnectionResetError(54, 'Connection reset by peer')\n",
  at: 1
}

beforeEach(() => {
  setActivePinia(createPinia())
  modal.confirm.mockReset()
  stubWindowApi({
    onInstallProgress: vi.fn((cb: (data: ProgressData) => void) => {
      progress = (data) => cb({ installationId: ID, ...data } as ProgressData)
      return () => {}
    }),
    onComfyOutput: vi.fn((cb: (data: { installationId: string; text: string }) => void) => {
      output = (text) => cb({ installationId: ID, text })
      return () => {}
    }),
    onErrorDetail: vi.fn(() => () => {}),
    onInstanceStarted: vi.fn((cb: (data: { installationId: string }) => void) => {
      startedElsewhere = () => cb({ installationId: ID })
      return () => {}
    }),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    cancelOperation: vi.fn(async () => {}),
    stopComfyUI: vi.fn(async () => {}),
    getCloudFreeRunsEnabled: vi.fn(async () => true),
    getCloudUserTier: vi.fn(async () => 'free'),
    getInstallations: vi.fn(async () => [{ id: 'cloud', sourceId: 'cloud', name: 'Comfy Cloud' }]),
    getInstallFailure
  })
  getInstallFailure.mockReset().mockResolvedValue(SAVED_FAILURE)
})

async function openDialog(opKind: 'install' | 'launch' | 'generic' = 'install') {
  const wrapper = mount(BuildProgressDialog, { props: { installationId: ID } })
  useProgressStore().startOperation({
    installationId: ID,
    title: 'Installing — ComfyUI',
    opKind,
    apiCall: () =>
      new Promise<ActionResult>((resolve) => {
        settle = resolve
      })
  })
  progress({ phase: 'steps', steps: STEPS })
  progress({ phase: 'download', percent: 63, status: '760 of 1200 MB · about 24s left' })
  output('[setup] Downloading torch-2.7.1 (74 MB)\n')
  await flushPromises()
  return wrapper
}

type Dialog = Awaited<ReturnType<typeof openDialog>>

const stepStates = (w: Dialog) =>
  w.findAll('[data-testid="build-progress-step"]').map((li) => li.attributes('data-state'))

const stepNames = (w: Dialog) =>
  w.findAll('[data-testid="build-progress-step-name"]').map((el) => el.text())

const activeStepDetail = (w: Dialog) => w.get('[data-testid="build-progress-step-detail"]').text()

function startLikeMain() {
  const phases = buildLaunchPhases(null, { preLaunchPhases: ['repair', 'torchRepair'] })
  let sentPhases: string[] = []
  const tracker = createLaunchProgressTracker({
    phases,
    sendProgress: (phase, detail) => {
      if (phase === 'steps') {
        sentPhases = (detail.steps as Array<{ phase: string }>).map((step) => step.phase)
      }
      progress({ phase, ...detail } as Partial<ProgressData>)
    }
  })
  tracker.start()
  tracker.addLatePhase(AGENT_REQUIREMENTS_PHASE)
  tracker.addLatePhase(FRONTEND_RESTORE_PHASE)
  return { tracker, sentPhases: () => sentPhases }
}

const BOOT_LOG_LINE_PER_ACTIVITY = [
  ['### Loading: ComfyUI-Manager (V3.30)', 'Loading ComfyUI-Manager…'],
  ['FETCH ComfyRegistry Data: 5/90', 'Updating node registry…'],
  ['Set vram state to: NORMAL_VRAM', 'Configuring GPU memory…'],
  ['pytorch version: 2.7.1+cu128', 'Optimizing for your hardware…'],
  ['Checkpoint files will always be loaded safely.', 'Preparing model loading…'],
  ['INFO  [alembic.runtime.migration] Running upgrade 0001 -> 0002', 'Updating database…'],
  ['Loaded node pack from disk', 'Loading custom nodes…']
] as const

describe('BuildProgressDialog', () => {
  it('shows the install step by step, with what main last said and the logs', async () => {
    const w = await openDialog()

    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe('Installing ComfyUI')
    expect(stepStates(w)).toEqual(['active', 'pending', 'pending'])
    const active = w.findAll('[data-testid="build-progress-step"]')[0]!
    expect(active.text()).toContain('Download')
    expect(active.text()).toContain('63%')
    expect(active.text()).toContain('760 of 1200 MB · about 24s left')
    expect(w.get('[data-testid="build-progress-logs"]').text()).toContain('Downloading torch')

    progress({ phase: 'setup', percent: 10, status: 'Installing requirements…' })
    await flushPromises()
    expect(stepStates(w)).toEqual(['done', 'done', 'active'])
  })

  it('keeps a custom node that failed as a warning while the install goes on to the next one', async () => {
    const w = await openDialog()
    progress({
      phase: 'steps',
      steps: [
        ...STEPS,
        { phase: 'custom-node:comfyui-kjnodes', label: 'Install KJNodes' },
        { phase: 'custom-node:ComfyUI-Linked', label: 'Install ComfyUI-Linked' },
        { phase: 'custom-node:comfyui-impact-pack', label: 'Install Impact Pack' }
      ]
    })
    progress({ phase: 'setup', percent: 100, status: 'Done' })
    progress({ phase: 'custom-node:comfyui-kjnodes', percent: 100, status: 'Installed' })
    progress({
      phase: 'custom-node:ComfyUI-Linked',
      percent: 100,
      status: "Couldn't install: git clone failed (exit 128)",
      error: true
    })
    progress({ phase: 'custom-node:comfyui-impact-pack', percent: -1, status: 'Downloading…' })
    await flushPromises()

    expect(stepStates(w)).toEqual(['done', 'done', 'done', 'done', 'warning', 'active'])
    const steps = w.findAll('[data-testid="build-progress-step"]')
    expect(steps[4]!.get('[data-testid="build-progress-step-detail"]').text()).toBe(
      "Couldn't install: git clone failed (exit 128)"
    )
    expect(steps[5]!.text()).toContain('Downloading…')
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe('Installing ComfyUI')

    settle({ ok: true })
    await flushPromises()
    expect(w.emitted('close'), 'the build still finishes').toHaveLength(1)
  })

  it('stays open after the install when a custom node failed, naming it, with the other node done', async () => {
    const w = await openDialog()
    const message =
      "ComfyUI is installed, but these custom nodes couldn't be installed:\n• Broken Pack: Failed to get install info for broken-pack@latest"
    progress({
      phase: 'steps',
      steps: [
        ...STEPS,
        { phase: 'custom-node:broken-pack', label: 'Install Broken Pack' },
        { phase: 'custom-node:good-pack', label: 'Install Good Pack' }
      ]
    })
    progress({ phase: 'setup', percent: 100, status: 'Done' })
    progress({
      phase: 'custom-node:broken-pack',
      percent: 100,
      status: "Couldn't install: Failed to get install info for broken-pack@latest",
      error: true
    })
    progress({ phase: 'custom-node:good-pack', percent: 100, status: 'Installed' })
    settle({ ok: false, message })
    await flushPromises()

    expect(w.emitted('close'), 'the screen stays open').toBeUndefined()
    expect(stepStates(w)).toEqual(['done', 'done', 'done', 'warning', 'done'])
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe('ComfyUI is installed')
    expect(w.get('[data-testid="build-progress-warnings"]').text()).toBe(message)
    expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(false)
    expect(w.find('[data-testid="build-progress-failure-reason"]').exists()).toBe(false)
    await w.get('[data-testid="build-progress-close-failed"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('keeps a failed install on the failure path when a custom node failed and the host then failed for another reason', async () => {
    const w = await openDialog()
    const writeError = "EACCES: permission denied, open 'installations.json'"
    progress({
      phase: 'steps',
      steps: [
        ...STEPS,
        { phase: 'custom-node:broken-pack', label: 'Install Broken Pack' },
        { phase: 'custom-node:good-pack', label: 'Install Good Pack' }
      ]
    })
    progress({ phase: 'setup', percent: 100, status: 'Done' })
    progress({
      phase: 'custom-node:broken-pack',
      percent: 100,
      status: "Couldn't install: Failed to get install info for broken-pack@latest",
      error: true
    })
    progress({ phase: 'custom-node:good-pack', percent: 100, status: 'Installed' })
    settle({ ok: false, message: writeError })
    await flushPromises()

    expect(w.emitted('close'), 'the screen stays open').toBeUndefined()
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't install")
    expect(w.find('[data-testid="build-progress-warnings"]').exists()).toBe(false)
    expect(stepStates(w)).toEqual(['done', 'done', 'done', 'warning', 'failed'])
    expect(w.find('[data-testid="build-progress-back"]').exists()).toBe(true)
    expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(true)
  })

  it('names the failed step and its error, and offers Back instead of Cancel', async () => {
    const w = await openDialog()
    progress({ phase: 'extract', percent: 0 })
    settle({ ok: false, message: 'Extraction failed: disk full' })
    await flushPromises()

    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't install")
    expect(stepStates(w)).toEqual(['done', 'failed', 'pending'])
    expect(w.get('[data-testid="build-progress-step-detail"]').text()).toBe(
      'Extraction failed: disk full'
    )
    expect(w.find('[data-testid="build-progress-cancel"]').exists()).toBe(false)
    await w.get('[data-testid="build-progress-back"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
  })

  describe('when the install fails', () => {
    async function failInstall() {
      const w = await openDialog()
      progress({ phase: 'setup', percent: 10 })
      output(
        "ERROR: ConnectionResetError(54, 'Connection reset by peer')\npip exited with code 2\n"
      )
      settle({ ok: false, message: 'pip exited with code 2' })
      await flushPromises()
      return w
    }

    it('says why in plain words, with the logs open and no video', async () => {
      const w = await failInstall()

      expect(w.get('[data-testid="build-progress-failure-reason"]').text()).toBe(
        'The connection dropped while it was installing, so the install stopped. Nothing else on this computer changed.'
      )
      expect(w.get('[data-testid="build-progress-logs-toggle"]').attributes('aria-expanded')).toBe(
        'true'
      )
      expect(w.get('[data-testid="build-progress-logs"]').isVisible()).toBe(true)
      expect(w.get('[data-testid="build-progress-logs"]').text()).toContain('Connection reset')
      expect(w.find('[data-testid="build-progress-video"]').exists()).toBe(false)
    })

    it('copies the logs', async () => {
      const writeText = vi.fn(async () => {})
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      const w = await failInstall()

      await w.get('[data-testid="build-progress-copy-logs"]').trigger('click')
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('pip exited with code 2'))
    })

    it('offers Try again once Desktop has saved the failure, which reinstalls the build', async () => {
      const w = await failInstall()

      expect(getInstallFailure).toHaveBeenCalledWith(ID)
      await w.get('[data-testid="build-progress-reinstall"]').trigger('click')
      expect(w.emitted('reinstall')).toHaveLength(1)
      expect(w.find('[data-testid="build-progress-retry"]').exists()).toBe(false)
    })

    it('offers no Try again when Desktop saved nothing it could retry', async () => {
      getInstallFailure.mockResolvedValue(null)
      const w = await failInstall()

      expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(false)
      expect(w.find('[data-testid="build-progress-back"]').exists()).toBe(true)
    })

    it('offers Cloud instead only when there is a Cloud build', async () => {
      const { useInstallationStore } = await import('../stores/installationStore')
      const w = await failInstall()
      expect(w.find('[data-testid="build-progress-use-cloud"]').exists()).toBe(false)

      useInstallationStore().installations = [
        { id: 'cloud', sourceId: 'cloud', name: 'Comfy Cloud' }
      ] as never
      await flushPromises()
      await w.get('[data-testid="build-progress-use-cloud"]').trigger('click')
      expect(w.emitted('use-cloud')).toHaveLength(1)
    })
  })

  it('shows a failed update as a failed task, never as a failed install', async () => {
    const w = await openDialog('generic')
    settle({ ok: false, message: 'Update process failed with exit code 1.' })
    await flushPromises()

    expect(w.find('[role="dialog"]').attributes('aria-label')).not.toBe("ComfyUI didn't install")
    expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(false)
    expect(w.find('[data-testid="build-progress-failure-reason"]').exists()).toBe(false)
  })

  it('says no logs were saved for a failed build with nothing saved, and offers no Cancel', async () => {
    const { useInstallationStore } = await import('../stores/installationStore')
    useInstallationStore().installations = [
      { id: ID, sourceId: 'standalone', name: 'ComfyUI', status: 'failed' }
    ] as never
    getInstallFailure.mockResolvedValue(null)

    const w = mount(BuildProgressDialog, { props: { installationId: ID } })
    await flushPromises()

    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't install")
    expect(w.get('[data-testid="build-progress-failure-reason"]').text()).toBe(
      "This build's install didn't finish, and no logs were saved for it."
    )
    expect(w.get('[data-testid="build-progress-logs"]').text()).toBe(
      'No logs were saved for this install.'
    )
    expect(w.find('[data-testid="build-progress-cancel"]').exists()).toBe(false)
    expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(false)
    expect(w.find('[data-testid="build-progress-copy-logs"]').exists()).toBe(false)
  })

  it('shows a failure saved before Desktop restarted', async () => {
    const { useInstallationStore } = await import('../stores/installationStore')
    useInstallationStore().installations = [
      { id: ID, sourceId: 'standalone', name: 'ComfyUI', status: 'failed' }
    ] as never
    getInstallFailure.mockResolvedValue({
      message: 'No space left on device',
      steps: STEPS,
      failedPhase: 'extract',
      log: '[extract] Unpacking\nOSError: [Errno 28] No space left on device\n',
      at: 1
    })

    const w = mount(BuildProgressDialog, { props: { installationId: ID } })
    await flushPromises()

    expect(getInstallFailure).toHaveBeenCalledWith(ID)
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't install")
    expect(stepStates(w)).toEqual(['done', 'failed', 'pending'])
    expect(w.get('[data-testid="build-progress-failure-reason"]').text()).toContain(
      'ran out of disk space'
    )
    expect(w.get('[data-testid="build-progress-logs"]').text()).toContain('Errno 28')
    expect(w.find('[data-testid="build-progress-reinstall"]').exists()).toBe(true)
  })

  it('keeps the failed start and its logs when the build starts from another window', async () => {
    const duringStart = await openDialog('launch')
    settle({ ok: false, message: 'Port 8188 is in use' })
    await flushPromises()
    const reopened = mount(BuildProgressDialog, { props: { installationId: ID } })

    startedElsewhere()
    await flushPromises()

    for (const w of [duringStart, reopened]) {
      expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't start")
      expect(w.get('[data-testid="build-progress-step-detail"]').text()).toBe('Port 8188 is in use')
      expect(w.get('[data-testid="build-progress-logs"]').text()).toContain('Downloading torch')
    }
  })

  it('closes on its own when the install finishes', async () => {
    const w = await openDialog()
    settle({ ok: true })
    await flushPromises()
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('cancels the install only after the user confirms', async () => {
    const w = await openDialog()
    modal.confirm.mockResolvedValueOnce(false)
    await w.get('[data-testid="build-progress-cancel"]').trigger('click')
    await flushPromises()
    expect(window.api.cancelOperation).not.toHaveBeenCalled()

    modal.confirm.mockResolvedValueOnce(true)
    await w.get('[data-testid="build-progress-cancel"]').trigger('click')
    await flushPromises()
    expect(window.api.cancelOperation).toHaveBeenCalledWith(ID)
    expect(w.emitted('close')).toHaveLength(1)
  })

  it('collapses and reopens the logs', async () => {
    const w = await openDialog()
    const toggle = w.get('[data-testid="build-progress-logs-toggle"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    const logs = () => w.get<HTMLElement>('[data-testid="build-progress-logs"]').element.style
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(logs().display).toBe('none')
    await toggle.trigger('click')
    expect(logs().display).toBe('')
  })

  it('plays one of the build videos and shows it once its first frame is ready', async () => {
    const w = await openDialog()
    const video = w.get<HTMLVideoElement>('[data-testid="build-progress-video"]')
    expect(video.attributes('src')).toMatch(/^\.\/build-progress\/[a-z_]+\.webm$/)
    expect(video.classes()).toContain('opacity-0')

    await video.trigger('loadeddata')
    expect(video.classes()).toContain('opacity-100')
  })

  it('never pitches Cloud while a build installs or starts', async () => {
    const install = await openDialog()
    expect(install.text()).not.toContain('Try Cloud')
    install.unmount()
    setActivePinia(createPinia())
    const launch = await openDialog('launch')
    expect(launch.text()).not.toContain('Try Cloud')
  })

  it('names every step main sends during a start in words, never by its phase id', async () => {
    const w = await openDialog('launch')
    const main = startLikeMain()
    await flushPromises()

    const nameByPhase = Object.fromEntries(
      main.sentPhases().map((phase, index) => [phase, stepNames(w)[index]])
    )
    expect(nameByPhase).toMatchObject({
      repair: 'Repair the install',
      agentRequirements: 'Install agent requirements',
      frontendRestore: 'Restore the frontend',
      torchRepair: 'Restore GPU PyTorch',
      launchStart: 'Start ComfyUI',
      securityScan: 'Run security scan',
      mountLibraries: 'Load libraries',
      gpu: 'Initialize GPU',
      customNodes: 'Load custom nodes',
      startingServer: 'Start server'
    })
    const shownByPhaseId = Object.entries(nameByPhase).filter(([phase, name]) => name === phase)
    expect(shownByPhaseId).toEqual([])
  })

  it('says what ComfyUI is doing under the active step in words, for every activity main reports', async () => {
    const w = await openDialog('launch')
    const { tracker } = startLikeMain()
    tracker.ingest('Total VRAM 24564 MB, total RAM 65349 MB\n')
    await flushPromises()

    const shown: string[] = []
    for (const [line] of BOOT_LOG_LINE_PER_ACTIVITY) {
      tracker.ingest(`${line}\n`)
      await flushPromises()
      shown.push(activeStepDetail(w))
    }

    expect(shown).toEqual(BOOT_LOG_LINE_PER_ACTIVITY.map(([, words]) => words))
    expect(w.text()).not.toContain('launch.activity')
  })

  it('hides an activity it has no words for instead of printing its key', async () => {
    const w = await openDialog('launch')
    startLikeMain()
    progress({ phase: 'gpu', percent: -1, status: 'launch.activity.somethingNew' })
    await flushPromises()

    expect(w.find('[data-testid="build-progress-step-detail"]').exists()).toBe(false)
    expect(w.text()).not.toContain('launch.activity')
  })

  it('opens on the newest log line, follows new output, and stays put once the reader scrolls up', async () => {
    const logBoxWithRoomForThreeLines = document.createElement('style')
    logBoxWithRoomForThreeLines.textContent =
      '[data-testid="build-progress-logs"] { height: 48px; line-height: 16px; overflow-y: auto; }'
    document.head.append(logBoxWithRoomForThreeLines)
    try {
      const closedBeforeLooking = await openDialog('launch')
      output(Array.from({ length: 40 }, (_, n) => `earlier line ${n}\n`).join(''))
      await flushPromises()
      closedBeforeLooking.unmount()

      const w = mount(BuildProgressDialog, {
        props: { installationId: ID },
        attachTo: document.body
      })
      await flushPromises()
      const logs = w.get<HTMLElement>('[data-testid="build-progress-logs"]').element
      const linesBelowTheFold = () =>
        Math.round((logs.scrollHeight - logs.scrollTop - logs.clientHeight) / 16)

      expect(logs.scrollHeight).toBeGreaterThan(logs.clientHeight)
      expect(linesBelowTheFold()).toBe(0)

      output('newest line\n'.repeat(10))
      await flushPromises()
      expect(linesBelowTheFold()).toBe(0)

      logs.scrollTop = 0
      logs.dispatchEvent(new Event('scroll'))
      output('arrived while reading older lines\n'.repeat(10))
      await flushPromises()
      expect(logs.scrollTop).toBe(0)
    } finally {
      logBoxWithRoomForThreeLines.remove()
    }
  })

  it('cancels a start without asking and offers Try again', async () => {
    const w = await openDialog('launch')
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe('Starting ComfyUI')

    settle({ ok: false, message: 'ComfyUI exited with code 1' })
    await flushPromises()
    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe("ComfyUI didn't start")
    await w.get('[data-testid="build-progress-retry"]').trigger('click')
    expect(w.emitted('retry')).toHaveLength(1)
  })

  it('makes Try again the white primary and Close the grey secondary when a start fails', async () => {
    const w = await openDialog('launch')
    settle({ ok: false, message: 'ComfyUI exited with code 1' })
    await flushPromises()

    const retry = w.get('[data-testid="build-progress-retry"]')
    const close = w.get('[data-testid="build-progress-close-failed"]')
    expect(retry.classes()).toContain('bg-foreground')
    expect(close.classes()).not.toContain('bg-foreground')
    expect(close.classes()).toContain('hover:bg-accent')
    expect(
      close.element.compareDocumentPosition(retry.element) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('stops a starting build straight away', async () => {
    const w = await openDialog('launch')
    await w.get('[data-testid="build-progress-cancel"]').trigger('click')
    await flushPromises()
    expect(modal.confirm).not.toHaveBeenCalled()
    expect(window.api.cancelOperation).toHaveBeenCalledWith(ID)
    expect(w.emitted('close')).toHaveLength(1)
  })
})

describe('an update in the logs dialog', () => {
  async function openUpdate(cancellable: boolean) {
    const wrapper = mount(BuildProgressDialog, { props: { installationId: ID } })
    useProgressStore().startOperation({
      installationId: ID,
      title: 'Updating ComfyUI - Video Lab',
      opKind: 'update',
      actionId: 'update-comfyui',
      cancellable,
      apiCall: () =>
        new Promise<ActionResult>((resolve) => {
          settle = resolve
        })
    })
    await flushPromises()
    return wrapper
  }

  it('says it is updating and offers to stop the update, not the install', async () => {
    const w = await openUpdate(true)

    expect(w.text()).toContain('Updating')
    expect(w.text()).not.toContain('Installing')
    expect(w.get('[data-testid="build-progress-cancel"]').text()).toBe('Stop updating')

    modal.confirm.mockResolvedValueOnce(true)
    await w.get('[data-testid="build-progress-cancel"]').trigger('click')
    await flushPromises()

    expect(modal.confirm.mock.calls[0]![0]).toMatchObject({
      title: 'Stop updating?',
      confirmLabel: 'Stop updating'
    })
    expect(window.api.cancelOperation).toHaveBeenCalledWith(ID)
  })

  it('offers no stop for an update that cannot be stopped', async () => {
    const w = await openUpdate(false)

    expect(w.find('[data-testid="build-progress-cancel"]').exists()).toBe(false)
  })

  it('names the update when it fails', async () => {
    const w = await openUpdate(true)

    settle({ ok: false, message: 'git pull failed' })
    await flushPromises()

    expect(w.text()).toContain("Updating ComfyUI didn't finish")
  })
})
