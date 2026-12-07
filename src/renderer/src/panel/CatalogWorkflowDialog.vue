<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  useEventListener,
  useLocalStorage,
  useMutationObserver,
  useOnline,
  useResizeObserver
} from '@vueuse/core'
import {
  AudioLines,
  BookOpen,
  Box,
  Check,
  ChevronDown,
  CircleCheck,
  Cloud,
  Download,
  Image,
  Laptop,
  LoaderCircle,
  Video,
  X
} from '@lucide/vue'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import Spinner from '@comfyorg/design-system/spinner/Spinner'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import DesktopDialogSurface from '../components/ui/DesktopDialogSurface.vue'
import Tooltip from '../components/ui/Tooltip.vue'
import type { LocalBuildVersions } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowCompatibility'
import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import { buildProgressOf, useConfirmStopTask } from '../composables/useBuildProgress'
import { useDialogs } from '../composables/useDialogs'
import { useQuickUpdate } from '../composables/useQuickUpdate'
import { openInstallManager } from '../lib/openInstallManager'
import { emitTelemetryAction } from '../lib/telemetry'
import { useAuthStore } from '../stores/authStore'
import { useProgressStore } from '../stores/progressStore'
import { useSessionStore } from '../stores/sessionStore'
import type {
  CatalogWorkflow,
  CatalogWorkflowFile,
  CatalogWorkflowInput,
  CatalogWorkflowModel,
  CatalogWorkflowNeeds,
  Installation
} from '../types/ipc'
import type { TemplatePage } from './exploreWorkflows'
import CatalogWorkflowPreview from './CatalogWorkflowPreview.vue'
import { useBuildMenuHost } from './home/useBuildMenu'
import { formatBytes, useWorkflowLabels } from './useWorkflowLabels'
import {
  bestChoice,
  isRunWhere,
  knownBytes,
  missingFiles,
  modelKey,
  prefersCloud,
  targetChoices,
  type RunWhere,
  type TargetChoice
} from './workflowTargets'

const CAPTION = 'm-0 text-xs font-medium tracking-[0.08em] text-subtle-foreground uppercase'
const BOX = 'rounded-[10px] bg-card'
const LAST_RUN_WHERE_KEY = 'comfy.desktop.workflows.lastRunWhere'

const props = defineProps<{
  workflow: CatalogWorkflow
  installations: Installation[]
  workspaceId: string
  fromPage: TemplatePage
}>()

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const labels = useWorkflowLabels()
const authStore = useAuthStore()
const sessionStore = useSessionStore()
const progressStore = useProgressStore()
const buildMenuHost = useBuildMenuHost()
const updateRequests = ref(new Map<string, number>())
const updateStarts = new Map<string, number>()
let picks = 0
let workspaceChanges = 0
const { runQuickUpdate } = useQuickUpdate({
  onShowProgress: (opts) => {
    const picksAtStart = updateStarts.get(opts.installationId)
    updateStarts.delete(opts.installationId)
    if (picksAtStart !== undefined) {
      updateRequests.value = new Map(updateRequests.value).set(opts.installationId, picksAtStart)
    }
    void buildMenuHost.showProgress(opts)
  },
  onUnavailable: (inst) => openInstallManager(inst, { initialTab: 'update' })
})
const confirmStopTask = useConfirmStopTask()
const online = useOnline()

const versions = ref<LocalBuildVersions>({})
const loadedNeeds = ref<CatalogWorkflowNeeds | null | undefined>(undefined)
const cloudFirst = ref<boolean | undefined>(window.api.platform === 'darwin' ? true : undefined)
const pickedKey = ref<string | null>(null)

function pick(key: string | null): void {
  picks++
  pickedKey.value = key
}
const pending = ref(false)
const openingWithoutFiles = ref(false)
const launchedBuild = ref<Installation | null>(null)
const error = ref('')
const aboutOpen = ref(false)
const pickerOpen = ref(false)
const showAllFiles = ref(false)
const lastRunWhere = useLocalStorage<string>(LAST_RUN_WHERE_KEY, '')

const tutorialHost = computed(() =>
  props.workflow.tutorialUrl ? new URL(props.workflow.tutorialUrl).hostname : ''
)
const tutorialLink = computed(() =>
  props.workflow.tutorialUrl
    ? productLink(props.workflow.tutorialUrl, 'workflow_dialog_tutorial')
    : null
)

const hasDetails = computed(
  () =>
    Boolean(props.workflow.author) ||
    props.workflow.models.length > 0 ||
    Boolean(props.workflow.minComfyUIVersion) ||
    tutorialLink.value !== null
)
const about = computed(() => props.workflow.longDescription ?? props.workflow.description)
const partnerOnly = computed(
  () => props.workflow.license === 'partner' && !props.workflow.canOpenLocal
)
const pageContent = ref<HTMLElement | null>(null)
const contentBelow = ref(false)
function measureContentBelow(): void {
  const element = pageContent.value
  contentBelow.value =
    !!element && element.scrollHeight - element.scrollTop - element.clientHeight > 1
}
useEventListener(pageContent, 'scroll', measureContentBelow, { passive: true })
useResizeObserver(pageContent, measureContentBelow)
useMutationObserver(pageContent, measureContentBelow, {
  childList: true,
  subtree: true,
  characterData: true
})
const aboutText = ref<HTMLElement | null>(null)
const aboutOverflows = ref(false)
useResizeObserver(aboutText, () => {
  const element = aboutText.value
  if (element && !aboutOpen.value) {
    aboutOverflows.value = element.scrollHeight > element.clientHeight + 1
  }
})

function choicesWith(knownNeeds: CatalogWorkflowNeeds | null | undefined): TargetChoice[] {
  return targetChoices({
    workflow: props.workflow,
    installations: props.installations,
    versions: versions.value,
    needs: knownNeeds,
    isRunning: (id) => sessionStore.isRunning(id),
    signedIn: authStore.isSignedIn,
    online: online.value
  })
}
const lastWhere = computed(() => (isRunWhere(lastRunWhere.value) ? lastRunWhere.value : null))
const waitingForMachine = computed(() => {
  if (cloudFirst.value !== undefined || pickedKey.value !== null) return false
  const all = choicesWith(loadedNeeds.value)
  return bestChoice(all, lastWhere.value, true)?.key !== bestChoice(all, lastWhere.value)?.key
})
const needs = computed(() => (waitingForMachine.value ? undefined : loadedNeeds.value))
const choices = computed(() => choicesWith(needs.value))
const selected = computed<TargetChoice | null>(
  () =>
    choices.value.find((choice) => choice.key === pickedKey.value && !choice.disabled) ??
    bestChoice(choices.value, lastWhere.value, cloudFirst.value === true)
)

