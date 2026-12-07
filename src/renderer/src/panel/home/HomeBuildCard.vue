<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useNow } from '@vueuse/core'
import { Ellipsis, LoaderCircle, OctagonAlert, Power } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import BuildDeviceArt from './BuildDeviceArt.vue'
import WorkspaceAvatar from '../../components/WorkspaceAvatar.vue'
import type { WorkspaceBadge } from '../../composables/useWorkspaceBadge'
import BuildMenu, { type BuildMenuAnchor } from './BuildMenu.vue'
import BuildMetaLine from './BuildMetaLine.vue'
import BuildProgressBar from './BuildProgressBar.vue'
import Tooltip from '../../components/ui/Tooltip.vue'
import {
  HOME_BUILD_TONES,
  homeBuildTone,
  isBuildOpenBlocked,
  homeBuildDetail,
  buildDeviceKind,
  buildUsageLabel,
  isCloudBuild,
  type HomeBuildStatus
} from './homeBuild'
import {
  buildFailure,
  inPlaceTaskLabel,
  launchFailed,
  useBuildProgress
} from '../../composables/useBuildProgress'
import { isFirstInstallRunning } from '../../lib/installTarget'
import { isPromotingToWorkspace } from '../../composables/useInstallContextMenu'
import { useLocalDeviceKind } from '../../composables/useLocalDeviceKind'
import { useProgressStore } from '../../stores/progressStore'
import { useSessionStore } from '../../stores/sessionStore'
import type { Installation } from '../../types/ipc'

const {
  build,
  status,
  autoStart = false,
  loggedOut = false,
  workspaceBadge = undefined
} = defineProps<{
  build: Installation
  status: HomeBuildStatus
  autoStart?: boolean
  loggedOut?: boolean
  workspaceBadge?: WorkspaceBadge
}>()

const emit = defineEmits<{ open: []; 'open-update': [] }>()

const { t, locale } = useI18n()
const localDeviceKind = useLocalDeviceKind()
const install = useBuildProgress(() => build)
const progressStore = useProgressStore()
const sessionStore = useSessionStore()
const busy = computed(() => install.progress.value !== null)
const starting = computed(() => install.progress.value?.kind === 'launch')
const uninstalling = computed(() => install.progress.value?.kind === 'uninstall')
const installing = computed(() => install.progress.value?.kind === 'install')
const updating = computed(() => install.progress.value?.kind === 'update')
const working = computed(() => install.progress.value?.kind === 'working')
const startingUp = computed(() => starting.value || (!busy.value && status === 'starting'))
const changesInPlace = computed(() => updating.value || working.value)
const showsUpdateLock = computed(() => status === 'updating' && !changesInPlace.value)
const promoting = computed(() => isPromotingToWorkspace(build))
const canOpen = computed(
  () =>
    !uninstalling.value && !promoting.value && (changesInPlace.value || !isBuildOpenBlocked(status))
)
const busyTestId = computed(() => {
  if (uninstalling.value) return 'home-build-uninstalling'
  if (updating.value) return 'home-build-updating'
  if (working.value) return 'home-build-working'
  return starting.value ? 'home-build-starting' : 'home-build-installing'
})
const failure = computed(() => buildFailure(build, sessionStore, progressStore, t))
const broken = computed(() =>
  failure.value?.kind === 'broken' || failure.value?.kind === 'didnt-start'
    ? failure.value.label
    : undefined
)
const startFailedLogs = computed(
  () => build.statusTag?.style !== 'danger' && launchFailed(progressStore, build.id)
)

