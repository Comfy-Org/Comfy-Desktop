import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, type PropType } from 'vue'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import type {
  ActionResult,
  ElectronApi,
  ShowProgressOpts
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { useAuthStore } from '../stores/authStore'
import { useProgressStore } from '../stores/progressStore'
import { useSessionStore } from '../stores/sessionStore'
import type { CatalogWorkflow, CatalogWorkflowNeeds, Installation } from '../types/ipc'
import '../assets/main.css'
import { useDialogs } from '../composables/useDialogs'
import { useModal } from '../composables/useModal'
import { TELEMETRY_ACTION_EVENT_NAME, type TelemetryActionEventDetail } from '../lib/telemetry'
import type { TemplatePage } from './exploreWorkflows'
import CatalogWorkflowDialog from './CatalogWorkflowDialog.vue'
import CatalogWorkflowExamples from './CatalogWorkflowExamples.vue'
import WorkflowResultPreview from './WorkflowResultPreview.vue'
import { provideBuildMenuHost } from './home/useBuildMenu'

const launchCatalogWorkflow = vi.fn<ElectronApi['launchCatalogWorkflow']>()
const openCatalogWorkflow = vi.fn<ElectronApi['openCatalogWorkflow']>()
const catalogLocalBuildVersions = vi.fn<ElectronApi['catalogLocalBuildVersions']>()
const catalogWorkflowNeeds = vi.fn<ElectronApi['catalogWorkflowNeeds']>()
const catalogMachine = vi.fn<ElectronApi['catalogMachine']>()
const downloadCatalogWorkflowFile = vi.fn<ElectronApi['downloadCatalogWorkflowFile']>()
const cancelCatalogWorkflowFile = vi.fn<ElectronApi['cancelCatalogWorkflowFile']>()
const openCatalogModelAccess = vi.fn<ElectronApi['openCatalogModelAccess']>()
let fileProgress: Parameters<ElectronApi['onCatalogWorkflowFileProgress']>[0] = () => {}
const signIn = vi.fn()
const openExternal = vi.fn<ElectronApi['openExternal']>()
const getDetailSections = vi.fn<ElectronApi['getDetailSections']>()
const showProgress = vi.fn<(opts: ShowProgressOpts) => void>()

const WORKFLOW: CatalogWorkflow = {
  id: 'ltx',
  title: 'LTX-2.3: Image to Video',
  description: 'Upload an image to generate a video.',
  thumbnailUrl: null,
  canOpenLocal: true,
  canOpenCloud: true,
  minComfyUIVersion: '0.16.0',
  hubUrl: 'https://comfy.org/hub/workflows/ltx',
  longDescription: null,
  author: 'ComfyUI',
  generationType: 'animate-images',
  useCases: ['generate-video'],
  models: ['LTX'],
  uses: 17826,
  license: 'open-source',
  publishedAt: null,
  media: [],
  tutorialUrl: null
}

function localBuild(id: string, name: string, lastLaunchedAt: number): Installation {
  return {
    id,
    name,
    sourceId: 'standalone',
    sourceLabel: 'Local',
    sourceCategory: 'local',
    status: 'installed',
    lastLaunchedAt
  }
}

const LAB = localBuild('lab', 'Video Lab', 3)
const SANDBOX = localBuild('sandbox', 'Flux Sandbox', 2)
const OLD = localBuild('old', 'Old', 1)
const TEAM = localBuild('team', 'Team Studio', 4)
const CLOUD: Installation = {
  id: 'shared-cloud',
  name: 'Comfy Cloud',
  sourceId: 'cloud',
  sourceLabel: 'Comfy Cloud',
  sourceCategory: 'cloud',
  status: 'installed'
}

const NEEDS: CatalogWorkflowNeeds = {
  graph: {
    nodes: [
      { id: 1, type: 'UNETLoader', pos: [0, 0], size: [200, 60], outputs: [] },
      { id: 2, type: 'SaveVideo', pos: [300, 0], size: [200, 60], inputs: [] }
    ],
    links: []
  },
  models: [
    { filename: 'ltx_fp8.safetensors', directory: 'diffusion_models', sizeBytes: 33_700_000_000 },
    { filename: 'ltx_vae.safetensors', directory: 'vae', sizeBytes: 300_000_000 }
  ],
  inputs: [],
  inputs3d: 0,
  missingByBuild: {
    lab: [],
    sandbox: ['diffusion_models/ltx_fp8.safetensors', 'vae/ltx_vae.safetensors'],
    old: []
  },
  missingInputsByBuild: { lab: [], sandbox: [], old: [] }
}

const PIXELS =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGP4z8AAQQxwFgBB0gX7h/C5SAAAAABJRU5ErkJggg=='

const MATERIAL_NEEDS: CatalogWorkflowNeeds = {
  ...NEEDS,
  inputs: [
    { filename: 'leather_sofa.png', mediaType: 'image', sizeBytes: 800_000, previewUrl: PIXELS },
    { filename: 'texture_fur.png', mediaType: 'image', sizeBytes: 1_200_000, previewUrl: PIXELS }
  ],
  missingInputsByBuild: { lab: ['leather_sofa.png', 'texture_fur.png'], sandbox: [], old: [] }
}

function bridge(known: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(known, {
    get: (target, key: string) =>
      key in target
        ? target[key]
        : key.startsWith('on')
          ? () => () => {}
          : () => Promise.resolve(undefined)
  })
}

async function mountDialog(
  installations: Installation[],
  workflow = WORKFLOW,
  fromPage: TemplatePage = 'home'
) {
  const dialog = mount(CatalogWorkflowDialog, {
    props: { workflow, installations, workspaceId: 'selected-workspace', fromPage },
    attachTo: document.body,
    global: { stubs: { DesktopDialogSurface: { template: '<section><slot /></section>' } } }
  })
  await flushPromises()
  return dialog
}

function captureOpenEvents(): TelemetryActionEventDetail[] {
  const events: TelemetryActionEventDetail[] = []
  const listen: EventListener = (event) => {
    const detail = (event as CustomEvent<TelemetryActionEventDetail>).detail
    if (detail.actionName === 'comfy.desktop.templates.open') events.push(detail)
  }
  window.addEventListener(TELEMETRY_ACTION_EVENT_NAME, listen)
  onTestFinished(() => window.removeEventListener(TELEMETRY_ACTION_EVENT_NAME, listen))
  return events
}

const UPDATE_SECTIONS = [
  {
    title: 'Update',
    actions: [
      { id: 'update-comfyui', label: 'Update ComfyUI', showProgress: true, cancellable: true }
    ]
  }
]

function withUpdate(build: Installation, version: string): Installation {
  return { ...build, statusTag: { style: 'update', label: `Update to ${version}`, version } }
}

async function mountInPanel(installations: Installation[]) {
  const Panel = defineComponent({
    props: {
      installations: { type: Array as PropType<Installation[]>, required: true },
      workspaceId: { type: String, required: true }
    },
    setup(props) {
      provideBuildMenuHost({ launch: () => {}, openDetails: () => {}, showProgress })
      return () =>
        h(CatalogWorkflowDialog, {
          workflow: WORKFLOW,
          installations: props.installations,
          workspaceId: props.workspaceId
        })
    }
  })
  const panel = mount(Panel, {
    props: { installations, workspaceId: 'selected-workspace' },
    attachTo: document.body,
    global: { stubs: { DesktopDialogSurface: { template: '<section><slot /></section>' } } }
  })
  await flushPromises()
  return panel
}

async function openPicker(dialog: { get: (selector: string) => { element: Element } }) {
  dialog
    .get('[data-testid="catalog-workflow-target"]')
    .element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
}

function onPage(testId: string): HTMLElement {
  const found = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
  if (!found) throw new Error(`${testId} is not on the page`)
  return found
}

async function pickTarget(dialog: Awaited<ReturnType<typeof mountDialog>>, key: string) {
  dialog
    .get('[data-testid="catalog-workflow-target"]')
    .element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await flushPromises()
  onPage(`catalog-workflow-target-${key}`).click()
  await flushPromises()
}

async function pressWithKeyboard(
  dialog: Awaited<ReturnType<typeof mountDialog>>,
  testid: string
): Promise<void> {
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute('data-testid')).toBe('catalog-workflow-target')
  )
  const button = dialog.get(`[data-testid="${testid}"]`)
  ;(button.element as HTMLElement).focus()
  await button.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  launchCatalogWorkflow.mockReset().mockResolvedValue({ opened: true })
  openCatalogWorkflow.mockReset().mockResolvedValue(true)
  catalogLocalBuildVersions
    .mockReset()
    .mockResolvedValue({ lab: '0.16.0', sandbox: '0.17.0', old: '0.15.0' })
  catalogWorkflowNeeds.mockReset().mockResolvedValue(NEEDS)
  catalogMachine.mockReset().mockResolvedValue({ platform: 'win32', gpuMemoryGb: 12 })
  downloadCatalogWorkflowFile.mockReset().mockResolvedValue({ downloaded: true })
  cancelCatalogWorkflowFile.mockReset().mockResolvedValue()
  openCatalogModelAccess.mockReset().mockResolvedValue(true)
  signIn.mockReset().mockResolvedValue({ signedIn: true })
  openExternal.mockReset().mockResolvedValue()
  getDetailSections.mockReset().mockResolvedValue(UPDATE_SECTIONS)
  showProgress.mockReset()
  vi.stubGlobal(
    'api',
    bridge({
      launchCatalogWorkflow,
      openCatalogWorkflow,
      catalogLocalBuildVersions,
      catalogWorkflowNeeds,
      catalogMachine,
      downloadCatalogWorkflowFile,
      cancelCatalogWorkflowFile,
      openCatalogModelAccess,
      onCatalogWorkflowFileProgress: (
        listener: Parameters<ElectronApi['onCatalogWorkflowFileProgress']>[0]
      ) => {
        fileProgress = listener
        return () => {}
      },
      openExternal,
      getDetailSections,
      getRunningInstances: async () => [],
      comfybuilder: bridge({ signIn, getAuthStatus: async () => ({ signedIn: true }) })
    })
  )
  setActivePinia(createPinia())
  useAuthStore().status = { signedIn: true }
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('opening a catalog workflow', () => {
  it('offers the build that already has every model and opens the workflow there', async () => {
    useSessionStore().runningInstances.set(LAB.id, {
      installationId: LAB.id,
      installationName: LAB.name,
      mode: 'window'
    })
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Running · every file here'
    )
    expect(dialog.get('[data-testid="workflow-needs"] h3').text()).toBe('Models')
    expect(dialog.get('[data-testid="workflow-needs-count"]').text()).toBe('2')
    expect(dialog.get('[data-testid="workflow-needs-state"]').text()).toBe('Downloaded · 34.0 GB')
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).not.toContain('Video Lab')
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain('Open')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'lab' },
      'selected-workspace',
      { downloadMissing: false }
    )
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('asks before Enter starts a big download, and launches only once confirmed', async () => {
    const dialogs = useDialogs()
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    const opens = captureOpenEvents()
    await pickTarget(dialog, 'local:sandbox')
    const pressEnter = () =>
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    pressEnter()
    await flushPromises()
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    expect(dialogs.state.kind).toBe('confirm')
    expect(dialogs.state.confirm.title).toBe('Download 34.0 GB?')
    pressEnter()
    dialogs.cancel()
    await flushPromises()
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    expect(opens).toEqual([])

    pressEnter()
    await flushPromises()
    dialogs.confirmPrimary()
    await flushPromises()
    expect(launchCatalogWorkflow).toHaveBeenCalledTimes(1)
    expect(opens).toHaveLength(1)
    dialog.unmount()
  })

  it('starts a big download straight away when the button is clicked', async () => {
    const dialogs = useDialogs()
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialogs.state.kind).toBe('none')
    expect(launchCatalogWorkflow).toHaveBeenCalledTimes(1)
    dialog.unmount()
  })

  it('asks for the missing models and closes as soon as the workflow opens', async () => {
    let finish: (value: { opened: boolean }) => void = () => {}
    launchCatalogWorkflow.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    const opens = captureOpenEvents()

    await pickTarget(dialog, 'local:sandbox')

    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · 2 files missing'
    )
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'sandbox' },
      'selected-workspace',
      { downloadMissing: true }
    )
    expect(opens).toEqual([
      {
        actionName: 'comfy.desktop.templates.open',
        context: {
          template_id: 'ltx',
          from_page: 'home',
          where: 'local',
          download: true,
          missing_files: 2
        }
      }
    ])
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain('Opening')

    finish({ opened: true })
    await flushPromises()
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('says the build is starting while it boots, then Opening while the workflow loads', async () => {
    let finish: (result: { opened: true }) => void = () => {}
    launchCatalogWorkflow.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const sessions = useSessionStore()
    const dialog = await mountDialog([LAB, CLOUD])
    const action = () => dialog.get('[data-testid="catalog-workflow-action"]')
    const note = () => dialog.find('[data-testid="catalog-workflow-note"]')

    await action().trigger('click')
    await flushPromises()
    expect(action().text(), 'before Desktop starts the build').toBe('Opening…')
    expect(action().find('svg.animate-spin').exists()).toBe(true)
    expect(note().exists()).toBe(false)

    sessions.launchingInstances.set(LAB.id, { installationName: LAB.name })
    await flushPromises()
    expect(action().text()).toBe('Starting Video Lab…')
    expect(action().find('svg.animate-spin').exists()).toBe(true)
    expect(action().attributes('disabled')).toBeDefined()
    expect(note().text()).toBe(
      "ComfyUI can take a minute to start. The workflow opens when it's ready."
    )

    sessions.launchingInstances.delete(LAB.id)
    sessions.runningInstances.set(LAB.id, {
      installationId: LAB.id,
      installationName: LAB.name,
      mode: 'window'
    })
    await flushPromises()
    expect(action().text(), 'once the build runs').toBe('Opening…')
    expect(note().exists()).toBe(false)

    finish({ opened: true })
    await flushPromises()
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('keeps a status region in the footer that reads the starting note out once it appears', async () => {
    launchCatalogWorkflow.mockImplementation(() => new Promise(() => {}))
    const sessions = useSessionStore()
    const dialog = await mountDialog([LAB, CLOUD])
    const status = () => dialog.get('[data-testid="catalog-workflow-note-status"]')

    expect(status().attributes('role')).toBe('status')
    expect(status().text()).toBe('')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    sessions.launchingInstances.set(LAB.id, { installationName: LAB.name })
    await flushPromises()

    expect(status().text()).toBe(
      "ComfyUI can take a minute to start. The workflow opens when it's ready."
    )
  })

  it('says the build is starting on the button that opens it without downloading', async () => {
    launchCatalogWorkflow.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    const skip = dialog.get('[data-testid="catalog-workflow-open-without-files"]')
    await skip.trigger('click')
    await flushPromises()
    useSessionStore().launchingInstances.set(SANDBOX.id, { installationName: SANDBOX.name })
    await flushPromises()

    expect(skip.text()).toBe('Starting Flux Sandbox…')
    expect(skip.find('svg.animate-spin').exists()).toBe(true)
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'Download and open'
    )
    dialog.unmount()
  })

  it('says nothing about starting for a build that another launch is starting while Comfy Cloud opens', async () => {
    launchCatalogWorkflow.mockReturnValue(new Promise(() => {}))
    useSessionStore().launchingInstances.set(LAB.id, { installationName: LAB.name })
    const dialog = await mountDialog([LAB, CLOUD])
    await pickTarget(dialog, 'cloud')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toBe('Opening…')
    expect(dialog.find('[data-testid="catalog-workflow-note"]').exists()).toBe(false)
    dialog.unmount()
  })

  it('counts the input files a build lacks as missing, and shows Opening while they download', async () => {
    let finish: (result: { opened: true }) => void = () => {}
    launchCatalogWorkflow.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    catalogWorkflowNeeds.mockResolvedValue(MATERIAL_NEEDS)
    const dialog = await mountDialog([LAB, CLOUD])

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · 2 files missing'
    )
    expect(dialog.get('[data-testid="workflow-needs"] h3').text()).toBe('Models')
    expect(dialog.get('[data-testid="workflow-needs-count"]').text()).toBe('2')
    expect(
      dialog.get('[data-testid="workflow-needs-state"]').text(),
      'the Models header counts only models, which this build has'
    ).toBe('Downloaded · 34.0 GB')
    expect(dialog.find('[data-testid="catalog-workflow-note"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'Download and open'
    )

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'lab' },
      'selected-workspace',
      { downloadMissing: true }
    )
    const action = dialog.get('[data-testid="catalog-workflow-action"]')
    expect(action.text()).toContain('Opening')
    expect(action.attributes('disabled')).toBeDefined()

    finish({ opened: true })
    await flushPromises()
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('opens a build that lacks files without downloading them, from the button above Download and open', async () => {
    let finish: (value: { opened: boolean }) => void = () => {}
    launchCatalogWorkflow.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    const opens = captureOpenEvents()
    await pickTarget(dialog, 'local:sandbox')

    const skip = dialog.get('[data-testid="catalog-workflow-open-without-files"]')
    expect(skip.text()).toBe('Open without downloading')
    await skip.trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'sandbox' },
      'selected-workspace',
      { downloadMissing: false }
    )
    expect(opens).toEqual([
      {
        actionName: 'comfy.desktop.templates.open',
        context: {
          template_id: 'ltx',
          from_page: 'home',
          where: 'local',
          download: false,
          missing_files: 2
        }
      }
    ])
    expect(skip.text()).toBe('Opening…')
    const action = dialog.get('[data-testid="catalog-workflow-action"]')
    expect(action.text()).toContain('Download and open')
    expect(action.attributes('disabled')).toBeDefined()

    finish({ opened: true })
    await flushPromises()
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('says on hover that a workflow opened without its files cannot run, and how much the other button downloads and where', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    const tooltip = () => document.querySelector('.tooltip-bubble')?.textContent ?? ''

    await userEvent.hover(dialog.get('[data-testid="catalog-workflow-open-without-files"]').element)
    await expect
      .poll(tooltip)
      .toContain("It won't run without its files. To run it, use Download and open.")

    await userEvent.hover(dialog.get('[data-testid="catalog-workflow-action"]').element)
    await expect.poll(tooltip).toContain('Opens in Flux Sandbox and downloads 34.0\u00a0GB.')
    dialog.unmount()
  })

  it('offers opening without downloading only when the chosen build lacks files', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    const skip = '[data-testid="catalog-workflow-open-without-files"]'

    expect(dialog.find(skip).exists()).toBe(false)
    await pickTarget(dialog, 'local:sandbox')
    expect(dialog.find(skip).exists()).toBe(true)
    await pickTarget(dialog, 'cloud')
    expect(dialog.find(skip).exists()).toBe(false)
  })

  it('stays open with the reason when the models cannot start downloading', async () => {
    launchCatalogWorkflow.mockResolvedValue({
      opened: false,
      error: "There is not enough disk space for this workflow's models."
    })
    const dialog = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "There is not enough disk space for this workflow's models."
    )
    expect(catalogWorkflowNeeds, 'the models are checked again').toHaveBeenCalledTimes(2)
    expect(dialog.emitted('close')).toBeUndefined()
  })

  it('shows only what the workflow makes under the title, and the author only in the details', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, author: 'ComfyUI' })

    expect(dialog.find('[data-testid="catalog-workflow-author-avatar"]').exists()).toBe(false)
    const subtitle = dialog.get('[data-testid="workflow-subtitle"]')
    expect(subtitle.text()).not.toContain('ComfyUI')
    expect(subtitle.find('svg').exists()).toBe(false)
    expect(dialog.text()).toContain('ComfyUI')
  })

  it('leaves out the subtitle when the workflow has no generation type', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, generationType: null })

    expect(dialog.find('[data-testid="workflow-subtitle"]').exists()).toBe(false)
  })

  it('names the close button in the reader’s language', async () => {
    const dialog = await mountDialog([LAB, CLOUD])

    expect(dialog.get('[data-testid="catalog-workflow-close"]').attributes('aria-label')).toBe(
      'Close'
    )
  })

  it('judges a local build by the ComfyUI version Desktop launches, not the tag it recorded', async () => {
    const taggedOlder: Installation = {
      ...LAB,
      version: '0.15.0',
      comfyVersion: { baseTag: 'v0.15.0', baseTagVerified: true }
    }
    const dialog = await mountDialog([taggedOlder, OLD])

    dialog
      .get('[data-testid="catalog-workflow-target"]')
      .element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    expect(onPage('catalog-workflow-target-local:old').getAttribute('data-disabled')).toBe('')
    expect(onPage('catalog-workflow-target-local:old').textContent).toContain(
      'Needs ComfyUI 0.16.0 or newer'
    )
  })

  it('offers Update on a build too old for the workflow when its update is new enough', async () => {
    const dialog = await mountInPanel([withUpdate(OLD, 'v0.16.2'), LAB])
    await openPicker(dialog)

    const old = onPage('catalog-workflow-target-local:old')
    expect(old.hasAttribute('data-disabled')).toBe(false)
    expect(old.textContent).toContain('Needs ComfyUI 0.16.0 or newer')
    expect(onPage('catalog-workflow-update-old').textContent?.trim()).toBe('Update')
    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
  })

  it('offers no Update when the build’s update is still too old for the workflow', async () => {
    const dialog = await mountInPanel([withUpdate(OLD, 'v0.15.9'), LAB])
    await openPicker(dialog)

    expect(onPage('catalog-workflow-target-local:old').getAttribute('data-disabled')).toBe('')
    expect(document.body.querySelector('[data-testid="catalog-workflow-update-old"]')).toBeNull()
  })

  it('updates the build from the picker, shows its progress, then picks it to open the workflow', async () => {
    let finishUpdate: (result: ActionResult) => void = () => {}
    showProgress.mockImplementation((opts) =>
      useProgressStore().startOperation({
        ...opts,
        apiCall: () => new Promise<ActionResult>((resolve) => (finishUpdate = resolve))
      })
    )
    const dialog = await mountInPanel([withUpdate(OLD, 'v0.16.2')])
    await openPicker(dialog)

    onPage('catalog-workflow-target-local:old').click()
    await flushPromises()

    expect(getDetailSections).toHaveBeenCalledWith('old')
    expect(showProgress).toHaveBeenCalledWith(
      expect.objectContaining({ installationId: 'old', opKind: 'update' })
    )
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toContain(
      'Updating'
    )
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'View on Comfy Hub'
    )

    catalogLocalBuildVersions.mockResolvedValue({ old: '0.16.2' })
    finishUpdate({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · every file here'
    )
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'old' },
      'selected-workspace',
      { downloadMissing: false }
    )
  })

  function updateThatWaits(): { finish: (result: ActionResult) => void } {
    const update = { finish: (_result: ActionResult) => {} }
    showProgress.mockImplementation((opts) =>
      useProgressStore().startOperation({
        ...opts,
        apiCall: () => new Promise<ActionResult>((resolve) => (update.finish = resolve))
      })
    )
    return update
  }

  function preflightThatWaits(): () => void {
    let answer = () => {}
    getDetailSections.mockReturnValueOnce(
      new Promise((resolve) => (answer = () => resolve(UPDATE_SECTIONS)))
    )
    return () => answer()
  }

  async function startUpdate(installations: Installation[]) {
    const dialog = await mountInPanel(installations)
    await openPicker(dialog)
    onPage('catalog-workflow-target-local:old').click()
    await flushPromises()
    return dialog
  }

  it('shows the running update on the Open in box, keeping the picked target', async () => {
    updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])
    useProgressStore().operations.get('old')!.flatPercent = 42
    await flushPromises()

    const target = dialog.get('[data-testid="catalog-workflow-target"]')
    const progress = target.get('[data-testid="catalog-workflow-target-progress"]')
    expect(progress.text()).toContain('Old')
    expect(progress.get('[data-testid="catalog-workflow-target-progress-amount"]').text()).toBe(
      '· 42%'
    )
    expect(target.text()).toContain('Video Lab')
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain('Open')
    const announcement = dialog.get('[data-testid="catalog-workflow-update-announcement"]')
    expect(announcement.attributes('role')).toBe('status')
    expect(announcement.text()).toBe('Updating Old')
  })

  it('keeps the progress and Stop in view when build names are long', async () => {
    updateThatWaits()
    const longName = (name: string) => `${name} with a very long name that cannot fit on one line`
    const dialog = await startUpdate([
      withUpdate({ ...OLD, name: longName('Old') }, 'v0.16.2'),
      { ...LAB, name: longName('Video Lab') }
    ])
    useProgressStore().operations.get('old')!.flatPercent = 42
    await flushPromises()

    const fitsInside = (inner: Element, outer: Element) => {
      const a = inner.getBoundingClientRect()
      const b = outer.getBoundingClientRect()
      return a.width > 0 && a.left >= b.left && a.right <= b.right
    }
    const target = dialog.get('[data-testid="catalog-workflow-target"]').element
    const progress = dialog.get('[data-testid="catalog-workflow-target-progress"]').element
    const amount = dialog.get('[data-testid="catalog-workflow-target-progress-amount"]').element
    expect(amount.textContent?.trim()).toBe('· 42%')
    expect(fitsInside(amount, progress)).toBe(true)
    expect(fitsInside(progress, target)).toBe(true)
    const pickedName = dialog.get('[data-testid="catalog-workflow-target"] .truncate').element
    expect(pickedName.getBoundingClientRect().width).toBeGreaterThan(0)
    expect(pickedName.scrollWidth).toBeGreaterThan(pickedName.clientWidth)
    expect(target.scrollWidth).toBeLessThanOrEqual(target.clientWidth)

    await openPicker(dialog)
    const row = onPage('catalog-workflow-target-local:old')
    expect(fitsInside(onPage('catalog-workflow-stop-old'), row)).toBe(true)
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  })

  it('stops the update from the updating build in the picker, after asking', async () => {
    updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])

    await openPicker(dialog)
    expect(onPage('catalog-workflow-stop-old').textContent?.trim()).toBe('Stop')
    onPage('catalog-workflow-target-local:old').click()
    await flushPromises()

    expect(useModal().state.title).toBe('Stop updating?')
  })

  it('says so when the update fails, and offers Update again', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    update.finish({ ok: false, message: 'No network' })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "Couldn't update Old. Try again."
    )
    expect(dialog.find('[data-testid="catalog-workflow-target-progress"]').exists()).toBe(false)
    await openPicker(dialog)
    expect(onPage('catalog-workflow-update-old').textContent?.trim()).toBe('Update')
  })

  it('says so when the update finishes but the build is still too old', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    catalogLocalBuildVersions.mockResolvedValue({ old: '0.15.5' })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      'Old updated, but this workflow needs ComfyUI 0.16.0 or newer.'
    )
  })

  it('says nothing when the update is stopped', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    update.finish({ ok: false, cancelled: true })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
  })

  it('keeps a target picked during the update instead of switching to the updated build', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB, CLOUD])

    await pickTarget(dialog, 'cloud')
    catalogLocalBuildVersions.mockResolvedValue({ lab: '0.16.0', old: '0.16.2' })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Comfy Cloud')
  })

  it('says the version could not be checked, not that the build is still too old, when that check fails after the update', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    catalogLocalBuildVersions.mockRejectedValue(new Error('read failed'))
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "Old updated, but Desktop couldn't check its version. Close this page and come back to check again."
    )
  })

  it('says the version could not be checked when the updated build reports no version', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    catalogLocalBuildVersions.mockResolvedValue({ old: null })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "Old updated, but Desktop couldn't check its version. Close this page and come back to check again."
    )
  })

  it('says so when the update cannot start', async () => {
    showProgress.mockImplementation(() => {
      throw new Error('progress view failed')
    })
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "Couldn't update Old. Try again."
    )
  })

  it('keeps a target picked again during the update, even when it is the one picked before', async () => {
    const update = updateThatWaits()
    const dialog = await mountInPanel([withUpdate(OLD, 'v0.16.2'), LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')
    await openPicker(dialog)
    onPage('catalog-workflow-target-local:old').click()
    await flushPromises()

    await pickTarget(dialog, 'cloud')
    await pickTarget(dialog, 'local:lab')
    catalogLocalBuildVersions.mockResolvedValue({ lab: '0.16.0', old: '0.16.2' })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
  })

  it('says nothing in a workspace another window switches to while an update still runs', async () => {
    updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])
    catalogLocalBuildVersions.mockResolvedValue({ team: '0.17.0' })

    await dialog.setProps({ workspaceId: 'team-workspace', installations: [TEAM, CLOUD] })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
    expect(dialog.find('[data-testid="catalog-workflow-target-progress"]').exists()).toBe(false)
  })

  it('keeps a target picked while the update gets ready instead of switching to the updated build', async () => {
    const update = updateThatWaits()
    const preflight = preflightThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB, CLOUD])

    await pickTarget(dialog, 'cloud')
    preflight()
    await flushPromises()
    catalogLocalBuildVersions.mockResolvedValue({ lab: '0.16.0', old: '0.16.2' })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Comfy Cloud')
  })

  it('says nothing in a workspace another window switches to while the update gets ready and then cannot start', async () => {
    showProgress.mockImplementation(() => {
      throw new Error('progress view failed')
    })
    const preflight = preflightThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])

    await dialog.setProps({ workspaceId: 'team-workspace' })
    await flushPromises()
    preflight()
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
  })

  it('leaves off the Open in box an update that starts after another window switches the workspace', async () => {
    updateThatWaits()
    const preflight = preflightThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])

    await dialog.setProps({ workspaceId: 'team-workspace' })
    await flushPromises()
    preflight()
    await flushPromises()

    expect(useProgressStore().operations.has('old')).toBe(true)
    expect(dialog.find('[data-testid="catalog-workflow-target-progress"]').exists()).toBe(false)
  })

  it('keeps the progress and Stop of a second update while the first one settles, then judges it when it finishes', async () => {
    const finishes = new Map<string, (result: ActionResult) => void>()
    showProgress.mockImplementation((opts) =>
      useProgressStore().startOperation({
        ...opts,
        apiCall: () =>
          new Promise<ActionResult>((resolve) => finishes.set(opts.installationId, resolve))
      })
    )
    const OLDER = localBuild('older', 'Older', 0)
    catalogLocalBuildVersions.mockResolvedValue({ old: '0.15.0', older: '0.15.0' })
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), withUpdate(OLDER, 'v0.16.2')])
    await openPicker(dialog)
    onPage('catalog-workflow-target-local:older').click()
    await flushPromises()

    catalogLocalBuildVersions.mockResolvedValue({ old: '0.16.2' })
    finishes.get('old')!({ ok: true })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
    await openPicker(dialog)
    expect(onPage('catalog-workflow-stop-older').textContent).toBe('Stop')

    catalogLocalBuildVersions.mockResolvedValue({ old: '0.16.2', older: '0.15.5' })
    finishes.get('older')!({ ok: true })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      'Older updated, but this workflow needs ComfyUI 0.16.0 or newer.'
    )
  })

  it('waits for the update itself to finish when its build drops out of the list for a moment', async () => {
    const update = updateThatWaits()
    const updating = withUpdate(OLD, 'v0.16.2')
    const dialog = await startUpdate([updating, LAB])

    await dialog.setProps({ installations: [LAB] })
    await flushPromises()
    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)

    await dialog.setProps({ installations: [updating, LAB] })
    catalogLocalBuildVersions.mockResolvedValue({ lab: '0.16.0', old: '0.16.2' })
    update.finish({ ok: true })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Old')
  })

  it('checks the files of the updated build again when the first check left it out', async () => {
    const update = updateThatWaits()
    const needsWithoutOld = {
      ...NEEDS,
      missingByBuild: { lab: [] },
      missingInputsByBuild: { lab: [] }
    }
    catalogWorkflowNeeds.mockResolvedValueOnce(needsWithoutOld)
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    catalogLocalBuildVersions.mockResolvedValue({ old: '0.16.2' })
    update.finish({ ok: true })
    await flushPromises()

    expect(catalogWorkflowNeeds).toHaveBeenCalledTimes(2)
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · every file here'
    )
  })

  it('says nothing when the update is stopped while its script runs and it reports a failure', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2')])

    useProgressStore().operations.get('old')!.cancelRequested = true
    update.finish({ ok: false, message: 'Cancelled' })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
  })

  it('offers the builds of the workspace another window switches to while an update settles, never the late answer from before', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])
    let answerBeforeSwitch: (versions: Record<string, string | null>) => void = () => {}
    catalogLocalBuildVersions
      .mockReturnValueOnce(new Promise((resolve) => (answerBeforeSwitch = resolve)))
      .mockResolvedValueOnce({ team: '0.17.0' })
    const teamNeeds = { ...NEEDS, missingByBuild: { team: [] }, missingInputsByBuild: { team: [] } }
    catalogWorkflowNeeds.mockResolvedValueOnce(teamNeeds)

    update.finish({ ok: true })
    await flushPromises()
    await dialog.setProps({ workspaceId: 'team-workspace', installations: [TEAM, CLOUD] })
    await flushPromises()
    answerBeforeSwitch({ old: '0.16.2' })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Team Studio')
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · every file here'
    )
    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
  })

  it('waits for the newest version read before judging a finished update', async () => {
    const update = updateThatWaits()
    const dialog = await startUpdate([withUpdate(OLD, 'v0.16.2'), LAB])
    let finishOtherUpdate: (result: ActionResult) => void = () => {}
    useProgressStore().startOperation({
      installationId: 'lab',
      title: 'Update',
      opKind: 'update',
      apiCall: () => new Promise<ActionResult>((resolve) => (finishOtherUpdate = resolve))
    })
    await flushPromises()
    let answerFirstRead: (versions: Record<string, string | null>) => void = () => {}
    let answerNewestRead: (versions: Record<string, string | null>) => void = () => {}
    catalogLocalBuildVersions
      .mockReturnValueOnce(new Promise((resolve) => (answerFirstRead = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (answerNewestRead = resolve)))

    update.finish({ ok: true })
    await flushPromises()
    finishOtherUpdate({ ok: true })
    await flushPromises()
    answerFirstRead({ lab: '0.16.0', old: '0.16.2' })
    await flushPromises()
    answerNewestRead({ lab: '0.16.0', old: '0.16.2' })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Old')
  })

  it('opens the picker on the picked target, not on the first build that can update', async () => {
    const dialog = await mountInPanel([withUpdate({ ...OLD, lastLaunchedAt: 9 }, 'v0.16.2'), LAB])
    await openPicker(dialog)
    await new Promise((resolve) => requestAnimationFrame(resolve))

    expect(
      document.body.querySelectorAll('[data-testid^="catalog-workflow-target-local"]')[0]
    ).toBe(onPage('catalog-workflow-target-local:old'))

    expect(document.activeElement).toBe(onPage('catalog-workflow-target-local:lab'))
  })

  it('retries the target it launched even when local builds turn up while it opens', async () => {
    let answerVersions: (versions: Record<string, string | null>) => void = () => {}
    catalogLocalBuildVersions.mockReturnValue(new Promise((resolve) => (answerVersions = resolve)))
    launchCatalogWorkflow.mockResolvedValue({ opened: false, error: 'Cloud is busy.' })
    const dialog = await mountDialog([LAB, CLOUD])
    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Comfy Cloud')

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    answerVersions({ lab: '0.16.0' })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Comfy Cloud')
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    expect(launchCatalogWorkflow).toHaveBeenLastCalledWith(
      'ltx',
      { where: 'cloud' },
      'selected-workspace',
      { downloadMissing: false }
    )
  })

  it('offers the builds of the workspace another window switches to, never the old workspace’s late answer', async () => {
    let answerOldWorkspace: (versions: Record<string, string | null>) => void = () => {}
    catalogLocalBuildVersions
      .mockReturnValueOnce(new Promise((resolve) => (answerOldWorkspace = resolve)))
      .mockResolvedValueOnce({ team: '0.17.0' })
    const teamNeeds = { ...NEEDS, missingByBuild: { team: [] }, missingInputsByBuild: { team: [] } }
    catalogWorkflowNeeds.mockResolvedValueOnce(NEEDS).mockResolvedValueOnce(teamNeeds)
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.setProps({ workspaceId: 'team-workspace', installations: [TEAM, CLOUD] })
    answerOldWorkspace({ lab: '0.16.0' })
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Team Studio')
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · every file here'
    )
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'local', build: 'team' },
      'team-workspace',
      { downloadMissing: false }
    )
  })

  it('keeps the dialog open with the reason when the launch fails', async () => {
    launchCatalogWorkflow.mockResolvedValueOnce({
      opened: false,
      error: 'Could not start Video Lab.'
    })
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialog.get('[role="alert"]').text()).toBe('Could not start Video Lab.')
    expect(dialog.emitted('close')).toBeUndefined()
  })

  it('stays open with no message when the person closed the window their build was starting in', async () => {
    launchCatalogWorkflow.mockResolvedValueOnce({ opened: false, error: '', dismissed: true })
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialog.find('[role="alert"]').exists()).toBe(false)
    expect(dialog.emitted('close')).toBeUndefined()
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).not.toContain('Opening')
  })

  it('remembers the place even when the dialog closes as soon as the launch opens', async () => {
    window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
    launchCatalogWorkflow.mockResolvedValueOnce({ opened: true })
    const dialog = mount(CatalogWorkflowDialog, {
      props: {
        workflow: WORKFLOW,
        installations: [LAB, CLOUD],
        workspaceId: 'selected-workspace',
        onClose: () => dialog.unmount()
      },
      attachTo: document.body,
      global: { stubs: { DesktopDialogSurface: { template: '<section><slot /></section>' } } }
    })
    await flushPromises()

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(window.localStorage.getItem('comfy.desktop.workflows.lastRunWhere')).toBe('local')
  })

  it('remembers the place when the launch opens after the dialog was closed', async () => {
    window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
    let answerLaunch: (result: { opened: boolean }) => void = () => {}
    launchCatalogWorkflow.mockReturnValueOnce(new Promise((resolve) => (answerLaunch = resolve)))
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    dialog.unmount()
    answerLaunch({ opened: true })
    await flushPromises()

    expect(window.localStorage.getItem('comfy.desktop.workflows.lastRunWhere')).toBe('local')
  })

  it('closes after a launch opens even when the place cannot be saved', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage is full')
    })
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    setItem.mockRestore()

    expect(dialog.emitted('close')).toHaveLength(1)
    expect(dialog.find('[role="alert"]').exists()).toBe(false)
  })

  it('does not remember the place when the launch fails', async () => {
    window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
    launchCatalogWorkflow.mockResolvedValueOnce({
      opened: false,
      error: 'Could not start Video Lab.'
    })
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(window.localStorage.getItem('comfy.desktop.workflows.lastRunWhere') ?? '').toBe('')
  })

  it('can be closed while the launch is still opening the build', async () => {
    launchCatalogWorkflow.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([LAB, CLOUD])

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain('Opening')

    const close = dialog.get<HTMLButtonElement>('[data-testid="catalog-workflow-close"]')
    expect(close.element.disabled).toBe(false)
    await close.trigger('click')
    expect(dialog.emitted('close')).toEqual([[]])
  })

  it('offers Comfy Cloud next time after a run there, though a build has every model', async () => {
    const first = await mountDialog([SANDBOX, LAB, OLD, CLOUD])
    expect(first.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    await pickTarget(first, 'cloud')
    await first.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    first.unmount()

    const next = await mountDialog([SANDBOX, LAB, OLD, CLOUD])

    expect(next.get('[data-testid="catalog-workflow-target"]').text()).toContain('Comfy Cloud')
    expect(next.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'Open in Comfy Cloud'
    )
    next.unmount()
  })

  it('offers Comfy Cloud first on a Mac from the first frame', async () => {
    window.api.platform = 'darwin'
    catalogMachine.mockReturnValue(new Promise(() => {}))

    const wrapper = await mountDialog([LAB, CLOUD])

    expect(wrapper.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'Open in Comfy Cloud'
    )
    expect(catalogMachine, 'a Mac needs no graphics card check').not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('waits for the graphics card check before offering this computer', async () => {
    window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
    let answer: (machine: Awaited<ReturnType<ElectronApi['catalogMachine']>>) => void = () => {}
    catalogMachine.mockReturnValue(new Promise((resolve) => (answer = resolve)))

    const wrapper = await mountDialog([LAB, CLOUD])
    const action = wrapper.get('[data-testid="catalog-workflow-action"]')
    const target = wrapper.get('[data-testid="catalog-workflow-target"]')

    expect(target.text(), 'no place is named yet').toContain('Checking files…')
    expect(target.text()).not.toContain('Video Lab')
    expect(action.attributes('disabled'), 'no download starts before the answer').toBeDefined()
    expect(action.text()).toContain('Loading…')
    expect(
      wrapper.find('[data-testid="workflow-needs-loading"]').exists(),
      'the models show as loading, not downloaded'
    ).toBe(true)
    expect(wrapper.find('[data-testid="workflow-needs-list"]').exists()).toBe(false)

    answer({ platform: 'win32', noGpu: true })
    await flushPromises()

    expect(target.text()).toContain('Comfy Cloud')
    expect(action.text()).toContain('Open in Comfy Cloud')
    expect(wrapper.find('[data-testid="workflow-needs-list"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it.each([
    ['runs only on Comfy Cloud', { ...WORKFLOW, canOpenLocal: false }, 'Open in Comfy Cloud'],
    ['is not on Comfy Cloud', { ...WORKFLOW, canOpenCloud: false }, 'Open']
  ])(
    'shows the page at once when the workflow %s, before the graphics card check',
    async (_case, workflow, label) => {
      window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
      catalogMachine.mockReturnValue(new Promise(() => {}))

      const wrapper = await mountDialog([LAB, CLOUD], workflow)
      const action = wrapper.get('[data-testid="catalog-workflow-action"]')

      expect(action.text()).toContain(label)
      expect(action.attributes('disabled')).toBeUndefined()
      wrapper.unmount()
    }
  )

  it('shows the page at once when the person ran on this computer last', async () => {
    window.localStorage.setItem('comfy.desktop.workflows.lastRunWhere', 'local')
    catalogMachine.mockReturnValue(new Promise(() => {}))

    const wrapper = await mountDialog([LAB, CLOUD])

    expect(wrapper.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    expect(wrapper.find('[data-testid="workflow-needs-list"]').exists()).toBe(true)
    window.localStorage.removeItem('comfy.desktop.workflows.lastRunWhere')
    wrapper.unmount()
  })

  it('offers this computer first, though the build lacks models', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: {
        lab: ['vae/ltx_vae.safetensors'],
        sandbox: ['diffusion_models/ltx_fp8.safetensors', 'vae/ltx_vae.safetensors'],
        old: []
      }
    })

    const wrapper = await mountDialog([LAB, CLOUD])

    expect(wrapper.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    expect(wrapper.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'Download and open'
    )
    wrapper.unmount()
  })

  it('offers a build after a run on Comfy Cloud once the person is signed out', async () => {
    const first = await mountDialog([LAB, CLOUD])
    await pickTarget(first, 'cloud')
    await first.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()
    first.unmount()
    useAuthStore().status = { signedIn: false }

    const next = await mountDialog([LAB, CLOUD])

    expect(next.get('[data-testid="catalog-workflow-target"]').text()).toContain('Video Lab')
    next.unmount()
  })
})

describe('a workflow that only runs on Comfy Cloud', () => {
  const PARTNER = { ...WORKFLOW, canOpenLocal: false, license: 'partner' as const }

  it('keeps the inputs the template list names when the workflow has no graph to read', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      graph: null,
      models: [],
      inputs: [],
      inputs3d: 0,
      missingByBuild: {},
      missingInputsByBuild: {}
    })
    const dialog = await mountDialog([LAB, CLOUD], { ...PARTNER, inputKinds: { image: 1 } })

    expect(dialog.get('[data-testid="workflow-input-image"]').text()).toBe('Image')
  })

  it('runs it on Comfy Cloud and says why', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      graph: null,
      models: [],
      inputs: [],
      missingByBuild: {},
      missingInputsByBuild: {}
    })
    const dialog = await mountDialog([LAB, CLOUD], PARTNER, 'templates')
    const opens = captureOpenEvents()

    expect(dialog.text()).toContain('Uses a partner model that only runs on Comfy Cloud.')
    expect(dialog.get('[data-testid="workflow-needs-summary"]').text()).toBe(
      'Partner API on Comfy Cloud'
    )
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'cloud' },
      'selected-workspace',
      { downloadMissing: false }
    )
    expect(opens).toEqual([
      {
        actionName: 'comfy.desktop.templates.open',
        context: {
          template_id: 'ltx',
          from_page: 'templates',
          where: 'cloud',
          download: false,
          missing_files: 0
        }
      }
    ])
  })

  it('stays open after signing in moves Desktop to another workspace, and offers Comfy Cloud there', async () => {
    useAuthStore().status = { signedIn: false }
    const dialog = await mountDialog([CLOUD], PARTNER)
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')

    useAuthStore().status = { signedIn: true }
    await dialog.setProps({ workspaceId: 'team-workspace' })
    await flushPromises()

    const action = dialog.get('[data-testid="catalog-workflow-action"]')
    expect(action.text()).toContain('Open in Comfy Cloud')
    await action.trigger('click')
    await flushPromises()
    expect(launchCatalogWorkflow).toHaveBeenCalledWith(
      'ltx',
      { where: 'cloud' },
      'team-workspace',
      { downloadMissing: false }
    )
  })

  it('asks a signed-out person to log in first', async () => {
    useAuthStore().status = { signedIn: false }
    const dialog = await mountDialog([CLOUD], PARTNER)

    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Needs a Comfy account'
    )
    const action = dialog.get('[data-testid="catalog-workflow-action"]')
    expect(action.text()).toContain('Log in to Comfy Cloud')
    await action.trigger('click')

    expect(signIn).toHaveBeenCalledOnce()
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
  })

  it('offers Comfy Hub when no build can open it', async () => {
    const dialog = await mountDialog([LAB], PARTNER)

    expect(dialog.find('[data-testid="catalog-workflow-target"]').exists()).toBe(false)
    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(openCatalogWorkflow).toHaveBeenCalledWith('ltx')
    expect(dialog.emitted('close')).toEqual([[]])
  })
})

