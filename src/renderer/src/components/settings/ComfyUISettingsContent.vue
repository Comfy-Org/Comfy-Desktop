<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Tabs from '@comfyorg/design-system/tabs/Tabs'
import TabsList from '@comfyorg/design-system/tabs/TabsList'
import TabsTrigger from '@comfyorg/design-system/tabs/TabsTrigger'
import TabsContent from '@comfyorg/design-system/tabs/TabsContent'
import { computed, nextTick, onUnmounted, ref, toRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CheckCircle,
  XCircle,
  RefreshCw,
  History,
  Cloud,
  Play,
  RotateCcw,
  LayoutDashboard,
  Copy,
  CopyPlus,
  FolderSearch,
  ArrowRightLeft,
  Pencil,
  Trash2,
  CircleStop,
  EyeOff,
  Settings2,
  Server,
  Ellipsis,
  Download,
  Rocket,
  SquareArrowOutUpRight
} from '@lucide/vue'
import type { Component } from 'vue'
import { useComfyUISettings } from '../../composables/useComfyUISettings'
import { useSessionStore } from '../../stores/sessionStore'
import { useInstanceNavState } from '../../composables/useInstanceNavState'
import {
  decideNavigation,
  type NavDecision
} from '@comfyorg/desktop-host-contract/src/shared/navigation/navDecision'
import type { Category, ViewKind } from '@comfyorg/desktop-host-contract/src/shared/viewKind'
import {
  currentChannelValue,
  findActionById
} from '@comfyorg/desktop-host-contract/src/shared/findAction'
import MoreMenu, { type MenuAction } from '../../views/comfyUISettings/MoreMenu.vue'
import {
  pickedPlatformMenuItem,
  withPlatformMenuItem
} from '../../panel/__explore__/platform-link/variant'
import ArgsBuilderPage from '../../views/comfyUISettings/ArgsBuilderPage.vue'
import SnapshotsView from '../../views/comfyUISettings/SnapshotsView.vue'
import StatusFactPanel from '../../views/comfyUISettings/StatusFactPanel.vue'
import BuildOverview from '../../views/comfyUISettings/BuildOverview.vue'
import { buildOverviewModel } from '../../views/comfyUISettings/overviewModel'
import { formatBytes } from '../../lib/downloadFormatters'
import InlineNameEdit from '../InlineNameEdit.vue'
import SettingsSectionList from '../../views/comfyUISettings/SettingsSectionList.vue'
import StoragePane, { type StorageSnapshot } from '../../views/comfyUISettings/StoragePane.vue'
import CloudStoragePane from '../../views/comfyUISettings/CloudStoragePane.vue'
import ConsoleTerminalPane from '../../views/comfyUISettings/ConsoleTerminalPane.vue'
import Tooltip from '../ui/Tooltip.vue'
import { vSlidingPill } from '../ui/vSlidingPill'
import OperationErrorDetail from '../ui/OperationErrorDetail.vue'
import type { PickerTab, SectionTab } from '../../lib/pickerTabs'
import { isTabAllowedForCategory } from '../../lib/pickerTabs'
import {
  humanizeOpStatus,
  operationInflightLabel,
  operationSuccessLabel
} from '../../lib/progressStatusLabel'
import type { ActionDef, DetailField, Installation, ShowProgressOpts } from '../../types/ipc'
import { TID } from '@comfyorg/desktop-host-contract/src/shared/testIds'
import { useBuildMenu, type BuildMenuEntry } from '../../panel/home/useBuildMenu'

export type ComfyUISettingsTab = PickerTab

interface ActiveOperation {
  percent: number
  status: string
  speedBytesPerSec?: number | null
  done: boolean
  ok: boolean | null
  error: string | null
  cancellable: boolean
  title: string
  actionId: string
  actionData?: Record<string, unknown>
}

interface Props {
  installation: Installation | null
  initialTab?: ComfyUISettingsTab
  openEpoch?: number
  autoAction?: string | null
  autoActionNonce?: number
  globalSettingsSnapshot?: StorageSnapshot
  activeOperation?: ActiveOperation | null
  activeInstallationId?: string | null
  currentView?: ViewKind
  currentCategory?: Category | null
  startingWithoutWindow?: boolean
  pageActionsTarget?: string
  actionsTarget?: HTMLElement | null
  pageTitleTarget?: string | HTMLElement | null
  offersOperationLogs?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  initialTab: 'update',
  openEpoch: 0,
  showBack: false,
  autoAction: null,
  autoActionNonce: 0,
  activeOperation: null,
  offersOperationLogs: false,
  activeInstallationId: null,
  currentView: 'dashboard',
  currentCategory: null,
  startingWithoutWindow: false,
  pageActionsTarget: undefined,
  actionsTarget: null,
  pageTitleTarget: undefined,
  globalSettingsSnapshot: () => ({
    sharedDirectoriesFields: [],
    modelsDirs: [],
    modelsSystemDefault: ''
  })
})

const emit = defineEmits<{
  'show-progress': [opts: ShowProgressOpts]
  'navigate-list': []
  'request-close': []
  'request-dismiss': []
  'primary-action': [decision: NavDecision]
  'op-cancel': []
  'op-retry': []
  'op-dismiss': []
  'op-view-logs': []
  'auto-action-started': [installationId: string, nonce: number]
}>()

const { t } = useI18n()

const isPage = computed(() => props.pageActionsTarget !== undefined)
const footerTarget = computed(() => props.pageActionsTarget ?? props.actionsTarget)

function overviewTab(tab: ComfyUISettingsTab): ComfyUISettingsTab {
  return tab === 'status' ? 'update' : tab
}

const activeTab = ref<ComfyUISettingsTab>(overviewTab(props.initialTab))

watch(
  () => props.initialTab,
  (next) => {
    activeTab.value = overviewTab(next)
  }
)

watch(
  () => props.installation?.id ?? null,
  (next, prev) => {
    if (next !== prev) activeTab.value = overviewTab(props.initialTab)
  }
)

const installation = toRef(props, 'installation')
const navState = useInstanceNavState(installation, {
  currentView: () => props.currentView,
  currentCategory: () => props.currentCategory,
  activeInstallationId: () => props.activeInstallationId,
  startingWithoutWindow: () => props.startingWithoutWindow
})
const installCta = navState.cta
const {
  sections,
  loading,
  error,
  notice,
  sectionsFresh,
  updateField,
  renameInstallation,
  pendingRestartFieldIds,
  clearPendingRestart,
  fieldErrorMessages,
  runAction,
  runningActionIds,
  sectionsForTab,
  diskUsageItem,
  diskSpace,
  pinBottomActions,
  reload
} = useComfyUISettings({
  installation,
  onShowProgress: (opts) => emit('show-progress', opts),
  onNavigateList: () => emit('navigate-list'),
  onClose: () => emit('request-close'),
  onDismissPreview: () => emit('request-dismiss')
})

