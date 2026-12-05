<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventListener, useLocalStorage, useOnline, useResizeObserver } from '@vueuse/core'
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
import { DropdownMenuRadioGroup } from 'reka-ui'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import Tag from '@comfyorg/design-system/chip/Tag'
import Menu from '@comfyorg/design-system/menu/Menu'
import Spinner from '@comfyorg/design-system/spinner/Spinner'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import ComfyCLogo from '../components/icons/ComfyCLogo.vue'
import DesktopDialogSurface from '../components/ui/DesktopDialogSurface.vue'
import SegmentedControl from '../components/ui/SegmentedControl.vue'
import Tooltip from '../components/ui/Tooltip.vue'
import type { LocalBuildVersions } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowCompatibility'
import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import { buildProgressOf, useConfirmStopTask } from '../composables/useBuildProgress'
import { useDialogs } from '../composables/useDialogs'
import { useQuickUpdate } from '../composables/useQuickUpdate'
import { openInstallManager } from '../lib/openInstallManager'
import { useAuthStore } from '../stores/authStore'
import { useProgressStore } from '../stores/progressStore'
import { useSessionStore } from '../stores/sessionStore'
import type {
  CatalogWorkflow,
  CatalogWorkflowModel,
  CatalogWorkflowNeeds,
  Installation
} from '../types/ipc'
import WorkflowGraphPreview from './WorkflowGraphPreview.vue'
import WorkflowResultPreview from './WorkflowResultPreview.vue'
import { useBuildMenuHost } from './home/useBuildMenu'
import { formatBytes, useWorkflowLabels } from './useWorkflowLabels'
import {
  bestChoice,
  isRunWhere,
  knownBytes,
  missingFiles,
  modelKey,
  targetChoices,
  type RunWhere,
  type TargetChoice
} from './workflowTargets'

type PreviewTab = 'result' | 'graph'
type Zoom = 'fit' | number

const ZOOM_OPTIONS: readonly Zoom[] = ['fit', 50, 100, 200]
const CAPTION = 'm-0 text-xs font-medium tracking-[0.08em] text-subtle-foreground uppercase'
const BOX = 'rounded-[10px] bg-card'
const COMFY_AUTHOR = /^comfy(ui| org)?$/i
const LAST_RUN_WHERE_KEY = 'comfy.desktop.workflows.lastRunWhere'

