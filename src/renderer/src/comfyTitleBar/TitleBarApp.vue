<script setup lang="ts">
import './titleBar.css'
import { ref, computed, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'
import { I18nT, useI18n } from 'vue-i18n'
import {
  ArrowDownToLine,
  Bell,
  House,
  LoaderCircle,
  Menu as MenuIcon,
  RotateCw,
  ZoomIn
} from '@lucide/vue'
import { useTitleBarTooltip } from './useTitleBarTooltip'
import { useTitleBarMenus } from './useTitleBarMenus'
import { useTitleBarIdentity } from './useTitleBarIdentity'
import { useTitleBarHoverGate } from './useTitleBarHoverGate'
import { useBetaActivationNotice } from './useBetaActivationNotice'
import { useRunningApps } from './useRunningApps'
import type { TitleBarApps } from '@renderer/types/ipc'
import { useAppLocale, windowApiLocaleSource } from '@renderer/lib/useAppLocale'
import ComfyCLogo from '@renderer/components/icons/ComfyCLogo.vue'

const { t } = useI18n()
const { syncLocale } = useAppLocale(windowApiLocaleSource())

type ComfyPanelKey =
  'comfy' | 'performance-test' | 'benchmarks' | 'new-install' | 'track' | 'load-snapshot'

type CoachmarkKind = 'beta-notice'

interface MenuAnchor {
  x: number
  y: number
}

interface DownloadsTrayEntry {
  url: string
  filename: string
  directory?: string
  progress: number
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled'
  error?: string
}

interface DownloadsTrayState {
  active: DownloadsTrayEntry[]
  recent: DownloadsTrayEntry[]
}

interface Bridge {
  getInstallationId: () => string | null
  isMac: () => boolean
  isLinux: () => boolean
  setPanel: (panel: ComfyPanelKey) => void
  openNewWindow: () => void
  openFileMenu: (anchor: MenuAnchor) => void
  dismissFileMenu: () => void
  showTooltip: (payload: { text: string; leftX: number; rightX: number; bottomY: number }) => void
  hideTooltip: () => void
  showCoachmark: (payload: {
    kind?: CoachmarkKind
    title: string
    body: string
    dismissLabel: string
    actionLabel?: string
    leftX: number
    rightX: number
    bottomY: number
  }) => void
  hideCoachmark: () => void
  onCoachmarkDismissed: (cb: (payload: { kind: CoachmarkKind }) => void) => () => void
  onCoachmarkAction: (cb: (payload: { kind: CoachmarkKind }) => void) => () => void
  onCoachmarkAutoHidden: (cb: (payload: { kind: CoachmarkKind }) => void) => () => void
  onCoachmarkSettled: (cb: (payload: { kind: CoachmarkKind }) => void) => () => void
  onCoachmarkDisplaced: (cb: (payload: { kind: CoachmarkKind }) => void) => () => void
  onPanelChanged: (cb: (panel: ComfyPanelKey) => void) => () => void
  onTitleChanged: (cb: (title: string) => void) => () => void
  onSourceCategoryChanged: (cb: (category: string | null) => void) => () => void
  onZoomChanged: (cb: (level: number) => void) => () => void
  onThemeChanged: (cb: (theme: { bg: string; text: string }) => void) => () => void
  onFullscreenChanged: (cb: (fullscreen: boolean) => void) => () => void
  onMenuOpened: (cb: (info: { menu: 'menu' | 'downloads' }) => void) => () => void
  onMenuClosed: (cb: (info: { menu: 'menu' | 'downloads' }) => void) => () => void
  onFirstUseModeChanged: (
    cb: (mode: 'none' | 'consent-lockdown' | 'post-consent') => void
  ) => () => void
  onPreviewModeChanged: (cb: (preview: boolean) => void) => () => void
  onInstallationIdChanged: (cb: (installationId: string | null) => void) => () => void
  onAppUpdateStateChanged: (
    cb: (state: {
      kind: 'available' | 'downloading' | 'ready' | null
      version: string | null
      autoUpdate: boolean
    }) => void
  ) => () => void
  onInstallUpdateAvailable: (
    cb: (state: { available: boolean; version: string | null }) => void
  ) => () => void
  clickAppUpdatePill: () => void
  clickInstallUpdatePill: () => void
  onDownloadsChanged: (cb: (state: DownloadsTrayState) => void) => () => void
  clickDownloadsTray: (anchor: MenuAnchor) => void
  onAppsRunningChanged?: (cb: (apps: TitleBarApps) => void) => () => void
  clickRunningApps?: (anchor: MenuAnchor) => void
  clickFeedback: () => void
  openWhatsNewMenu: (anchor: { x: number; y: number }) => void
  clickRefreshInstance: () => void
  clickHome: () => void
  resetZoom: () => void
  ready: () => void
}

const bridge = (window as unknown as { __comfyTitleBar?: Bridge }).__comfyTitleBar

const titleMenuButtonClass =
  '[-webkit-app-region:no-drag] inline-flex items-center gap-0 rounded-[4px] border border-solid border-transparent bg-transparent px-1.5 py-1 [font:inherit] text-[var(--titlebar-icon)] opacity-85 cursor-pointer transition-[background-color,opacity,border-color] duration-[120ms] ease-[ease] [.title-bar:not(.is-light)_&]:rounded-control [.title-bar.is-hover-active_&]:hover:opacity-100 [.title-bar.is-hover-active_&]:hover:bg-[rgba(255,255,255,0.08)] [.title-bar.is-hover-active_&]:hover:border-[rgba(255,255,255,0.18)] [.title-bar.is-light.is-hover-active_&]:hover:bg-[rgba(0,0,0,0.06)] [.title-bar.is-light.is-hover-active_&]:hover:border-[rgba(0,0,0,0.18)] [.title-bar.is-hover-active:not(.is-light)_&]:hover:bg-secondary [.title-bar.is-hover-active:not(.is-light)_&]:hover:border-transparent'

const titleInstallPillClass = [
  '[-webkit-app-region:no-drag] inline-flex h-7 items-center gap-2 [inline-size:fit-content] [min-inline-size:200px] [max-inline-size:clamp(200px,22cqi,360px)] rounded-[999px] border border-solid border-transparent bg-[var(--chooser-surface-bg)] py-[5px] pr-2.5 pl-3 [font-family:inherit] text-[12px] leading-[inherit] font-normal text-neutral-100 cursor-default transition-[background-color,border-color,color] duration-[120ms] ease-[ease]',
  '[.title-bar.is-light_&]:bg-[rgba(0,0,0,0.04)] [.title-bar.is-light_&]:text-neutral-700',
  '[.title-bar:not(.is-light)_&]:border-border [.title-bar:not(.is-light)_&]:bg-[oklch(1_0_0/0.04)] [.title-bar:not(.is-light)_&]:text-text-muted'
].join(' ')

const titleHomeButtonClass =
  '[-webkit-app-region:no-drag] inline-flex size-7 shrink-0 items-center justify-center rounded-control border border-solid border-transparent bg-transparent p-0 [font-family:inherit] text-[13px] leading-5 font-normal text-[var(--titlebar-icon)] opacity-85 cursor-pointer transition-[background-color,opacity] duration-[120ms] ease-[ease] [.title-bar.is-hover-active_&]:hover:opacity-100 [.title-bar.is-hover-active_&]:hover:bg-secondary [.title-bar.is-light.is-hover-active_&]:hover:bg-[rgba(0,0,0,0.06)] focus-visible:outline-2 focus-visible:[outline-style:solid] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-1'

const titleDownloadsBadgeClass =
  'pointer-events-none absolute -top-1 -right-1 inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-[999px] bg-[var(--action,#60a5fa)] px-1 py-0 text-[9px] leading-none font-bold text-white tabular-nums [box-shadow:0_0_0_2px_var(--titlebar-bg-active,var(--titlebar-bg,var(--neutral-900)))] [.title-bar:not(.is-light)_&:not(.is-unseen,.is-error)]:text-background [.title-bar.is-light_&:not(.is-unseen,.is-error)]:bg-[var(--titlebar-icon)] [.title-bar.is-light_&:not(.is-unseen,.is-error)]:text-[var(--titlebar-bg-active)] [&.is-unseen]:bg-[#22c55e] [&.is-error]:bg-[var(--danger)] [.title-downloads-tray.has-active_&]:animate-[title-downloads-pulse_1.6s_ease-in-out_infinite] [.title-downloads-tray.is-flashing_&]:[animation:title-downloads-flash_0.55s_cubic-bezier(0.2,0.9,0.3,1.4)_1,title-downloads-pulse_1.6s_ease-in-out_infinite_0.6s]'

const isMac = ref(bridge?.isMac() ?? false)
const isLinux = ref(bridge?.isLinux() ?? false)
const activePanel = ref<ComfyPanelKey>('comfy')
const installationId = ref(bridge?.getInstallationId() ?? '')
const isInstallLess = ref((bridge?.getInstallationId() ?? '') === '')

const {
  installLabel,
  hasReceivedTitle,
  sourceCategory,
  themeBg,
  themeText,
  isFullscreen,
  isConsentLockdown,
  isFirstUseLockdown,
  isLoadingLockdown,
  installTypeMeta,
  installTypeLabel,
  showInstallTypeIcon,
  showBrandMark,
  isLight
} = useTitleBarIdentity({ bridge, isInstallLess })

const showRefreshButton = computed(
  () =>
    (sourceCategory.value === 'cloud' ||
      sourceCategory.value === 'remote' ||
      sourceCategory.value === 'local') &&
    !isInstallLess.value &&
    !isFirstUseLockdown.value
)

const showHomeButton = computed(() => !isInstallLess.value && !isFirstUseLockdown.value)

const zoomLevel = ref(0)
const zoomPercent = computed(() => Math.round(Math.pow(1.2, zoomLevel.value) * 100))
const showZoomReset = computed(
  () => zoomLevel.value !== 0 && !isInstallLess.value && !isFirstUseLockdown.value
)

function handleRefreshInstance(): void {
  bridge?.clickRefreshInstance()
}

function handleHome(): void {
  hideTip()
  bridge?.clickHome()
}

function handleResetZoom(): void {
  bridge?.resetZoom()
}

let unsubTourSettings: (() => void) | null = null

const BELL_NUDGE_MS = 700
const bellNudging = ref(false)
let bellNudgeTimer: ReturnType<typeof setTimeout> | null = null

function nudgeBell(): void {
  if (bellNudgeTimer) clearTimeout(bellNudgeTimer)
  bellNudging.value = true
  bellNudgeTimer = setTimeout(() => {
    bellNudging.value = false
    bellNudgeTimer = null
  }, BELL_NUDGE_MS)
}

async function nudgeBellWhenTourEnds(): Promise<void> {
  try {
    if ((await window.api?.getSetting?.('homeTourDone')) === true) nudgeBell()
  } catch {}
}

onMounted(() => {
  unsubTourSettings =
    window.api?.onSettingsChanged?.(({ key }) => {
      if (key === 'homeTourDone') void nudgeBellWhenTourEnds()
    }) ?? null
})

onUnmounted(() => {
  unsubTourSettings?.()
  if (bellNudgeTimer) clearTimeout(bellNudgeTimer)
})

const fileBtnRef = useTemplateRef<HTMLButtonElement>('fileBtn')
const downloadsBtnRef = useTemplateRef<HTMLButtonElement>('downloadsBtn')
const runningBtnRef = useTemplateRef<HTMLButtonElement>('runningBtn')
const { hasApps, isRunning, hasReady, readyTitle, runningLabel, runningTooltip, openRunning } =
  useRunningApps(bridge, runningBtnRef)
const announcementBtnRef = useTemplateRef<HTMLButtonElement>('announcementBtn')

let unmounted = false

const { tooltipAttrs, handleTooltipPointer, hideTip } = useTitleBarTooltip({
  bridge,
  isMac
})

const { isHoverActive } = useTitleBarHoverGate({ hideTip, handleTooltipPointer })

const {
  isDownloadsOpen,
  downloadsActiveCount,
  unseenFinishedCount,
  unseenErrorCount,
  downloadsTrayLabel,
  downloadsStartedAt,
  handleFileMenu,
  handleWhatsNewMenu,
  handleDownloadsTray
} = useTitleBarMenus({
  bridge,
  hideTip,
  fileBtnRef,
  downloadsBtnRef,
  whatsNewBtnRef: announcementBtnRef
})

const betaNotice = useBetaActivationNotice({
  bridge,
  installationId: () => installationId.value,
  isInstallLess,
  isFirstUseLockdown,
  isLoadingLockdown,
  anchorRef: announcementBtnRef,
  copyFor: ({ direction, description }) => {
    const keys =
      direction === 'disabled'
        ? description
          ? (['titleBar.betaNoticeOffTitleNamed', 'titleBar.betaNoticeOffBodyNamed'] as const)
          : (['titleBar.betaNoticeOffTitle', 'titleBar.betaNoticeOffBody'] as const)
        : description
          ? (['titleBar.betaNoticeTitleNamed', 'titleBar.betaNoticeBodyNamed'] as const)
          : (['titleBar.betaNoticeTitle', 'titleBar.betaNoticeBody'] as const)
    const params = { feature: description ?? '' }
    return {
      title: t(keys[0], params),
      body: t(keys[1], params),
      dismissLabel: t('titleBar.betaNoticeDismiss'),
      actionLabel: t('titleBar.betaNoticeSettings')
    }
  }
})

function retryBetaNotice(): void {
  if (unmounted) return
  void nextTick().then(() => {
    if (!unmounted) void betaNotice.maybeShow()
  })
}

const downloadsFlash = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | null = null
watch(downloadsStartedAt, (next) => {
  if (next === 0) return
  downloadsFlash.value = true
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    downloadsFlash.value = false
    flashTimer = null
  }, 1600)
})

