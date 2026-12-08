<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, provide, ref, shallowRef, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLocalStorage } from '@vueuse/core'
import {
  ChevronDown,
  ChevronUp,
  Cloud,
  FlaskConical,
  House,
  Images,
  Laptop,
  LoaderCircle,
  Monitor,
  PanelsTopLeft,
  Plus,
  Server,
  Settings,
  Workflow
} from '@lucide/vue'
import type { Component } from 'vue'
import Button from '@comfyorg/design-system/button/Button'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import BuildMenu from './home/BuildMenu.vue'
import SidebarPageMenu from './SidebarPageMenu.vue'
import SidebarCreateButton from './SidebarCreateButton.vue'
import ComfyCLogo from '../components/icons/ComfyCLogo.vue'
import ComfyWordmark from '../components/icons/ComfyWordmark.vue'
import Tooltip from '../components/ui/Tooltip.vue'
import { TOOLTIP_GATE } from '../components/ui/tooltipGate'
import { appPageShown, sidebarFocused, sidebarHovered } from './appPageCover'
import SidebarAccount from './SidebarAccount.vue'
import SidebarCredits from './SidebarCredits.vue'
import SidebarDesktopUpdate from './SidebarDesktopUpdate.vue'
import SidebarToggleIcon from './SidebarToggleIcon.vue'
import { homeBuildStatus, isCloudBuild } from './home/homeBuild'
import { useHomeTour } from './home/useHomeTour'
import {
  SIDEBAR_DEPLOYMENT_PREVIEW,
  useSidebarCloudDeployments
} from './useSidebarCloudDeployments'
import { useInstallList } from '../composables/useInstallList'
import { buildFailure, buildProgressOf, type BuildProgress } from '../composables/useBuildProgress'
import { useProgressStore } from '../stores/progressStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useInstallationStore } from '../stores/installationStore'
import { useSessionStore } from '../stores/sessionStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import { emitTelemetryAction } from '../lib/telemetry'
import { isInstallationInWorkspace } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { isNewWindowDashboardPage } from '@comfyorg/desktop-host-contract/src/shared/dashboardPages'
import { catalogWorkflowsEnabled } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflows'
import type { NewWindowDashboardPage } from '@comfyorg/desktop-host-contract/src/shared/dashboardPages'
import type { DashboardPage, DevPlatformCloudBuild, Installation } from '../types/ipc'

const {
  activePage,
  activeBuildId = null,
  activeDeploymentId = null,
  makeRoom = false,
  showStaffApps = false
} = defineProps<{
  activePage: DashboardPage
  activeBuildId?: string | null
  activeDeploymentId?: string | null
  makeRoom?: boolean
  showStaffApps?: boolean
}>()

const emit = defineEmits<{
  navigate: [page: DashboardPage]
  'open-build': [installation: Installation]
  'open-deployment': [deploymentId: string]
  create: [installation: Installation]
  'new-build': []
}>()

interface SidebarRow {
  page: NewWindowDashboardPage | 'staff-apps'
  label: string
  icon: Component
}

const { t } = useI18n()
provide(TOOLTIP_GATE, () => !appPageShown.value)

const collapsedByChoice = useLocalStorage('comfy.desktop.sidebar.collapsed', false)
const reopenedWhileMakingRoom = ref(false)
watch(
  () => makeRoom,
  () => {
    reopenedWhileMakingRoom.value = false
  }
)
const collapsed = computed(() =>
  makeRoom ? !reopenedWhileMakingRoom.value : collapsedByChoice.value
)
const faceTransition = {
  enterActiveClass:
    'transition-[opacity,scale] duration-180 ease-out motion-reduce:transition-opacity',
  enterFromClass: 'opacity-0 motion-safe:scale-90',
  leaveActiveClass:
    'transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-opacity',
  leaveToClass: 'opacity-0 motion-safe:scale-90'
}
const railRowSize = computed(() =>
  collapsed.value ? 'ml-1 w-8 duration-300' : 'ml-0 w-full duration-260'
)
const railRowInset = computed(() =>
  collapsed.value ? 'pr-0 pl-2 duration-300' : 'px-3 duration-260'
)
const wordmarkTransition = {
  enterActiveClass:
    'origin-left transition-[opacity,scale] duration-200 delay-120 ease-out motion-reduce:transition-opacity',
  enterFromClass: 'opacity-0 motion-safe:scale-95',
  leaveActiveClass:
    'origin-left transition-[opacity,scale] duration-150 ease-out motion-reduce:transition-opacity',
  leaveToClass: 'opacity-0 motion-safe:scale-95'
}
const labelTransition = {
  enterActiveClass: 'transition-opacity duration-180 delay-30 ease-out',
  enterFromClass: 'opacity-0',
  leaveActiveClass: 'transition-opacity duration-150 ease-out',
  leaveToClass: 'opacity-0'
}