const models = computed(() => needs.value?.models ?? [])
const inputs = computed(() => needs.value?.inputs ?? [])
const INPUT_KINDS = [
  { mediaType: 'image', icon: Image },
  { mediaType: 'video', icon: Video },
  { mediaType: 'audio', icon: AudioLines },
  { mediaType: '3d', icon: Box }
] as const
const inputCounts = computed<Record<(typeof INPUT_KINDS)[number]['mediaType'], number>>(() => {
  if (!needs.value?.graph) {
    const listed = props.workflow.inputKinds ?? {}
    return {
      image: listed.image ?? 0,
      video: listed.video ?? 0,
      audio: listed.audio ?? 0,
      '3d': listed['3d'] ?? 0
    }
  }
  return {
    image: inputs.value.filter((input) => input.mediaType === 'image').length,
    video: inputs.value.filter((input) => input.mediaType === 'video').length,
    audio: inputs.value.filter((input) => input.mediaType === 'audio').length,
    '3d': needs.value.inputs3d
  }
})
const inputCount = computed(() =>
  Object.values(inputCounts.value).reduce((total, count) => total + count, 0)
)
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024
const failedPreviews = ref<ReadonlySet<string>>(new Set())
const previewResolutions = ref<Readonly<Record<string, string>>>({})
const inputTiles = computed(() =>
  INPUT_KINDS.flatMap(({ mediaType, icon }) => {
    const files = inputs.value.filter((input) => input.mediaType === mediaType)
    return Array.from({ length: inputCounts.value[mediaType] }, (_, index) => {
      const file = files[index] ?? null
      return {
        key: file?.filename ?? `${mediaType}-${index}`,
        mediaType,
        icon,
        label: t(`workflowLaunch.needs.input.${mediaType}`),
        filename: file?.filename ?? null,
        loading: mediaType === 'image' && needsLoading.value,
        previewUrl: file ? previewUrlOf(file) : null,
        details: file ? inputDetails(file) : undefined
      }
    })
  })
)

function previewUrlOf(file: CatalogWorkflowInput): string | null {
  const small = file.sizeBytes !== null && file.sizeBytes <= MAX_PREVIEW_BYTES
  return file.mediaType === 'image' && small && !failedPreviews.value.has(file.filename)
    ? file.previewUrl
    : null
}

function inputDetails(file: CatalogWorkflowInput): string {
  const size = file.sizeBytes === null ? null : formatBytes(file.sizeBytes)
  return [file.filename, previewResolutions.value[file.filename], size]
    .filter((part) => !!part)
    .join(' · ')
}

function rememberResolution(filename: string | null, event: Event): void {
  const image = event.currentTarget
  if (!filename || !(image instanceof HTMLImageElement)) return
  previewResolutions.value = {
    ...previewResolutions.value,
    [filename]: `${image.naturalWidth} × ${image.naturalHeight}`
  }
}

function dropPreview(filename: string | null): void {
  if (filename) failedPreviews.value = new Set([...failedPreviews.value, filename])
}
const placeKnown = computed(() => !waitingForMachine.value)
const shown = computed(() =>
  placeKnown.value ? (selected.value ?? choices.value[0] ?? null) : null
)
const missingBytes = computed(() =>
  selected.value ? knownBytes(missingFiles(selected.value)) : null
)

function updateProgress(choice: TargetChoice): ReturnType<typeof buildProgressOf> {
  if (choice.where !== 'local') return null
  const progress = buildProgressOf(progressStore, choice.build.id)
  return progress?.kind === 'update' ? progress : null
}

function canUpdate(choice: TargetChoice): boolean {
  return choice.updateTo !== null && !updateProgress(choice)
}

function updatingLabel(progress: NonNullable<ReturnType<typeof buildProgressOf>>): string {
  return progress.percent === null
    ? t('updateProgress.status')
    : t('updateProgress.tileStatus', { percent: progress.percent })
}

function choiceStatus(choice: TargetChoice): string {
  const updating = updateProgress(choice)
  if (updating) return updatingLabel(updating)
  switch (choice.state) {
    case 'outdated':
      return t('workflowLaunch.status.outdated', {
        version: props.workflow.minComfyUIVersion ?? ''
      })
    case 'not-on-cloud':
      return t('workflowLaunch.status.notOnCloud')
    case 'offline':
      return t('workflowLaunch.status.offline')
    case 'signed-out':
      return t('workflowLaunch.status.signedOut')
    case 'cloud-ready':
      return t('workflowLaunch.status.cloudReady')
  }
  const run = choice.running
    ? t('workflowLaunch.status.running')
    : t('workflowLaunch.status.stopped')
  if (choice.state === 'checking') return `${run} · ${t('workflowLaunch.status.checking')}`
  if (choice.state === 'unchecked') return `${run} · ${t('workflowLaunch.status.unchecked')}`
  if (choice.state === 'ready') return `${run} · ${t('workflowLaunch.status.everyFile')}`
  const count = missingFiles(choice).length
  return `${run} · ${t('workflowLaunch.status.missing', { count }, count)}`
}

function choiceSize(choice: TargetChoice): string | null {
  const bytes = choice.state === 'missing' ? knownBytes(missingFiles(choice)) : null
  return bytes === null ? null : formatBytes(bytes)
}

const needsLoading = computed(() => needs.value === undefined && !partnerOnly.value)

const needsSummary = computed(() => {
  if (partnerOnly.value) return t('workflowLaunch.needs.partner')
  if (needs.value === undefined) return null
  if (needs.value === null) return t('workflowLaunch.needs.failed')
  return models.value.length > 0 ? null : t('workflowLaunch.needs.none')
})

type FilesState = 'installed' | 'downloads' | 'cloud'

function filesState(lacked: readonly unknown[] | undefined): FilesState | null {
  const choice = selected.value
  if (!choice) return null
  if (choice.where === 'cloud') return 'cloud'
  if (choice.state !== 'missing' && choice.state !== 'ready') return null
  return lacked && lacked.length > 0 ? 'downloads' : 'installed'
}

function filesStateLine(
  state: FilesState | null,
  files: readonly { sizeBytes: number | null }[],
  lacked: readonly { sizeBytes: number | null }[]
): string {
  const bytes = knownBytes(state === 'downloads' ? lacked : files)
  return [
    state ? t(`workflowLaunch.needs.state.${state}`) : null,
    state === 'cloud' || bytes === null ? null : formatBytes(bytes)
  ]
    .filter((part) => part !== null)
    .join(' · ')
}

const needsState = computed(() =>
  models.value.length > 0 ? filesState(selected.value?.missing) : null
)
const needsStateLine = computed(() =>
  models.value.length > 0
    ? filesStateLine(needsState.value, models.value, selected.value?.missing ?? [])
    : null
)
const inputsState = computed(() =>
  inputs.value.length > 0 ? filesState(selected.value?.missingInputs) : null
)
const inputsStateLine = computed(() =>
  inputs.value.length > 0
    ? filesStateLine(inputsState.value, inputs.value, selected.value?.missingInputs ?? [])
    : null
)