const sessionStore = useSessionStore()
function isForgetBlocked(installId: string): boolean {
  return props.activeOperation?.done === false || sessionStore.isOccupiedByOperation(installId)
}
const forgetBlocked = computed(() =>
  props.installation ? isForgetBlocked(props.installation.id) : false
)

const autoActionKey = computed<string | null>(() =>
  props.autoAction ? `${props.autoAction}#${props.autoActionNonce ?? 0}` : null
)
const consumedAutoActionKey = ref<string | null>(null)
watch(autoActionKey, (next, prev) => {
  if (next !== prev) consumedAutoActionKey.value = null
})
watch(
  [
    () => autoActionKey.value,
    () => props.installation?.id ?? null,
    () => sectionsFresh.value,
    () => forgetBlocked.value
  ],
  async ([key, installId, isFresh]) => {
    if (!installId || !key || !isFresh) return
    if (consumedAutoActionKey.value === key) return
    const autoAction = props.autoAction
    if (!autoAction) return

    if (autoAction === 'rename') {
      consumedAutoActionKey.value = key
      emit('auto-action-started', installId, props.autoActionNonce)
      await nextTick()
      if (props.installation?.id === installId && canRename.value) titleEdit.value?.focus()
      return
    }

    const action = findActionById(sections.value, autoAction, currentChannelValue(sections.value))
    if (!action) return
    if (autoAction === 'remove' && isForgetBlocked(installId)) return

    consumedAutoActionKey.value = key
    emit('auto-action-started', installId, props.autoActionNonce)
    await nextTick()

    if (props.installation?.id !== installId) return

    void runAction(action)
  },
  { immediate: true }
)

const STALE_CHANNEL_CARD_MS = 15 * 60 * 1000
const refreshedChannelKeys = new Set<string>()
watch(
  [() => activeTab.value, () => props.installation?.id ?? null, () => sectionsFresh.value],
  ([tab, installId, isFresh]) => {
    if (tab !== 'update' || !installId || !isFresh) return

    const channelField = sections.value
      .flatMap((s) => s.fields ?? [])
      .find((f) => f.editType === 'channel-cards')
    if (!channelField) return

    const currentChannel = typeof channelField.value === 'string' ? channelField.value : null
    if (!currentChannel) return

    const currentCard = channelField.options?.find((o) => o.value === currentChannel)
    const lastCheckedAt = (currentCard?.data as { lastCheckedAt?: number } | undefined)
      ?.lastCheckedAt
    if (lastCheckedAt && Date.now() - lastCheckedAt <= STALE_CHANNEL_CARD_MS) return

    const checkAction = sections.value
      .flatMap((s) => s.actions ?? [])
      .find((a) => a.id === 'check-update')
    if (!checkAction || checkAction.enabled === false) return

    const dedupeKey = `${installId}:${currentChannel}`
    if (refreshedChannelKeys.has(dedupeKey)) return
    refreshedChannelKeys.add(dedupeKey)

    void runAction({ ...checkAction, data: { ...checkAction.data, silent: true } })
  },
  { immediate: true }
)

interface TabDef {
  key: ComfyUISettingsTab
  sectionTab: SectionTab
  label: string
  tooltip?: string
}

interface TabSpec {
  key: ComfyUISettingsTab
  sectionTab: SectionTab
  labelKey: string
  tooltipKey: string
}

const ALL_TABS: TabSpec[] = [
  {
    key: 'update',
    sectionTab: 'update',
    labelKey: 'comfyUISettings.tabOverview',
    tooltipKey: 'tooltips.tabOverview'
  },
  {
    key: 'storage',
    sectionTab: 'storage',
    labelKey: 'comfyUISettings.tabFolders',
    tooltipKey: 'tooltips.tabFolders'
  },
  {
    key: 'config',
    sectionTab: 'settings',
    labelKey: 'comfyUISettings.tabConfig',
    tooltipKey: 'tooltips.tabConfig'
  },
  {
    key: 'snapshots',
    sectionTab: 'snapshots',
    labelKey: 'comfyUISettings.tabSnapshots',
    tooltipKey: 'tooltips.snapshots'
  },
  {
    key: 'console',
    sectionTab: 'console',
    labelKey: 'comfyUISettings.tabTerminal',
    tooltipKey: 'tooltips.console'
  }
]

const showConsoleTab = computed(
  () =>
    installation.value != null &&
    isTabAllowedForCategory('console', installation.value.sourceCategory)
)

const usesFoldersLayout = computed(() => {
  const category = installation.value?.sourceCategory
  return category === 'cloud' || category === 'remote'
})

function tabHasContent(tab: TabSpec): boolean {
  if (tab.key === 'console') return showConsoleTab.value
  if (tab.key === 'update' && statusSections.value.length > 0) return true
  return sectionsForTab(tab.sectionTab).value.length > 0
}

function tabLabelKey(tab: TabSpec): string {
  return usesFoldersLayout.value && tab.key === 'config'
    ? 'comfyUISettings.tabFolders'
    : tab.labelKey
}

const tabs = computed<TabDef[]>(() =>
  ALL_TABS.filter(tabHasContent).map((tab) => ({
    key: tab.key,
    sectionTab: tab.sectionTab,
    label: t(tabLabelKey(tab)),
    tooltip: t(tab.tooltipKey)
  }))
)

const statusSections = computed(() => sectionsForTab('status').value)

const overviewModel = computed(() =>
  activeTab.value === 'update' && props.installation?.sourceId === 'standalone'
    ? buildOverviewModel(visibleSections.value, statusSections.value)
    : null
)

const diskFree = computed(() =>
  diskSpace.value && Number.isFinite(diskSpace.value.free)
    ? formatBytes(diskSpace.value.free)
    : null
)

const isCloudStorageTab = computed(() => usesFoldersLayout.value && activeTab.value === 'config')

const isStartupArgsPage = computed(
  () => isPage.value && activeTab.value === 'config' && !usesFoldersLayout.value
)

function availableTab(wanted: ComfyUISettingsTab): ComfyUISettingsTab {
  const list = tabs.value
  if (!sectionsFresh.value || list.length === 0) return wanted
  if (list.some((tab) => tab.key === wanted)) return wanted
  const requested = list.find((tab) => tab.key === props.initialTab)
  return requested ? requested.key : list[0]!.key
}

watch([tabs, sectionsFresh], () => {
  activeTab.value = availableTab(activeTab.value)
})

const visibleSections = computed(() => {
  const tab = tabs.value.find((tt) => tt.key === activeTab.value)?.sectionTab ?? 'settings'
  return sectionsForTab(tab).value
})