const EDGE_CURSOR = `url("data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%2724%27%20height=%2724%27%20viewBox=%270%200%2024%2024%27%3E%3Cpath%20d=%27M9.5%207.5%204%2012l5.5%204.5z%20M14.5%207.5%2020%2012l-5.5%204.5z%27%20fill=%27white%27%20stroke=%27black%27%20stroke-width=%271.2%27%20stroke-linejoin=%27round%27/%3E%3C/svg%3E") 12 12, col-resize`

const header = ref<HTMLElement | null>(null)

function toggleCollapsed(): void {
  const toggleHadFocus = header.value?.contains(document.activeElement) ?? false
  if (makeRoom) reopenedWhileMakingRoom.value = !reopenedWhileMakingRoom.value
  else collapsedByChoice.value = !collapsedByChoice.value
  if (toggleHadFocus) void nextTick(focusToggle)
}

function focusToggle(): void {
  header.value?.querySelector<HTMLElement>('[data-testid="app-sidebar-toggle"]')?.focus()
}

const FOLD_MS = 300
const buildRowsMounted = ref(!collapsed.value)
let unmountBuildRows: ReturnType<typeof setTimeout> | undefined
watch(collapsed, (folded) => {
  clearTimeout(unmountBuildRows)
  if (!folded) buildRowsMounted.value = true
  else unmountBuildRows = setTimeout(() => (buildRowsMounted.value = false), FOLD_MS)
})
onBeforeUnmount(() => clearTimeout(unmountBuildRows))

const mainRows = computed<SidebarRow[]>(() => [
  { page: 'home', label: t('sidebar.home'), icon: House },
  ...(catalogWorkflowsEnabled()
    ? [{ page: 'workflows' as const, label: t('sidebar.workflows'), icon: Workflow }]
    : []),
  { page: 'apps', label: t('sidebar.apps'), icon: PanelsTopLeft },
  { page: 'assets', label: t('sidebar.assets'), icon: Images },
  ...(showStaffApps
    ? [{ page: 'staff-apps' as const, label: t('sidebar.development'), icon: FlaskConical }]
    : []),
  { page: 'chooser', label: t('sidebar.builds'), icon: Server }
])
const groups = computed<{ key: string; title?: string; rows: SidebarRow[] }[]>(() => [
  {
    key: 'main',
    rows: mainRows.value.filter((row) => row.page !== 'chooser' && row.page !== 'assets')
  },
  {
    key: 'my-work',
    title: t('sidebar.myWork'),
    rows: mainRows.value.filter((row) => row.page === 'assets')
  }
])

const railBuildsRow = computed(
  () => mainRows.value.find((row) => row.page === 'chooser') as SidebarRow
)

const installationStore = useInstallationStore()
const cloudDeployments = useSidebarCloudDeployments()
const sessionStore = useSessionStore()
const progressStore = useProgressStore()
const dashboardScope = useDashboardScopeStore()
void dashboardScope.initialize()

const { visibleInstalls } = useInstallList({
  installations: toRef(installationStore, 'installations')
})
const buildsPageActive = computed(
  () => activePage === 'chooser' && !activeBuildId && !activeDeploymentId
)
const { done: homeTourDone } = useHomeTour()
const newBuildAlwaysShown = computed(() => buildsPageActive.value || !homeTourDone.value)

const buildNameElements = new Map<string, HTMLElement>()

function rememberBuildName(buildId: string, el: unknown): void {
  if (el instanceof HTMLElement) buildNameElements.set(buildId, el)
  else buildNameElements.delete(buildId)
}

function buildNameClipped(buildId: string): boolean {
  const el = buildNameElements.get(buildId)
  return !!el && el.scrollWidth > el.clientWidth
}

function isLive(build: Installation): boolean {
  return homeBuildStatus(build, sessionStore) === 'running'
}

function isStarting(build: Installation, install: BuildProgress | null): boolean {
  if (install) return install.kind === 'launch'
  return homeBuildStatus(build, sessionStore) === 'starting'
}

function failureText(build: Installation): string | null {
  const failure = buildFailure(build, sessionStore, progressStore, t)
  if (!failure) return null
  const error = sessionStore.errorInstances.get(build.id)
  if (failure.kind === 'broken' || !error) return failure.label
  if (failure.kind === 'didnt-start') {
    return error.message
      ? t('sidebar.failedToStartReason', { reason: error.message })
      : failure.label
  }
  if (failure.kind === 'error' && error.message) return `${failure.label}: ${error.message}`
  if (error.signal) return t('sidebar.crashedWithSignal', { signal: error.signal })
  if (error.exitCode != null) return t('sidebar.crashedWithCode', { code: error.exitCode })
  return failure.label
}

const managedBuildsStore = useManagedBuildsStore()

function cloudLast(builds: Installation[]): Installation[] {
  if (!managedBuildsStore.enabled) return builds
  return [
    ...builds.filter((build) => !isCloudBuild(build)),
    ...builds.filter((build) => isCloudBuild(build))
  ]
}

const buildRows = computed(() =>
  cloudLast(
    visibleInstalls.value.filter((build) =>
      isInstallationInWorkspace(build, dashboardScope.selectedWorkspaceId)
    )
  ).map((build) => {
    const progress = buildProgressOf(progressStore, build.id)
    const starting = isStarting(build, progress)
    const install = starting ? null : progress
    return {
      build,
      install,
      starting,
      failure: progress ? null : failureText(build),
      live: !progress && isLive(build)
    }
  })
)