function modelMissing(wanted: CatalogWorkflowModel): boolean {
  const key = modelKey(wanted)
  return selected.value?.missing.some((model) => modelKey(model) === key) ?? false
}

interface ModelRow {
  key: string
  file: CatalogWorkflowFile
  filename: string
  sizeBytes: number | null
  missing: boolean
  gatedRepoUrl: string | null
}

const frozenOrders = ref<ReadonlyMap<string, readonly string[]>>(new Map())

const modelRows = computed<ModelRow[]>(() => {
  const rows = models.value.map((model) => {
    const missing = modelMissing(model)
    return {
      key: modelKey(model),
      file: { directory: model.directory, filename: model.filename },
      filename: model.filename,
      sizeBytes: model.sizeBytes,
      missing,
      gatedRepoUrl: missing ? (model.gatedRepoUrl ?? null) : null
    }
  })
  const order = selected.value ? frozenOrders.value.get(selected.value.key) : undefined
  if (order) return rows.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
  return [...rows.filter((row) => row.missing), ...rows.filter((row) => !row.missing)]
})

const downloads = ref<ReadonlySet<string>>(new Set())
const percents = ref<ReadonlyMap<string, number>>(new Map())

function downloadKey(build: string, row: ModelRow): string {
  return `${build}\u0000${row.key}`
}

function markDownloading(key: string, downloading: boolean): void {
  const next = new Set(downloads.value)
  if (downloading) next.add(key)
  else next.delete(key)
  downloads.value = next
  if (!downloading) notePercent(key, null)
}

function notePercent(key: string, percent: number | null): void {
  const next = new Map(percents.value)
  if (percent === null) next.delete(key)
  else next.set(key, percent)
  percents.value = next
}

function rowProgress(row: ModelRow): number | null {
  const choice = selected.value
  if (choice?.where !== 'local' || !isDownloading(row)) return null
  return percents.value.get(downloadKey(choice.build.id, row)) ?? null
}

const stopProgress = window.api.onCatalogWorkflowFileProgress((progress) => {
  if (progress.id !== props.workflow.id) return
  const key = `${progress.build}\u0000${modelKey(progress)}`
  if (downloads.value.has(key)) notePercent(key, progress.percent)
})
onBeforeUnmount(stopProgress)

watch(
  () => selected.value?.key,
  () => {
    if (downloads.value.size === 0) frozenOrders.value = new Map()
  }
)

function isDownloading(row: ModelRow): boolean {
  const choice = selected.value
  return choice?.where === 'local' && downloads.value.has(downloadKey(choice.build.id, row))
}

const downloadingRows = computed(() => modelRows.value.filter(isDownloading))

function isGated(row: ModelRow): boolean {
  return row.gatedRepoUrl !== null && !isDownloading(row)
}

const gatedRows = computed(() =>
  selected.value?.where === 'local' ? modelRows.value.filter(isGated) : []
)

const downloadableRows = computed(() =>
  selected.value?.where === 'local'
    ? modelRows.value.filter((row) => row.missing && !isDownloading(row) && !isGated(row))
    : []
)

async function getAccess(row: ModelRow): Promise<void> {
  if (!row.gatedRepoUrl) return
  error.value = ''
  const opened = await window.api.openCatalogModelAccess(row.gatedRepoUrl).catch(() => false)
  if (!opened) {
    error.value = t('workflowLaunch.needs.accessFailed')
    return
  }
  const focused = document.activeElement
  await refreshNeeds()
  await nextTick()
  if (focused instanceof HTMLElement && !focused.isConnected) {
    ;(rowButton('download', row) ?? needsList.value)?.focus()
  }
}

function gatedRefusal(count: number): string {
  return count === 1 ? t('workflowLaunch.gatedModel') : t('workflowLaunch.gatedModels', { count })
}

const gatedHint = computed(() =>
  t('workflowLaunch.needs.gatedHint', { count: gatedRows.value.length }, gatedRows.value.length)
)

async function pointToGetAccess(): Promise<void> {
  error.value = gatedRefusal(gatedRows.value.length)
  const first = gatedRows.value[0]
  if (!first) return
  if (!shownRows.value.includes(first)) showAllFiles.value = true
  await nextTick()
  rowButton('get-access', first)?.focus()
}

async function refreshNeeds(): Promise<void> {
  const request = ++needsRequest
  const fresh = await window.api.catalogWorkflowNeeds(props.workflow.id).catch(() => null)
  if (request !== needsRequest) return
  if (fresh || loadedNeeds.value === undefined) loadedNeeds.value = fresh
}

async function downloadFile(row: ModelRow): Promise<void> {
  const choice = selected.value
  if (choice?.where !== 'local' || isDownloading(row)) return
  const key = downloadKey(choice.build.id, row)
  if (!frozenOrders.value.has(choice.key)) {
    frozenOrders.value = new Map(frozenOrders.value).set(
      choice.key,
      modelRows.value.map(({ key: rowKey }) => rowKey)
    )
  }
  markDownloading(key, true)
  error.value = ''
  const workspaceAtStart = workspaceChanges
  try {
    const result = await window.api
      .downloadCatalogWorkflowFile(props.workflow.id, choice.build.id, props.workspaceId, row.file)
      .catch(() => ({ downloaded: false as const, error: t('workflowLaunch.fileDownloadFailed') }))
    if ('error' in result && workspaceChanges === workspaceAtStart) {
      error.value = t('workflowLaunch.needs.downloadFailedNamed', {
        name: row.filename,
        reason: result.error
      })
    }
    await refreshNeeds()
  } finally {
    const focused = document.activeElement
    markDownloading(key, false)
    await nextTick()
    if (focused instanceof HTMLElement && !focused.isConnected) {
      ;(rowButton('download', row) ?? needsList.value)?.focus()
    }
  }
}

function rowButton(kind: 'download' | 'cancel' | 'get-access', row: ModelRow): HTMLElement | null {
  const rowItem = needsList.value?.querySelector(`[data-row-key="${CSS.escape(row.key)}"]`)
  return (
    rowItem?.querySelector<HTMLElement>(
      `[data-testid="workflow-needs-${kind}-${CSS.escape(row.filename)}"]`
    ) ?? null
  )
}

const downloadingStatus = ref<HTMLElement | null>(null)

async function downloadFromRow(row: ModelRow): Promise<void> {
  const download = downloadFile(row)
  await nextTick()
  rowButton('cancel', row)?.focus()
  await download
}

