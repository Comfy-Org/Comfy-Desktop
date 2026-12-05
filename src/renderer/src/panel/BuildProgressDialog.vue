<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Cloud,
  Copy,
  LoaderCircle,
  OctagonAlert,
  RotateCcw,
  TriangleAlert,
  X
} from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import DesktopDialogSurface from '../components/ui/DesktopDialogSurface.vue'
import {
  buildProgressOf,
  cancelConfirmKey,
  operationTask,
  useConfirmStopTask,
  type BuildProgressKind
} from '../composables/useBuildProgress'
import { useTerminalScroll } from '../composables/useTerminalScroll'
import { progressStatusText, progressStepName } from '../lib/progressStatusLabel'
import { useProgressStore } from '../stores/progressStore'
import { useInstallationStore } from '../stores/installationStore'
import { MODAL_TITLE_CLASS } from '../lib/modalTitle'
import { installFailureReasonKey } from '../lib/installFailureReason'
import type { InstallFailure } from '../types/ipc'
import type { Operation } from '../stores/progressStore'

type StepState = 'done' | 'active' | 'warning' | 'failed' | 'pending'

interface StepRow {
  phase: string
  label: string
  state: StepState
  percent: number | null
  detail: string
}

const BUILD_PROGRESS_VIDEOS = [
  'city_skyline',
  'crystal_shard',
  'dinosaur_eye',
  'driving',
  'earpods',
  'girl_riding_bike',
  'gundam',
  'man_sitting_on_roof',
  'milk_coffee',
  'moon_racer',
  'mow_the_lawn',
  'northern_lights',
  'puppy',
  'rubber_duck',
  'samurai_on_beach',
  'snow_leopard',
  'space_cowboy',
  'steak',
  'train',
  'waitress',
  'woman_smoking'
] as const
const LOG_TAIL_CHARS = 20_000

const STEP_LABEL_CLASS: Record<StepState, string> = {
  active: 'text-foreground',
  failed: 'text-destructive',
  warning: 'text-warning',
  done: 'text-muted-foreground',
  pending: 'text-subtle-foreground'
}
const STEP_DETAIL_CLASS: Record<StepState, string> = {
  ...STEP_LABEL_CLASS,
  active: 'text-subtle-foreground',
  done: 'text-subtle-foreground'
}

function progressStepState(
  index: number,
  activeIndex: number,
  { failed, warned, settled }: { failed: boolean; warned: boolean; settled: boolean }
): StepState {
  if (activeIndex < 0 || index > activeIndex) return 'pending'
  if (index === activeIndex && failed) return 'failed'
  if (warned) return 'warning'
  return index < activeIndex || settled ? 'done' : 'active'
}

function endedWithStepWarnings(
  current: Operation | null,
  reportsOnlyNodeFailures: (message: string) => boolean
): boolean {
  if (!current?.finished || !current.error || !current.steps?.length) return false
  if (!reportsOnlyNodeFailures(current.error)) return false
  const lastPhase = current.steps.at(-1)?.phase
  if (!lastPhase || current.activePhase !== lastPhase) return false
  if (!Object.values(current.phaseErrors).some(Boolean)) return false
  return current.phaseErrors[lastPhase] === true || current.activePercent === 100
}

const { installationId } = defineProps<{ installationId: string }>()
const emit = defineEmits<{ close: []; retry: []; reinstall: []; 'use-cloud': [] }>()

const i18n = useI18n()
const { t } = i18n
const progressStore = useProgressStore()
const installationStore = useInstallationStore()
const confirmStopTask = useConfirmStopTask()

const op = computed(() => progressStore.operations.get(installationId) ?? null)

function reportsOnlyNodeFailures(message: string): boolean {
  const lead = (locale?: string): string =>
    t('standalone.customNodesFailedAfterInstall', { nodes: '' }, locale ? { locale } : {})
  return [lead(), lead('en')].some((prefix) => message.startsWith(prefix))
}
const build = computed(() => installationStore.getById(installationId) ?? null)
const logsRef = ref<HTMLElement | null>(null)
const video = `./build-progress/${
  BUILD_PROGRESS_VIDEOS[Math.floor(Math.random() * BUILD_PROGRESS_VIDEOS.length)]
}.webm`
const videoReady = ref(false)