let unsubPanel: (() => void) | undefined
let unsubInstallationId: (() => void) | undefined
let unsubZoom: (() => void) | undefined
let unsubCoachmarkDismissed: (() => void) | undefined
let unsubCoachmarkAction: (() => void) | undefined
let unsubCoachmarkAutoHidden: (() => void) | undefined
let unsubCoachmarkSettled: (() => void) | undefined
let unsubCoachmarkDisplaced: (() => void) | undefined

onMounted(() => {
  syncLocale().catch((err) => {
    console.error('TitleBar: syncLocale failed', err)
  })

  if (!bridge) return
  unsubPanel = bridge.onPanelChanged((panel) => {
    activePanel.value = panel
  })
  unsubZoom = bridge.onZoomChanged((level) => {
    zoomLevel.value = level
  })
  unsubInstallationId = bridge.onInstallationIdChanged((nextInstallationId) => {
    const previous = installationId.value
    installationId.value = nextInstallationId ?? ''
    isInstallLess.value = nextInstallationId === null
    if (previous !== installationId.value) {
      if (betaNotice.isShowing.value) {
        bridge.hideCoachmark()
        betaNotice.forgetWithoutAcknowledging()
      }
      retryBetaNotice()
    }
  })
  unsubCoachmarkDismissed = bridge.onCoachmarkDismissed(({ kind }) => {
    if (kind === 'beta-notice') void betaNotice.dismiss()
  })
  unsubCoachmarkAction = bridge.onCoachmarkAction(({ kind }) => {
    if (kind === 'beta-notice') void betaNotice.openSettings()
  })
  unsubCoachmarkAutoHidden = bridge.onCoachmarkAutoHidden(({ kind }) => {
    if (kind === 'beta-notice') betaNotice.forgetWithoutAcknowledging()
  })
  unsubCoachmarkSettled = bridge.onCoachmarkSettled(() => {
    if (!unmounted) void betaNotice.maybeShow()
  })
  unsubCoachmarkDisplaced = bridge.onCoachmarkDisplaced(({ kind }) => {
    if (kind === 'beta-notice') betaNotice.forgetWithoutAcknowledging()
  })
  bridge.ready()
})