async function downloadAllFiles(): Promise<void> {
  const started = downloadableRows.value.map(downloadFile)
  await nextTick()
  downloadingStatus.value?.focus()
  await Promise.all(started)
}

function cancelFileDownload(row: ModelRow): void {
  const choice = selected.value
  if (choice?.where !== 'local') return
  void window.api.cancelCatalogWorkflowFile(props.workflow.id, choice.build.id, row.file)
}

function withSize(label: string, rows: readonly ModelRow[]): string {
  const bytes = knownBytes(rows)
  return bytes === null ? label : `${label} · ${formatBytes(bytes)}`
}

const downloadAllLabel = computed(() =>
  withSize(t('workflowLaunch.needs.downloadAll'), downloadableRows.value)
)

const downloadingLine = computed(() =>
  withSize(
    t('workflowLaunch.needs.downloadingCount', { count: downloadingRows.value.length }),
    downloadingRows.value
  )
)

const needsList = ref<HTMLElement | null>(null)

async function showAllFilesInList(): Promise<void> {
  showAllFiles.value = true
  await nextTick()
  needsList.value?.focus()
}

const FILES_SHOWN = 6
const fileCount = computed(() => modelRows.value.length)
const filesCut = computed(() => !showAllFiles.value && fileCount.value > FILES_SHOWN + 1)
const shownRows = computed(() =>
  filesCut.value ? modelRows.value.slice(0, FILES_SHOWN) : modelRows.value
)

const action = computed<{ label: string; disabled: boolean; run: () => void }>(() => {
  const choice = selected.value
  if (!placeKnown.value) return { label: t('common.loading'), disabled: true, run: () => {} }
  if (!choice) return { label: t('workflowLaunch.openHub'), disabled: false, run: openOnHub }
  if (choice.where === 'cloud') {
    if (choice.state === 'signed-out') {
      return { label: t('workflowLaunch.action.logIn'), disabled: false, run: logIn }
    }
    return {
      label: t('workflowLaunch.action.openInCloud'),
      disabled: choice.state === 'offline',
      run: () => void launch(choice)
    }
  }
  if (choice.state === 'missing') {
    return {
      label: t('workflowLaunch.action.downloadAndOpen'),
      disabled: downloadingRows.value.length > 0,
      run: () => void (gatedRows.value.length > 0 ? pointToGetAccess() : launch(choice))
    }
  }
  return {
    label: t('workflowLaunch.action.open'),
    disabled: choice.state === 'checking' || choice.state === 'unchecked',
    run: () => void launch(choice)
  }
})

const skipDownloadChoice = computed(() => {
  const choice = selected.value
  return choice?.where === 'local' && choice.state === 'missing' ? choice : null
})

const downloadTooltip = computed(() => {
  const choice = skipDownloadChoice.value
  if (!choice) return undefined
  const count = missingFiles(choice).length
  return missingBytes.value === null
    ? t('workflowLaunch.tooltip.downloadFiles', { count, name: choice.build.name }, count)
    : t('workflowLaunch.tooltip.downloadBytes', {
        size: formatBytes(missingBytes.value).replace(' ', '\u00a0'),
        name: choice.build.name
      })
})

const startingBuildName = computed(() => {
  const build = launchedBuild.value
  if (!build || sessionStore.isRunning(build.id) || !sessionStore.isLaunching(build.id)) return null
  return build.name
})

const pendingLabel = computed(() =>
  startingBuildName.value === null
    ? t('workflowLaunch.opening')
    : t('workflowLaunch.startingBuild', { name: startingBuildName.value })
)

const note = computed(() => {
  if (startingBuildName.value !== null) return t('workflowLaunch.note.opensWhenReady')
  const choice = selected.value
  if (!choice) return t('workflowLaunch.noTarget')
  if (choice.state === 'signed-out') return t('workflowLaunch.note.freeCredits')
  if (choice.state === 'offline') return t('workflowLaunch.note.offline')
  return ''
})

let needsRequest = 0
let versionsRequest = 0

async function loadNeeds(): Promise<void> {
  const request = ++needsRequest
  loadedNeeds.value = undefined
  const loaded = await window.api.catalogWorkflowNeeds(props.workflow.id).catch(() => null)
  if (request === needsRequest) loadedNeeds.value = loaded
}

type VersionsRead = 'loaded' | 'failed' | 'superseded'

function updateRunning(id: string): boolean {
  return progressStore.operations.get(id)?.finished === false
}

function versionsOfRunningUpdates(): LocalBuildVersions {
  return Object.fromEntries(
    Object.entries(versions.value).filter(
      ([id]) => updateRequests.value.has(id) && updateRunning(id)
    )
  )
}

let newestVersionsRead: Promise<VersionsRead> = Promise.resolve('loaded')

function loadVersions({ keepOnError = false } = {}): Promise<VersionsRead> {
  const request = ++versionsRequest
  newestVersionsRead = window.api
    .catalogLocalBuildVersions()
    .catch(() => null)
    .then((loaded) => {
      if (request !== versionsRequest) return 'superseded'
      if (loaded) {
        versions.value = { ...versionsOfRunningUpdates(), ...loaded }
        return 'loaded'
      }
      if (!keepOnError) versions.value = {}
      return 'failed'
    })
  return newestVersionsRead
}

async function newestVersions(read: Promise<VersionsRead>): Promise<VersionsRead> {
  let result = await read
  while (result === 'superseded') result = await newestVersionsRead
  return result
}

async function loadMachine(): Promise<void> {
  if (cloudFirst.value !== undefined) return
  const machine = await Promise.resolve()
    .then(() => window.api.catalogMachine())
    .catch(() => null)
  cloudFirst.value = prefersCloud(machine)
}

function loadBuildDetails(): void {
  void loadNeeds()
  void loadVersions()
  void loadMachine()
}

function rememberRunWhere(where: RunWhere): void {
  try {
    window.localStorage.setItem(LAST_RUN_WHERE_KEY, where)
  } catch {}
}

async function launch(
  choice: TargetChoice,
  downloadMissing = choice.state === 'missing'
): Promise<void> {
  if (pending.value) return
  emitTelemetryAction('comfy.desktop.templates.open', {
    template_id: props.workflow.id,
    from_page: props.fromPage,
    where: choice.where,
    download: downloadMissing,
    missing_files: choice.where === 'local' ? missingFiles(choice).length : 0
  })
  pick(choice.key)
  pending.value = true
  openingWithoutFiles.value = !downloadMissing && choice.state === 'missing'
  launchedBuild.value = choice.where === 'local' ? choice.build : null
  error.value = ''
  try {
    const target =
      choice.where === 'cloud'
        ? ({ where: 'cloud' } as const)
        : ({ where: 'local', build: choice.build.id } as const)
    const result = await window.api.launchCatalogWorkflow(
      props.workflow.id,
      target,
      props.workspaceId,
      { downloadMissing }
    )
    if (result.opened) {
      rememberRunWhere(choice.where)
      emit('close')
    } else {
      if (!('dismissed' in result)) error.value = result.error || t('workflowLaunch.openFailed')
      if (downloadMissing) void loadNeeds()
    }
  } catch {
    error.value = t('workflowLaunch.openFailed')
  } finally {
    pending.value = false
    openingWithoutFiles.value = false
    launchedBuild.value = null
  }
}