const storageSections = computed(() => sectionsForTab('storage').value)

const rootRef = useTemplateRef<HTMLElement>('root')
const footerRef = useTemplateRef<HTMLElement>('footer')
const tabStrip = useTemplateRef<HTMLElement>('tabStrip')
const tabsHiddenStart = ref(false)
const tabsHiddenEnd = ref(false)
function measureTabStrip(): void {
  const strip = tabStrip.value
  if (!strip) return
  tabsHiddenStart.value = strip.scrollLeft > 1
  tabsHiddenEnd.value = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1
}
let tabStripObserver: ResizeObserver | undefined
function observeTabStrip(): void {
  tabStripObserver?.disconnect()
  const strip = tabStrip.value
  if (!strip || typeof ResizeObserver === 'undefined') return
  tabStripObserver = new ResizeObserver(measureTabStrip)
  tabStripObserver.observe(strip)
  for (const trigger of strip.querySelectorAll<HTMLElement>('.settings-v2-tab')) {
    tabStripObserver.observe(trigger, { box: 'border-box' })
  }
}
watch(tabStrip, observeTabStrip, { flush: 'post' })
onUnmounted(() => tabStripObserver?.disconnect())
function revealActiveTab(): void {
  tabStrip.value
    ?.querySelector<HTMLElement>(`[data-testid="${TID.settingsTab(activeTab.value)}"]`)
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch([activeTab, tabStrip], revealActiveTab, { flush: 'post' })
watch(
  () => tabs.value.map((tab) => tab.key).join(),
  () => {
    observeTabStrip()
    measureTabStrip()
    revealActiveTab()
  },
  { flush: 'post' }
)
function onTabValueChange(value: string | number): void {
  const tab = tabs.value.find((item) => item.key === value)
  if (tab) selectTab(tab.key)
}

const moreMenuOpen = ref(false)
function toggleMoreMenu(): void {
  moreMenuOpen.value = !moreMenuOpen.value
}
function closeMoreMenu(): void {
  moreMenuOpen.value = false
}

const canRename = computed(() =>
  pinBottomActions.value.some((action) => action.id === 'rename' && action.enabled !== false)
)
function renameOnlyWhileSelected(installationId: string) {
  return (next: string): Promise<boolean> =>
    installation.value?.id === installationId ? renameInstallation(next) : Promise.resolve(false)
}
const renameHandler = computed(() => {
  const id = installation.value?.id
  return canRename.value && sectionsFresh.value && id ? renameOnlyWhileSelected(id) : undefined
})
const titleEdit = useTemplateRef<InstanceType<typeof InlineNameEdit>>('titleEdit')
function handleMorePick(action: ActionDef): void {
  if (pickedPlatformMenuItem(action.id)) return
  if (action.id === 'rename' && titleEdit.value) {
    titleEdit.value.focus()
    return
  }
  const pageAction = pageActionById.value.get(PAGE_ACTION_FOR_SHARED_ID[action.id] ?? action.id)
  if ((pageAction ?? action).id === 'remove' && forgetBlocked.value) return
  if (sharedMenu && !pageAction) {
    void sharedMenu.run(action.id)
    return
  }
  void runAction(pageAction ?? action)
}

type SubPage = 'args' | null
const subPage = ref<SubPage>(null)
const subPageTransition = ref<'subpage-push' | 'subpage-pop'>('subpage-push')
function openArgsPage(): void {
  subPageTransition.value = 'subpage-push'
  subPage.value = 'args'
}
function handleOpenPath(path: string): void {
  if (path) void window.api.openPath(path)
}
function closeSubPage(): void {
  subPageTransition.value = 'subpage-pop'
  subPage.value = null
}

const tabTransition = ref<'subpage-push' | 'subpage-pop'>('subpage-push')

function selectTab(key: ComfyUISettingsTab): void {
  if (opInflight.value && key !== activeTab.value) return
  if (subPage.value !== null) subPageTransition.value = 'subpage-pop'
  if (key !== activeTab.value) {
    const list = tabs.value
    const fromIdx = list.findIndex((t) => t.key === activeTab.value)
    const toIdx = list.findIndex((t) => t.key === key)
    if (fromIdx >= 0 && toIdx >= 0) {
      tabTransition.value = toIdx > fromIdx ? 'subpage-push' : 'subpage-pop'
    }
  }
  activeTab.value = key
  subPage.value = null
}

watch(
  () => props.installation?.id ?? null,
  () => {
    subPage.value = null
    moreMenuOpen.value = false
    tabTransition.value = 'subpage-push'
  }
)

watch(
  () => props.openEpoch,
  () => {
    activeTab.value = availableTab(overviewTab(props.initialTab))
    subPage.value = null
    tabTransition.value = 'subpage-push'
  }
)

const paneInstallKey = computed(() => props.installation?.id ?? 'none')

const argsField = computed<DetailField | null>(() => {
  for (const s of sectionsForTab('settings').value) {
    for (const f of s.fields ?? []) {
      if (f.editType === 'args-builder') return f
    }
  }
  return null
})

const argsValue = computed(() => {
  const v = argsField.value?.value
  return typeof v === 'string' ? v : v == null ? '' : String(v)
})

function handleArgsUpdate(value: string): void {
  const f = argsField.value
  if (f) void updateField(f, value)
}

const remoteUrlField = computed<DetailField | null>(() => {
  for (const s of sectionsForTab('status').value) {
    for (const f of s.fields ?? []) {
      if (f.id === 'remoteUrl') return f
    }
  }
  return null
})

async function handleUrlUpdate(value: string): Promise<boolean> {
  const field = remoteUrlField.value
  if (!field) return false
  await updateField(field, value)
  return !fieldErrorMessages.value.has(field.id)
}

function handleSnapshotAction(action: ActionDef): void {
  void runAction(action)
}

function handleSnapshotsRefresh(): void {
  void reload()
}

const isRunningInThisWindow = installCta.runningInThisWindow

const primaryDecision = computed<NavDecision>(() => decideNavigation(navState.navInput()))

const restartsFromPage = computed(
  () =>
    isPage.value &&
    installCta.runningElsewhere.value &&
    !!installation.value &&
    sessionStore.isRunning(installation.value.id)
)

const primaryRestartsTarget = computed(
  () =>
    isRunningInThisWindow.value ||
    primaryDecision.value.verb === 'restart' ||
    restartsFromPage.value
)

const hasPendingRestart = computed(
  () => primaryRestartsTarget.value && pendingRestartFieldIds.value.size > 0
)

function resolveNavLabel(key: string): string {
  if (key === 'instancePicker.openCloud' && installation.value?.sourceCategory === 'remote') {
    return t('instancePicker.openRemote')
  }
  return t(key)
}

const primaryActionLabel = computed(() => {
  if (hasPendingRestart.value) {
    return t('instancePicker.restartToApply')
  }
  return resolveNavLabel(primaryDecision.value.primaryLabel)
})

function navIcon(labelKey: string): Component {
  switch (labelKey) {
    case 'instancePicker.openCloud':
      return Cloud
    case 'instancePicker.openDashboard':
      return LayoutDashboard
    case 'instancePicker.restart':
    case 'instancePicker.restartToApply':
      return RotateCcw
    case 'instancePicker.openRunning':
      return SquareArrowOutUpRight
    case 'instancePicker.open':
      return Play
    default:
      return Settings2
  }
}

function navIconFor(key: string): Component {
  if (key === 'instancePicker.openCloud' && installation.value?.sourceCategory === 'remote') {
    return Server
  }
  return navIcon(key)
}

const primaryActionIcon = computed<Component>(() =>
  hasPendingRestart.value ? RotateCcw : navIconFor(primaryDecision.value.primaryLabel)
)

function actionIcon(id: string): Component {
  switch (id) {
    case 'update-comfyui':
    case 'check-update':
      return RefreshCw
    case 'copy':
      return Copy
    case 'copy-update':
    case 'copy-pytorch':
      return CopyPlus
    case 'open-folder':
    case 'reveal-in-folder':
      return FolderSearch
    case 'share':
      return Download
    case 'migrate-to-standalone':
    case 'migrate':
      return ArrowRightLeft
    case 'restore-snapshot':
      return History
    case 'rename':
      return Pencil
    case 'stop':
      return CircleStop
    case 'untrack':
    case 'remove':
      return EyeOff
    case 'delete':
      return Trash2
    default:
      return Settings2
  }
}

const NOW_ACTION_IDS = new Set(['stop'])
const PAGE_ACTION_FOR_SHARED_ID: Record<string, string> = {
  'copy-install': 'copy',
  'reveal-in-folder': 'open-folder',
  share: 'share',
  untrack: 'remove',
  delete: 'delete',
  stop: 'stop'
}
const PAGE_ACTIONS_IN_SHARED_MENU = new Set([
  'launch',
  'rename',
  ...Object.values(PAGE_ACTION_FOR_SHARED_ID)
])
const SOURCE_ACTIONS_GO_BEFORE = [
  'share',
  'restore-snapshot',
  'promote-to-workspace',
  'untrack',
  'delete'
]

const sharedMenu = isPage.value
  ? useBuildMenu(() => installation.value as Installation, { onPage: true })
  : null

const DEPLOY_TO_CLOUD_ACTION_ID = 'promote-to-workspace'
const deployToCloudEntry = computed<BuildMenuEntry | undefined>(() =>
  installation.value
    ? sharedMenu?.items.value.find((entry) => entry.id === DEPLOY_TO_CLOUD_ACTION_ID)
    : undefined
)
function handleDeployToCloud(): void {
  void sharedMenu?.run(DEPLOY_TO_CLOUD_ACTION_ID, { deployEntry: 'build_page_button' })
}

const freshPageActions = computed<ActionDef[]>(() =>
  sectionsFresh.value ? pinBottomActions.value : []
)
const pageActionById = computed(
  () => new Map(freshPageActions.value.map((action) => [action.id, action]))
)
const sourceOnlyActions = computed<ActionDef[]>(() =>
  freshPageActions.value.filter((action) => !PAGE_ACTIONS_IN_SHARED_MENU.has(action.id))
)

function sharedMenuAction(entry: BuildMenuEntry): MenuAction {
  return {
    id: entry.id,
    label: entry.label,
    icon: entry.icon,
    separator: entry.separator,
    enabled: entry.disabled !== true,
    disabledMessage: entry.title,
    style: entry.danger ? 'danger' : undefined
  }
}

function pageMenuAction(action: ActionDef): MenuAction {
  return {
    ...action,
    icon: actionIcon(action.id),
    style: action.id === 'delete' ? 'danger' : undefined,
    separator: false
  }
}

function forgetMenuAction(action: ActionDef): MenuAction {
  if (!forgetBlocked.value) return pageMenuAction(action)
  return {
    ...pageMenuAction(action),
    enabled: false,
    disabledMessage: t('chooser.busyActionGatedReason')
  }
}

function withoutIds(list: MenuAction[], ids: Set<string>): MenuAction[] {
  const kept: MenuAction[] = []
  let carriedSeparator = false
  for (const action of list) {
    if (ids.has(action.id)) {
      carriedSeparator ||= action.separator === true
      continue
    }
    kept.push({ ...action, separator: action.separator === true || carriedSeparator })
    carriedSeparator = false
  }
  return kept
}

function insertBefore(
  list: MenuAction[],
  items: MenuAction[],
  anchorIds: string[],
  placement: 'heads-the-group' | 'ends-the-group-before'
): MenuAction[] {
  if (items.length === 0) return list
  const at = list.findIndex((action) => anchorIds.includes(action.id))
  if (at < 0) return [...list, ...items.map((item, i) => ({ ...item, separator: i === 0 }))]
  const anchor = list[at]!
  const takesSeparator = placement === 'heads-the-group' && anchor.separator === true
  const moved = items.map((item, i) => ({ ...item, separator: i === 0 && takesSeparator }))
  const rest = takesSeparator ? { ...anchor, separator: false } : anchor
  return [...list.slice(0, at), ...moved, rest, ...list.slice(at + 1)]
}

const pageMenuActions = computed<MenuAction[]>(() => {
  if (!sharedMenu || !installation.value) return []
  const pageActions = pageActionById.value
  const sourceActions = sourceOnlyActions.value
  const hidesMigrate = sourceActions.some((action) => action.id === 'migrate-to-standalone')
  const hidden = new Set([
    'rename',
    'untrack',
    DEPLOY_TO_CLOUD_ACTION_ID,
    ...(hidesMigrate ? ['migrate'] : [])
  ])
  let menu = withoutIds(sharedMenu.items.value.map(sharedMenuAction), hidden)
  const rename = pageActions.get('rename')
  const untrack = pageActions.get(PAGE_ACTION_FOR_SHARED_ID['untrack']!)
  menu = insertBefore(
    menu,
    rename ? [pageMenuAction(rename)] : [],
    ['copy-install', 'reveal-in-folder', ...SOURCE_ACTIONS_GO_BEFORE],
    'heads-the-group'
  )
  menu = insertBefore(
    menu,
    sourceActions.map(pageMenuAction),
    SOURCE_ACTIONS_GO_BEFORE,
    'ends-the-group-before'
  )
  menu = insertBefore(
    menu,
    untrack ? [forgetMenuAction(untrack)] : [],
    ['delete'],
    'heads-the-group'
  )
  const sourceUninstall = pageActions.get('delete')
  if (sourceUninstall && !menu.some((action) => action.id === 'delete')) {
    menu = [...menu, { ...pageMenuAction(sourceUninstall), separator: menu.length > 0 && !untrack }]
  }
  return menu
})

const moreMenuActions = computed<MenuAction[]>(() =>
  isPage.value ? withPlatformMenuItem(pageMenuActions.value) : pinBottomMenuActions.value
)

const pinBottomMenuActions = computed<MenuAction[]>(() => {
  const actions = sectionsFresh.value
    ? pinBottomActions.value
    : pinBottomActions.value.filter((action) => NOW_ACTION_IDS.has(action.id))
  const now = actions.filter((action) => NOW_ACTION_IDS.has(action.id))
  const rest = actions.filter((action) => !NOW_ACTION_IDS.has(action.id) && action.id !== 'delete')
  const last = actions.filter((action) => action.id === 'delete')
  return [now, rest, last]
    .filter((group) => group.length > 0)
    .flatMap((group, groupIndex) =>
      group.map((action, index) => ({
        ...action,
        icon: actionIcon(action.id),
        style: action.id === 'delete' ? ('danger' as const) : undefined,
        separator: groupIndex > 0 && index === 0
      }))
    )
})

const ctaWrap = useTemplateRef<HTMLElement>('ctaWrap')

function focusLostToMenu(): boolean {
  const active = document.activeElement
  return !active || active === document.body || !!active.closest('.more-menu')
}

watch(
  () => moreMenuActions.value.length,
  async (count) => {
    if (count > 0 || !moreMenuOpen.value) return
    closeMoreMenu()
    await nextTick()
    if (!focusLostToMenu()) return
    ctaWrap.value?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
  }
)

const RESTART_TO_APPLY: NavDecision = { verb: 'restart', primaryLabel: 'instancePicker.restart' }

const showsOpenBesideRestart = computed(() => hasPendingRestart.value && restartsFromPage.value)

function handlePrimaryAction(): void {
  const selectedInstall = installation.value
  if (!selectedInstall) return
  if (showsOpenBesideRestart.value) {
    emit('primary-action', RESTART_TO_APPLY)
    return
  }
  if (primaryDecision.value.verb === 'restart' && pendingRestartFieldIds.value.size > 0) {
    clearPendingRestart(selectedInstall.id)
  }
  emit('primary-action', primaryDecision.value)
}

function handleOpenBesideRestart(): void {
  if (!installation.value) return
  emit('primary-action', primaryDecision.value)
}

const opInflight = computed(() => props.activeOperation != null && !props.activeOperation.done)
const opSuccess = computed(
  () => props.activeOperation?.done === true && props.activeOperation.ok === true
)
const opError = computed(
  () =>
    props.activeOperation?.done === true &&
    props.activeOperation.ok === false &&
    props.activeOperation.error !== 'Cancelled.'
)
const opCancelled = computed(
  () => props.activeOperation?.done === true && props.activeOperation.error === 'Cancelled.'
)

const opProgressPct = computed(() =>
  Math.min(100, Math.max(0, props.activeOperation?.percent ?? 0))
)
const opIsIndeterminate = computed(
  () => (props.activeOperation?.percent ?? -1) < 0 && !props.activeOperation?.done
)

const opStatusLabel = computed(() => {
  const op = props.activeOperation
  if (!op) return ''
  if (opCancelled.value) return t('instancePicker.progressCancelled')
  if (opError.value) return op.error ?? t('instancePicker.progressError')
  if (opSuccess.value) return opSuccessLabel.value
  return humanizeOpStatus(op.status, t)
})

const opTitleLabel = computed(() => {
  const op = props.activeOperation
  return op ? operationInflightLabel(op, t) : ''
})

const opSuccessLabel = computed(() => {
  const op = props.activeOperation
  return op ? operationSuccessLabel(op, t) : ''
})

function formatSpeed(bps: number): string {
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} MB/s`
  if (bps >= 1_000) return `${Math.round(bps / 1_000)} KB/s`
  return `${Math.round(bps)} B/s`
}
const opSpeedLabel = computed(() => {
  const spd = props.activeOperation?.speedBytesPerSec
  return spd != null && spd > 0 ? formatSpeed(spd) : null
})

const showOpOverlay = computed(() => {
  const op = props.activeOperation
  if (!op) return false
  if (op.actionId === 'snapshot-restore' && activeTab.value === 'snapshots') return false
  return true
})

const opBlocksFooter = computed(() => opInflight.value)

const opHomeTab = computed<ComfyUISettingsTab | null>(() => {
  const op = props.activeOperation
  if (!op) return null
  return op.actionId === 'snapshot-restore' ? 'snapshots' : 'update'
})

watch(
  [
    () => opInflight.value,
    () => props.installation?.id ?? null,
    () => tabs.value.map((tab) => tab.key).join(',')
  ],
  () => {
    if (!opInflight.value) return
    const home = opHomeTab.value
    if (!home || activeTab.value === home) return
    if (!tabs.value.some((tab) => tab.key === home)) return
    activeTab.value = home
  },
  { immediate: true }
)

const successCountdown = ref(0)
let countdownTimer: ReturnType<typeof setInterval> | null = null

function clearCountdown(): void {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
  successCountdown.value = 0
}

watch(opSuccess, (yes) => {
  if (!yes) {
    clearCountdown()
    return
  }
  void reload()
  const installId = props.installation?.id
  if (installId) {
    for (const key of Array.from(refreshedChannelKeys)) {
      if (key.startsWith(`${installId}:`)) refreshedChannelKeys.delete(key)
    }
  }
  successCountdown.value = 3
  countdownTimer = setInterval(() => {
    successCountdown.value -= 1
    if (successCountdown.value <= 0) {
      clearCountdown()
      emit('op-dismiss')
    }
  }, 1000)
})

watch(opInflight, (yes) => {
  if (!yes) return
  if (moreMenuOpen.value) closeMoreMenu()
  if (subPage.value !== null) closeSubPage()
})

onUnmounted(clearCountdown)

const subpageTransitionActiveClass =
  '[transition:transform_110ms_cubic-bezier(0.32,0.72,0,1),opacity_90ms_ease] motion-reduce:[transition:opacity_70ms_ease]'
const subpageTransitionClasses = {
  'subpage-push': {
    enter:
      'subpage-push-enter-from opacity-0 [transform:translateX(24px)] motion-reduce:transform-none',
    leave:
      'subpage-push-leave-to opacity-0 [transform:translateX(-12px)] motion-reduce:transform-none'
  },
  'subpage-pop': {
    enter:
      'subpage-pop-enter-from opacity-0 [transform:translateX(-12px)] motion-reduce:transform-none',
    leave:
      'subpage-pop-leave-to opacity-0 [transform:translateX(24px)] motion-reduce:transform-none'
  }
}

defineExpose({
  focusActiveTab(): void {
    const firstTab = rootRef.value?.querySelector<HTMLButtonElement>('.settings-v2-tab.is-active')
    firstTab?.focus()
  }
})
</script>

<template>
  <Tabs :model-value="activeTab" as-child @update:model-value="onTabValueChange">
    <div ref="root" class="settings-v2-content flex min-h-0 flex-1 flex-col">
      <div
        class="settings-v2-tabrow"
        :class="
          isPage ? 'flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-3' : 'contents'
        "
      >
        <TabsList as-child>
          <nav
            ref="tabStrip"
            v-sliding-pill="isPage ? 'bg-accent' : 'bg-secondary'"
            class="settings-v2-tabs flex min-w-0 shrink-0 flex-nowrap items-center overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
            :class="[
              'w-fit gap-0.5 rounded-[10px] bg-secondary p-[3px]',
              isPage ? 'max-w-full' : 'mx-5 max-w-[calc(100%-2.5rem)]',
              {
                'is-subpage-active opacity-60': subPage !== null,
                '[mask-image:linear-gradient(to_right,black_calc(100%-40px),transparent)]':
                  tabsHiddenEnd && !tabsHiddenStart,
                '[mask-image:linear-gradient(to_left,black_calc(100%-40px),transparent)]':
                  tabsHiddenStart && !tabsHiddenEnd,
                '[mask-image:linear-gradient(to_right,transparent,black_40px,black_calc(100%-40px),transparent)]':
                  tabsHiddenStart && tabsHiddenEnd
              }
            ]"
            :aria-label="t('comfyUISettings.title')"
            @scroll.passive="measureTabStrip"
          >
            <Tooltip
              v-for="tab in tabs"
              :key="tab.key"
              :text="tab.tooltip ?? tab.label"
              side="bottom"
              :disabled="!tab.tooltip"
            >
              <TabsTrigger
                :value="tab.key"
                variant="panel"
                :disabled="opInflight && activeTab !== tab.key"
                class="settings-v2-tab group/settings-tab shrink-0 gap-1.5 [-webkit-app-region:no-drag] [&>span]:min-w-0 [&>span]:truncate"
                :class="[
                  {
                    'is-active': activeTab === tab.key,
                    'is-locked': opInflight && activeTab !== tab.key
                  },
                  'm-0 h-[26px] rounded-[7px] border-0 bg-transparent px-[11px] py-0 text-[13px] font-normal text-muted-foreground hover:text-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground'
                ]"
                :data-testid="TID.settingsTab(tab.key)"
                @click="selectTab(tab.key)"
              >
                <span>{{ tab.label }}</span>
              </TabsTrigger>
            </Tooltip>
          </nav>
        </TabsList>
        <Transition
          enter-active-class="transition-opacity duration-150 ease-out"
          leave-active-class="transition-opacity duration-150 ease-out"
          enter-from-class="opacity-0"
          leave-to-class="opacity-0"
        >
          <div
            v-if="isPage && activeTab === 'snapshots' && installation"
            id="settings-v2-tab-tools"
            class="settings-v2-tab-tools ml-auto flex shrink-0 items-center"
          ></div>
        </Transition>
      </div>

      <TabsContent :value="activeTab" as-child force-mount>
        <section
          class="settings-v2-body scroll-visible relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto"
          :class="isPage ? '-mx-1 px-1 pt-5 pb-8' : 'px-5 pt-4 pb-5'"
        >
          <p
            v-if="!installation"
            class="empty m-0 text-[length:var(--takeover-fs-body)] text-text-muted [&.error]:text-danger"
          >
            {{ t('comfyUISettings.emptyInstallLess') }}
          </p>
          <p
            v-else-if="loading && !visibleSections.length && activeTab !== 'console'"
            class="empty m-0 text-[length:var(--takeover-fs-body)] text-text-muted [&.error]:text-danger"
            :data-testid="TID.pickerSettingsLoading"
          >
            {{ t('common.loading') }}
          </p>
          <p
            v-else-if="error && activeTab !== 'console'"
            class="empty error m-0 text-[length:var(--takeover-fs-body)] text-text-muted [&.error]:text-danger"
          >
            {{ error }}
          </p>

          <Transition
            v-else
            :name="subPageTransition"
            mode="out-in"
            :enter-active-class="`${subPageTransition}-enter-active ${subpageTransitionActiveClass}`"
            :leave-active-class="`${subPageTransition}-leave-active ${subpageTransitionActiveClass}`"
            :enter-from-class="subpageTransitionClasses[subPageTransition].enter"
            :leave-to-class="subpageTransitionClasses[subPageTransition].leave"
          >
            <ArgsBuilderPage
              v-if="subPage === 'args' && installation"
              key="subpage-args"
              :installation-id="installation.id"
              :initial-value="argsValue"
              :pending-restart="argsField != null && pendingRestartFieldIds.has(argsField.id)"
              @back="closeSubPage"
              @update="handleArgsUpdate"
            />

            <div
              v-else
              key="subpage-root"
              class="settings-v2-body-root flex flex-auto flex-col gap-[inherit]"
              :class="{ 'is-stale pointer-events-none': !sectionsFresh }"
              :data-testid="TID.pickerSettingsSections"
              :data-install-id="installation?.id"
            >
              <Transition
                :name="tabTransition"
                mode="out-in"
                :enter-active-class="`${tabTransition}-enter-active ${subpageTransitionActiveClass}`"
                :leave-active-class="`${tabTransition}-leave-active pointer-events-none ${subpageTransitionActiveClass}`"
                :enter-from-class="subpageTransitionClasses[tabTransition].enter"
                :leave-to-class="subpageTransitionClasses[tabTransition].leave"
              >
                <div
                  v-if="activeTab === 'snapshots' && installation"
                  :key="`tab-snapshots-${paneInstallKey}`"
                  class="settings-v2-tab-pane flex w-full flex-auto flex-col gap-[inherit]"
                >
                  <SnapshotsView
                    :installation-id="installation.id"
                    :active-operation="activeOperation"
                    :toolbar-target="isPage ? '#settings-v2-tab-tools' : undefined"
                    @run-action="handleSnapshotAction"
                    @refresh-all="handleSnapshotsRefresh"
                    @op-cancel="emit('op-cancel')"
                    @op-retry="emit('op-retry')"
                    @op-dismiss="emit('op-dismiss')"
                  />
                </div>
                <div
                  v-else-if="activeTab === 'storage'"
                  :key="`tab-storage-${paneInstallKey}`"
                  class="settings-v2-tab-pane flex w-full flex-auto flex-col gap-[inherit]"
                >
                  <StoragePane
                    :snapshot="globalSettingsSnapshot"
                    :sections="storageSections"
                    :pending-restart-field-ids="pendingRestartFieldIds"
                    @update-field="updateField"
                    @refresh="reload"
                  />
                </div>
                <div
                  v-else-if="activeTab === 'console' && installation"
                  :key="`tab-console-${paneInstallKey}`"
                  class="settings-v2-tab-pane settings-v2-tab-pane--console flex w-full flex-auto flex-col gap-[inherit]"
                >
                  <ConsoleTerminalPane :installation-id="installation.id" />
                </div>
                <div
                  v-else
                  :key="`tab-${activeTab}-${paneInstallKey}`"
                  class="settings-v2-tab-pane flex w-full flex-auto flex-col gap-[inherit]"
                >
                  <Transition
                    name="op-overlay"
                    mode="out-in"
                    enter-active-class="op-overlay-enter-active transition-[opacity,transform] duration-200 ease-[ease]"
                    leave-active-class="op-overlay-leave-active transition-[opacity,transform] duration-200 ease-[ease]"
                    enter-from-class="op-overlay-enter-from opacity-0 [transform:translateY(5px)]"
                    leave-to-class="op-overlay-leave-to opacity-0 [transform:translateY(5px)]"
                  >
                    <div
                      v-if="showOpOverlay"
                      key="op-overlay"
                      class="op-overlay flex min-h-[200px] w-full flex-auto box-border flex-col items-center justify-center gap-3 p-6 text-center"
                    >
                      <template v-if="opInflight">
                        <p
                          class="op-title m-0 text-[15px] leading-[1.25] font-semibold text-text [&.op-title--error]:text-[var(--brand-error,#e74c3c)] [&.op-title--muted]:text-text-muted"
                        >
                          {{ opTitleLabel }}
                        </p>
                        <p
                          class="op-name m-0 max-w-60 truncate text-[12px] leading-[1.4] text-text-muted [&.op-name--error]:text-[var(--brand-error,#e74c3c)] [&.op-name--error]:opacity-80"
                        >
                          {{ installation?.name }}
                        </p>

                        <div
                          class="op-bar-wrap mt-1 flex w-full max-w-[260px] flex-col gap-[5px]"
                          role="progressbar"
                          :aria-valuenow="opIsIndeterminate ? undefined : opProgressPct"
                          aria-valuemin="0"
                          aria-valuemax="100"
                        >
                          <div class="op-bar-header flex items-baseline justify-between gap-2">
                            <span
                              class="op-bar-status min-w-0 flex-auto truncate text-left text-[11px] text-text-muted"
                              >{{ opStatusLabel }}</span
                            >
                            <span class="op-bar-right flex shrink-0 items-baseline gap-1.5">
                              <span
                                v-if="opSpeedLabel"
                                class="op-speed text-[11px] text-text-muted opacity-65 tabular-nums"
                                >{{ opSpeedLabel }}</span
                              >
                              <span
                                v-if="!opIsIndeterminate"
                                class="op-pct text-[11px] font-semibold text-text tabular-nums"
                                >{{ opProgressPct }}%</span
                              >
                            </span>
                          </div>
                          <div
                            class="op-bar-track h-[3px] overflow-hidden rounded-[2px] bg-[var(--chooser-surface-border)]"
                          >
                            <div
                              class="op-bar-fill h-full rounded-[2px] bg-foreground transition-[width] duration-300 ease-[ease]"
                              :class="{
                                'is-indeterminate w-2/5 animate-[op-bar-slide_1.5s_ease-in-out_infinite]':
                                  opIsIndeterminate
                              }"
                              :style="opIsIndeterminate ? {} : { width: `${opProgressPct}%` }"
                            />
                          </div>
                        </div>

                        <div
                          v-if="activeOperation?.cancellable || offersOperationLogs"
                          class="flex items-center gap-2"
                        >
                          <Button
                            v-if="offersOperationLogs"
                            variant="outline"
                            size="sm"
                            type="button"
                            class="op-ghost-btn"
                            data-testid="op-view-logs"
                            @click="emit('op-view-logs')"
                          >
                            {{ t('installProgress.viewLogs') }}
                          </Button>
                          <Button
                            v-if="activeOperation?.cancellable"
                            variant="outline"
                            size="sm"
                            type="button"
                            class="op-ghost-btn"
                            @click="emit('op-cancel')"
                          >
                            {{ t('instancePicker.progressCancel') }}
                          </Button>
                        </div>
                      </template>

                      <template v-else-if="opSuccess">
                        <div
                          class="op-icon op-icon--success mb-0.5 flex items-center justify-center text-[var(--brand-success,#27ae60)]"
                        >
                          <CheckCircle :size="32" />
                        </div>
                        <p
                          class="op-title m-0 text-[15px] leading-[1.25] font-semibold text-text [&.op-title--error]:text-[var(--brand-error,#e74c3c)] [&.op-title--muted]:text-text-muted"
                        >
                          {{ opSuccessLabel }}
                        </p>
                        <p
                          class="op-name m-0 max-w-60 truncate text-[12px] leading-[1.4] text-text-muted [&.op-name--error]:text-[var(--brand-error,#e74c3c)] [&.op-name--error]:opacity-80"
                        >
                          {{ installation?.name }}
                        </p>
                        <p
                          v-if="successCountdown > 0"
                          class="op-countdown m-0 text-[11px] text-text-muted opacity-55"
                        >
                          {{
                            t('instancePicker.progressSuccessCountdown', { n: successCountdown })
                          }}
                        </p>
                      </template>

                      <template v-else-if="opError">
                        <div
                          class="op-icon op-icon--error mb-0.5 flex items-center justify-center text-[var(--brand-error,#e74c3c)]"
                        >
                          <XCircle :size="32" />
                        </div>
                        <p
                          class="op-title op-title--error m-0 text-[15px] leading-[1.25] font-semibold text-text [&.op-title--error]:text-[var(--brand-error,#e74c3c)] [&.op-title--muted]:text-text-muted"
                        >
                          {{ t('instancePicker.progressError') }}
                        </p>
                        <OperationErrorDetail
                          v-if="activeOperation?.error"
                          :error="activeOperation.error"
                        />
                        <div class="op-actions mt-1 flex flex-col items-center gap-2">
                          <Button
                            variant="inverted"
                            size="md"
                            type="button"
                            class="op-primary-btn"
                            @click="emit('op-retry')"
                          >
                            {{ t('instancePicker.progressRetry') }}
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            class="op-ghost-btn"
                            @click="emit('op-dismiss')"
                          >
                            {{ t('instancePicker.progressDismiss') }}
                          </Button>
                        </div>
                      </template>

                      <template v-else-if="opCancelled">
                        <p
                          class="op-title op-title--muted m-0 text-[15px] leading-[1.25] font-semibold text-text [&.op-title--error]:text-[var(--brand-error,#e74c3c)] [&.op-title--muted]:text-text-muted"
                        >
                          {{ t('instancePicker.progressCancelled') }}
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          class="op-ghost-btn"
                          @click="emit('op-dismiss')"
                        >
                          {{ t('instancePicker.progressDismiss') }}
                        </Button>
                      </template>
                    </div>

                    <div
                      v-else
                      key="sections"
                      class="settings-v2-tab-pane flex w-full flex-auto flex-col gap-[inherit]"
                    >
                      <BuildOverview
                        v-if="overviewModel && installation"
                        :installation="installation"
                        :model="overviewModel"
                        :disk-usage="diskUsageItem?.value ?? null"
                        :disk-free="diskFree"
                        :running-action-ids="runningActionIds"
                        @action="runAction"
                      />
                      <CloudStoragePane
                        v-else-if="isCloudStorageTab"
                        :snapshot="globalSettingsSnapshot"
                        :sections="visibleSections"
                        :field-error-messages="fieldErrorMessages"
                        :remote="installation?.sourceCategory === 'remote'"
                        @update-field="updateField"
                      />
                      <template v-else>
                        <SettingsSectionList
                          :sections="visibleSections"
                          :stacked="isStartupArgsPage"
                          :installation-id="installation?.id"
                          :running-action-ids="runningActionIds"
                          :pending-restart-field-ids="pendingRestartFieldIds"
                          :field-error-messages="fieldErrorMessages"
                          @update-field="updateField"
                          @run-action="runAction"
                          @open-args-page="openArgsPage"
                          @open-path="handleOpenPath"
                        />
                        <StatusFactPanel
                          v-if="activeTab === 'update' && installation && statusSections.length > 0"
                          :installation="installation"
                          :sections="statusSections"
                          :disk-usage="diskUsageItem"
                          :on-rename="renameHandler"
                          :on-update-url="handleUrlUpdate"
                          :url-restart-pending="pendingRestartFieldIds.has('remoteUrl')"
                          :hide-hero="!!pageTitleTarget"
                        />
                      </template>
                    </div>
                  </Transition>
                </div>
              </Transition>
            </div>
          </Transition>
        </section>
      </TabsContent>

      <Teleport defer :to="footerTarget" :disabled="!footerTarget">
        <footer
          ref="footer"
          class="settings-v2-footer flex shrink-0 items-center justify-end gap-2"
          :class="
            !footerTarget &&
            'border-t border-solid border-[var(--chooser-surface-border)] bg-[var(--modal-surface-bg)] px-4 py-3'
          "
        >
          <Transition
            name="settings-v2-notice-fade"
            enter-active-class="settings-v2-notice-fade-enter-active transition-opacity duration-300 ease-[ease]"
            leave-active-class="settings-v2-notice-fade-leave-active transition-opacity duration-300 ease-[ease]"
            enter-from-class="settings-v2-notice-fade-enter-from opacity-0"
            leave-to-class="settings-v2-notice-fade-leave-to opacity-0"
          >
            <span
              v-if="notice"
              class="settings-v2-notice mr-auto text-[13px] leading-[1.3] text-text-muted"
              role="status"
              aria-live="polite"
            >
              {{ notice }}
            </span>
          </Transition>

          <div
            ref="ctaWrap"
            class="settings-v2-cta-wrap relative inline-flex flex-[0_1_auto] gap-2"
          >
            <Button
              v-if="deployToCloudEntry"
              variant="secondary"
              size="md"
              type="button"
              class="gap-1.5 px-3 text-[13px]/5"
              :disabled="deployToCloudEntry.disabled === true || opBlocksFooter"
              :title="deployToCloudEntry.title ?? deployToCloudEntry.hint"
              data-testid="build-page-deploy-to-cloud"
              @click="handleDeployToCloud"
            >
              <Rocket :size="15" class="shrink-0 opacity-85" aria-hidden="true" />
              <span>{{ deployToCloudEntry.label }}</span>
            </Button>
            <Button
              v-if="showsOpenBesideRestart"
              variant="secondary"
              size="md"
              type="button"
              class="gap-1.5 px-3 text-[13px]/5"
              :disabled="!installation || opBlocksFooter"
              data-testid="picker-open-beside-restart"
              @click="handleOpenBesideRestart"
            >
              <component
                :is="navIconFor(primaryDecision.primaryLabel)"
                :size="15"
                class="shrink-0 opacity-85"
                aria-hidden="true"
              />
              <span>{{ resolveNavLabel(primaryDecision.primaryLabel) }}</span>
            </Button>
            <Button
              variant="inverted"
              size="md"
              type="button"
              class="settings-v2-relaunch flex-[0_1_auto]"
              :class="['gap-1.5 px-3 text-[13px]/5', { 'is-pending-restart': hasPendingRestart }]"
              :disabled="!installation || opBlocksFooter"
              :data-testid="TID.pickerPrimaryCta"
              @click="handlePrimaryAction"
            >
              <component
                :is="primaryActionIcon"
                :size="15"
                class="settings-v2-relaunch-icon shrink-0 opacity-85"
                aria-hidden="true"
              />
              <span>{{ primaryActionLabel }}</span>
            </Button>
          </div>

          <div class="settings-v2-more-wrap relative inline-flex">
            <Button
              variant="secondary"
              size="icon"
              type="button"
              class="settings-v2-more"
              data-more-trigger
              :class="{ 'is-active': moreMenuOpen }"
              aria-haspopup="menu"
              :aria-expanded="moreMenuOpen"
              :aria-label="t('comfyUISettings.more')"
              :disabled="!installation || moreMenuActions.length === 0 || opInflight"
              :data-testid="TID.pickerMoreTrigger"
              @click="toggleMoreMenu"
            >
              <Ellipsis :size="16" aria-hidden="true" />
            </Button>
            <MoreMenu
              :open="moreMenuOpen"
              :anchor="footerRef?.querySelector<HTMLElement>('.settings-v2-more')"
              :actions="moreMenuActions"
              :side="isPage ? 'bottom' : 'top'"
              @close="closeMoreMenu"
              @pick="handleMorePick"
            />
          </div>
        </footer>
      </Teleport>

      <Teleport v-if="pageTitleTarget && installation" defer :to="pageTitleTarget">
        <InlineNameEdit
          :key="installation.id"
          ref="titleEdit"
          prefix="build-details-title"
          :name="installation.name"
          :on-rename="renameHandler"
          text-class=""
          :icon-size="18"
          pencil-width="24px"
        />
      </Teleport>
    </div>
  </Tabs>
</template>

<style>
@keyframes op-bar-slide {
  0% {
    transform: translateX(-130%);
  }
  100% {
    transform: translateX(280%);
  }
}
</style>