watch(
  [isInstallLess, isFirstUseLockdown, isLoadingLockdown],
  ([installLess, lockdown, loading]) => {
    if (installLess || lockdown || loading) {
      if (betaNotice.isShowing.value) bridge?.hideCoachmark()
      return
    }
    void nextTick().then(() => {
      requestAnimationFrame(() => {
        if (!unmounted) void betaNotice.maybeShow()
      })
    })
  },
  { immediate: true }
)

onUnmounted(() => {
  unmounted = true
  unsubPanel?.()
  unsubInstallationId?.()
  unsubZoom?.()
  unsubCoachmarkDismissed?.()
  unsubCoachmarkAction?.()
  unsubCoachmarkAutoHidden?.()
  unsubCoachmarkSettled?.()
  unsubCoachmarkDisplaced?.()
  bridge?.hideCoachmark()
  hideTip()
  if (flashTimer) {
    clearTimeout(flashTimer)
    flashTimer = null
  }
})
</script>

<template>
  <header
    class="title-bar relative box-border grid h-screen w-screen grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-solid border-current border-b-[var(--border)] bg-[var(--titlebar-bg-active,var(--titlebar-bg))] px-3 py-0 font-sans text-[12px] leading-none font-normal text-text-muted select-none [-webkit-app-region:drag] [container:title-bar_/_inline-size] [&.is-mac]:pl-[78px] [&.is-mac.is-fullscreen]:pl-3 [&:not(.is-mac,.is-linux)]:pr-[140px] [&.is-linux]:[--title-controls-left:env(titlebar-area-x,0px)] [&.is-linux]:[--title-controls-right:calc(100vw_-_env(titlebar-area-x,0px)_-_env(titlebar-area-width,100vw))] [&.is-linux]:pl-[calc(var(--title-controls-left)_+_12px)] [&.is-linux]:pr-[calc(var(--title-controls-right)_+_12px)] [&:not(.is-light)]:border-b-border [&.is-light]:border-b-[color-mix(in_srgb,var(--titlebar-icon)_16%,transparent)]"
    :class="{
      'is-mac': isMac,
      'is-linux': isLinux,
      'is-light': isLight,
      'is-fullscreen': isFullscreen,
      'is-hover-active': isHoverActive,
      'is-consent-lockdown': isConsentLockdown
    }"
    :style="{
      color: themeText ?? undefined,
      '--titlebar-bg-active': themeBg ?? undefined,
      '--titlebar-icon': themeText ?? undefined
    }"
  >
    <div class="title-cluster flex min-w-0 items-center gap-1">
      <button
        v-if="showHomeButton"
        type="button"
        class="title-home-button"
        :class="titleHomeButtonClass"
        :aria-label="t('titleBar.home')"
        v-bind="tooltipAttrs(t('titleBar.home'))"
        @click="handleHome"
      >
        <House :size="15" aria-hidden="true" />
      </button>
      <div
        v-if="showHomeButton && hasReceivedTitle"
        class="pointer-events-none flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-[var(--titlebar-icon)] opacity-60"
        data-testid="title-build-name"
      >
        <span
          aria-hidden="true"
          class="mr-[4.5px] h-3 w-px shrink-0 bg-current opacity-50"
          data-testid="title-build-divider"
        />
        <component
          :is="installTypeMeta.icon"
          v-if="showInstallTypeIcon"
          :size="14"
          class="shrink-0"
          aria-hidden="true"
        />
        <span class="max-w-60 min-w-0 truncate">{{ installLabel }}</span>
      </div>
      <div v-if="isFirstUseLockdown" class="title-install-pill" :class="titleInstallPillClass">
        <div
          class="title-install-slot title-install-slot--leading inline-flex flex-[0_0_18px] items-center justify-center"
        >
          <ComfyCLogo
            v-if="showBrandMark"
            class="title-install-brand-mark shrink-0 text-current"
            :size="16"
          />
          <component
            :is="installTypeMeta.icon"
            v-else-if="showInstallTypeIcon"
            :size="16"
            class="title-install-type-icon shrink-0 opacity-85"
            v-bind="tooltipAttrs(installTypeLabel)"
          />
        </div>
        <div
          class="title-install-slot title-install-slot--center inline-flex min-w-0 flex-auto items-center justify-center gap-1.5"
        >
          <span class="title-install-name min-w-0 truncate">{{ installLabel }}</span>
        </div>
        <div
          class="title-install-slot title-install-slot--trailing inline-flex flex-[0_0_18px] items-center justify-center"
        ></div>
      </div>
    </div>

    <div class="title-center"></div>

    <div class="title-trailing flex items-center gap-2 [justify-self:end]">
      <Transition name="title-zoom-fade">
        <button
          v-if="showZoomReset"
          type="button"
          class="title-zoom-reset [&:is(.title-zoom-fade-enter-active,.title-zoom-fade-leave-active)]:transition-[opacity,transform] [&:is(.title-zoom-fade-enter-active,.title-zoom-fade-leave-active)]:duration-[160ms] [&:is(.title-zoom-fade-enter-active,.title-zoom-fade-leave-active)]:ease-[ease] [&:is(.title-zoom-fade-enter-from,.title-zoom-fade-leave-to)]:opacity-0 [&:is(.title-zoom-fade-enter-from,.title-zoom-fade-leave-to)]:[transform:scale(0.9)] [-webkit-app-region:no-drag] inline-flex shrink-0 items-center gap-1 rounded-[999px] border border-solid border-transparent bg-transparent px-2 py-[3px] [font-family:inherit] text-[11px] leading-[14px] font-normal text-[var(--titlebar-icon)] opacity-85 tabular-nums cursor-pointer transition-[background-color,opacity,border-color,color] duration-[120ms] ease-[ease] [.title-bar.is-hover-active_&]:hover:opacity-100 [.title-bar.is-hover-active_&]:hover:bg-[rgba(255,255,255,0.08)] [.title-bar.is-hover-active_&]:hover:border-[rgba(255,255,255,0.18)] [.title-bar.is-light.is-hover-active_&]:hover:bg-[rgba(0,0,0,0.06)] [.title-bar.is-light.is-hover-active_&]:hover:border-[rgba(0,0,0,0.18)] [.title-bar.is-hover-active:not(.is-light)_&]:hover:bg-secondary [.title-bar.is-hover-active:not(.is-light)_&]:hover:border-transparent focus-visible:outline-2 focus-visible:[outline-style:solid] focus-visible:outline-[var(--focus-ring)] focus-visible:outline-offset-1"
          v-bind="tooltipAttrs(t('titleBar.resetZoomTooltip'))"
          @click="handleResetZoom"
        >
          <ZoomIn :size="14" class="title-zoom-reset-icon" />
          <span class="title-zoom-reset-percent tracking-[0.01em]">{{ zoomPercent }}%</span>
        </button>
      </Transition>
      <button
        v-if="showRefreshButton"
        type="button"
        class="title-menu-button title-menu-button--icon title-refresh-button"
        :class="titleMenuButtonClass"
        v-bind="tooltipAttrs(t('titleBar.refreshInstanceTooltip'))"
        @click="handleRefreshInstance"
      >
        <RotateCw :size="16" />
      </button>
      <button
        v-if="hasApps"
        ref="runningBtn"
        type="button"
        class="title-running-apps inline-flex max-w-[260px] items-center gap-1.5 text-[12px] leading-4"
        :class="titleMenuButtonClass"
        data-testid="title-running-apps"
        v-bind="tooltipAttrs(runningTooltip)"
        @click="openRunning"
      >
        <LoaderCircle
          v-if="isRunning"
          :size="14"
          class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span
          v-if="hasReady"
          class="mx-1 size-1.5 shrink-0 rounded-full bg-current"
          data-testid="title-ready-dot"
          aria-hidden="true"
        />
        <I18nT
          v-if="readyTitle"
          keypath="titleBar.appReady"
          tag="span"
          scope="global"
          class="min-w-0 whitespace-nowrap"
          data-testid="title-ready-label"
        >
          <template #app>
            <span class="inline-block max-w-[160px] truncate align-bottom">{{ readyTitle }}</span>
          </template>
        </I18nT>
        <span v-else class="min-w-0 truncate">{{ runningLabel }}</span>
      </button>
      <button
        v-if="!isFirstUseLockdown"
        ref="announcementBtn"
        type="button"
        class="title-menu-button title-menu-button--icon title-announcement-button relative [&.is-nudging_svg]:origin-[50%_10%] [&.is-nudging_svg]:animate-bell-nudge motion-reduce:[&.is-nudging_svg]:animate-bell-fade"
        :class="[titleMenuButtonClass, { 'is-nudging': bellNudging }]"
        v-bind="tooltipAttrs(t('titleBar.announcementTooltip'), t('titleBar.announcement'))"
        @click="handleWhatsNewMenu"
      >
        <Bell :size="16" />
      </button>
      <button
        v-if="!isFirstUseLockdown"
        ref="downloadsBtn"
        type="button"
        class="title-downloads-tray [-webkit-app-region:no-drag] relative cursor-pointer rounded-lg border border-solid border-transparent bg-transparent px-1.5 py-1 text-[var(--titlebar-icon)] transition-[color] duration-[120ms] ease-[ease] [.title-bar.is-hover-active_&:hover:not(:disabled):not(.is-open)]:text-comfy-yellow [.title-bar.is-light.is-hover-active_&:hover:not(:disabled):not(.is-open)]:text-neutral-700 [&.has-active]:border-[rgba(96,165,250,0.55)] [&.has-active]:bg-[rgba(96,165,250,0.16)] [.title-bar.is-light_&.has-active]:border-[rgba(37,99,235,0.55)] [.title-bar.is-light_&.has-active]:bg-[rgba(37,99,235,0.12)] [&.is-open]:text-neutral-50 [.title-bar.is-light_&.is-open]:text-neutral-700 [&.is-flashing]:animate-[title-downloads-tray-flash_0.9s_ease-out_1] [&.has-unseen]:border-[rgba(34,197,94,0.55)] [&.has-unseen]:bg-[rgba(34,197,94,0.16)] [.title-bar.is-light_&.has-unseen]:border-[rgba(22,163,74,0.55)] [.title-bar.is-light_&.has-unseen]:bg-[rgba(22,163,74,0.12)] [&.has-error]:border-[color-mix(in_srgb,var(--danger)_55%,transparent)] [&.has-error]:bg-[color-mix(in_srgb,var(--danger)_16%,transparent)] [.title-bar.is-hover-active:not(.is-light)_&:not(.has-active,.has-unseen,.has-error):hover]:bg-secondary [.title-bar.is-hover-active:not(.is-light)_&:not(.has-active,.has-unseen,.has-error):hover]:border-transparent"
        :class="{
          'has-active': downloadsActiveCount > 0,
          'has-error': unseenErrorCount > 0,
          'has-unseen':
            downloadsActiveCount === 0 && unseenErrorCount === 0 && unseenFinishedCount > 0,
          'is-flashing': downloadsFlash,
          'is-open': isDownloadsOpen
        }"
        v-bind="tooltipAttrs(downloadsTrayLabel)"
        @click="handleDownloadsTray"
      >
        <ArrowDownToLine :size="16" />
        <span
          v-if="downloadsActiveCount > 0"
          class="title-downloads-badge"
          :class="titleDownloadsBadgeClass"
          aria-hidden="true"
          >{{ downloadsActiveCount }}</span
        >
        <span
          v-else-if="unseenErrorCount > 0"
          class="title-downloads-badge is-error"
          :class="titleDownloadsBadgeClass"
          aria-hidden="true"
          >{{ unseenErrorCount }}</span
        >
        <span
          v-else-if="unseenFinishedCount > 0"
          class="title-downloads-badge is-unseen"
          :class="titleDownloadsBadgeClass"
          aria-hidden="true"
          >{{ unseenFinishedCount }}</span
        >
        <span
          v-if="downloadsActiveCount > 0 && unseenErrorCount > 0"
          class="title-downloads-error-dot pointer-events-none absolute -top-[3px] -left-[3px] size-2 rounded-[999px] bg-[var(--danger)] [box-shadow:0_0_0_2px_var(--titlebar-bg-active,var(--titlebar-bg,var(--neutral-900)))]"
          aria-hidden="true"
        />
      </button>
      <button
        v-if="!isConsentLockdown"
        ref="fileBtn"
        type="button"
        class="title-menu-button title-menu-button--icon"
        :class="titleMenuButtonClass"
        aria-haspopup="menu"
        v-bind="tooltipAttrs(t('titleBar.menu'))"
        @click="handleFileMenu"
      >
        <MenuIcon :size="16" />
      </button>
    </div>
  </header>
</template>

<style>
@keyframes title-downloads-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(96, 165, 250, 0.55);
  }
  50% {
    box-shadow: 0 0 0 4px rgba(96, 165, 250, 0);
  }
}
@keyframes title-downloads-flash {
  0% {
    transform: scale(0.6);
    opacity: 0;
  }
  60% {
    transform: scale(1.25);
    opacity: 1;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}
@keyframes title-downloads-tray-flash {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(96, 165, 250, 0);
  }
  20% {
    box-shadow: 0 0 0 4px rgba(96, 165, 250, 0.55);
  }
}
@media (prefers-reduced-motion: reduce) {
  .title-downloads-tray.has-active .title-downloads-badge,
  .title-downloads-tray.is-flashing,
  .title-downloads-tray.is-flashing .title-downloads-badge {
    animation: none;
  }
}
</style>