function updateBuild(choice: TargetChoice): void {
  const workspaceAtStart = workspaceChanges
  error.value = ''
  updateStarts.set(choice.build.id, picks)
  runQuickUpdate(choice.build).catch(() => {
    if (workspaceChanges !== workspaceAtStart) return
    forgetUpdate(choice.build.id)
    error.value = t('workflowLaunch.update.failed', { name: choice.build.name })
  })
}

const panelUpdate = computed(() => {
  for (const choice of choices.value) {
    const progress = updateProgress(choice)
    if (progress && updateRequests.value.has(choice.build.id)) return { choice, progress }
  }
  return null
})

const panelUpdateAmount = computed(() => {
  const percent = panelUpdate.value?.progress.percent ?? null
  return t('workflowLaunch.update.amount', {
    amount:
      percent === null
        ? t('updateProgress.status')
        : t('workflowLaunch.update.percent', { percent })
  })
})

function canStop(choice: TargetChoice): boolean {
  const progress = updateProgress(choice)
  return !!progress?.cancellable && !progress.cancelling
}

function stopUpdate(choice: TargetChoice): void {
  void confirmStopTask(choice.build.id, choice.build.name)
}

function selectChoice(choice: TargetChoice): void {
  if (canStop(choice)) stopUpdate(choice)
  else if (canUpdate(choice)) updateBuild(choice)
  else pick(choice.key)
}

const updatingBuilds = computed(() =>
  choices.value.filter((choice) => updateProgress(choice)).map((choice) => choice.build.id)
)

function forgetUpdate(id: string): void {
  const requests = new Map(updateRequests.value)
  requests.delete(id)
  updateRequests.value = requests
}

const settling = new Set<string>()

async function settleUpdate(id: string): Promise<void> {
  settling.add(id)
  try {
    await judgeUpdate(id)
  } finally {
    settling.delete(id)
  }
}

async function judgeUpdate(id: string): Promise<void> {
  const picksAtRequest = updateRequests.value.get(id)
  forgetUpdate(id)
  const operation = progressStore.operations.get(id)
  const name = props.installations.find((build) => build.id === id)?.name ?? ''
  if (operation?.result?.cancelled) return
  if (operation?.error) {
    if (!operation.cancelRequested) error.value = t('workflowLaunch.update.failed', { name })
    return
  }
  const workspaceAtRead = props.workspaceId
  const read = await newestVersions(loadVersions({ keepOnError: true }))
  if (props.workspaceId !== workspaceAtRead) return
  if (read === 'failed' || versions.value[id] === null) {
    error.value = t('workflowLaunch.update.unchecked', { name })
    return
  }
  const updated = choices.value.find((choice) => choice.key === `local:${id}`)
  if (!updated || updated.disabled) {
    error.value = t('workflowLaunch.update.stillOld', {
      name,
      version: props.workflow.minComfyUIVersion ?? ''
    })
    return
  }
  if (loadedNeeds.value === undefined || updated.state === 'unchecked') void loadNeeds()
  if (picks === picksAtRequest) pickedKey.value = updated.key
}

watch(updatingBuilds, (now, before) => {
  const finishedElsewhere = before.filter(
    (id) =>
      !now.includes(id) && !updateRequests.value.has(id) && !settling.has(id) && !updateRunning(id)
  )
  if (finishedElsewhere.length > 0) void loadVersions({ keepOnError: true })
})

const finishedRequests = computed(() =>
  [...updateRequests.value.keys()].filter(
    (id) => progressStore.operations.get(id)?.finished === true
  )
)

watch(finishedRequests, (ids) => {
  for (const id of ids) void settleUpdate(id)
})

watch(pickerOpen, async (open) => {
  if (!open || !selected.value) return
  await nextTick()
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLElement>(`[data-testid="catalog-workflow-target-${selected.value?.key}"]`)
      ?.focus()
  )
})

function openTutorial(): void {
  if (tutorialLink.value) void window.api.openExternal(tutorialLink.value)
}

function logIn(): void {
  void authStore.signIn().catch(() => {})
}

async function openOnHub(): Promise<void> {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    if (await window.api.openCatalogWorkflow(props.workflow.id)) emit('close')
    else error.value = t('workflowLaunch.hubFailed')
  } catch {
    error.value = t('workflowLaunch.hubFailed')
  } finally {
    pending.value = false
  }
}

watch(
  () => props.workspaceId,
  () => {
    workspaceChanges++
    pick(null)
    updateStarts.clear()
    updateRequests.value = new Map()
    error.value = ''
    loadBuildDetails()
  }
)

const dialogs = useDialogs()
const CONFIRM_DOWNLOAD_ABOVE_BYTES = 1024 ** 3
const confirmingDownload = ref(false)

function downloadNeedsConfirm(): boolean {
  const choice = selected.value
  if (choice?.where !== 'local' || choice.state !== 'missing') return false
  if (gatedRows.value.length > 0) return false
  return missingBytes.value === null || missingBytes.value > CONFIRM_DOWNLOAD_ABOVE_BYTES
}

async function confirmDownloadThenRun(): Promise<void> {
  const choice = selected.value
  if (choice?.where !== 'local') return
  const run = action.value.run
  confirmingDownload.value = true
  try {
    const answer = await dialogs.confirm({
      title:
        missingBytes.value === null
          ? t(
              'workflowLaunch.confirmDownload.titleModels',
              { count: choice.missing.length },
              choice.missing.length
            )
          : t('workflowLaunch.confirmDownload.title', { size: formatBytes(missingBytes.value) }),
      message: t(
        'workflowLaunch.confirmDownload.body',
        { count: choice.missing.length, name: choice.build.name },
        choice.missing.length
      ),
      confirmLabel: t('workflowLaunch.confirmDownload.confirm')
    })
    if (answer === 'primary') run()
  } finally {
    confirmingDownload.value = false
  }
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== 'Enter' || event.defaultPrevented || pending.value) return
  if (confirmingDownload.value) return
  const target = event.target as HTMLElement | null
  if (target?.closest('button, a, input, textarea, [role="menu"], [role="menuitem"]')) return
  if (action.value.disabled) return
  event.preventDefault()
  if (downloadNeedsConfirm()) void confirmDownloadThenRun()
  else action.value.run()
})