const props = defineProps<{
  workflow: CatalogWorkflow
  installations: Installation[]
  workspaceId: string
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

const tab = ref<PreviewTab>('result')
const zoom = ref<Zoom>('fit')
const shownPercent = ref<number | null>(null)
const versions = ref<LocalBuildVersions>({})
const needs = ref<CatalogWorkflowNeeds | null | undefined>(undefined)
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

const tabs = computed(() => [
  { value: 'result' as const, label: t('workflowLaunch.result'), testId: 'workflow-tab-result' },
  { value: 'graph' as const, label: t('workflowLaunch.graph'), testId: 'workflow-tab-graph' }
])

const authorIsComfy = computed(() => COMFY_AUTHOR.test(props.workflow.author?.trim() ?? ''))
const media = computed(() => props.workflow.media[0] ?? null)
const fallbackMedia = computed(() =>
  props.workflow.thumbnailUrl
    ? { url: props.workflow.thumbnailUrl, kind: 'image' as const, width: null, height: null }
    : null
)
const tutorialHost = computed(() =>
  props.workflow.tutorialUrl ? new URL(props.workflow.tutorialUrl).hostname : ''
)
const tutorialLink = computed(() =>
  props.workflow.tutorialUrl
    ? productLink(props.workflow.tutorialUrl, 'workflow_dialog_tutorial')
    : null
)
const about = computed(() => props.workflow.longDescription ?? props.workflow.description)
const partnerOnly = computed(
  () => props.workflow.license === 'partner' && !props.workflow.canOpenLocal
)
const aboutText = ref<HTMLElement | null>(null)
const aboutOverflows = ref(false)
useResizeObserver(aboutText, () => {
  const element = aboutText.value
  if (element && !aboutOpen.value) {
    aboutOverflows.value = element.scrollHeight > element.clientHeight + 1
  }
})

const choices = computed(() =>
  targetChoices({
    workflow: props.workflow,
    installations: props.installations,
    versions: versions.value,
    needs: needs.value,
    isRunning: (id) => sessionStore.isRunning(id),
    signedIn: authStore.isSignedIn,
    online: online.value
  })
)
const selected = computed<TargetChoice | null>(
  () =>
    choices.value.find((choice) => choice.key === pickedKey.value && !choice.disabled) ??
    bestChoice(choices.value, isRunWhere(lastRunWhere.value) ? lastRunWhere.value : null)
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
const inputChips = computed(() =>
  INPUT_KINDS.flatMap(({ mediaType, icon }) => {
    const count = inputCounts.value[mediaType]
    return count > 0
      ? [{ mediaType, icon, label: t(`workflowLaunch.needs.input.${mediaType}`, count) }]
      : []
  })
)
const shown = computed(() => selected.value ?? choices.value[0] ?? null)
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
  filename: string
  sizeBytes: number | null
  missing: boolean
}

const modelRows = computed<ModelRow[]>(() => {
  const rows = models.value.map((model) => ({
    key: modelKey(model),
    filename: model.filename,
    sizeBytes: model.sizeBytes,
    missing: modelMissing(model)
  }))
  return [...rows.filter((row) => row.missing), ...rows.filter((row) => !row.missing)]
})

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
      disabled: false,
      run: () => void launch(choice)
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
  needs.value = undefined
  const loaded = await window.api.catalogWorkflowNeeds(props.workflow.id).catch(() => null)
  if (request === needsRequest) needs.value = loaded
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

function loadBuildDetails(): void {
  void loadNeeds()
  void loadVersions()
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
      error.value = result.error || t('workflowLaunch.openFailed')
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
  if (needs.value === undefined || updated.state === 'unchecked') void loadNeeds()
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

function zoomLabel(value: Zoom): string {
  return value === 'fit' ? t('workflowLaunch.zoomFit') : `${value}%`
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

watch(tab, () => {
  zoom.value = 'fit'
})

const dialogs = useDialogs()
const CONFIRM_DOWNLOAD_ABOVE_BYTES = 1024 ** 3
const confirmingDownload = ref(false)

function downloadNeedsConfirm(): boolean {
  const choice = selected.value
  if (choice?.where !== 'local' || choice.state !== 'missing') return false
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
      <section class="relative flex min-w-0 flex-1 flex-col px-8 pt-[18px] pb-5">
        <header class="flex h-8 items-center">
          <SegmentedControl v-model="tab" :options="tabs" :label="t('workflowLaunch.preview')" />
        </header>
        <div class="mt-3.5 min-h-0 flex-1">
          <WorkflowResultPreview
            v-if="tab === 'result'"
            :media="media ?? fallbackMedia"
            :poster="workflow.thumbnailUrl"
            :zoom="zoom"
            @scale="shownPercent = $event"
          >
            <p class="m-0 text-ui text-muted-foreground">{{ t('workflowLaunch.noPreview') }}</p>
          </WorkflowResultPreview>
          <WorkflowGraphPreview
            v-else
            :graph="needs?.graph ?? null"
            :zoom="zoom"
            @scale="shownPercent = $event"
          >
            <div class="grid size-full place-items-center">
              <Skeleton v-if="needs === undefined" class="h-60 w-96 rounded-[10px]" />
              <p
                v-else
                class="m-0 text-ui text-muted-foreground"
                data-testid="workflow-graph-empty"
              >
                {{ t('workflowLaunch.noGraph') }}
              </p>
            </div>
          </WorkflowGraphPreview>
        </div>
        <div class="mt-2 flex h-[34px] justify-end">
          <Menu
            v-if="shownPercent !== null"
            :modal="false"
            align="end"
            side="top"
            :side-offset="6"
            class="z-[60] w-32"
            :aria-label="t('workflowLaunch.zoom')"
          >
            <template #trigger>
              <button
                type="button"
                class="flex h-[34px] items-center gap-1.5 rounded-[10px] border-0 bg-secondary px-3 text-[13px] text-foreground tabular-nums outline-none hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-ring"
                data-testid="workflow-zoom"
              >
                {{ shownPercent }}%
                <ChevronDown :size="13" class="text-muted-foreground" aria-hidden="true" />
              </button>
            </template>
            <DropdownMenuRadioGroup
              :model-value="String(zoom)"
              class="flex flex-col gap-0.5"
              @update:model-value="zoom = $event === 'fit' ? 'fit' : Number($event)"
            >
              <MenuRadioItem
                v-for="value in ZOOM_OPTIONS"
                :key="value"
                :value="String(value)"
                :data-testid="`workflow-zoom-${value}`"
              >
                {{ zoomLabel(value) }}
              </MenuRadioItem>
            </DropdownMenuRadioGroup>
          </Menu>
        </div>
      </section>

      <aside
        class="m-2 ml-0 flex w-[clamp(280px,30%,380px)] shrink-0 flex-col overflow-hidden rounded-shell bg-sidebar-background"
      >
        <div class="min-h-0 flex-1 overflow-y-auto">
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
                class="m-0 mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px]/[18px] text-muted-foreground"
              >
                <span
                  v-if="workflow.author"
                  class="grid size-[18px] shrink-0 place-items-center rounded-full bg-white/10 text-[10px] font-semibold text-foreground uppercase"
                  aria-hidden="true"
                  data-testid="catalog-workflow-author-avatar"
                >
                  <ComfyCLogo v-if="authorIsComfy" :size="10" />
                  <template v-else>{{ workflow.author.slice(0, 1) }}</template>
                </span>
                <span v-if="workflow.author" class="truncate">{{ workflow.author }}</span>
                <span
                  v-if="workflow.author && workflow.generationType"
                  class="size-[3px] shrink-0 rounded-full bg-current"
                  aria-hidden="true"
                />
                <span v-if="workflow.generationType" class="truncate">{{
                  labels.generation(workflow.generationType)
                }}</span>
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

          <section v-if="about" class="px-5 pt-3 pb-2.5">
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

          <section class="px-5 py-2.5">
            <h3 :class="CAPTION">{{ t('workflowLaunch.openIn') }}</h3>
            <Menu
              v-if="choices.length > 0"
              v-model:open="pickerOpen"
              :modal="false"
              align="start"
              :side-offset="6"
              class="z-[60] w-[340px]"
              :aria-label="t('workflowLaunch.openIn')"
            >
              <template #trigger>
                <button
                  type="button"
                  class="mt-2.5 flex h-[51px] w-full items-center gap-2.5 border-0 pr-5 pl-2 text-left outline-none hover:bg-card-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  :class="BOX"
                  :disabled="pending"
                  data-testid="catalog-workflow-target"
                >
                  <span
                    class="relative grid size-8 shrink-0 place-items-center rounded-lg bg-accent"
                  >
                    <component
                      :is="shown?.where === 'cloud' ? Cloud : Laptop"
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
                      shown?.build.name
                    }}</span>
                    <span
                      class="truncate text-[12px]/4 text-muted-foreground"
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
                    class="text-[12px] text-muted-foreground tabular-nums"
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
                  <span class="truncate text-[12px]/4 text-muted-foreground">{{
                    choiceStatus(choice)
                  }}</span>
                </span>
                <span
                  v-if="choiceSize(choice)"
                  class="text-[12px] text-muted-foreground tabular-nums"
                >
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
              class="m-0 mt-2.5 text-[12px]/[19px] text-muted-foreground"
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
              class="m-0 mt-2 flex items-center gap-1.5 text-[12px]/4 text-muted-foreground"
            >
              <CircleCheck :size="13" class="shrink-0 text-[rgb(89_211_140)]" aria-hidden="true" />
              {{ t('workflowLaunch.partnerOnly') }}
            </p>
          </section>

          <section class="px-5 py-2.5" data-testid="workflow-needs">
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
                v-if="needsStateLine"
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
                class="flex h-8 items-center gap-3 text-sm"
              >
                <span class="min-w-0 flex-1 truncate text-foreground" :title="row.key">
                  {{ row.filename }}
                </span>
                <span
                  v-if="row.sizeBytes !== null"
                  class="text-xs text-muted-foreground tabular-nums"
                >
                  {{ formatBytes(row.sizeBytes) }}
                </span>
                <span class="grid size-4 shrink-0 place-items-center">
                  <Download
                    v-if="selected?.where === 'local' && row.missing"
                    :size="16"
                    class="text-muted-foreground"
                    :aria-label="t('workflowLaunch.needs.state.downloads')"
                  />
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

          <section v-if="inputChips.length > 0" class="px-5 py-2.5" data-testid="workflow-inputs">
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
              <li v-for="chip in inputChips" :key="chip.mediaType" class="flex">
                <Tag :label="chip.label" :data-testid="`workflow-input-${chip.mediaType}`">
                  <template #icon>
                    <component :is="chip.icon" :size="14" aria-hidden="true" />
                  </template>
                </Tag>
              </li>
            </ul>
          </section>

          <section class="px-5 pt-2.5 pb-4">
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
              <div v-if="workflow.uses !== null" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.uses') }}</dt>
                <dd class="m-0 tabular-nums">{{ labels.count(workflow.uses) }}</dd>
              </div>
              <div v-if="workflow.license" class="flex justify-between gap-4">
                <dt class="text-muted-foreground">{{ t('workflowLaunch.detail.license') }}</dt>
                <dd class="m-0">{{ labels.license(workflow.license) }}</dd>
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