const toneStyle = computed(() => HOME_BUILD_TONES[homeBuildTone(build)])
const needsLogIn = computed(() => loggedOut && isCloudBuild(build))
const now = useNow({ interval: 60_000 })
const restingLabel = computed(() =>
  needsLogIn.value
    ? t('home.buildLogInToUse')
    : buildUsageLabel(build, now.value.getTime(), t, locale.value)
)
const statusLabel = computed(() => {
  if (install.progress.value?.cancelling) return t('installProgress.cancelling')
  if (uninstalling.value) return t('uninstallProgress.status')
  const inPlace = install.progress.value ? inPlaceTaskLabel(install.progress.value, t) : null
  if (inPlace !== null) return inPlace
  if (starting.value) return t('home.buildStarting')
  if (busy.value) {
    const phase = t('home.buildInstalling')
    const percent = install.progress.value?.percent
    return percent == null ? phase : t('installProgress.detail', { phase, percent })
  }
  if (promoting.value) return t('devPlatform.workspace.promoting')
  if (status === 'stopping') return t('chooser.statusStopping')
  if (status === 'updating') return t('instancePicker.progressUpdating')
  if (broken.value) return broken.value
  switch (status) {
    case 'running':
      return t('home.buildRunning')
    case 'starting':
      return t('home.buildStarting')
    case 'update':
    case 'ready':
      return autoStart && !isCloudBuild(build) ? t('home.autoStartOn') : restingLabel.value
    default:
      return status satisfies never
  }
})
const statusTone = computed(() => {
  if (startingUp.value) return 'text-foreground'
  return canOpen.value && !busy.value && broken.value ? 'text-destructive' : 'text-muted-foreground'
})
const detail = computed(() =>
  isCloudBuild(build)
    ? t('home.cloudHardware')
    : homeBuildDetail(build, t, isFirstInstallRunning(build, install.progress.value?.kind))
)
const isRunning = computed(() => status === 'running')
const resting = computed(() => status === 'ready' || status === 'update')
const showsUpdateNote = computed(
  () =>
    !uninstalling.value &&
    !installing.value &&
    !changesInPlace.value &&
    status !== 'updating' &&
    build.statusTag?.style === 'update'
)
const subtitle = computed(() => (uninstalling.value ? install.detail.value : detail.value))
const openHint = computed(() => {
  if (!canOpen.value) return ''
  if (busy.value || startFailedLogs.value) return t('home.buildClickToViewLogs')
  if (
    broken.value ||
    isRunning.value ||
    status === 'starting' ||
    build.sourceCategory === 'remote' ||
    isCloudBuild(build)
  )
    return t('home.buildClickToOpen')
  return t('home.buildClickToStart')
})
const testId = computed(() => (busy.value ? busyTestId.value : 'home-build'))
const homeTourAnchor = computed(() => {
  if (isCloudBuild(build)) return 'cloud-build'
  return build.sourceCategory === 'local' ? 'local-build' : undefined
})

function onClick(): void {
  if (!canOpen.value) return
  if (busy.value) install.viewLogs()
  else emit('open')
}

const openButton = useTemplateRef<HTMLButtonElement>('openButton')
const { open: menuOpen, menuProps, show: showMenuAtPointer, toggle: toggleMenu } = usePointMenu()
const moreButton = shallowRef<HTMLElement | null>(null)
const menuReturnFocus = shallowRef<HTMLElement | null>(null)
const menuAnchor = computed<BuildMenuAnchor | undefined>(() => {
  const button = moreButton.value
  if (!button) return menuProps.value.reference
  return { getBoundingClientRect: () => button.getBoundingClientRect() }
})

function openMoreMenu(event: MouseEvent): void {
  const button = event.currentTarget as HTMLElement
  moreButton.value = button
  menuReturnFocus.value = button
  toggleMenu(event)
}

function openContextMenu(event: MouseEvent): void {
  if (showsUpdateLock.value) return
  moreButton.value = null
  menuReturnFocus.value = openButton.value
  showMenuAtPointer(event)
}
</script>