describe('when the page cannot say everything yet', () => {
  it('shows the Models section and the inputs the template list names at once, while the files are checked', async () => {
    let answer: (needs: CatalogWorkflowNeeds) => void = () => {}
    catalogWorkflowNeeds.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, inputKinds: { image: 2 } })

    expect(dialog.get('[data-testid="workflow-needs"] h3').text()).toBe('Models')
    expect(dialog.get('[data-testid="workflow-needs-loading"]').attributes('aria-busy')).toBe(
      'true'
    )
    expect(dialog.get('[data-testid="workflow-inputs"] h3').text()).toBe('Inputs')
    const imageTiles = () => dialog.findAll('[data-testid="workflow-input-image"]')
    expect(imageTiles()).toHaveLength(2)
    expect(
      imageTiles().every((tile) => tile.find('[data-slot="skeleton"]').exists()),
      'image tiles wait for their pictures'
    ).toBe(true)

    answer(MATERIAL_NEEDS)
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-needs-loading"]').exists()).toBe(false)
    expect(imageTiles()).toHaveLength(2)
  })

  it('shows no Inputs section while the files are checked unless the template list names inputs', async () => {
    let answer: (needs: CatalogWorkflowNeeds) => void = () => {}
    catalogWorkflowNeeds.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, inputKinds: {} })

    expect(dialog.find('[data-testid="workflow-inputs"]').exists()).toBe(false)

    answer(NEEDS)
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-inputs"]').exists()).toBe(false)
  })

  it('trusts the workflow itself over the template list once its files are checked', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, inputKinds: { video: 1 } })

    expect(dialog.find('[data-testid="workflow-input-video"]').exists()).toBe(false)
    expect(dialog.find('[data-testid="workflow-inputs"]').exists()).toBe(false)
  })

  it('says the model check failed, never that nothing is needed, and checks again on request', async () => {
    catalogWorkflowNeeds.mockRejectedValueOnce(new Error('offline'))
    const dialog = await mountDialog([LAB])

    expect(dialog.get('[data-testid="workflow-needs-summary"]').text()).toBe(
      "Couldn't check the files"
    )
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Stopped · files not checked'
    )
    const action = dialog.get('[data-testid="catalog-workflow-action"]')
    expect(action.attributes('disabled')).toBeDefined()
    await action.trigger('click')
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    await dialog.get('[data-testid="workflow-needs-retry"]').trigger('click')
    await flushPromises()

    expect(
      dialog.get('[data-testid="catalog-workflow-action"]').attributes('disabled')
    ).toBeUndefined()

    expect(catalogWorkflowNeeds).toHaveBeenCalledTimes(2)
    expect(dialog.find('[data-testid="workflow-needs-summary"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="workflow-needs-count"]').text()).toBe('2')
  })

  it('shows why the only build cannot open it, and offers Comfy Hub instead', async () => {
    const dialog = await mountDialog([OLD])

    expect(dialog.get('[data-testid="catalog-workflow-target"]').text()).toContain('Old')
    expect(dialog.get('[data-testid="catalog-workflow-target-status"]').text()).toBe(
      'Needs ComfyUI 0.16.0 or newer'
    )
    expect(dialog.get('[data-testid="catalog-workflow-action"]').text()).toContain(
      'View on Comfy Hub'
    )
  })

  it('keeps partner wording for partner workflows only', async () => {
    const cloudOnlyOpenSource = {
      ...WORKFLOW,
      canOpenLocal: false,
      license: 'open-source' as const
    }
    const dialog = await mountDialog([LAB, CLOUD], cloudOnlyOpenSource)

    expect(dialog.text()).not.toContain('partner model')
    expect(dialog.find('[data-testid="workflow-needs-summary"]').exists()).toBe(false)
    expect(dialog.get('[data-testid="workflow-needs-count"]').text()).toBe('2')
  })

  it('lets a short description over several lines be read in full', async () => {
    const steps = { ...WORKFLOW, longDescription: 'One.\nTwo.\nThree.\nFour.\nFive.\nSix.' }
    const dialog = await mountDialog([LAB, CLOUD], steps)
    await vi.waitFor(() =>
      expect(dialog.find('[data-testid="workflow-about-more"]').exists()).toBe(true)
    )

    await dialog.get('[data-testid="workflow-about-more"]').trigger('click')

    expect(dialog.get('[data-testid="workflow-about"]').classes()).not.toContain('line-clamp-4')
  })
})