onMounted(loadBuildDetails)
</script>

<template>
  <DesktopDialogSurface
    :open="true"
    :aria-label="workflow.title"
    overlay-class="fixed inset-0 z-50 flex bg-media-overlay p-2 backdrop-blur-md"
    content-class="flex size-full max-h-none max-w-none rounded-shell bg-content-background p-0 shadow-2xl ring-1 ring-white/10 text-foreground outline-none"
    data-testid="catalog-workflow-dialog"
    @close="emit('close')"
  >
    <div class="relative flex size-full">
      <CatalogWorkflowPreview :workflow="workflow" />

      <aside
        class="m-2 ml-0 flex w-[clamp(280px,30%,380px)] shrink-0 flex-col overflow-hidden rounded-shell bg-sidebar-background"
      >
        <div
          ref="pageContent"
          class="min-h-0 flex-1 overflow-y-auto"
          data-testid="catalog-workflow-content"
        >
          <header
            class="sticky top-0 z-1 flex items-start gap-2 bg-sidebar-background px-5 pt-[19px] pb-1.5"
          >
            <div class="min-w-0 flex-1">
              <h2
                class="m-0 truncate text-[15px]/[21px] font-semibold"
                data-testid="workflow-title"
              >
                {{ workflow.title }}
              </h2>
              <p
                v-if="workflow.generationType"
                class="m-0 mt-1.5 truncate text-xs/4.5 text-muted-foreground"
                data-testid="workflow-subtitle"
              >
                {{ labels.generation(workflow.generationType) }}
              </p>
            </div>
            <button
              type="button"
              class="-mt-1 -mr-1 grid size-8 shrink-0 place-items-center rounded-full border-0 bg-transparent p-0 text-muted-foreground outline-none hover:bg-white/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('common.close')"
              data-testid="catalog-workflow-close"
              @click="emit('close')"
            >
              <X :size="16" aria-hidden="true" />
            </button>
          </header>

          <section v-if="about" class="px-5 pt-3 pb-3">
            <div class="text-[13px]/5 text-muted-foreground">
              <p
                ref="aboutText"
                class="m-0 whitespace-pre-line"
                :class="!aboutOpen && 'line-clamp-4'"
                data-testid="workflow-about"
              >
                {{ about }}
              </p>
              <button
                v-if="aboutOverflows || aboutOpen"
                type="button"
                class="mt-0.5 border-0 bg-transparent p-0 text-[13px]/5 text-foreground outline-none hover:underline focus-visible:underline"
                data-testid="workflow-about-more"
                @click="aboutOpen = !aboutOpen"
              >
                {{ aboutOpen ? t('workflowLaunch.less') : t('workflowLaunch.more') }}
              </button>
            </div>
          </section>

          <section class="px-5 py-3" data-testid="workflow-needs">
            <div class="flex h-5 items-center gap-2">
              <h3 :class="CAPTION">{{ t('workflowLaunch.needs.title.models') }}</h3>
              <Badge
                v-if="fileCount > 0"
                variant="badge"
                severity="secondary"
                class="tabular-nums"
                data-testid="workflow-needs-count"
              >
                {{ fileCount }}
              </Badge>
              <span
                v-if="downloadingRows.length > 0"
                ref="downloadingStatus"
                tabindex="-1"
                class="ml-auto truncate rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="workflow-needs-state"
              >
                {{ downloadingLine }}
              </span>
              <Button
                v-else-if="downloadableRows.length > 0"
                variant="link"
                size="link"
                class="ml-auto h-5 truncate py-0 text-xs/4 text-foreground underline underline-offset-2"
                :disabled="pending"
                data-testid="workflow-needs-download-all"
                @click="downloadAllFiles"
              >
                {{ downloadAllLabel }}
              </Button>
              <span
                v-else-if="needsStateLine"
                class="ml-auto truncate text-xs"
                :class="needsState === 'installed' ? 'text-success' : 'text-muted-foreground'"
                data-testid="workflow-needs-state"
              >
                {{ needsStateLine }}
              </span>
            </div>
            <p
              v-if="needsSummary"
              class="m-0 mt-2 flex items-center gap-2 text-sm text-muted-foreground"
            >
              <span class="min-w-0 flex-1 truncate" data-testid="workflow-needs-summary">
                {{ needsSummary }}
              </span>
              <button
                v-if="needs === null"
                type="button"
                class="-mr-1.5 flex h-7 items-center rounded-md border-0 bg-transparent px-1.5 text-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="workflow-needs-retry"
                @click="loadNeeds"
              >
                {{ t('workflowLaunch.needs.retry') }}
              </button>
            </p>
            <p
              v-if="gatedRows.length > 0"
              class="m-0 mt-2 text-xs/4.5 text-muted-foreground"
              data-testid="workflow-needs-gated-hint"
            >
              <span class="font-medium text-warning">
                {{ t('workflowLaunch.needs.gatedHintLabel') }}
              </span>
              {{ gatedHint }}
            </p>
            <ul
              v-if="needsLoading"
              class="m-0 mt-1.5 list-none p-0"
              aria-busy="true"
              data-testid="workflow-needs-loading"
            >
              <li class="sr-only">{{ t('workflowLaunch.needs.checking') }}</li>
              <li
                v-for="width in ['w-56', 'w-40', 'w-48']"
                :key="width"
                class="flex h-8 items-center gap-3"
                aria-hidden="true"
              >
                <Skeleton :class="['h-3.5 rounded-sm', width]" />
                <Skeleton class="ml-auto h-3 w-12 rounded-sm" />
                <Skeleton class="size-4 rounded-sm" />
              </li>
            </ul>
            <ul
              v-if="fileCount > 0"
              ref="needsList"
              tabindex="-1"
              class="m-0 mt-1.5 list-none rounded-md p-0 outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="workflow-needs-list"
            >
              <li
                v-for="row in shownRows"
                :key="row.key"
                :data-row-key="row.key"
                class="group/row flex h-8 items-center gap-3 text-sm"
              >
                <span class="min-w-0 flex-1 truncate text-foreground" :title="row.key">
                  {{ row.filename }}
                </span>
                <Tooltip
                  v-if="isGated(row)"
                  class="shrink-0"
                  :text="t('workflowLaunch.needs.gatedTooltip')"
                  :delay-ms="0"
                >
                  <span
                    tabindex="0"
                    class="shrink-0 rounded-sm text-xs text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :data-testid="`workflow-needs-gated-${row.filename}`"
                  >
                    {{ t('workflowLaunch.needs.gated') }}
                  </span>
                </Tooltip>
                <span
                  v-if="rowProgress(row) !== null"
                  class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
                  :data-testid="`workflow-needs-percent-${row.filename}`"
                >
                  {{ t('workflowLaunch.needs.percent', { percent: rowProgress(row) }) }}
                </span>
                <span
                  v-else-if="row.sizeBytes !== null"
                  class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
                >
                  {{ formatBytes(row.sizeBytes) }}
                </span>
                <Tooltip
                  v-if="isGated(row)"
                  class="shrink-0"
                  side="left"
                  :delay-ms="0"
                  :text="t('workflowLaunch.needs.gatedDownloadTooltip')"
                >
                  <Button
                    variant="link"
                    size="link"
                    class="h-5 shrink-0 py-0 text-xs/4 text-foreground underline underline-offset-2"
                    :aria-label="t('workflowLaunch.needs.getAccessNamed', { name: row.filename })"
                    :data-testid="`workflow-needs-get-access-${row.filename}`"
                    @click="getAccess(row)"
                  >
                    {{ t('workflowLaunch.needs.getAccess') }}
                  </Button>
                </Tooltip>
                <span v-else class="flex size-4 shrink-0 items-center justify-center">
                  <Button
                    v-if="isDownloading(row)"
                    variant="muted-textonly"
                    size="icon-sm"
                    class="group/cancel hover:text-foreground"
                    :aria-label="t('workflowLaunch.needs.cancelNamed', { name: row.filename })"
                    :data-testid="`workflow-needs-cancel-${row.filename}`"
                    @click="cancelFileDownload(row)"
                  >
                    <Spinner
                      class="size-4 group-hover/row:hidden group-focus-visible/cancel:hidden"
                      aria-hidden="true"
                    />
                    <X
                      :size="16"
                      class="hidden group-hover/row:block group-focus-visible/cancel:block"
                      aria-hidden="true"
                    />
                  </Button>
                  <Button
                    v-else-if="selected?.where === 'local' && row.missing"
                    variant="muted-textonly"
                    size="icon-sm"
                    class="hover:text-foreground"
                    :disabled="pending"
                    :aria-label="t('workflowLaunch.needs.downloadNamed', { name: row.filename })"
                    :data-testid="`workflow-needs-download-${row.filename}`"
                    @click="downloadFromRow(row)"
                  >
                    <Download :size="16" aria-hidden="true" />
                  </Button>
                  <Check
                    v-else-if="selected?.state !== 'unchecked'"
                    :size="16"
                    :class="selected?.where === 'local' ? 'text-success' : 'text-muted-foreground'"
                    aria-hidden="true"
                  />
                </span>
              </li>
              <li v-if="filesCut" class="flex h-8 items-center">
                <button
                  type="button"
                  class="-ml-1.5 flex h-7 items-center rounded-md border-0 bg-transparent px-1.5 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="workflow-needs-show-all"
                  @click="showAllFilesInList"
                >
                  {{ t('workflowLaunch.needs.showAll', { count: fileCount }) }}
                </button>
              </li>
            </ul>
          </section>

          <section v-if="inputTiles.length > 0" class="px-5 py-3" data-testid="workflow-inputs">
            <div class="flex h-5 items-center gap-2">
              <h3 :class="CAPTION">{{ t('workflowLaunch.needs.title.inputs') }}</h3>
              <Badge variant="badge" severity="secondary" class="tabular-nums">
                {{ inputCount }}
              </Badge>
              <span
                v-if="inputsStateLine"
                class="ml-auto truncate text-xs"
                :class="inputsState === 'installed' ? 'text-success' : 'text-muted-foreground'"
                data-testid="workflow-inputs-state"
              >
                {{ inputsStateLine }}
              </span>
            </div>
            <ul class="m-0 mt-2.5 flex list-none flex-wrap gap-2 p-0">
              <li v-for="tile in inputTiles" :key="tile.key" class="flex">
                <Tooltip :text="tile.details" align="start" :delay-ms="0">
                  <span
                    class="grid size-18 overflow-hidden rounded-lg bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    :tabindex="tile.details ? 0 : undefined"
                    :data-testid="`workflow-input-${tile.mediaType}`"
                  >
                    <Skeleton v-if="tile.loading" class="size-full rounded-lg" />
                    <img
                      v-else-if="tile.previewUrl"
                      :src="tile.previewUrl"
                      :alt="tile.filename ?? tile.label"
                      loading="lazy"
                      decoding="async"
                      class="size-full object-cover"
                      data-testid="workflow-input-preview"
                      @load="rememberResolution(tile.filename, $event)"
                      @error="dropPreview(tile.filename)"
                    />
                    <span
                      v-else
                      class="flex flex-col items-center justify-center gap-1 text-xs text-muted-foreground"
                    >
                      <component :is="tile.icon" :size="18" aria-hidden="true" />
                      {{ tile.label }}
                    </span>
                  </span>
                </Tooltip>
              </li>
            </ul>
          </section>

          <section v-if="hasDetails" class="px-5 pt-3 pb-4">
            <h3 :class="CAPTION">{{ t('workflowLaunch.details') }}</h3>
            <dl
              class="m-0 mt-2.5 flex flex-col gap-1.5 text-[12px]/[17px]"
              data-testid="workflow-details"
            >
              <div v-if="workflow.author" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.author') }}</dt>
                <dd class="m-0 truncate">{{ workflow.author }}</dd>
              </div>
              <div v-if="workflow.models.length" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.model') }}</dt>
                <dd class="m-0 truncate">{{ workflow.models.join(', ') }}</dd>
              </div>
              <div v-if="workflow.minComfyUIVersion" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.comfyui') }}</dt>
                <dd class="m-0 tabular-nums">{{ workflow.minComfyUIVersion }}+</dd>
              </div>
              <div v-if="tutorialLink" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.tutorial') }}</dt>
                <dd class="m-0">
                  <a
                    :href="tutorialLink"
                    class="inline-flex items-center gap-1 text-foreground no-underline hover:underline"
                    data-testid="workflow-tutorial"
                    @click.prevent="openTutorial"
                  >
                    <BookOpen :size="12" aria-hidden="true" />{{ tutorialHost }}
                  </a>
                </dd>
              </div>
            </dl>
          </section>
        </div>

        <footer class="relative flex flex-col gap-2 px-5 pt-2 pb-4">
          <div
            v-if="contentBelow"
            class="pointer-events-none absolute inset-x-0 -top-8 h-8 bg-linear-to-b from-transparent to-sidebar-background"
            aria-hidden="true"
            data-testid="catalog-workflow-content-fade"
          />
          <div data-testid="catalog-workflow-open-in">
            <Menu
              v-if="choices.length > 0"
              v-model:open="pickerOpen"
              :modal="false"
              side="top"
              align="start"
              :side-offset="6"
              class="z-[60] w-[340px]"
              :aria-label="t('workflowLaunch.openIn')"
            >
              <template #trigger>
                <button
                  type="button"
                  class="flex h-[51px] w-full items-center gap-2.5 border-0 pr-5 pl-2 text-left outline-none hover:bg-card-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  :class="BOX"
                  :disabled="pending"
                  data-testid="catalog-workflow-target"
                >
                  <span class="sr-only">{{ t('workflowLaunch.openIn') }}</span>
                  <span
                    class="relative grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
                  >
                    <Spinner
                      v-if="!placeKnown"
                      class="size-4 motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <component
                      :is="shown?.where === 'cloud' ? Cloud : Laptop"
                      v-else
                      :size="18"
                      aria-hidden="true"
                    />
                    <span
                      v-if="shown?.running"
                      class="absolute -right-1 -bottom-1 size-[9px] rounded-full bg-[rgb(89_211_140)] ring-2 ring-card"
                      aria-hidden="true"
                    />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-[13px]/[18px] text-foreground">{{
                      placeKnown ? shown?.build.name : t('workflowLaunch.needs.checking')
                    }}</span>
                    <span
                      class="truncate text-xs/4 text-muted-foreground"
                      data-testid="catalog-workflow-target-status"
                      >{{ shown ? choiceStatus(shown) : '' }}</span
                    >
                  </span>
                  <span
                    v-if="panelUpdate"
                    class="flex max-w-[40%] min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
                    data-testid="catalog-workflow-target-progress"
                  >
                    <Spinner
                      class="size-3 shrink-0 motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span class="flex min-w-0 gap-1">
                      <span class="truncate">{{ panelUpdate.choice.build.name }}</span>
                      <span
                        class="shrink-0"
                        data-testid="catalog-workflow-target-progress-amount"
                        >{{ panelUpdateAmount }}</span
                      >
                    </span>
                  </span>
                  <span
                    v-else-if="shown && choiceSize(shown)"
                    class="text-xs text-muted-foreground tabular-nums"
                  >
                    {{ choiceSize(shown) }}
                  </span>
                  <ChevronDown
                    :size="14"
                    class="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </template>
              <MenuItem
                v-for="choice in choices"
                :key="choice.key"
                class="h-auto items-center gap-2.5 py-1.5"
                :class="choice.key === selected?.key && 'bg-muted data-highlighted:bg-muted'"
                :disabled="choice.disabled && !canUpdate(choice) && !canStop(choice)"
                :data-testid="`catalog-workflow-target-${choice.key}`"
                @select="selectChoice(choice)"
              >
                <component
                  :is="choice.where === 'cloud' ? Cloud : Laptop"
                  :size="15"
                  class="shrink-0"
                  aria-hidden="true"
                />
                <span class="flex min-w-0 flex-1 flex-col text-left">
                  <span class="truncate">{{ choice.build.name }}</span>
                  <span class="truncate text-xs/4 text-muted-foreground">{{
                    choiceStatus(choice)
                  }}</span>
                </span>
                <span v-if="choiceSize(choice)" class="text-xs text-muted-foreground tabular-nums">
                  {{ choiceSize(choice) }}
                </span>
                <Button
                  v-if="canStop(choice)"
                  as="span"
                  variant="secondary"
                  size="sm"
                  :data-testid="`catalog-workflow-stop-${choice.build.id}`"
                >
                  {{ t('workflowLaunch.update.stop') }}
                </Button>
                <Button
                  v-else-if="canUpdate(choice)"
                  as="span"
                  variant="secondary"
                  size="sm"
                  :data-testid="`catalog-workflow-update-${choice.build.id}`"
                >
                  {{ t('workflowLaunch.action.update') }}
                </Button>
              </MenuItem>
            </Menu>
            <p
              v-else
              class="m-0 text-xs/5 text-muted-foreground"
              data-testid="catalog-workflow-no-target"
            >
              {{ t('workflowLaunch.noLocalBuild') }}
            </p>
            <span
              role="status"
              class="sr-only"
              data-testid="catalog-workflow-update-announcement"
              >{{
                panelUpdate
                  ? t('workflowLaunch.update.running', { name: panelUpdate.choice.build.name })
                  : ''
              }}</span
            >
            <p
              v-if="partnerOnly"
              class="m-0 mt-2 flex items-center gap-1.5 text-xs/4 text-muted-foreground"
            >
              <CircleCheck :size="13" class="shrink-0 text-[rgb(89_211_140)]" aria-hidden="true" />
              {{ t('workflowLaunch.partnerOnly') }}
            </p>
          </div>
          <p role="status" class="sr-only" data-testid="catalog-workflow-note-status">
            {{ error ? '' : note }}
          </p>
          <p
            v-if="error"
            role="alert"
            class="m-0 text-[12px]/[17px] wrap-anywhere text-destructive"
            data-testid="catalog-workflow-error"
          >
            {{ error }}
          </p>
          <p
            v-else-if="note"
            aria-hidden="true"
            class="m-0 text-[12px]/[17px] text-muted-foreground"
            data-testid="catalog-workflow-note"
          >
            {{ note }}
          </p>
          <Tooltip
            v-if="skipDownloadChoice"
            class="w-full"
            side="left"
            :delay-ms="0"
            :text="t('workflowLaunch.tooltip.openWithoutFiles')"
          >
            <Button
              variant="secondary"
              size="unset"
              class="h-9 w-full rounded-[10px] text-[13px]"
              :disabled="pending"
              data-testid="catalog-workflow-open-without-files"
              @click="launch(skipDownloadChoice, false)"
            >
              <LoaderCircle
                v-if="openingWithoutFiles"
                :size="15"
                class="animate-spin [animation-duration:900ms] motion-reduce:animate-none"
                aria-hidden="true"
              />
              {{ openingWithoutFiles ? pendingLabel : t('workflowLaunch.action.openWithoutFiles') }}
            </Button>
          </Tooltip>
          <Tooltip class="w-full" side="left" :delay-ms="0" :text="downloadTooltip">
            <Button
              variant="inverted"
              size="unset"
              class="h-9 w-full rounded-[10px] text-[13px]"
              :disabled="action.disabled || pending"
              data-testid="catalog-workflow-action"
              @click="action.run()"
            >
              <LoaderCircle
                v-if="pending && !openingWithoutFiles"
                :size="15"
                class="animate-spin [animation-duration:900ms] motion-reduce:animate-none"
                aria-hidden="true"
              />
              {{ pending && !openingWithoutFiles ? pendingLabel : action.label }}
              <kbd
                v-if="!pending && !action.disabled"
                class="rounded-[5px] bg-background/15 px-1 font-[inherit] text-[11px]/4 text-background/70"
                aria-hidden="true"
                >↵</kbd
              >
            </Button>
          </Tooltip>
        </footer>
      </aside>
    </div>
  </DesktopDialogSurface>
</template>