const anyBuildStarting = computed(() => buildRows.value.some((row) => row.starting))

type BuildRowState = (typeof buildRows.value)[number]
type DeviceGroupKey = 'local' | 'remote'
type BuildGroupKey = DeviceGroupKey | 'cloud'
type GroupedBuildItem =
  | { kind: 'group'; key: BuildGroupKey; folded: boolean }
  | { kind: 'build'; key: string; row: BuildRowState }
  | { kind: 'deployment'; key: string; deployment: DevPlatformCloudBuild }
  | { kind: 'toggle'; key: BuildGroupKey; expanded: boolean; count: number }

const BUILD_GROUP_ICONS: Record<BuildGroupKey, Component> = {
  local: Laptop,
  remote: Monitor,
  cloud: Cloud
}

const groupedBuilds = computed(() => managedBuildsStore.enabled)
const foldedGroups = ref<Record<BuildGroupKey, boolean>>({
  local: false,
  remote: false,
  cloud: false
})
const expandedDeviceGroups = ref<Record<DeviceGroupKey, boolean>>({ local: false, remote: false })

function groupLabel(key: BuildGroupKey): string {
  if (key === 'local') return t('sidebar.thisComputer')
  if (key === 'remote') return t('installType.remote')
  return t('sidebar.cloud')
}

function toggleGroup(key: BuildGroupKey): void {
  foldedGroups.value = { ...foldedGroups.value, [key]: !foldedGroups.value[key] }
}

function toggleShowAll(key: BuildGroupKey): void {
  if (key === 'cloud') toggleDeployments()
  else
    expandedDeviceGroups.value = {
      ...expandedDeviceGroups.value,
      [key]: !expandedDeviceGroups.value[key]
    }
}

function toggleDeployments(): void {
  if (cloudDeployments.expanded.value) cloudDeployments.showLess()
  else cloudDeployments.showAll()
}

function previewOf<T>(rows: T[], expanded: boolean, isActive: (row: T) => boolean): T[] {
  if (expanded || rows.length <= SIDEBAR_DEPLOYMENT_PREVIEW) return rows
  const preview = rows.slice(0, SIDEBAR_DEPLOYMENT_PREVIEW)
  const activeBeyond = rows.slice(SIDEBAR_DEPLOYMENT_PREVIEW).find(isActive)
  return activeBeyond ? [...preview, activeBeyond] : preview
}

function deviceGroupOf(build: Installation): DeviceGroupKey {
  return build.sourceCategory === 'remote' ? 'remote' : 'local'
}

const groupedItems = computed<GroupedBuildItem[]>(() => {
  const cloudRows = buildRows.value.filter((row) => isCloudBuild(row.build))
  const deployments = cloudDeployments.running.value
  const items: GroupedBuildItem[] = []

  for (const key of ['local', 'remote'] as const) {
    const rows = buildRows.value.filter(
      (row) => !isCloudBuild(row.build) && deviceGroupOf(row.build) === key
    )
    if (rows.length === 0) continue
    items.push({ kind: 'group', key, folded: foldedGroups.value[key] })
    if (foldedGroups.value[key]) continue
    const expanded = expandedDeviceGroups.value[key]
    const shown = previewOf(rows, expanded, (row) => row.build.id === activeBuildId)
    shown.forEach((row) => items.push({ kind: 'build', key: row.build.id, row }))
    if (shown.length < rows.length || (expanded && rows.length > SIDEBAR_DEPLOYMENT_PREVIEW))
      items.push({ kind: 'toggle', key, expanded, count: rows.length })
  }

  if (cloudRows.length > 0 || deployments.length > 0) {
    items.push({ kind: 'group', key: 'cloud', folded: foldedGroups.value.cloud })
    if (!foldedGroups.value.cloud) {
      cloudRows.forEach((row) => items.push({ kind: 'build', key: row.build.id, row }))
      const shownDeployments = previewOf(
        deployments,
        cloudDeployments.expanded.value,
        (deployment) => deployment.deploymentId === activeDeploymentId
      )
      shownDeployments.forEach((deployment) =>
        items.push({ kind: 'deployment', key: deployment.deploymentId, deployment })
      )
      if (
        shownDeployments.length < deployments.length ||
        (cloudDeployments.expanded.value && deployments.length > SIDEBAR_DEPLOYMENT_PREVIEW)
      )
        items.push({
          kind: 'toggle',
          key: 'cloud',
          expanded: cloudDeployments.expanded.value,
          count: cloudRows.length + deployments.length
        })
    }
  }
  return items
})

function groupedItemKey(item: GroupedBuildItem): string {
  return `${item.kind}:${item.key}`
}

function navigate(page: DashboardPage): void {
  emit('navigate', page)
  window.api.navigatePanel(page)
}