describe('the workflow page', () => {
  it('lists the workflow’s details and shows no graph', async () => {
    const dialog = await mountDialog([LAB, CLOUD])
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-tab-graph"]').exists()).toBe(false)
    const details = dialog.get('[data-testid="workflow-details"]').text()
    expect(details).toContain('ComfyUI')
    expect(details, 'the catalog usage count is not shown').not.toContain('17,826')
    expect(details, 'one license for the whole workflow is not shown').not.toContain('Open source')
    expect(details).not.toContain('Uses')
    expect(details).not.toContain('License')
  })

  it('hides Details when the workflow has no detail to list', async () => {
    const bare = {
      ...WORKFLOW,
      author: null,
      models: [],
      minComfyUIVersion: null,
      tutorialUrl: null
    }
    const dialog = await mountDialog([LAB, CLOUD], bare)
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-details"]').exists()).toBe(false)
    expect(dialog.text()).not.toContain('Details')
  })

  it('opens on the first example, even when a later one is the card picture', async () => {
    const card = 'https://comfy.org/workflows/media/card.webp'
    const other = 'https://comfy.org/workflows/media/other.mp4'
    const withExamples = {
      ...WORKFLOW,
      thumbnailUrl: card,
      media: [
        { url: other, kind: 'video' as const, width: 1280, height: 720 },
        { url: card, kind: 'image' as const, width: 512, height: 512 }
      ]
    }
    const dialog = await mountDialog([LAB, CLOUD], withExamples)

    expect(dialog.findComponent(WorkflowResultPreview).props('media')?.url).toBe(other)
  })

  const EXAMPLES = [
    {
      url: 'https://comfy.org/workflows/media/one.webp',
      kind: 'image' as const,
      width: 64,
      height: 64
    },
    {
      url: 'https://comfy.org/workflows/media/two.webp',
      kind: 'image' as const,
      width: 64,
      height: 64
    },
    {
      url: 'https://comfy.org/workflows/media/three.webp',
      kind: 'image' as const,
      width: 64,
      height: 64
    }
  ]

  function pickedExample(dialog: Awaited<ReturnType<typeof mountDialog>>): number {
    return dialog
      .findAll('[data-testid^="workflow-example-"][aria-current]')
      .findIndex((thumb) => thumb.attributes('aria-current') === 'true')
  }

  it('does not put the card picture in front of the examples', async () => {
    const card = 'https://comfy.org/workflows/media/card.webp'
    const dialog = await mountDialog([LAB, CLOUD], {
      ...WORKFLOW,
      thumbnailUrl: card,
      media: EXAMPLES
    })

    expect(dialog.get('[data-testid="workflow-example-count"]').text()).toBe('1 of 3')
    expect(dialog.findComponent(WorkflowResultPreview).props('media')?.url).toBe(EXAMPLES[0]?.url)
  })

  it('scrolls the strip to the first example when the page opens', async () => {
    const scrolled = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const last = EXAMPLES[EXAMPLES.length - 1]!
    await mountDialog([LAB, CLOUD], { ...WORKFLOW, thumbnailUrl: last.url, media: EXAMPLES })
    await flushPromises()

    const targets = scrolled.mock.contexts.map((element) =>
      (element as HTMLElement).getAttribute('data-testid')
    )
    expect(targets).toContain('workflow-example-0')
    expect(targets).not.toContain(`workflow-example-${EXAMPLES.length - 1}`)
    scrolled.mockRestore()
  })

  it('scrolls the picked example back into view when the strip narrows', async () => {
    const host = document.createElement('div')
    host.style.cssText = 'width: 400px'
    document.body.append(host)
    const strip = mount(CatalogWorkflowExamples, {
      attachTo: host,
      props: { examples: EXAMPLES, at: EXAMPLES.length - 1 }
    })
    await flushPromises()
    const nav = strip.get('nav').element
    const picked = strip.get(`[data-testid="workflow-example-${EXAMPLES.length - 1}"]`).element

    host.style.width = '120px'

    await vi.waitFor(() =>
      expect(picked.getBoundingClientRect().right).toBeLessThanOrEqual(
        nav.getBoundingClientRect().right
      )
    )
    strip.unmount()
    host.remove()
  })

  it('steps through the examples with the arrows and stops at each end', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, media: EXAMPLES })
    const previous = dialog.get('[data-testid="workflow-example-previous"]')
    const next = dialog.get('[data-testid="workflow-example-next"]')

    expect(pickedExample(dialog)).toBe(0)
    expect(previous.attributes('disabled')).toBeDefined()
    expect(dialog.get('[data-testid="workflow-example-count"]').text()).toBe('1 of 3')

    await next.trigger('click')
    await next.trigger('click')

    expect(pickedExample(dialog)).toBe(2)
    expect(next.attributes('disabled')).toBeDefined()
    expect(dialog.get('[data-testid="workflow-example-count"]').text()).toBe('3 of 3')

    await previous.trigger('click')
    expect(pickedExample(dialog)).toBe(1)
    expect(dialog.findComponent(WorkflowResultPreview).props('media')?.url).toBe(EXAMPLES[1]?.url)
  })

  it('jumps to an example picked from the strip', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, media: EXAMPLES })

    await dialog.get('[data-testid="workflow-example-2"]').trigger('click')

    expect(pickedExample(dialog)).toBe(2)
    expect(dialog.get('[data-testid="workflow-example-2"]').attributes('aria-current')).toBe('true')
  })

  it('moves between examples with the left and right arrow keys', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, media: EXAMPLES })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }))
    await flushPromises()
    expect(pickedExample(dialog)).toBe(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true }))
    await flushPromises()
    expect(pickedExample(dialog)).toBe(0)
  })

  it('leaves the arrow keys to a text field that has focus', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, media: EXAMPLES })
    const field = document.createElement('input')
    document.body.append(field)

    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    )
    await flushPromises()

    expect(pickedExample(dialog)).toBe(0)
    field.remove()
  })

  it('shows the card picture when the example the page opens on cannot load', async () => {
    const card = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>'
    )}`
    const dialog = await mountDialog([LAB, CLOUD], {
      ...WORKFLOW,
      thumbnailUrl: card,
      media: [
        { url: 'data:image/png;base64,broken', kind: 'image' as const, width: 64, height: 64 },
        EXAMPLES[0]!
      ]
    })

    await vi.waitFor(() =>
      expect(dialog.find('[data-testid="workflow-result-media"]').exists()).toBe(false)
    )
    await flushPromises()
    expect(dialog.get('[data-testid="workflow-result-placeholder"]').attributes('src')).toBe(card)
    expect(dialog.find('[data-testid="workflow-result-unavailable"]').exists()).toBe(false)
  })

  it('says a picked example could not load instead of showing the card picture in its place', async () => {
    const card = `data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="red"/></svg>'
    )}`
    const dialog = await mountDialog([LAB, CLOUD], {
      ...WORKFLOW,
      thumbnailUrl: card,
      media: [
        EXAMPLES[0]!,
        { url: 'data:image/png;base64,broken', kind: 'image' as const, width: 64, height: 64 }
      ]
    })

    await dialog.get('[data-testid="workflow-example-1"]').trigger('click')

    await vi.waitFor(() =>
      expect(dialog.get('[data-testid="workflow-result-unavailable"]').text()).toBe(
        "This example couldn't load."
      )
    )
    expect(pickedExample(dialog)).toBe(1)
    expect(dialog.find('[data-testid="workflow-result-placeholder"]').exists()).toBe(false)
  })

  it('shows no example controls when there is only one picture', async () => {
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, media: EXAMPLES.slice(0, 1) })

    expect(dialog.find('[data-testid="workflow-examples"]').exists()).toBe(false)
  })

  it('lists each file with its size when the picked build lacks files', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    const list = dialog.get('[data-testid="workflow-needs-list"]').text()
    expect(list).toContain('ltx_fp8.safetensors')
    expect(list).toContain('33.7 GB')
  })

  it('lists the files even when the build has every file', async () => {
    const dialog = await mountDialog([LAB, CLOUD])

    expect(dialog.get('[data-testid="workflow-needs-list"]').text()).toContain(
      'ltx_fp8.safetensors'
    )
  })

  it('shows the first six files of a long list, then all of them on request', async () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      filename: `lora_${index}.safetensors`,
      directory: 'loras',
      sizeBytes: 100_000_000
    }))
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      models: many,
      missingByBuild: { lab: many.map(({ filename }) => `loras/${filename}`) }
    })
    const dialog = await mountDialog([LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')
    const rows = () => dialog.findAll('[data-testid="workflow-needs-list"] li')

    expect(rows().map((row) => row.text())).toHaveLength(7)
    expect(dialog.get('[data-testid="workflow-needs-show-all"]').text()).toBe('Show all 9 models')

    await dialog.get('[data-testid="workflow-needs-show-all"]').trigger('click')

    expect(rows()).toHaveLength(9)
    expect(dialog.find('[data-testid="workflow-needs-show-all"]').exists()).toBe(false)
    expect(document.activeElement, 'focus stays in the list once it grows').toBe(
      dialog.get('[data-testid="workflow-needs-list"]').element
    )
  })

  it('lists only the models, not the example input files that download with them', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      missingInputsByBuild: { lab: ['texture_fur.png'], sandbox: [], old: [] }
    })
    const dialog = await mountDialog([LAB, CLOUD])

    const list = dialog.get('[data-testid="workflow-needs-list"]').text()
    expect(list).toContain('ltx_fp8.safetensors')
    expect(list).not.toContain('leather_sofa.png')
    expect(list).not.toContain('texture_fur.png')
    expect(dialog.get('[data-testid="workflow-needs-state"]').text()).toBe('Downloaded · 34.0 GB')
  })
  it('downloads one missing file into the picked build, then marks it as there', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { lab: ['vae/ltx_vae.safetensors'], sandbox: [], old: [] }
    })
    let finish: (value: { downloaded: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')

    await dialog.get('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').trigger('click')

    expect(downloadCatalogWorkflowFile).toHaveBeenCalledExactlyOnceWith(
      'ltx',
      'lab',
      'selected-workspace',
      { directory: 'vae', filename: 'ltx_vae.safetensors' }
    )
    const list = () => dialog.get('[data-testid="workflow-needs-list"]')
    expect(list().find('[role="progressbar"]').exists()).toBe(true)
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').exists()
    ).toBe(false)

    catalogWorkflowNeeds.mockResolvedValue(NEEDS)
    finish({ downloaded: true })
    await flushPromises()

    expect(list().find('[role="progressbar"]').exists()).toBe(false)
    expect(list().findAll('svg[class*="lucide-check"]')).toHaveLength(2)
  })

  it('moves keyboard focus to the cancel button of the file it starts downloading', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    await pressWithKeyboard(dialog, 'workflow-needs-download-ltx_fp8.safetensors')

    expect(document.activeElement).toBe(
      dialog.get('[data-testid="workflow-needs-cancel-ltx_fp8.safetensors"]').element
    )
  })

  it('moves focus to the cancel button of the right row when two models share a file name', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      models: [
        { filename: 'shared.safetensors', directory: 'checkpoints', sizeBytes: 1_000 },
        { filename: 'shared.safetensors', directory: 'loras', sizeBytes: 2_000 }
      ],
      missingByBuild: {
        lab: [],
        sandbox: ['checkpoints/shared.safetensors', 'loras/shared.safetensors'],
        old: []
      }
    })
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    const rows = () => dialog.findAll('[data-testid="workflow-needs-list"] li')
    await rows()[0]
      .get('[data-testid="workflow-needs-download-shared.safetensors"]')
      .trigger('click')
    await flushPromises()

    const secondDownload = rows()[1].get(
      '[data-testid="workflow-needs-download-shared.safetensors"]'
    )
    ;(secondDownload.element as HTMLElement).focus()
    await secondDownload.trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(
      rows()[1].get('[data-testid="workflow-needs-cancel-shared.safetensors"]').element
    )
  })

  it('shows how far a downloading file has come in place of its size', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')

    fileProgress({
      id: 'ltx',
      build: 'lab',
      directory: 'diffusion_models',
      filename: 'ltx_fp8.safetensors',
      percent: 80
    })
    fileProgress({
      id: 'ltx',
      build: 'sandbox',
      directory: 'diffusion_models',
      filename: 'ltx_fp8.safetensors',
      percent: 42
    })
    await flushPromises()

    expect(dialog.get('[data-testid="workflow-needs-percent-ltx_fp8.safetensors"]').text()).toBe(
      '42%'
    )
  })

  it('says how many files are downloading and how big they are', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')

    expect(dialog.get('[data-testid="workflow-needs-state"]').text()).toBe(
      '1 downloading · 33.7 GB'
    )
    expect(dialog.find('[data-testid="workflow-needs-download-all"]').exists()).toBe(false)
    expect(
      dialog.get('[data-testid="catalog-workflow-action"]').attributes('disabled'),
      'Download and open would fetch the same file a second time'
    ).toBeDefined()
  })

  it('downloads every missing model from Download all, and moves focus to the downloading line', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      missingByBuild: NEEDS.missingByBuild,
      missingInputsByBuild: { lab: [], sandbox: ['texture_fur.png'], old: [] }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    expect(dialog.get('[data-testid="workflow-needs-download-all"]').text()).toBe(
      'Download all · 34.0 GB'
    )
    expect(
      getComputedStyle(dialog.get('[data-testid="workflow-needs-download-all"]').element)
        .textDecorationLine,
      'Download all reads as an action, like a link'
    ).toBe('underline')
    await pressWithKeyboard(dialog, 'workflow-needs-download-all')

    expect(downloadCatalogWorkflowFile.mock.calls.map(([, , , file]) => file.filename)).toEqual([
      'ltx_fp8.safetensors',
      'ltx_vae.safetensors'
    ])
    const state = dialog.get('[data-testid="workflow-needs-state"]')
    expect(state.text()).toBe('2 downloading · 34.0 GB')
    expect(document.activeElement).toBe(state.element)
  })

  it('keeps a download to its own build when another build is picked', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { lab: ['vae/ltx_vae.safetensors'], sandbox: ['vae/ltx_vae.safetensors'] }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').trigger('click')

    await pickTarget(dialog, 'local:lab')

    expect(dialog.find('[data-testid="workflow-needs-cancel-ltx_vae.safetensors"]').exists()).toBe(
      false
    )
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').exists()
    ).toBe(true)
    expect(dialog.get('[data-testid="workflow-needs-download-all"]').text()).toBe(
      'Download all · 300 MB'
    )
  })

  it('keeps the rows in place while files download, so a finished one does not jump', async () => {
    let finishFp8: (value: { downloaded: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockImplementation((_id, _build, _workspace, file) =>
      file.filename === 'ltx_fp8.safetensors'
        ? new Promise((resolve) => (finishFp8 = resolve))
        : new Promise(() => {})
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-all"]').trigger('click')

    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { ...NEEDS.missingByBuild, sandbox: ['vae/ltx_vae.safetensors'] }
    })
    const names = () =>
      dialog
        .findAll('[data-testid="workflow-needs-list"] li span[title]')
        .map((name) => name.text())
    const before = names()
    finishFp8({ downloaded: true })
    await flushPromises()

    expect(names()).toEqual(before)
  })

  it('keeps each build its own row order when downloads run on two builds', async () => {
    let finishFp8: (value: { downloaded: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockImplementation((_id, build, _workspace, file) =>
      build === 'sandbox' && file.filename === 'ltx_fp8.safetensors'
        ? new Promise((resolve) => (finishFp8 = resolve))
        : new Promise(() => {})
    )
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { ...NEEDS.missingByBuild, lab: ['vae/ltx_vae.safetensors'] }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')
    await pickTarget(dialog, 'local:lab')
    await dialog.get('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').trigger('click')
    await pickTarget(dialog, 'local:sandbox')

    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: {
        ...NEEDS.missingByBuild,
        lab: ['vae/ltx_vae.safetensors'],
        sandbox: ['vae/ltx_vae.safetensors']
      }
    })
    finishFp8({ downloaded: true })
    await flushPromises()

    expect(
      dialog
        .findAll('[data-testid="workflow-needs-list"] li span[title]')
        .map((name) => name.text())
    ).toEqual(['ltx_fp8.safetensors', 'ltx_vae.safetensors'])
  })

  it('keeps the newest file check when an older one answers last', async () => {
    const finishers = new Map<string, (value: { downloaded: true }) => void>()
    downloadCatalogWorkflowFile.mockImplementation(
      (_id, _build, _workspace, file) =>
        new Promise((resolve) => finishers.set(file.filename, resolve))
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-all"]').trigger('click')
    let answerOlderCheck: (value: CatalogWorkflowNeeds) => void = () => {}
    catalogWorkflowNeeds
      .mockReturnValueOnce(new Promise((resolve) => (answerOlderCheck = resolve)))
      .mockResolvedValueOnce({ ...NEEDS, missingByBuild: { ...NEEDS.missingByBuild, sandbox: [] } })

    finishers.get('ltx_fp8.safetensors')?.({ downloaded: true })
    await flushPromises()
    finishers.get('ltx_vae.safetensors')?.({ downloaded: true })
    await flushPromises()
    answerOlderCheck({
      ...NEEDS,
      missingByBuild: { ...NEEDS.missingByBuild, sandbox: ['vae/ltx_vae.safetensors'] }
    })
    await flushPromises()

    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').exists()
    ).toBe(false)
  })

  it('offers a retry when the newest file check fails while the list is loading', async () => {
    let finish: (value: { downloaded: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')
    catalogWorkflowNeeds
      .mockReturnValueOnce(new Promise(() => {}))
      .mockRejectedValueOnce(new Error('offline'))

    await dialog.setProps({ workspaceId: 'team-workspace' })
    finish({ downloaded: true })
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-needs-retry"]').exists()).toBe(true)
  })

  it('cancels a model download from its row, without calling it a failure', async () => {
    let finish: (value: { downloaded: false; cancelled: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')

    const cancel = dialog.get('[data-testid="workflow-needs-cancel-ltx_fp8.safetensors"]')
    expect(cancel.attributes('aria-label')).toBe('Cancel downloading ltx_fp8.safetensors')
    await cancel.trigger('click')

    expect(cancelCatalogWorkflowFile).toHaveBeenCalledExactlyOnceWith('ltx', 'sandbox', {
      directory: 'diffusion_models',
      filename: 'ltx_fp8.safetensors'
    })
    finish({ downloaded: false, cancelled: true })
    await flushPromises()

    expect(dialog.find('[data-testid="catalog-workflow-error"]').exists()).toBe(false)
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').exists()
    ).toBe(true)
  })

  it('moves focus back to the row when a cancelled download takes its cancel button away', async () => {
    let finish: (value: { downloaded: false; cancelled: true }) => void = () => {}
    downloadCatalogWorkflowFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await pressWithKeyboard(dialog, 'workflow-needs-download-ltx_fp8.safetensors')

    await dialog.get('[data-testid="workflow-needs-cancel-ltx_fp8.safetensors"]').trigger('click')
    finish({ downloaded: false, cancelled: true })
    await flushPromises()

    expect(document.activeElement).toBe(
      dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').element
    )
  })

  it('moves focus to the file list when the downloading line goes away', async () => {
    const finishers: Array<(value: { downloaded: true }) => void> = []
    downloadCatalogWorkflowFile.mockImplementation(
      () => new Promise((resolve) => finishers.push(resolve))
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await pressWithKeyboard(dialog, 'workflow-needs-download-all')

    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { ...NEEDS.missingByBuild, sandbox: [] }
    })
    for (const finish of finishers) finish({ downloaded: true })
    await flushPromises()

    expect(dialog.find('[data-testid="workflow-needs-state"]').text()).not.toContain('downloading')
    expect(document.activeElement).toBe(dialog.get('[data-testid="workflow-needs-list"]').element)
  })

  it('lists the missing files first for each build, even while another build downloads', async () => {
    downloadCatalogWorkflowFile.mockReturnValue(new Promise(() => {}))
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: {
        lab: ['diffusion_models/ltx_fp8.safetensors'],
        sandbox: ['vae/ltx_vae.safetensors'],
        old: []
      }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').trigger('click')

    await pickTarget(dialog, 'local:lab')

    expect(
      dialog
        .findAll('[data-testid="workflow-needs-list"] li span[title]')
        .map((name) => name.text())
    ).toEqual(['ltx_fp8.safetensors', 'ltx_vae.safetensors'])
  })

  it('names the file that did not download, with the reason', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { lab: ['vae/ltx_vae.safetensors'], sandbox: [], old: [] }
    })
    downloadCatalogWorkflowFile.mockResolvedValue({ downloaded: false, error: 'Disk is full' })
    const dialog = await mountDialog([LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')

    await dialog.get('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').trigger('click')
    await flushPromises()

    expect(dialog.text()).toContain("Couldn't download ltx_vae.safetensors. Disk is full")
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').exists()
    ).toBe(true)
  })

  it('shows no download failure that comes back after the workspace changed', async () => {
    let finish: (value: { downloaded: false; error: string }) => void = () => {}
    downloadCatalogWorkflowFile.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').trigger('click')

    await dialog.setProps({ workspaceId: 'team-workspace' })
    finish({ downloaded: false, error: 'Disk is full' })
    await flushPromises()

    expect(dialog.text()).not.toContain("Couldn't download ltx_fp8.safetensors")
  })

  it('offers no single-file download when Comfy Cloud is picked', async () => {
    catalogWorkflowNeeds.mockResolvedValue(MATERIAL_NEEDS)
    const dialog = await mountDialog([LAB, CLOUD])

    await pickTarget(dialog, 'cloud')

    expect(dialog.find('[data-testid^="workflow-needs-download-"]').exists()).toBe(false)
  })
  it('sizes the models still to download, leaving out the example input files', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      missingByBuild: { lab: [], sandbox: ['vae/ltx_vae.safetensors'], old: [] },
      missingInputsByBuild: { lab: [], sandbox: ['texture_fur.png'], old: [] }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    expect(dialog.get('[data-testid="workflow-needs-download-all"]').text()).toBe(
      'Download all · 300 MB'
    )
  })
  it('says no models are needed, not that nothing downloads, when only input files are needed', async () => {
    catalogWorkflowNeeds.mockResolvedValue({ ...MATERIAL_NEEDS, models: [] })
    const dialog = await mountDialog([LAB, CLOUD])

    expect(dialog.get('[data-testid="workflow-needs-summary"]').text()).toBe('No models needed')
    expect(dialog.find('[data-testid="workflow-needs-state"]').exists()).toBe(false)
  })
  it('says whether the example input files are downloaded, apart from the models', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      missingInputsByBuild: { lab: ['texture_fur.png'], sandbox: [], old: [] }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')

    const state = () => dialog.get('[data-testid="workflow-inputs-state"]')
    expect(state().text()).toBe('Needs download · 1 MB')
    expect(dialog.get('[data-testid="workflow-needs-state"]').text()).toBe('Downloaded · 34.0 GB')

    await pickTarget(dialog, 'local:sandbox')

    expect(state().text()).toBe('Downloaded · 2 MB')
    expect(state().classes()).toContain('text-success')
  })
  it('shows one tile per input file, named by its kind when there is no picture, as for an image of unknown size', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      inputs: [
        { filename: 'leather_sofa.png', mediaType: 'image', sizeBytes: null, previewUrl: PIXELS },
        { filename: 'texture_fur.png', mediaType: 'image', sizeBytes: null, previewUrl: PIXELS },
        { filename: 'voice.wav', mediaType: 'audio', sizeBytes: 300_000, previewUrl: PIXELS }
      ],
      inputs3d: 1
    })
    const dialog = await mountDialog([LAB, CLOUD])

    const inputs = dialog.get('[data-testid="workflow-inputs"]')
    expect(inputs.get('h3').text()).toBe('Inputs')
    expect(inputs.get('.tabular-nums').text()).toBe('4')
    expect(
      inputs.findAll('[data-testid="workflow-input-image"]').map((tile) => tile.text())
    ).toEqual(['Image', 'Image'])
    expect(inputs.find('[data-testid="workflow-input-preview"]').exists()).toBe(false)
    expect(inputs.get('[data-testid="workflow-input-audio"]').text()).toBe('Audio')
    expect(inputs.get('[data-testid="workflow-input-3d"]').text()).toBe('3D model')
    expect(inputs.find('[data-testid="workflow-input-video"]').exists()).toBe(false)
  })
  it('shows a picture of each sample image, and its name, resolution and size on hover', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      inputs: [
        {
          filename: 'leather_sofa.png',
          mediaType: 'image',
          sizeBytes: 800_000,
          previewUrl: PIXELS
        },
        { filename: 'voice.wav', mediaType: 'audio', sizeBytes: 300_000, previewUrl: PIXELS }
      ]
    })
    const dialog = await mountDialog([LAB, CLOUD])
    const tooltip = () => document.querySelector('.tooltip-bubble')?.textContent ?? ''

    const image = dialog.get('[data-testid="workflow-input-image"]')
    const preview = image.get<HTMLImageElement>('[data-testid="workflow-input-preview"]')
    expect(preview.attributes('alt')).toBe('leather_sofa.png')
    expect(image.text(), 'the picture says it is an image').toBe('')
    await expect.poll(() => preview.element.complete && preview.element.naturalWidth).toBe(3)

    await userEvent.hover(image.element)
    await expect.poll(tooltip).toContain('leather_sofa.png · 3 × 2 · 800 KB')
    await userEvent.unhover(image.element)
    await expect.poll(tooltip).toBe('')

    image.element.focus()
    await expect
      .poll(tooltip, { message: 'keyboard users get the same details' })
      .toContain('leather_sofa.png · 3 × 2 · 800 KB')

    const audio = dialog.get('[data-testid="workflow-input-audio"]')
    expect(audio.find('img').exists(), 'only images get a picture').toBe(false)
    expect(audio.text()).toBe('Audio')
    dialog.unmount()
  })

  it('names the kind instead of a picture when the sample image is too big or does not load', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      inputs: [
        {
          filename: 'huge.png',
          mediaType: 'image',
          sizeBytes: 5 * 1024 * 1024,
          previewUrl: PIXELS
        },
        {
          filename: 'gone.png',
          mediaType: 'image',
          sizeBytes: 800_000,
          previewUrl: 'data:image/png;base64,AAAA'
        }
      ]
    })
    const dialog = await mountDialog([LAB, CLOUD])
    const tiles = () => dialog.findAll('[data-testid="workflow-input-image"]')

    await expect.poll(() => tiles().map((tile) => tile.text())).toEqual(['Image', 'Image'])
    expect(dialog.find('[data-testid="workflow-input-preview"]').exists()).toBe(false)
  })

  it('leaves out the inputs section when the workflow takes no input files', async () => {
    catalogWorkflowNeeds.mockResolvedValue({ ...MATERIAL_NEEDS, inputs: [] })
    const dialog = await mountDialog([LAB, CLOUD])

    expect(dialog.find('[data-testid="workflow-inputs"]').exists()).toBe(false)
  })
  it('lists the files a build lacks first, so a long list never hides one behind the cut', async () => {
    const many = Array.from({ length: 8 }, (_, index) => ({
      filename: `lora_${index}.safetensors`,
      directory: 'loras',
      sizeBytes: 100_000_000
    }))
    catalogWorkflowNeeds.mockResolvedValue({
      ...MATERIAL_NEEDS,
      models: many,
      missingByBuild: { lab: ['loras/lora_7.safetensors'] },
      missingInputsByBuild: { lab: ['texture_fur.png'] }
    })
    const dialog = await mountDialog([LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')

    const names = dialog
      .findAll('[data-testid="workflow-needs-list"] li span[title]')
      .map((name) => name.text())
    expect(names[0], 'missing models lead, before any model in place').toBe('lora_7.safetensors')
    expect(names).toHaveLength(6)
  })

  it('marks no file as present when the build could not be checked', async () => {
    catalogWorkflowNeeds.mockResolvedValue({ ...MATERIAL_NEEDS, missingInputsByBuild: {} })
    const dialog = await mountDialog([LAB])

    const list = dialog.get('[data-testid="workflow-needs-list"]')
    expect(list.text()).toContain('ltx_fp8.safetensors')
    expect(list.find('svg[class*="lucide-check"]').exists()).toBe(false)
  })

  it('puts the build picker just above the buttons, and opens its list upward', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])

    const footer = dialog.get('footer')
    expect(footer.find('h3').exists(), 'the picker needs no Open in title by the buttons').toBe(
      false
    )
    const picker = footer.get('[data-testid="catalog-workflow-target"]')
    expect(picker.text(), 'screen readers still hear what the picker is for').toMatch(/^Open in/)
    const action = footer.get('[data-testid="catalog-workflow-action"]')
    expect(
      picker.element.compareDocumentPosition(action.element) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    picker.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()

    const list = onPage('catalog-workflow-target-local:lab').closest('[role="menu"]')
    expect(list?.getAttribute('data-side')).toBe('top')
  })

  it('fades the page out above the picker only while more of it is below', async () => {
    const dialog = await mountDialog([LAB, CLOUD])
    const content = dialog.get<HTMLElement>('[data-testid="catalog-workflow-content"]').element
    const fade = () => dialog.find('[data-testid="catalog-workflow-content-fade"]').exists()

    content.style.height = '120px'
    content.style.flex = 'none'
    await expect.poll(fade, { message: 'a short window cuts the page off' }).toBe(true)

    content.scrollTop = content.scrollHeight
    content.dispatchEvent(new Event('scroll'))
    await expect.poll(fade, { message: 'nothing is left below at the end' }).toBe(false)
  })

  it('opens the tutorial in the browser, not in a window of its own', async () => {
    const tutorialUrl = 'https://docs.comfy.org/tutorials/video/ltx'
    const dialog = await mountDialog([LAB, CLOUD], { ...WORKFLOW, tutorialUrl })
    const link = dialog.get('[data-testid="workflow-tutorial"]')
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })

    link.element.dispatchEvent(click)

    expect(link.attributes('target')).toBeUndefined()
    expect(click.defaultPrevented).toBe(true)
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(
      `${tutorialUrl}?utm_source=comfy_desktop&utm_medium=product&utm_campaign=workflow_dialog_tutorial`
    )
  })
})

describe('a workflow with a gated Hugging Face model', () => {
  const REPO = 'https://huggingface.co/Lightricks/LTX-2.3'
  const GATED_NEEDS: CatalogWorkflowNeeds = {
    ...NEEDS,
    models: [
      {
        filename: 'ltx_fp8.safetensors',
        directory: 'diffusion_models',
        sizeBytes: null,
        gatedRepoUrl: REPO
      },
      { filename: 'ltx_vae.safetensors', directory: 'vae', sizeBytes: 300_000_000 }
    ]
  }
  const HINT =
    'Note: 1 model is gated. To download it, sign in to Hugging Face and accept its license agreement.'

  function words(text: string): string {
    return text.replace(/\s+/g, ' ').trim()
  }

  beforeEach(() => {
    catalogWorkflowNeeds.mockResolvedValue(GATED_NEEDS)
  })

  it('marks the gated file, says what to do above the list, and leaves it out of Download all', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    expect(words(dialog.get('[data-testid="workflow-needs-gated-hint"]').text())).toBe(HINT)
    expect(dialog.get('[data-testid="workflow-needs-gated-ltx_fp8.safetensors"]').text()).toBe(
      'Gated'
    )
    expect(dialog.find('[data-testid="workflow-needs-gated-ltx_vae.safetensors"]').exists()).toBe(
      false
    )
    const getAccess = dialog.get('[data-testid="workflow-needs-get-access-ltx_fp8.safetensors"]')
    expect(getAccess.text()).toBe('Get access')
    expect(getAccess.attributes('aria-label')).toBe(
      'Get access to ltx_fp8.safetensors on Hugging Face'
    )
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').exists(),
      'a gated file has no download button that would only fail'
    ).toBe(false)
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_vae.safetensors"]').exists()
    ).toBe(true)
    expect(dialog.get('[data-testid="workflow-needs-download-all"]').text()).toBe(
      'Download all · 300 MB'
    )
  })

  it('says nothing about the gate for a build that already has the file', async () => {
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:lab')

    expect(dialog.find('[data-testid="workflow-needs-gated-hint"]').exists()).toBe(false)
    expect(
      dialog.find('[data-testid="workflow-needs-get-access-ltx_fp8.safetensors"]').exists()
    ).toBe(false)
  })

  it('opens Hugging Face from Get access, and checks the files again once that window closes', async () => {
    let closeWindow!: (opened: boolean) => void
    openCatalogModelAccess.mockReturnValue(
      new Promise<boolean>((resolve) => (closeWindow = resolve))
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    const checks = catalogWorkflowNeeds.mock.calls.length

    await dialog
      .get('[data-testid="workflow-needs-get-access-ltx_fp8.safetensors"]')
      .trigger('click')
    expect(openCatalogModelAccess).toHaveBeenCalledExactlyOnceWith(REPO)
    expect(catalogWorkflowNeeds, 'the window is still open').toHaveBeenCalledTimes(checks)

    catalogWorkflowNeeds.mockResolvedValue(NEEDS)
    closeWindow(true)
    await flushPromises()

    expect(catalogWorkflowNeeds).toHaveBeenCalledTimes(checks + 1)
    expect(dialog.find('[data-testid="workflow-needs-gated-hint"]').exists()).toBe(false)
    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').exists(),
      'with access granted the file downloads like any other'
    ).toBe(true)
  })

  it.each([
    {
      how: 'answers that no window opened',
      setUp: () => openCatalogModelAccess.mockResolvedValue(false)
    },
    {
      how: 'fails',
      setUp: () => openCatalogModelAccess.mockRejectedValue(new Error('no host window'))
    }
  ])('says the Hugging Face page did not open when the bridge $how', async ({ setUp }) => {
    setUp()
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    const checks = catalogWorkflowNeeds.mock.calls.length

    await dialog
      .get('[data-testid="workflow-needs-get-access-ltx_fp8.safetensors"]')
      .trigger('click')
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      "Couldn't open the Hugging Face page"
    )
    expect(catalogWorkflowNeeds, 'nothing changed without the window').toHaveBeenCalledTimes(checks)
  })

  it('moves focus to the file’s download button once access is granted and Get access goes away', async () => {
    let closeWindow!: (opened: boolean) => void
    openCatalogModelAccess.mockReturnValue(
      new Promise<boolean>((resolve) => (closeWindow = resolve))
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await pressWithKeyboard(dialog, 'workflow-needs-get-access-ltx_fp8.safetensors')

    catalogWorkflowNeeds.mockResolvedValue(NEEDS)
    closeWindow(true)
    await flushPromises()

    expect(document.activeElement).toBe(
      dialog.get('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').element
    )
  })

  it('moves focus to the file list once access is granted and the file needs no download', async () => {
    let closeWindow!: (opened: boolean) => void
    openCatalogModelAccess.mockReturnValue(
      new Promise<boolean>((resolve) => (closeWindow = resolve))
    )
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await pressWithKeyboard(dialog, 'workflow-needs-get-access-ltx_fp8.safetensors')

    catalogWorkflowNeeds.mockResolvedValue({
      ...NEEDS,
      missingByBuild: { ...NEEDS.missingByBuild, sandbox: ['vae/ltx_vae.safetensors'] }
    })
    closeWindow(true)
    await flushPromises()

    expect(
      dialog.find('[data-testid="workflow-needs-download-ltx_fp8.safetensors"]').exists()
    ).toBe(false)
    expect(document.activeElement).toBe(dialog.get('[data-testid="workflow-needs-list"]').element)
  })

  it('starts nothing from Download and open while a file is gated, and points to Get access', async () => {
    const dialogs = useDialogs()
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-testid')).toBe('catalog-workflow-target')
    )

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    expect(downloadCatalogWorkflowFile).not.toHaveBeenCalled()
    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      'A model here is gated. Use Get access to sign in to Hugging Face and accept its license agreement, then try again.'
    )
    expect(document.activeElement?.getAttribute('data-testid')).toBe(
      'workflow-needs-get-access-ltx_fp8.safetensors'
    )

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    expect(dialogs.state.kind, 'no download to confirm when nothing would download').not.toBe(
      'confirm'
    )
    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
  })

  it('opens the full list when the gated file is past the first rows, and points to its Get access', async () => {
    const open = Array.from({ length: 6 }, (_, index) => ({
      filename: `open-${index}.safetensors`,
      directory: 'checkpoints',
      sizeBytes: 1_000_000
    }))
    catalogWorkflowNeeds.mockResolvedValue({
      ...GATED_NEEDS,
      models: [...open, GATED_NEEDS.models[0]!, GATED_NEEDS.models[1]!],
      missingByBuild: {
        ...GATED_NEEDS.missingByBuild,
        sandbox: [
          ...open.map(({ directory, filename }) => `${directory}/${filename}`),
          'diffusion_models/ltx_fp8.safetensors',
          'vae/ltx_vae.safetensors'
        ]
      }
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')
    await vi.waitFor(() =>
      expect(document.activeElement?.getAttribute('data-testid')).toBe('catalog-workflow-target')
    )
    expect(
      dialog.find('[data-testid="workflow-needs-get-access-ltx_fp8.safetensors"]').exists(),
      'the gated file starts below the cut'
    ).toBe(false)

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(launchCatalogWorkflow).not.toHaveBeenCalled()
    expect(document.activeElement?.getAttribute('data-testid')).toBe(
      'workflow-needs-get-access-ltx_fp8.safetensors'
    )
  })

  it('counts every gated file in the message', async () => {
    catalogWorkflowNeeds.mockResolvedValue({
      ...GATED_NEEDS,
      models: GATED_NEEDS.models.map((model) => ({ ...model, gatedRepoUrl: REPO }))
    })
    const dialog = await mountDialog([SANDBOX, LAB, CLOUD])
    await pickTarget(dialog, 'local:sandbox')

    expect(words(dialog.get('[data-testid="workflow-needs-gated-hint"]').text())).toBe(
      'Note: 2 models are gated. To download them, sign in to Hugging Face and accept their license agreements.'
    )
    expect(dialog.find('[data-testid="workflow-needs-download-all"]').exists()).toBe(false)

    await dialog.get('[data-testid="catalog-workflow-action"]').trigger('click')
    await flushPromises()

    expect(dialog.get('[data-testid="catalog-workflow-error"]').text()).toBe(
      '2 models here are gated. Use Get access to sign in to Hugging Face and accept their license agreements, then try again.'
    )
  })
})