<template>
  <div
    class="group relative flex h-25 w-full items-center gap-[18px] overflow-hidden rounded-2xl bg-card bg-[linear-gradient(180deg,var(--build-card-sheen),transparent_40%)] [box-shadow:var(--build-card-highlight)] px-[18px] text-left transition-colors"
    :class="canOpen && 'cursor-pointer hover:bg-(--build-card-hover)'"
    :data-testid="testId"
    :data-build-id="build.id"
    :data-home-tour="homeTourAnchor"
    :data-build-running="status === 'running' || status === 'starting' ? 'true' : undefined"
    @click="onClick"
    @contextmenu.prevent="openContextMenu"
  >
    <Tooltip
      v-if="!uninstalling && !promoting"
      class="absolute inset-0 flex"
      :text="openHint"
      :disabled="!canOpen"
      side="top"
      :delay-ms="500"
      :should-open="() => !menuOpen"
    >
      <button
        ref="openButton"
        type="button"
        class="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        :aria-label="`${build.name}, ${statusLabel}`"
        :disabled="!canOpen"
        data-testid="home-build-open"
      />
    </Tooltip>
    <span
      class="pointer-events-none absolute inset-0 origin-[8%_0%] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
      :class="canOpen && !busy && 'group-hover:scale-[2.6] group-has-[:focus-visible]:scale-[2.6]'"
      :style="{
        background: `radial-gradient(60% 130% at 8% 0%, rgb(${toneStyle.tint} / 0.3), rgb(${toneStyle.tint} / 0) 70%)`
      }"
      data-testid="home-build-glow"
      aria-hidden="true"
    />
    <span class="pointer-events-none relative shrink-0">
      <BuildDeviceArt
        class="pointer-events-none relative shrink-0"
        :kind="buildDeviceKind(build, localDeviceKind)"
        :glow="toneStyle.glow"
      />
      <WorkspaceAvatar
        v-if="workspaceBadge"
        class="absolute -right-1 -bottom-1 ring-2 ring-card"
        :workspace-name="workspaceBadge.name"
        :subscription-tier="workspaceBadge.tier"
        size="sm"
        data-testid="home-build-workspace-badge"
      />
    </span>
    <span
      class="pointer-events-none relative flex min-w-0 flex-1 flex-col group-hover:pr-10 group-has-[:focus-visible]:pr-10"
      :class="menuOpen && 'pr-10'"
    >
      <span
        class="flex h-4 items-center gap-1.5 text-xs/4"
        :class="statusTone"
        :role="startingUp ? 'status' : undefined"
        :aria-live="startingUp ? 'polite' : undefined"
        :data-starting="startingUp ? 'true' : undefined"
        data-testid="home-build-status"
      >
        <span
          v-if="startingUp"
          class="size-1.5 shrink-0 animate-status-starting rounded-full bg-status-starting shadow-[0_0_0_3px_rgb(245_158_11/0.36)] motion-reduce:animate-none"
          aria-hidden="true"
          data-testid="home-build-starting-dot"
        />
        <LoaderCircle
          v-else-if="busy || promoting || status === 'updating'"
          :size="12"
          class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
          aria-hidden="true"
          data-testid="home-build-spinner"
        />
        <OctagonAlert
          v-else-if="canOpen && broken"
          :size="12"
          class="shrink-0"
          aria-hidden="true"
        />
        <span
          v-else-if="isRunning"
          class="size-1.5 shrink-0 rounded-full bg-[#59d38c] shadow-[0_0_0_3px_rgb(89_211_140/0.36)]"
          aria-hidden="true"
          data-testid="home-build-running-dot"
        />
        <Power
          v-else-if="resting && autoStart && !isCloudBuild(build)"
          :size="12"
          class="shrink-0"
          aria-hidden="true"
          data-testid="home-build-starts-with-desktop"
        />
        <span class="truncate">{{ statusLabel }}</span>
      </span>
      <span
        class="mt-1 truncate text-[15px]/[21px] font-semibold text-foreground"
        data-testid="home-build-name"
      >
        {{ build.name }}
      </span>
      <BuildMetaLine
        class="mt-0.5"
        :data-testid="uninstalling ? 'home-build-install-detail' : 'home-build-detail'"
        :text="subtitle"
        :build-name="build.name"
        :show-update="showsUpdateNote"
        @open-update="emit('open-update')"
      />
    </span>
    <Button
      v-if="!showsUpdateLock"
      type="button"
      variant="muted-textonly"
      size="unset"
      class="absolute top-1/2 right-2.5 size-8 -translate-y-1/2 rounded-lg p-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 motion-reduce:transition-none"
      :class="menuOpen && 'opacity-100'"
      :aria-label="t('chooser.moreActions')"
      :title="t('chooser.moreActions')"
      data-testid="home-build-more"
      @click.stop="openMoreMenu"
      @contextmenu.stop.prevent="openMoreMenu"
    >
      <Ellipsis :size="15" aria-hidden="true" />
    </Button>
    <BuildProgressBar
      v-if="!startingUp && install.progress.value?.percent != null"
      :percent="install.progress.value.percent"
      :label="statusLabel"
      data-testid="home-build-progress"
    />
    <BuildMenu
      v-if="!showsUpdateLock && menuAnchor"
      v-model:open="menuOpen"
      :build="build"
      :anchor="menuAnchor"
      :align="moreButton ? 'end' : 'start'"
      :return-focus="menuReturnFocus"
    />
  </div>
</template>