const savedFailure = ref<InstallFailure | null>(null)
const savedFailureLoaded = ref(false)

async function loadSavedFailure(): Promise<void> {
  try {
    savedFailure.value = await window.api.getInstallFailure(installationId)
  } catch {
    savedFailure.value = null
  } finally {
    savedFailureLoaded.value = true
  }
}

function savedFailureSteps(saved: InstallFailure): StepRow[] {
  const failedIndex = saved.steps.findIndex((step) => step.phase === saved.failedPhase)
  if (failedIndex < 0) {
    return [
      {
        phase: 'flat',
        label: t('installProgress.failedTitle'),
        state: 'failed',
        percent: null,
        detail: saved.message
      }
    ]
  }
  return saved.steps.map((step, index): StepRow => {
    const state: StepState =
      index < failedIndex ? 'done' : index > failedIndex ? 'pending' : 'failed'
    return {
      phase: step.phase,
      label: progressStepName(step, i18n),
      state,
      percent: null,
      detail: state === 'failed' ? saved.message : ''
    }
  })
}

const steps = computed<StepRow[]>(() => {
  const current = op.value
  if (!current) return savedFailure.value ? savedFailureSteps(savedFailure.value) : []
  const withWarnings = endedWithStepWarnings(current, reportsOnlyNodeFailures)
  const failed = current.finished && !!current.error && !withWarnings
  if (!current.steps?.length) {
    return [
      {
        phase: 'flat',
        label: current.flatStatus || current.title,
        state: failed ? 'failed' : 'active',
        percent: current.flatPercent >= 0 ? Math.round(current.flatPercent) : null,
        detail: failed ? (current.error ?? '') : ''
      }
    ]
  }
  const activeIndex = current.steps.findIndex((step) => step.phase === current.activePhase)
  return current.steps.map((step, index): StepRow => {
    const state = progressStepState(index, activeIndex, {
      failed,
      warned: current.phaseErrors[step.phase] === true,
      settled: withWarnings
    })
    const label = progressStepName(step, i18n)
    const status = progressStatusText(current.lastStatus[step.phase], i18n)
    const detail =
      state === 'failed'
        ? current.error || status
        : state === 'warning'
          ? status
          : state === 'active' && status && ![step.phase, step.label, label].includes(status)
            ? status
            : ''
    return {
      phase: step.phase,
      label,
      state,
      percent:
        state === 'active' && current.activePercent >= 0 ? Math.round(current.activePercent) : null,
      detail
    }
  })
})