const { open: buildMenuOpen, menuProps: buildMenuProps, show: showBuildMenu } = usePointMenu()
const buildMenuTarget = shallowRef<{ buildId: string; returnFocus: HTMLElement | null } | null>(
  null
)
const buildMenuBuild = computed(() => {
  const target = buildMenuTarget.value
  return target ? installationStore.getById(target.buildId) : undefined
})

function openBuildMenu(event: MouseEvent, build: Installation): void {
  buildMenuTarget.value = {
    buildId: build.id,
    returnFocus: event.currentTarget as HTMLElement | null
  }
  showBuildMenu(event)
}

const { open: pageMenuOpen, menuProps: pageMenuProps, show: showPageMenu } = usePointMenu()
const pageMenuTarget = shallowRef<{
  page: NewWindowDashboardPage
  returnFocus: HTMLElement | null
} | null>(null)

function openPageMenu(event: MouseEvent, page: NewWindowDashboardPage): void {
  pageMenuTarget.value = { page, returnFocus: event.currentTarget as HTMLElement | null }
  showPageMenu(event)
}

function openRowMenu(event: MouseEvent, page: SidebarRow['page']): void {
  if (isNewWindowDashboardPage(page)) openPageMenu(event, page)
}

function noteFocusIn(event: FocusEvent): void {
  sidebarFocused.value = event.target instanceof Element && event.target.matches(':focus-visible')
}

function noteFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  const sidebar = event.currentTarget
  if (!(next instanceof Node) || !(sidebar instanceof Node) || !sidebar.contains(next)) {
    sidebarFocused.value = false
  }
}

onBeforeUnmount(() => (sidebarFocused.value = false))

function openSettings(): void {
  emitTelemetryAction('comfy.desktop.sidebar.settings_opened', { from_page: activePage })
  window.api.openGlobalSettings()
}
</script>

