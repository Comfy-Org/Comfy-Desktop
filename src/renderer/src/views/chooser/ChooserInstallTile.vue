<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useNow } from '@vueuse/core'
import { Ellipsis, LoaderCircle, OctagonAlert, Power, Server } from '@lucide/vue'
import { useSessionStore } from '../../stores/sessionStore'
import {
  buildFailure,
  inPlaceTaskLabel,
  launchFailed,
  useBuildProgress
} from '../../composables/useBuildProgress'
import { isPromotingToWorkspace } from '../../composables/useInstallContextMenu'
import { useLocalDeviceKind } from '../../composables/useLocalDeviceKind'
import { useProgressStore } from '../../stores/progressStore'
import {
  buildDeviceKind,
  HOME_BUILD_TONES,
  homeBuildTone,
  isBuildUpdating,
  isCloudBuild,
  buildUsageLabel
} from '../../panel/home/homeBuild'
import Tooltip from '../../components/ui/Tooltip.vue'
import BuildDeviceArt from '../../panel/home/BuildDeviceArt.vue'
import BuildMenu, { type BuildMenuAnchor } from '../../panel/home/BuildMenu.vue'
import BuildMetaLine from '../../panel/home/BuildMetaLine.vue'
import BuildProgressBar from '../../panel/home/BuildProgressBar.vue'
import TruncatedText from '../../components/TruncatedText.vue'
import WorkspaceAvatar from '../../components/WorkspaceAvatar.vue'
import RunOnCloudButton from './RunOnCloudButton.vue'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
import { isBuildInstall } from '../../devplatform/buildState'
import { joinDistinctFacts } from '../../lib/formatting'
import { isFirstInstallRunning, versionWhileInstalling } from '../../lib/installTarget'
import type { Installation } from '../../types/ipc'

interface Props {
  installation: Installation
  showWhyCloud?: boolean
  lifecycleStatus?: 'idle' | 'launching' | 'running' | 'stopping' | 'error'
  showMenu?: boolean
  showFreeRunsPill?: boolean
  autoStart?: boolean
  loggedOut?: boolean
  workspaceBadge?: { name: string; tier: string | null }
  runOnCloud?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  lifecycleStatus: undefined,
  showMenu: true,
  workspaceBadge: undefined
})

const emit = defineEmits<{
  pick: [installation: Installation]
  'open-details': [installation: Installation]
  'why-cloud': []
  'run-on-cloud': [installation: Installation]
}>()

const { t, locale } = useI18n()
const localDeviceKind = useLocalDeviceKind()
const sessionStore = useSessionStore()

const inst = computed(() => props.installation)
const install = useBuildProgress(() => props.installation)
const progressStore = useProgressStore()

const failure = computed(() => buildFailure(inst.value, sessionStore, progressStore, t))

const isBusy = computed(() => install.progress.value !== null)
const isUninstalling = computed(() => install.progress.value?.kind === 'uninstall')
const isUpdatingHere = computed(() => {
  const kind = install.progress.value?.kind
  return kind === 'update' || kind === 'working'
})
const isPromoting = computed(() => isPromotingToWorkspace(inst.value))
const progressLabel = computed(() => {
  const current = install.progress.value
  if (!current) return ''
  if (current.cancelling) return t('installProgress.cancelling')
  if (current.kind === 'uninstall') {
    return current.percent === null
      ? t('uninstallProgress.status')
      : t('uninstallProgress.tileStatus', { percent: current.percent })
  }
  const inPlace = inPlaceTaskLabel(current, t)
  if (inPlace !== null) return inPlace
  const phase = t(current.kind === 'launch' ? 'home.buildStartingComfyUI' : 'home.buildInstalling')
  return current.percent == null
    ? phase
    : t('installProgress.detail', { phase, percent: current.percent })
})
const toneStyle = computed(() => HOME_BUILD_TONES[homeBuildTone(props.installation)])

const isRunning = computed(() =>
  props.lifecycleStatus == null
    ? sessionStore.isRunning(inst.value.id)
    : props.lifecycleStatus === 'running'
)
const isLaunching = computed(() =>
  props.lifecycleStatus == null
    ? sessionStore.isLaunching(inst.value.id)
    : props.lifecycleStatus === 'launching'
)
const isStopping = computed(() =>
  props.lifecycleStatus == null
    ? sessionStore.isStopping(inst.value.id)
    : props.lifecycleStatus === 'stopping'
)
const isUpdating = computed(
  () =>
    !isUpdatingHere.value &&
    isBuildUpdating(inst.value, sessionStore.operationInstances.get(inst.value.id)?.actionId)
)
const hasError = computed(() =>
  props.lifecycleStatus == null
    ? sessionStore.errorInstances.has(inst.value.id)
    : props.lifecycleStatus === 'error'
)
const errorLabel = computed(() =>
  failure.value && inst.value.statusTag?.style !== 'danger'
    ? failure.value.label
    : t('chooser.statusError')
)