const failed = computed(() => !!op.value?.finished && !!op.value.error)
const installedWithWarnings = computed(() =>
  endedWithStepWarnings(op.value, reportsOnlyNodeFailures)
)
const launching = computed(() => op.value?.opKind === 'launch')
const progress = computed(() => buildProgressOf(progressStore, installationId))
const lastKind = ref<BuildProgressKind>('install')
watch(
  () => progress.value?.kind,
  (kind) => {
    if (kind) lastKind.value = kind
  },
  { immediate: true }
)
const installFailed = computed(() =>
  op.value
    ? failed.value && !installedWithWarnings.value && op.value.opKind === 'install'
    : build.value?.status === 'failed'
)
watch(
  installFailed,
  (nowFailed) => {
    if (nowFailed) void loadSavedFailure()
  },
  { immediate: true }
)
const canRetryInstall = computed(() => installFailed.value && savedFailure.value !== null)
const noFailureDetails = computed(
  () => !op.value && savedFailureLoaded.value && savedFailure.value === null
)
const failureMessage = computed(() => op.value?.error ?? savedFailure.value?.message ?? '')
const failureReason = computed(() => {
  if (!installFailed.value) return ''
  if (noFailureDetails.value) return t('installProgress.failedReason.noLogs')
  if (!op.value && !savedFailure.value) return ''
  return t(installFailureReasonKey(failureMessage.value, logText.value))
})
const emptyLogText = computed(() => {
  if (!installFailed.value) return t('installProgress.starting')
  return op.value || savedFailureLoaded.value ? t('installProgress.noLogsSaved') : ''
})
const hasCloudBuild = computed(() =>
  installationStore.installations.some(
    (inst) => inst.sourceId === 'cloud' || inst.sourceCategory === 'cloud'
  )
)
const task = computed(() => operationTask(op.value?.title ?? ''))
const title = computed(() => {
  if (installFailed.value) return t('installProgress.failedTitle')
  if (launching.value) {
    return failed.value ? t('installProgress.launchFailedTitle') : t('home.buildStartingComfyUI')
  }
  if (installedWithWarnings.value) return t('installProgress.installedWithWarningsTitle')
  if (lastKind.value === 'install') {
    return failed.value ? t('installProgress.failedTitle') : t('home.buildInstalling')
  }
  if (failed.value) return t('workingProgress.failedTitle', { task: task.value })
  return lastKind.value === 'update' ? t('updateProgress.status') : task.value
})
const canCancel = computed(() => !!progress.value && progress.value.cancellable !== false)
const cancelLabel = computed(() =>
  launching.value ? t('common.cancel') : t(cancelConfirmKey(lastKind.value))
)
const cancelling = computed(() => !!op.value?.cancelRequested)
const logText = computed(() => {
  const output = op.value ? op.value.terminalOutput : (savedFailure.value?.log ?? '')
  return output.length > LOG_TAIL_CHARS ? output.slice(-LOG_TAIL_CHARS) : output
})

watch(
  () => op.value?.finished === true && !op.value.error,
  (succeeded) => {
    if (succeeded) emit('close')
  },
  { immediate: true }
)

const { terminalExpanded: logsOpen, handleTerminalScroll: followLogsWhileAtNewestLine } =
  useTerminalScroll(logsRef, () => logText.value)

watch(
  installFailed,
  (nowFailed) => {
    if (nowFailed) logsOpen.value = true
  },
  { immediate: true }
)

async function copyLogs(): Promise<void> {
  try {
    await navigator.clipboard.writeText(logText.value)
  } catch {}
}

async function cancel(): Promise<void> {
  if (launching.value) {
    progressStore.cancelOperation(installationId)
    emit('close')
    return
  }
  if (await confirmStopTask(installationId, build.value?.name ?? '')) emit('close')
}
</script>