<template>
  <aside
    class="app-sidebar relative flex shrink-0 flex-col overflow-hidden rounded-shell bg-sidebar-background px-3 py-2 transition-[width] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
    :class="collapsed ? 'w-16 duration-300' : 'w-[244px] duration-260'"
    :aria-label="t('sidebar.navigation')"
    data-testid="app-sidebar"
    :data-collapsed="collapsed"
    @pointerenter="sidebarHovered = true"
    @pointerleave="sidebarHovered = false"
    @focusin="noteFocusIn"
    @focusout="noteFocusOut"
  >
    <div
      ref="header"
      class="relative mt-2 mb-3.5 h-9 w-full shrink-0"
      data-testid="app-sidebar-header"
    >
      <Transition v-bind="wordmarkTransition">
        <Button
          v-show="!collapsed"
          variant="textonly"
          size="unset"
          class="absolute inset-y-0 left-1.5 my-auto h-[26px] rounded-[7px] p-0.5 text-foreground hover:bg-transparent"
          :aria-label="t('sidebar.home')"
          data-testid="app-sidebar-wordmark"
          @click="navigate('home')"
        >
          <ComfyWordmark class="h-[22px] w-auto" />
        </Button>
      </Transition>
      <Transition v-bind="faceTransition">
        <Button
          v-show="collapsed"
          variant="muted-textonly"
          size="unset"
          class="group absolute inset-y-0 left-[5px] my-auto size-[30px] rounded-[7px] p-0 hover:bg-secondary hover:text-foreground"
          :data-testid="collapsed ? 'app-sidebar-toggle' : undefined"
          :aria-label="t('sidebar.expand')"
          aria-expanded="false"
          @click="toggleCollapsed"
        >
          <span class="relative grid size-full place-items-center">
            <ComfyCLogo
              :size="20"
              class="text-foreground transition-[opacity,scale] duration-180 ease-out group-hover:opacity-0 group-focus-visible:opacity-0 motion-safe:group-hover:scale-90 motion-safe:group-focus-visible:scale-90 motion-reduce:transition-opacity"
              data-testid="app-sidebar-logo-face"
            />
            <span
              class="absolute inset-0 grid place-items-center opacity-0 transition-[opacity,scale] duration-180 ease-out group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:scale-90 motion-safe:group-hover:scale-100 motion-safe:group-focus-visible:scale-100 motion-reduce:transition-opacity"
              data-testid="app-sidebar-expand-face"
            >
              <SidebarToggleIcon />
            </span>
          </span>
        </Button>
      </Transition>
      <Transition v-bind="faceTransition">
        <Button
          v-show="!collapsed"
          variant="muted-textonly"
          size="unset"
          class="group absolute inset-y-0 right-0 my-auto size-[30px] rounded-[7px] p-0 hover:bg-secondary hover:text-foreground"
          :data-testid="collapsed ? undefined : 'app-sidebar-toggle'"
          :aria-label="t('sidebar.collapse')"
          aria-expanded="true"
          @click="toggleCollapsed"
        >
          <SidebarToggleIcon />
        </Button>
      </Transition>
    </div>

    <SidebarCreateButton :collapsed="collapsed" @open="emit('create', $event)" />

    <nav
      class="flex min-h-0 w-full flex-1 scrollbar-hide flex-col gap-1 overflow-x-hidden overflow-y-auto"
    >
      <div
        v-for="group in groups"
        :key="group.key"
        class="flex shrink-0 flex-col gap-1"
        :role="group.title ? 'group' : undefined"
        :aria-label="group.title"
        :data-testid="`app-sidebar-group-${group.key}`"
      >
        <div
          v-if="group.title"
          class="relative h-12 shrink-0"
          :data-testid="`app-sidebar-group-${group.key}-heading`"
        >
          <Transition v-bind="labelTransition">
            <div
              v-if="!collapsed"
              class="absolute inset-x-0 bottom-0 flex h-6.5 items-center px-3 text-[13px]/5 font-medium tracking-[0.65px] text-nowrap text-subtle-foreground uppercase"
              aria-hidden="true"
            >
              {{ group.title }}
            </div>
          </Transition>
          <Transition v-bind="labelTransition">
            <div
              v-if="collapsed"
              class="absolute inset-x-3 top-1/2 h-px bg-white/8"
              role="separator"
              :data-testid="`app-sidebar-group-${group.key}-divider`"
            />
          </Transition>
        </div>
        <template v-for="row in group.rows" :key="row.page">
          <Tooltip
            :text="collapsed ? row.label : undefined"
            side="right"
            class="shrink-0 transition-[width,margin] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
            :class="railRowSize"
          >
            <Button
              variant="muted-textonly"
              size="unset"
              class="h-8 w-full justify-start rounded-lg px-0 text-[13px]/5 font-normal hover:bg-secondary hover:text-foreground transition-[background-color,color] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
              :class="row.page === activePage && 'bg-accent text-foreground hover:bg-accent'"
              :aria-current="row.page === activePage ? 'page' : undefined"
              :aria-label="row.label"
              :data-testid="`app-sidebar-${row.page}`"
              :data-home-tour="
                row.page === 'home' || row.page === 'workflows' || row.page === 'staff-apps'
                  ? undefined
                  : row.page
              "
              @click="navigate(row.page)"
              @contextmenu.prevent="openRowMenu($event, row.page)"
            >
              <span
                class="flex size-full items-center gap-2.5 transition-[padding] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
                :class="railRowInset"
              >
                <component :is="row.icon" :size="15" class="shrink-0" aria-hidden="true" />
                <Transition v-bind="labelTransition">
                  <span
                    v-if="!collapsed"
                    class="min-w-0 flex-1 overflow-hidden text-left text-nowrap"
                    >{{ row.label }}</span
                  >
                </Transition>
              </span>
            </Button>
          </Tooltip>
        </template>
        <div v-if="group.key === 'my-work'" class="flex shrink-0 flex-col">
          <div class="grid shrink-0">
            <Transition v-bind="labelTransition">
              <div
                v-if="collapsed"
                class="col-start-1 row-start-1 flex shrink-0 self-start transition-[width,margin] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
                :class="railRowSize"
              >
                <Tooltip
                  :text="collapsed ? railBuildsRow.label : undefined"
                  side="right"
                  class="w-full"
                >
                  <Button
                    variant="muted-textonly"
                    size="unset"
                    class="h-8 w-full justify-start rounded-lg px-0 text-[13px]/5 font-normal hover:bg-secondary hover:text-foreground transition-[background-color,color] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
                    :class="activePage === 'chooser' && 'bg-accent text-foreground hover:bg-accent'"
                    :aria-current="activePage === 'chooser' ? 'page' : undefined"
                    :aria-label="railBuildsRow.label"
                    data-testid="app-sidebar-chooser"
                    @click="navigate('chooser')"
                    @contextmenu.prevent="openPageMenu($event, 'chooser')"
                  >
                    <span
                      class="flex size-full items-center gap-2.5 transition-[padding] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
                      :class="railRowInset"
                    >
                      <span class="relative flex shrink-0">
                        <component :is="railBuildsRow.icon" :size="15" aria-hidden="true" />
                        <span
                          v-if="anyBuildStarting"
                          class="absolute -right-0.5 -bottom-0.5 size-2 animate-status-starting rounded-full bg-status-starting ring-2 motion-reduce:animate-none"
                          :class="
                            activePage === 'chooser'
                              ? 'ring-[oklch(0.27_0_0)]'
                              : 'ring-sidebar-background'
                          "
                          data-testid="app-sidebar-rail-starting"
                          aria-hidden="true"
                        />
                      </span>
                    </span>
                  </Button>
                </Tooltip>
              </div>
            </Transition>
            <div
              class="col-start-1 row-start-1 grid shrink-0 transition-[grid-template-rows,opacity] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-opacity"
              :class="
                collapsed
                  ? 'grid-rows-[0fr] opacity-0 duration-300'
                  : 'grid-rows-[1fr] duration-260'
              "
              :inert="collapsed"
            >
              <div
                class="flex min-h-0 w-[220px] flex-col gap-1 overflow-hidden text-nowrap"
                :data-testid="collapsed ? undefined : 'app-sidebar-builds'"
              >
                <div
                  class="group/builds flex h-8 shrink-0 items-center rounded-lg pr-1"
                  :class="
                    buildsPageActive
                      ? 'bg-accent text-foreground'
                      : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                  "
                >
                  <Button
                    variant="textonly"
                    size="unset"
                    class="h-8 flex-1 justify-start gap-2.5 px-3 text-[13px]/5 font-normal text-inherit hover:bg-transparent hover:text-inherit"
                    :aria-current="buildsPageActive ? 'page' : undefined"
                    :data-testid="collapsed ? undefined : 'app-sidebar-chooser'"
                    data-home-tour="all-builds"
                    @click="navigate('chooser')"
                    @contextmenu.prevent="openPageMenu($event, 'chooser')"
                  >
                    <Server :size="15" class="shrink-0" aria-hidden="true" />
                    {{ t('sidebar.builds') }}
                    <LoaderCircle
                      v-if="cloudDeployments.loading.value"
                      :size="13"
                      class="shrink-0 animate-spin text-subtle-foreground [animation-duration:900ms] motion-reduce:animate-none"
                      :aria-label="t('sidebar.loadingBuilds')"
                      role="status"
                      data-testid="app-sidebar-builds-loading"
                    />
                  </Button>
                  <Button
                    variant="muted-textonly"
                    size="unset"
                    class="size-6 rounded-md p-0 group-hover/builds:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground"
                    :class="newBuildAlwaysShown ? 'opacity-100' : 'opacity-0'"
                    :aria-label="t('sidebar.newBuild')"
                    :data-testid="collapsed ? undefined : 'app-sidebar-new-build'"
                    data-home-tour="new-build"
                    @click="emit('new-build')"
                  >
                    <Tooltip
                      :text="t('sidebar.newBuild')"
                      side="right"
                      class="size-full items-center justify-center"
                    >
                      <Plus :size="13" aria-hidden="true" />
                    </Tooltip>
                  </Button>
                </div>
                <template v-if="buildRowsMounted && groupedBuilds">
                  <template v-for="item in groupedItems" :key="groupedItemKey(item)">
                    <Button
                      v-if="item.kind === 'group'"
                      variant="muted-textonly"
                      size="unset"
                      class="h-7 w-full shrink-0 justify-start gap-2.5 rounded-lg px-3 text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                      :aria-expanded="!item.folded"
                      :data-testid="`app-sidebar-builds-group-${item.key}`"
                      @click="toggleGroup(item.key)"
                    >
                      <component
                        :is="BUILD_GROUP_ICONS[item.key]"
                        :size="15"
                        class="shrink-0"
                        aria-hidden="true"
                      />
                      <span class="min-w-0 flex-1 truncate text-left">{{
                        groupLabel(item.key)
                      }}</span>
                      <ChevronDown
                        :size="13"
                        class="shrink-0 transition-transform duration-150 motion-reduce:transition-none"
                        :class="item.folded && '-rotate-90'"
                        aria-hidden="true"
                      />
                    </Button>
                    <div v-else class="relative shrink-0 pl-5">
                      <span
                        class="pointer-events-none absolute -top-0.5 -bottom-0.5 left-[19px] w-px bg-white/8"
                        aria-hidden="true"
                        data-testid="app-sidebar-builds-guide"
                      />
                      <Button
                        v-if="item.kind === 'build'"
                        variant="muted-textonly"
                        size="unset"
                        class="h-7 w-full shrink-0 justify-start gap-2 rounded-lg pr-3 pl-[17px] text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                        :class="
                          item.row.build.id === activeBuildId &&
                          'bg-accent text-foreground hover:bg-accent'
                        "
                        :aria-current="item.row.build.id === activeBuildId ? 'page' : undefined"
                        :data-testid="`app-sidebar-build-${item.row.build.id}`"
                        @click="emit('open-build', item.row.build)"
                        @contextmenu.prevent="openBuildMenu($event, item.row.build)"
                      >
                        <Tooltip
                          :text="
                            item.row.failure
                              ? `${item.row.build.name} · ${item.row.failure}`
                              : item.row.build.name
                          "
                          :should-open="
                            () => !!item.row.failure || buildNameClipped(item.row.build.id)
                          "
                          side="right"
                          class="min-w-0 flex-1 items-center self-stretch"
                        >
                          <span
                            :ref="(el) => rememberBuildName(item.row.build.id, el)"
                            class="min-w-0 truncate text-left"
                            >{{ item.row.build.name }}</span
                          >
                          <span v-if="item.row.failure" class="sr-only"
                            >· {{ item.row.failure }}</span
                          >
                        </Tooltip>
                        <template v-if="item.row.install">
                          <span
                            v-if="item.row.install.percent !== null"
                            class="shrink-0 text-xs/5 text-subtle-foreground tabular-nums"
                            data-testid="app-sidebar-build-percent"
                            >{{
                              t('installProgress.percent', { percent: item.row.install.percent })
                            }}</span
                          >
                          <LoaderCircle
                            :size="13"
                            class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
                            aria-hidden="true"
                            data-testid="app-sidebar-build-installing"
                          />
                        </template>
                        <span
                          v-else-if="item.row.starting"
                          class="mr-0.5 size-1.5 shrink-0 animate-status-starting rounded-full bg-status-starting motion-reduce:animate-none"
                          data-testid="app-sidebar-dot-starting"
                          aria-hidden="true"
                        />
                        <span
                          v-else-if="item.row.failure || item.row.live"
                          class="mr-0.5 size-1.5 shrink-0 rounded-full"
                          :class="item.row.failure ? 'bg-destructive' : 'bg-success'"
                          :data-testid="
                            item.row.failure ? 'app-sidebar-dot-failed' : 'app-sidebar-dot-live'
                          "
                          aria-hidden="true"
                        />
                        <span
                          v-if="item.row.starting"
                          class="sr-only"
                          role="status"
                          aria-live="polite"
                          >· {{ t('home.buildStarting') }}</span
                        >
                      </Button>
                      <Button
                        v-else-if="item.kind === 'deployment'"
                        variant="muted-textonly"
                        size="unset"
                        class="h-7 w-full shrink-0 justify-start gap-2 rounded-lg pr-3 pl-[17px] text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                        :class="
                          item.deployment.deploymentId === activeDeploymentId &&
                          'bg-accent text-foreground hover:bg-accent'
                        "
                        :aria-current="
                          item.deployment.deploymentId === activeDeploymentId ? 'page' : undefined
                        "
                        :data-testid="`app-sidebar-deployment-${item.deployment.deploymentId}`"
                        @click="emit('open-deployment', item.deployment.deploymentId)"
                      >
                        <span class="min-w-0 flex-1 truncate text-left">{{
                          cloudDeployments.labelOf(item.deployment)
                        }}</span>
                        <span
                          class="mr-0.5 size-1.5 shrink-0 rounded-full bg-success"
                          data-testid="app-sidebar-live-dot"
                          aria-hidden="true"
                        />
                      </Button>
                      <Button
                        v-else
                        variant="muted-textonly"
                        size="unset"
                        class="h-7 w-full shrink-0 justify-start gap-1.5 rounded-lg pr-3 pl-[17px] text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                        :data-testid="
                          item.key === 'cloud'
                            ? 'app-sidebar-deployments-toggle'
                            : `app-sidebar-${item.key}-toggle`
                        "
                        @click="toggleShowAll(item.key)"
                      >
                        {{
                          item.expanded
                            ? t('devPlatform.managedBuilds.showLess')
                            : t('devPlatform.managedBuilds.showAll', { count: item.count })
                        }}
                        <component
                          :is="item.expanded ? ChevronUp : ChevronDown"
                          :size="13"
                          aria-hidden="true"
                        />
                      </Button>
                    </div>
                  </template>
                </template>
                <template v-else-if="buildRowsMounted">
                  <template
                    v-for="{ build, install, starting, failure, live } in buildRows"
                    :key="build.id"
                  >
                    <Button
                      variant="muted-textonly"
                      size="unset"
                      class="h-7 w-full shrink-0 justify-start gap-2.5 rounded-lg px-3 text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                      :class="
                        build.id === activeBuildId && 'bg-accent text-foreground hover:bg-accent'
                      "
                      :aria-current="build.id === activeBuildId ? 'page' : undefined"
                      :data-testid="`app-sidebar-build-${build.id}`"
                      @click="emit('open-build', build)"
                      @contextmenu.prevent="openBuildMenu($event, build)"
                    >
                      <LoaderCircle
                        v-if="install"
                        :size="16"
                        class="shrink-0 animate-spin [animation-duration:900ms] motion-reduce:animate-none"
                        aria-hidden="true"
                        data-testid="app-sidebar-build-installing"
                      />
                      <span v-else class="relative flex shrink-0">
                        <component
                          :is="isCloudBuild(build) ? Cloud : Laptop"
                          :size="16"
                          aria-hidden="true"
                        />
                        <span
                          v-if="starting"
                          class="absolute -right-0.5 -bottom-0.5 size-2 animate-status-starting rounded-full bg-status-starting ring-2 motion-reduce:animate-none"
                          :class="
                            build.id === activeBuildId
                              ? 'ring-[oklch(0.27_0_0)]'
                              : 'ring-sidebar-background'
                          "
                          data-testid="app-sidebar-dot-starting"
                          aria-hidden="true"
                        />
                        <span
                          v-else-if="failure || live"
                          class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2"
                          :class="[
                            failure ? 'bg-destructive' : 'bg-success',
                            build.id === activeBuildId
                              ? 'ring-[oklch(0.27_0_0)]'
                              : 'ring-sidebar-background'
                          ]"
                          :data-testid="failure ? 'app-sidebar-dot-failed' : 'app-sidebar-dot-live'"
                          aria-hidden="true"
                        />
                      </span>
                      <Tooltip
                        :text="failure ? `${build.name} · ${failure}` : build.name"
                        :should-open="() => !!failure || buildNameClipped(build.id)"
                        side="right"
                        class="min-w-0 flex-1 items-center self-stretch"
                      >
                        <span
                          :ref="(el) => rememberBuildName(build.id, el)"
                          class="min-w-0 truncate text-left"
                          >{{ build.name }}</span
                        >
                        <span v-if="failure" class="sr-only">· {{ failure }}</span>
                      </Tooltip>
                      <span v-if="starting" class="sr-only" role="status" aria-live="polite"
                        >· {{ t('home.buildStarting') }}</span
                      >
                      <span
                        v-else-if="install && install.percent !== null"
                        class="shrink-0 text-xs/5 text-subtle-foreground tabular-nums"
                        data-testid="app-sidebar-build-percent"
                        >{{ t('installProgress.percent', { percent: install.percent }) }}</span
                      >
                    </Button>
                    <template v-if="isCloudBuild(build)">
                      <Button
                        v-for="deployment in cloudDeployments.shown.value"
                        :key="`deployment:${deployment.deploymentId}`"
                        variant="muted-textonly"
                        size="unset"
                        class="h-7 w-full shrink-0 justify-start gap-2.5 rounded-lg px-3 text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                        :class="
                          deployment.deploymentId === activeDeploymentId &&
                          'bg-accent text-foreground hover:bg-accent'
                        "
                        :aria-current="
                          deployment.deploymentId === activeDeploymentId ? 'page' : undefined
                        "
                        :data-testid="`app-sidebar-deployment-${deployment.deploymentId}`"
                        @click="emit('open-deployment', deployment.deploymentId)"
                      >
                        <span class="relative flex shrink-0">
                          <Cloud :size="16" aria-hidden="true" />
                          <span
                            class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-success ring-2"
                            :class="
                              deployment.deploymentId === activeDeploymentId
                                ? 'ring-[oklch(0.27_0_0)]'
                                : 'ring-sidebar-background'
                            "
                            data-testid="app-sidebar-live-dot"
                            aria-hidden="true"
                          />
                        </span>
                        <span class="min-w-0 truncate text-left">{{
                          cloudDeployments.labelOf(deployment)
                        }}</span>
                      </Button>
                      <Button
                        v-if="
                          cloudDeployments.hiddenCount.value > 0 ||
                          cloudDeployments.collapsible.value
                        "
                        variant="muted-textonly"
                        size="unset"
                        class="h-7 w-full shrink-0 justify-start gap-1.5 rounded-lg pr-3 pl-[38px] text-[12.5px]/5 font-normal text-subtle-foreground hover:bg-secondary hover:text-foreground"
                        data-testid="app-sidebar-deployments-toggle"
                        @click="
                          cloudDeployments.hiddenCount.value > 0
                            ? cloudDeployments.showAll()
                            : cloudDeployments.showLess()
                        "
                      >
                        {{
                          cloudDeployments.hiddenCount.value > 0
                            ? t('devPlatform.managedBuilds.showAll', {
                                count: cloudDeployments.total.value
                              })
                            : t('devPlatform.managedBuilds.showLess')
                        }}
                        <component
                          :is="cloudDeployments.hiddenCount.value > 0 ? ChevronDown : ChevronUp"
                          :size="13"
                          aria-hidden="true"
                        />
                      </Button>
                    </template>
                  </template>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </nav>

    <div class="mt-2 flex w-full shrink-0 flex-col gap-1">
      <SidebarDesktopUpdate :collapsed="collapsed" />
      <Tooltip
        :text="collapsed ? t('fileMenu.globalSettings') : undefined"
        side="right"
        class="shrink-0 transition-[width,margin] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
        :class="railRowSize"
      >
        <Button
          variant="muted-textonly"
          size="unset"
          class="h-8 w-full justify-start rounded-lg px-0 text-[13px]/5 font-normal hover:bg-secondary hover:text-foreground transition-[background-color,color] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
          :aria-label="t('fileMenu.globalSettings')"
          aria-haspopup="dialog"
          data-testid="app-sidebar-settings"
          @click="openSettings"
        >
          <span
            class="flex size-full items-center gap-2.5 transition-[padding] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
            :class="railRowInset"
          >
            <Settings :size="15" class="shrink-0" aria-hidden="true" />
            <Transition v-bind="labelTransition">
              <span
                v-if="!collapsed"
                class="min-w-0 flex-1 overflow-hidden text-left text-nowrap"
                >{{ t('fileMenu.globalSettings') }}</span
              >
            </Transition>
          </span>
        </Button>
      </Tooltip>
      <SidebarCredits :collapsed="collapsed" />
      <SidebarAccount :collapsed="collapsed" />
    </div>

    <BuildMenu
      v-if="buildMenuBuild && buildMenuProps.reference"
      v-model:open="buildMenuOpen"
      :build="buildMenuBuild"
      :anchor="buildMenuProps.reference"
      :return-focus="buildMenuTarget?.returnFocus"
    />
    <SidebarPageMenu
      v-if="pageMenuTarget && pageMenuProps.reference"
      v-model:open="pageMenuOpen"
      :page="pageMenuTarget.page"
      :anchor="pageMenuProps.reference"
      :return-focus="pageMenuTarget.returnFocus"
    />
    <div
      class="absolute top-14 right-0 bottom-0 w-1.5"
      :style="{ cursor: EDGE_CURSOR }"
      aria-hidden="true"
      data-testid="app-sidebar-edge"
      @click="toggleCollapsed"
    />
  </aside>
</template>