const canActivate = computed(
  () => !isUninstalling.value && !isUpdating.value && !isStopping.value && !isPromoting.value
)

const dangerTag = computed(() =>
  inst.value.statusTag?.style === 'danger' ? inst.value.statusTag : null
)

const statusClasses = computed<Record<string, boolean>>(() => ({
  'chooser-tile-running': isRunning.value && !isStopping.value,
  'chooser-tile-stopping opacity-70': isStopping.value,
  'chooser-tile-updating cursor-wait': isUpdating.value,
  'chooser-tile-errored': hasError.value || dangerTag.value != null
}))

const statusPill = computed<{
  label: string
  markerClass: string
  tone: 'go' | 'quiet'
  spinning?: boolean
} | null>(() => {
  if (isPromoting.value)
    return {
      label: 'devPlatform.workspace.promoting',
      markerClass: 'chooser-tile-status--promoting',
      tone: 'quiet',
      spinning: true
    }
  if (isUpdating.value)
    return {
      label: 'instancePicker.progressUpdating',
      markerClass: 'chooser-tile-status--updating',
      tone: 'quiet',
      spinning: true
    }
  if (isStopping.value)
    return {
      label: 'chooser.statusStopping',
      markerClass: 'chooser-tile-status--stopping',
      tone: 'quiet'
    }
  if (isLaunching.value)
    return {
      label: 'chooser.statusLaunching',
      markerClass: 'chooser-tile-status--launching',
      tone: 'quiet',
      spinning: true
    }
  if (isRunning.value)
    return {
      label: 'chooser.statusRunning',
      markerClass: 'chooser-tile-status--running',
      tone: 'go'
    }
  return null
})

const offersWhyCloud = computed(
  () =>
    props.showWhyCloud &&
    !hasError.value &&
    !isRunning.value &&
    !statusPill.value &&
    !dangerTag.value
)

const startsWithDesktop = computed(() => props.autoStart && !isCloudBuild(inst.value))
const needsLogIn = computed(() => props.loggedOut && isCloudBuild(inst.value))
const now = useNow({ interval: 60_000 })
const restingLabel = computed(() => {
  if (startsWithDesktop.value) return t('home.autoStartOn')
  if (needsLogIn.value) return t('home.buildLogInToUse')
  return buildUsageLabel(inst.value, now.value.getTime(), t, locale.value)
})

const isFromBuild = computed(() => isBuildInstall(inst.value))

const buildVersion = computed(() =>
  typeof inst.value.distributionVersion === 'string' ? inst.value.distributionVersion : ''
)