<template>
  <DesktopDialogSurface
    :open="true"
    :aria-label="title"
    overlay-class="build-progress-overlay fixed inset-0 z-50 bg-black/70"
    content-class="fixed top-1/2 left-1/2 z-50 w-[760px] max-w-[calc(100vw-96px)] -translate-x-1/2 -translate-y-1/2 outline-none"
    data-testid="build-progress-dialog"
    @close="emit('close')"
  >
    <div class="relative">
      <div
        class="flex max-h-[calc(100vh-48px)] flex-col overflow-hidden rounded-[20px] border border-[rgb(242_242_242/0.08)] bg-[rgb(37_37_37)]"
      >
        <div class="flex min-h-0 flex-col overflow-y-auto p-5" data-testid="build-progress-body">
          <div class="flex gap-10">
            <div class="flex min-w-0 flex-1 flex-col">
              <h2 class="m-0 text-foreground" :class="MODAL_TITLE_CLASS">
                {{ title }}
              </h2>
              <p
                v-if="installedWithWarnings"
                class="m-0 mt-2 text-[13px]/5 whitespace-pre-line text-muted-foreground"
                data-testid="build-progress-warnings"
              >
                {{ op?.error }}
              </p>
              <p
                v-if="failureReason"
                class="m-0 mt-2 text-[13px]/5 text-muted-foreground"
                data-testid="build-progress-failure-reason"
              >
                {{ failureReason }}
              </p>
              <ol
                class="m-0 mt-[29px] flex list-none flex-col p-0"
                data-testid="build-progress-steps"
              >
                <li
                  v-for="(step, index) in steps"
                  :key="step.phase"
                  class="relative flex gap-3 pb-[15px] last:pb-0"
                  :data-state="step.state"
                  data-testid="build-progress-step"
                >
                  <span
                    v-if="index < steps.length - 1"
                    class="absolute top-[23px] bottom-0.5 left-[10px] w-px bg-[rgb(239_239_239/0.12)]"
                    aria-hidden="true"
                  />
                  <span class="relative flex size-[21px] shrink-0 items-center justify-center">
                    <LoaderCircle
                      v-if="step.state === 'active'"
                      :size="13"
                      :stroke-width="1.6"
                      class="animate-spin text-foreground [animation-duration:900ms] motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <OctagonAlert
                      v-else-if="step.state === 'failed'"
                      :size="14"
                      class="text-destructive"
                      aria-hidden="true"
                    />
                    <TriangleAlert
                      v-else-if="step.state === 'warning'"
                      :size="14"
                      class="text-warning"
                      aria-hidden="true"
                    />
                    <span
                      v-else
                      class="flex size-[21px] items-center justify-center rounded-full border border-[rgb(241_241_241/0.14)]"
                      aria-hidden="true"
                    >
                      <Check
                        v-if="step.state === 'done'"
                        :size="11"
                        :stroke-width="2"
                        class="text-muted-foreground"
                      />
                    </span>
                  </span>
                  <span class="flex min-w-0 flex-col pt-0.5">
                    <span class="text-[13px]/4" :class="STEP_LABEL_CLASS[step.state]">
                      <span data-testid="build-progress-step-name">{{ step.label }}</span><span
                        v-if="step.percent !== null"
                        class="ml-[0.3em] text-muted-foreground"
                        >{{ t('installProgress.percent', { percent: step.percent }) }}</span
                      >
                    </span>
                    <span
                      v-if="step.detail"
                      class="mt-[5px] text-xs/[15px] break-words whitespace-pre-line"
                      :class="STEP_DETAIL_CLASS[step.state]"
                      data-testid="build-progress-step-detail"
                    >
                      {{ step.detail }}
                    </span>
                  </span>
                </li>
              </ol>
            </div>

            <div
              v-if="!installFailed"
              class="min-h-[272px] w-[272px] shrink-0 overflow-hidden rounded-xl bg-[#161619]"
            >
              <video
                class="size-full object-cover transition-opacity duration-200 motion-reduce:transition-none"
                :class="videoReady ? 'opacity-100' : 'opacity-0'"
                :src="video"
                autoplay
                muted
                loop
                playsinline
                aria-hidden="true"
                data-testid="build-progress-video"
                @loadeddata="videoReady = true"
              />
            </div>
          </div>

          <Button
            type="button"
            variant="muted-textonly"
            size="unset"
            class="mt-[clamp(24px,calc(100vh-539px),32px)] h-4 w-fit gap-2 px-[3px] text-[13px]/4 font-normal text-subtle-foreground hover:bg-transparent hover:text-foreground"
            :aria-expanded="logsOpen"
            aria-controls="build-progress-logs"
            data-testid="build-progress-logs-toggle"
            @click="logsOpen = !logsOpen"
          >
            <ChevronDown
              :size="12"
              class="transition-transform duration-150 motion-reduce:transition-none"
              :class="!logsOpen && '-rotate-90'"
              aria-hidden="true"
            />
            {{ t('installProgress.viewLogs') }}
          </Button>
          <pre
            v-show="logsOpen"
            id="build-progress-logs"
            ref="logsRef"
            class="m-0 mt-3 h-[148px] min-h-[82px] overflow-y-auto overscroll-contain rounded-xl bg-[rgb(235_235_235/0.05)] px-3 py-[13px] font-mono text-xs/4 break-words whitespace-pre-wrap text-muted-foreground select-text"
            tabindex="0"
            data-testid="build-progress-logs"
            @scroll="followLogsWhileAtNewestLine"
            >{{ logText || emptyLogText }}</pre>
          <Button
            v-if="installFailed && logsOpen && logText"
            type="button"
            variant="secondary"
            size="unset"
            class="mt-3 h-7 w-fit gap-1.5 rounded-lg bg-[rgb(244_244_244/0.09)] px-2.5 text-xs/4 font-normal text-foreground"
            data-testid="build-progress-copy-logs"
            @click="copyLogs"
          >
            <Copy :size="12" aria-hidden="true" />
            {{ t('common.copy') }}
          </Button>
        </div>

        <div
          v-if="installFailed || failed || canCancel"
          class="flex shrink-0 items-center gap-2 border-t border-solid border-neutral-100/8 px-5 py-4"
          data-testid="build-progress-footer"
        >
          <template v-if="installFailed">
            <Button
              type="button"
              variant="muted-textonly"
              size="unset"
              class="h-9 shrink-0 gap-1.5 px-2 text-[13px]/4 font-normal text-muted-foreground hover:text-foreground"
              data-testid="build-progress-back"
              @click="emit('close')"
            >
              <ArrowLeft :size="13" aria-hidden="true" />
              {{ t('common.back') }}
            </Button>
            <Button
              v-if="hasCloudBuild"
              type="button"
              variant="secondary"
              size="unset"
              class="ml-auto h-9 shrink-0 gap-1.5 rounded-[10px] bg-[rgb(244_244_244/0.09)] px-[17px] text-[13px]/4 font-normal text-foreground"
              data-testid="build-progress-use-cloud"
              @click="emit('use-cloud')"
            >
              <Cloud :size="13" aria-hidden="true" />
              {{ t('installProgress.useCloudInstead') }}
            </Button>
            <Button
              v-if="canRetryInstall"
              type="button"
              variant="inverted"
              size="unset"
              class="h-9 shrink-0 gap-1.5 rounded-[10px] px-[17px] text-[13px]/4 font-normal"
              :class="!hasCloudBuild && 'ml-auto'"
              data-testid="build-progress-reinstall"
              @click="emit('reinstall')"
            >
              <RotateCcw :size="13" aria-hidden="true" />
              {{ t('installProgress.startAgain') }}
            </Button>
          </template>
          <template v-else-if="failed">
            <Button
              type="button"
              variant="secondary"
              size="unset"
              class="ml-auto h-9 shrink-0 rounded-[10px] bg-[rgb(244_244_244/0.09)] px-[17px] text-[13px]/4 font-normal text-foreground"
              data-testid="build-progress-close-failed"
              @click="emit('close')"
            >
              {{ t('common.close') }}
            </Button>
            <Button
              v-if="launching"
              type="button"
              variant="inverted"
              size="unset"
              class="h-9 shrink-0 rounded-[10px] px-[17px] text-[13px]/4 font-normal"
              data-testid="build-progress-retry"
              @click="emit('retry')"
            >
              {{ t('installProgress.startAgain') }}
            </Button>
          </template>
          <Button
            v-else-if="canCancel"
            type="button"
            variant="secondary"
            size="unset"
            class="ml-auto h-9 shrink-0 rounded-[10px] bg-[rgb(244_244_244/0.09)] px-[17px] text-[13px]/4 font-normal text-foreground"
            :disabled="cancelling"
            data-testid="build-progress-cancel"
            @click="cancel"
          >
            {{ cancelLabel }}
          </Button>
        </div>
      </div>

      <Button
        type="button"
        variant="secondary"
        size="unset"
        class="absolute top-px -right-[47px] size-9 rounded-full modal-close-fill [--modal-close-card:rgb(37_37_37)] p-0 text-white"
        :aria-label="t('common.close')"
        data-testid="build-progress-close"
        @click="emit('close')"
      >
        <X :size="13" :stroke-width="1.6" />
      </Button>
    </div>
  </DesktopDialogSurface>
</template>