const sourceLabel = computed(() => {
  if (isFromBuild.value) return ''
  const raw =
    inst.value.sourceId === 'desktop'
      ? inst.value.sourceLabel
      : inst.value.listPreview || inst.value.sourceLabel
  return raw ? raw.replace(/^https?:\/\//, '') : raw
})

const shownVersion = computed(() =>
  versionWhileInstalling(
    inst.value,
    isFirstInstallRunning(inst.value, install.progress.value?.kind),
    t
  )
)

const trailingFact = computed(() =>
  isFromBuild.value
    ? buildVersion.value
      ? t('devPlatform.build.version', { version: buildVersion.value })
      : ''
    : shownVersion.value || ''
)

const leadingFact = computed(() => {
  if (props.workspaceBadge) return props.workspaceBadge.name
  return isFromBuild.value ? inst.value.version || '' : sourceLabel.value
})

const showsUpdateNote = computed(
  () =>
    !isUninstalling.value &&
    !isUpdatingHere.value &&
    inst.value.statusTag?.style === 'update' &&
    !isUpdating.value
)

const metaLine = computed(() => joinDistinctFacts([leadingFact.value, trailingFact.value]))

const distinctTrailingFact = computed(() =>
  joinDistinctFacts([leadingFact.value, trailingFact.value]) === leadingFact.value.trim()
    ? ''
    : trailingFact.value
)

const opensLogs = computed(
  () => isBusy.value || (!dangerTag.value && launchFailed(progressStore, inst.value.id))
)
const opensExisting = computed(
  () =>
    isRunning.value ||
    isLaunching.value ||
    hasError.value ||
    dangerTag.value ||
    inst.value.sourceCategory === 'cloud' ||
    inst.value.sourceCategory === 'remote'
)
const openHint = computed(() => {
  if (opensLogs.value) return t('home.buildClickToViewLogs')
  return t(opensExisting.value ? 'home.buildClickToOpen' : 'home.buildClickToStart')
})
const openLabel = computed(() => {
  if (opensLogs.value) return t('installProgress.viewLogs')
  return t(opensExisting.value ? 'chooser.openInstall' : 'chooser.startInstall')
})

const tileEl = useTemplateRef<HTMLElement>('tile')
const nameClipped = ref(false)

function measureName(): void {
  const label = tileEl.value?.querySelector<HTMLElement>('.chooser-tile-name .truncated-text')
  nameClipped.value = !!label && label.scrollWidth > label.clientWidth
}

const tileHint = computed(() =>
  nameClipped.value ? [inst.value.name, openHint.value].filter(Boolean).join(' · ') : openHint.value
)

const canOpenMenu = computed(() => props.showMenu && !isUpdating.value)

function open(): void {
  if (!canActivate.value) return
  if (opensLogs.value) install.viewLogs()
  else if (dangerTag.value) emit('open-details', inst.value)
  else emit('pick', inst.value)
}

const openButton = useTemplateRef<HTMLButtonElement>('openButton')
const { open: menuOpen, menuProps, show: showMenuAtPointer, toggle: toggleMenu } = usePointMenu()
watch(canOpenMenu, (enabled) => {
  if (!enabled) menuOpen.value = false
})
const moreButton = shallowRef<HTMLElement | null>(null)
const menuReturnFocus = shallowRef<HTMLElement | null>(null)
const menuAnchor = computed<BuildMenuAnchor | undefined>(() => {
  const button = moreButton.value
  if (!button) return menuProps.value.reference
  return { getBoundingClientRect: () => button.getBoundingClientRect() }
})

function openMoreMenu(event: MouseEvent): void {
  if (!canOpenMenu.value) return
  const button = event.currentTarget as HTMLElement
  moreButton.value = button
  menuReturnFocus.value = button
  toggleMenu(event)
}

function openContextMenu(event: MouseEvent): void {
  if (!canOpenMenu.value) return
  moreButton.value = null
  menuReturnFocus.value = openButton.value
  showMenuAtPointer(event)
}
</script>

<template>
  <div
    ref="tile"
    class="chooser-tile chooser-tile--install group/tile relative flex h-25 min-w-0 items-center gap-[18px] overflow-hidden rounded-2xl bg-card bg-[linear-gradient(180deg,var(--build-card-sheen),transparent_40%)] [box-shadow:var(--build-card-highlight)] px-[18px] transition-colors select-none"
    :class="[statusClasses, canActivate && 'cursor-pointer hover:bg-(--build-card-hover)']"
    :data-testid="TID.dashboardTile(inst.id)"
    :data-source-category="inst.sourceCategory"
    @click="open"
    @contextmenu.prevent="openContextMenu"
    @pointerenter="measureName"
  >
    <Tooltip
      v-if="canActivate"
      class="absolute inset-0 flex"
      :text="tileHint"
      side="top"
      :delay-ms="500"
      :should-open="() => !menuOpen"
    >
      <button
        ref="openButton"
        type="button"
        class="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        :aria-label="`${inst.name}, ${openLabel}`"
        data-testid="chooser-tile-open"
        @focus="measureName"
      />
    </Tooltip>
    <span
      class="pointer-events-none absolute inset-0 origin-[8%_0%] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
      :class="
        canActivate &&
        !isBusy &&
        'group-hover/tile:scale-[2.6] group-has-[:focus-visible]/tile:scale-[2.6]'
      "
      :style="{
        background: `radial-gradient(60% 130% at 8% 0%, rgb(${toneStyle.tint} / 0.3), rgb(${toneStyle.tint} / 0) 70%)`
      }"
      aria-hidden="true"
    />
    <span
      v-if="inst.sourceCategory === 'remote'"
      class="chooser-tile-icon pointer-events-none relative flex size-16 shrink-0 items-center justify-center"
    >
      <Server :size="22" class="text-muted-foreground" aria-hidden="true" />
    </span>
    <span v-else class="pointer-events-none relative shrink-0">
      <BuildDeviceArt
        class="chooser-tile-icon pointer-events-none relative shrink-0"
        :kind="buildDeviceKind(inst, localDeviceKind)"
        :glow="toneStyle.glow"
      />
      <WorkspaceAvatar
        v-if="props.workspaceBadge"
        class="absolute -right-1 -bottom-1 ring-2 ring-card"
        :workspace-name="props.workspaceBadge.name"
        :subscription-tier="props.workspaceBadge.tier"
        size="sm"
      />
    </span>

    <div
      class="chooser-tile-body pointer-events-none relative flex min-w-0 flex-1 flex-col"
      :class="
        canOpenMenu &&
        (props.runOnCloud
          ? ['group-hover/tile:pr-24', 'group-focus-within/tile:pr-24', menuOpen && 'pr-24']
          : ['group-hover/tile:pr-10', 'group-focus-within/tile:pr-10', menuOpen && 'pr-10'])
      "
    >
      <div class="flex h-4 min-w-0 items-center gap-1.5 text-xs/4 text-muted-foreground">
        <span
          v-if="isBusy"
          class="chooser-tile-status flex min-w-0 items-center gap-1.5"
          :data-testid="`chooser-tile-progress-${inst.id}`"
        >
          <LoaderCircle
            :size="12"
            class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span class="truncate">{{ progressLabel }}</span>
        </span>
        <span
          v-else-if="(hasError || dangerTag) && canActivate"
          class="flex min-w-0 items-center gap-1.5 text-destructive"
          :class="hasError ? 'chooser-tile-error-badge' : 'chooser-tile-danger-tag'"
        >
          <OctagonAlert :size="12" class="shrink-0" aria-hidden="true" />
          <span class="truncate">{{ hasError ? errorLabel : dangerTag?.label }}</span>
        </span>
        <span
          v-else-if="statusPill"
          class="chooser-tile-status flex min-w-0 items-center gap-1.5"
          :class="statusPill.markerClass"
        >
          <LoaderCircle
            v-if="statusPill.spinning"
            :size="12"
            class="chooser-tile-status-spinner shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span
            v-else-if="statusPill.tone === 'go'"
            class="size-1.5 shrink-0 rounded-full bg-[#59d38c] shadow-[0_0_0_3px_rgb(89_211_140/0.36)]"
            aria-hidden="true"
          />
          <span class="truncate">{{ t(statusPill.label) }}</span>
        </span>
        <span v-else class="flex min-w-0 items-center gap-1.5">
          <Power
            v-if="startsWithDesktop"
            :size="12"
            class="shrink-0"
            aria-hidden="true"
            :data-testid="`chooser-tile-starts-with-desktop-${inst.id}`"
          />
          <span class="truncate">{{ restingLabel }}</span>
        </span>
        <span
          v-if="props.showFreeRunsPill && !hasError && !isRunning && !statusPill && !dangerTag"
          class="chooser-cloud-runs-pill ml-1 inline-flex h-4 shrink-0 items-center rounded-[5px] bg-foreground/10 px-1.5 text-[11px] font-medium whitespace-nowrap text-foreground"
          data-testid="chooser-cloud-runs-pill"
          ><span class="block lowercase first-letter:uppercase">{{
            $t('firstUse.cloudFreeRunsPill')
          }}</span></span
        >
      </div>

      <div
        class="chooser-tile-name-row mt-1 flex min-w-0 items-center gap-1.5 [&_.tooltip-wrap]:flex-none"
      >
        <TruncatedText
          class="chooser-tile-name mt-0 block max-w-full min-w-0 text-[15px]/[21px] font-semibold text-foreground [&.tooltip-wrap]:block"
          :text="inst.name"
        />
      </div>
      <BuildMetaLine
        v-if="metaLine || showsUpdateNote"
        class="chooser-tile-meta-line mt-0.5"
        :text="leadingFact"
        :trailing="distinctTrailingFact"
        :build-name="inst.name"
        :show-update="showsUpdateNote"
        @open-update="emit('open-details', inst)"
      />
    </div>

    <div
      v-if="props.runOnCloud && canActivate"
      class="absolute top-1/2 right-[50px] -translate-y-1/2 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 motion-reduce:transition-none"
      :class="menuOpen && 'opacity-100'"
    >
      <RunOnCloudButton expands @run="emit('run-on-cloud', inst)" />
    </div>
    <Button
      v-if="canOpenMenu"
      type="button"
      variant="muted-textonly"
      size="unset"
      class="chooser-tile-kebab absolute top-1/2 right-2.5 size-8 -translate-y-1/2 rounded-lg p-0 opacity-0 transition-opacity duration-150 group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100 motion-reduce:transition-none"
      :class="menuOpen && 'opacity-100'"
      :title="t('chooser.moreActions')"
      :aria-label="t('chooser.moreActions')"
      :data-testid="TID.dashboardTileKebab(inst.id)"
      @click.stop="openMoreMenu"
      @contextmenu.stop.prevent="openMoreMenu"
    >
      <Ellipsis :size="15" aria-hidden="true" />
    </Button>
    <BuildProgressBar
      v-if="install.progress.value?.percent != null"
      :percent="install.progress.value.percent"
      :label="progressLabel"
      :data-testid="`chooser-tile-progress-bar-${inst.id}`"
    />
    <BuildMenu
      v-if="canOpenMenu && menuAnchor"
      v-model:open="menuOpen"
      :build="inst"
      :anchor="menuAnchor"
      :align="moreButton ? 'end' : 'start'"
      :return-focus="menuReturnFocus"
      :why-cloud="offersWhyCloud"
      @why-cloud="emit('why-cloud')"
    />
  </div>
</template>
