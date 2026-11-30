<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Tabs from '@comfyorg/design-system/tabs/Tabs'
import TabsList from '@comfyorg/design-system/tabs/TabsList'
import TabsTrigger from '@comfyorg/design-system/tabs/TabsTrigger'
import { vSlidingPill } from '../components/ui/vSlidingPill'
import TabsContent from '@comfyorg/design-system/tabs/TabsContent'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Code, FileText, Folder, RefreshCcw, Settings2, SlidersHorizontal, X } from '@lucide/vue'
import UpdatesSection from './globalSettings/UpdatesSection.vue'
import GlobalSettingsMicroSection from './globalSettings/GlobalSettingsMicroSection.vue'
import GlobalStorageSections from './globalSettings/GlobalStorageSections.vue'
import RemoveAppDataSection from './globalSettings/RemoveAppDataSection.vue'
import DevelopmentSection from './globalSettings/DevelopmentSection.vue'
import GitHubLinkCard from './globalSettings/GitHubLinkCard.vue'
import SettingsSectionList from '../views/comfyUISettings/SettingsSectionList.vue'
import StorageDirRow from '../views/comfyUISettings/StorageDirRow.vue'
import { withMinDuration } from '../lib/uiTiming'
import type {
  AppUpdateDownloadProgress,
  AppUpdateState,
  DetailField,
  DetailSection
} from '../types/ipc'

interface ModelsDir {
  path: string
  isPrimary: boolean
}

interface Snapshot {
  initialTab?: 'general' | 'updates' | 'storage' | 'advanced' | 'logs' | null
  highlightFieldId?: string | null
  languageFields: Record<string, unknown>[]
  generalFields: Record<string, unknown>[]
  telemetryFields: Record<string, unknown>[]
  desktopUpdateFields: Record<string, unknown>[]
  cacheFields: Record<string, unknown>[]
  advancedFields: Record<string, unknown>[]
  sharedDirectoriesFields: Record<string, unknown>[]
  installLocationFields: Record<string, unknown>[]
  modelsDirs: ModelsDir[]
  modelsSystemDefault: string
  telemetryGranted: boolean
  appUpdate: {
    state: Record<string, unknown>
    progress: Record<string, unknown> | null
    isDownloading: boolean
    capabilities: { systemManaged: boolean; canSelfUpdate: boolean }
    installedVersion: string
    platform: string
    lastCheckedAt: number | null
  }
  githubUrl: string
  githubStars: number | null
  githubStarsLoading: boolean
  i18n: {
    overview: string
    updates: string
    storage: string
    models: string
    advanced: string
    logs: string
    sharedDirectories: string
  }
}

interface GlobalSettingsBridge {
  close(): void
  globalSettingsUpdateField(
    fieldId: string,
    value: unknown
  ): Promise<{ ok: boolean; message?: string }>
  globalSettingsBrowseFolder(defaultPath?: string): Promise<string | null>
  globalSettingsOpenPath(path: string): void
  globalSettingsOpenLogsFolder(): void
  globalSettingsOpenExternal(url: string): void
  globalSettingsSetModelsDirs(dirs: string[]): Promise<{ ok: boolean }>
  globalSettingsCheckForUpdate(): Promise<{ available: boolean; version?: string; error?: string }>
  globalSettingsDownloadUpdate(): Promise<void>
  globalSettingsInstallUpdate(): void
  globalSettingsSetLastCheckedAt(value: number): void
  globalSettingsCanOpenDraftApps(): Promise<boolean>
  onGlobalSettingsAuthChanged?(cb: () => void): () => void
}

const props = defineProps<{ snapshot: Snapshot }>()
const { t } = useI18n()
const bridge = (window as unknown as { __comfyTitlePopup?: GlobalSettingsBridge }).__comfyTitlePopup

const LAST_CHECKED_KEY = 'globalSettings.lastCheckedAt'

type TabId = 'general' | 'updates' | 'storage' | 'advanced' | 'logs' | 'development'
const activeTab = ref<TabId>('general')
const requestedTabCount = ref(0)
const canOpenDraftApps = ref(false)
let draftAppsRequest = 0

async function askCanOpenDraftApps(): Promise<boolean> {
  try {
    return (await bridge?.globalSettingsCanOpenDraftApps()) === true
  } catch {
    return false
  }
}

async function refreshCanOpenDraftApps(): Promise<void> {
  const request = ++draftAppsRequest
  const allowed = await askCanOpenDraftApps()
  if (request !== draftAppsRequest) return
  canOpenDraftApps.value = allowed
  if (!allowed && activeTab.value === 'development') activeTab.value = 'general'
}

const stopAuthChanged = bridge?.onGlobalSettingsAuthChanged?.(() => {
  void refreshCanOpenDraftApps()
})
onUnmounted(() => stopAuthChanged?.())

watch(
  () => props.snapshot,
  (snap) => {
    if (snap.initialTab) {
      activeTab.value = snap.initialTab
      requestedTabCount.value++
    }
    if (snap.highlightFieldId) void flashField(snap.highlightFieldId)
    void refreshCanOpenDraftApps()
  },
  { immediate: true }
)

const HIGHLIGHT_MS = 2200
let highlightTimer: ReturnType<typeof setTimeout> | null = null
let highlightEl: HTMLElement | null = null

function clearHighlight(): void {
  if (highlightTimer !== null) clearTimeout(highlightTimer)
  highlightTimer = null
  highlightEl?.classList.remove('gs-field-flash')
  highlightEl = null
}

onUnmounted(clearHighlight)

async function flashField(fieldId: string): Promise<void> {
  await nextTick()
  await nextTick()
  const el = document.querySelector(`[data-field-id="${CSS.escape(fieldId)}"]`)
  if (!(el instanceof HTMLElement)) return
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' })
  clearHighlight()
  el.classList.remove('gs-field-flash')
  void el.offsetWidth
  el.classList.add('gs-field-flash')
  el.querySelector<HTMLElement>('button, input, select, textarea')?.focus({ preventScroll: true })
  highlightEl = el
  highlightTimer = setTimeout(() => {
    el.classList.remove('gs-field-flash')
    highlightTimer = null
    highlightEl = null
  }, HIGHLIGHT_MS)
}

const tabs = computed(() => [
  { id: 'general' as const, label: props.snapshot.i18n.overview, icon: Settings2 },
  { id: 'updates' as const, label: props.snapshot.i18n.updates, icon: RefreshCcw },
  { id: 'storage' as const, label: props.snapshot.i18n.storage, icon: Folder },
  { id: 'advanced' as const, label: props.snapshot.i18n.advanced, icon: SlidersHorizontal },
  { id: 'logs' as const, label: props.snapshot.i18n.logs, icon: FileText },
  ...(canOpenDraftApps.value
    ? [{ id: 'development' as const, label: t('settings.developmentTab'), icon: Code }]
    : [])
])

const storageSnapshot = computed(() => ({
  installLocationFields: props.snapshot.installLocationFields,
  sharedDirectoriesFields: props.snapshot.sharedDirectoriesFields,
  modelsDirs: props.snapshot.modelsDirs,
  modelsSystemDefault: props.snapshot.modelsSystemDefault
}))

const showRemoveAppData = computed(() =>
  ['darwin', 'linux'].includes(props.snapshot.appUpdate.platform)
)

const languageSections = computed<DetailSection[]>(() => [
  { fields: props.snapshot.languageFields as unknown as DetailField[] }
])
const generalSections = computed<DetailSection[]>(() => [
  { fields: props.snapshot.generalFields as unknown as DetailField[] }
])
const BETA_FEATURES_FIELD_ID = 'betaFeaturesEnabled'
const telemetrySections = computed<DetailSection[]>(() => [
  {
    fields: (props.snapshot.telemetryFields as unknown as DetailField[]).map((field) =>
      field.id === BETA_FEATURES_FIELD_ID
        ? {
            ...field,
            turnOnDisabled: !props.snapshot.telemetryGranted,
            turnOnDisabledTooltipKey: 'tooltips.betaFeaturesNeedTelemetry'
          }
        : field
    )
  }
])
const desktopUpdatePreferenceFields = computed<DetailField[]>(
  () => props.snapshot.desktopUpdateFields as unknown as DetailField[]
)
const cacheDirField = computed<DetailField | undefined>(() => {
  const fields = props.snapshot.cacheFields as unknown as DetailField[]
  return fields.find((f) => f.id === 'cacheDir') ?? fields[0]
})

function fieldPath(field: DetailField | undefined): string {
  return typeof field?.value === 'string' ? field.value : ''
}

async function handleBrowseCacheDir(): Promise<void> {
  const field = cacheDirField.value
  if (!field) return
  const picked = await bridge?.globalSettingsBrowseFolder(fieldPath(field) || undefined)
  if (!picked || picked === field.value) return
  await bridge?.globalSettingsUpdateField(field.id, picked)
}

function handleOpenCacheDir(): void {
  handleOpenPath(fieldPath(cacheDirField.value))
}
const advancedSections = computed<DetailSection[]>(() => [
  { fields: props.snapshot.advancedFields as unknown as DetailField[] }
])

function handleOpenPath(path: string): void {
  if (path) bridge?.globalSettingsOpenPath(path)
}
const appUpdateState = computed<AppUpdateState>(
  () => props.snapshot.appUpdate.state as unknown as AppUpdateState
)
const appUpdateProgress = computed<AppUpdateDownloadProgress | null>(
  () => props.snapshot.appUpdate.progress as unknown as AppUpdateDownloadProgress | null
)

async function handleUpdateField(field: DetailField, value: unknown): Promise<void> {
  await bridge?.globalSettingsUpdateField(field.id, value)
}

function handleOpenExternal(url: string): void {
  if (!url) return
  bridge?.globalSettingsOpenExternal(url)
}

function handleOpenLogsFolder(): void {
  bridge?.globalSettingsOpenLogsFolder()
}

async function handleUpdateNow(): Promise<void> {
  const kind = (appUpdateState.value as AppUpdateState).kind
  if (kind === 'ready') {
    bridge?.globalSettingsInstallUpdate()
    return
  }
  if (kind === 'available') {
    await bridge?.globalSettingsDownloadUpdate()
    return
  }
  await handleCheckForUpdate()
}

const isChecking = ref(false)

async function handleCheckForUpdate(): Promise<void> {
  isChecking.value = true
  try {
    await withMinDuration(async () => {
      await bridge?.globalSettingsCheckForUpdate()
    })
  } finally {
    const now = Date.now()
    try {
      window.localStorage.setItem(LAST_CHECKED_KEY, String(now))
    } catch {}
    bridge?.globalSettingsSetLastCheckedAt(now)
    isChecking.value = false
  }
}

onMounted(() => {
  if (!props.snapshot.appUpdate.lastCheckedAt) {
    try {
      const raw = window.localStorage.getItem(LAST_CHECKED_KEY)
      if (raw) {
        const n = Number(raw)
        if (Number.isFinite(n)) bridge?.globalSettingsSetLastCheckedAt(n)
      }
    } catch {}
  }
})
</script>

<template>
  <div class="global-settings relative flex size-full pr-12 text-sm text-foreground">
    <Button
      type="button"
      variant="muted-textonly"
      size="icon"
      class="gs-close absolute top-0 right-0 z-2 size-9 rounded-full modal-close-fill [--modal-close-card:var(--modal-surface-bg)] text-white hover:text-white"
      :aria-label="t('common.close')"
      @click="bridge?.close()"
    >
      <X :size="18" aria-hidden="true" />
    </Button>

    <Tabs
      v-model="activeTab"
      orientation="vertical"
      class="gs-card min-w-0 flex-auto flex-row gap-0 overflow-hidden rounded-[16px] bg-[var(--modal-surface-bg)] [box-shadow:inset_0_0_0_1px_rgb(255_255_255/0.06)]"
    >
      <div
        class="gs-nav m-2 mr-0 flex w-50 flex-[0_0_200px] flex-col gap-4 rounded-[14px] bg-[color-mix(in_oklch,var(--foreground)_6%,var(--modal-surface-bg))] pt-5 pr-2 pb-4 pl-4"
      >
        <h2
          class="gs-title m-0 px-2 font-sans text-[18px] leading-7 font-semibold tracking-[-0.01em] text-neutral-100"
        >
          {{ t('settingsModal.tabGlobal') }}
        </h2>
        <TabsList
          :key="requestedTabCount"
          v-sliding-pill="'bg-secondary'"
          class="gs-tabs min-h-0 flex-col items-stretch gap-0.5 overflow-y-auto"
          :aria-label="t('settingsModal.tabGlobal')"
        >
          <TabsTrigger
            v-for="tab in tabs"
            :key="tab.id"
            :value="tab.id"
            class="gs-tab justify-start text-left"
            :class="{ active: activeTab === tab.id }"
          >
            <component :is="tab.icon" :size="14" aria-hidden="true" />
            <span>{{ tab.label }}</span>
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent
        :key="activeTab"
        :value="activeTab"
        class="gs-pane flex min-w-0 flex-auto flex-col gap-8 overflow-y-auto pt-8 pr-8 pb-8 pl-10 [&_.settings-v2-sections]:gap-2 [&_.settings-v2-section]:gap-1 [&_.settings-v2-boolean-row]:min-h-7 [&_.settings-v2-boolean-row]:p-0 [&_.settings-v2-field]:gap-1 [&_.gs-field-flash]:rounded-md [&_.gs-field-flash]:animate-gs-field-flash motion-reduce:[&_.gs-field-flash]:animate-none motion-reduce:[&_.gs-field-flash]:shadow-[0_0_0_2px_var(--action)]"
      >
        <template v-if="activeTab === 'general'">
          <GlobalSettingsMicroSection :title="t('settings.generalSection')">
            <SettingsSectionList
              class="gs-language [&_.settings-v2-field]:flex-row [&_.settings-v2-field]:items-center [&_.settings-v2-field]:justify-between [&_.settings-v2-field]:gap-3 [&_.settings-v2-field>:last-child]:w-40 [&_.settings-v2-field>:last-child]:flex-none [&_.ui-select-trigger]:h-8"
              :sections="languageSections"
              @update-field="handleUpdateField"
              @open-path="handleOpenPath"
            />
          </GlobalSettingsMicroSection>

          <GlobalSettingsMicroSection :title="t('settings.appBehavior')">
            <SettingsSectionList
              class="[&_.settings-v2-field:has(.ui-select-trigger)]:flex-row [&_.settings-v2-field:has(.ui-select-trigger)]:items-center [&_.settings-v2-field:has(.ui-select-trigger)]:justify-between [&_.settings-v2-field:has(.ui-select-trigger)]:gap-3 [&_.settings-v2-field:has(.ui-select-trigger)>:last-child]:w-40 [&_.settings-v2-field:has(.ui-select-trigger)>:last-child]:flex-none [&_.ui-select-trigger]:h-8"
              :sections="generalSections"
              @update-field="handleUpdateField"
              @open-path="handleOpenPath"
            />
          </GlobalSettingsMicroSection>

          <GlobalSettingsMicroSection :title="t('settings.privacy')">
            <SettingsSectionList
              :sections="telemetrySections"
              @update-field="handleUpdateField"
              @open-path="handleOpenPath"
            />
          </GlobalSettingsMicroSection>

          <GlobalSettingsMicroSection :title="t('settings.community')">
            <GitHubLinkCard
              :url="snapshot.githubUrl"
              :stars="snapshot.githubStars"
              :loading="snapshot.githubStarsLoading"
              @open="handleOpenExternal"
            />
          </GlobalSettingsMicroSection>
        </template>

        <template v-else-if="activeTab === 'updates'">
          <UpdatesSection
            :state="appUpdateState"
            :progress="appUpdateProgress"
            :is-downloading="snapshot.appUpdate.isDownloading"
            :checking="isChecking"
            :last-checked-at="snapshot.appUpdate.lastCheckedAt"
            :installed-version="snapshot.appUpdate.installedVersion"
            :system-managed="snapshot.appUpdate.capabilities.systemManaged"
            :preference-fields="desktopUpdatePreferenceFields"
            @update-now="handleUpdateNow"
            @check-for-update="handleCheckForUpdate"
            @update-field="handleUpdateField"
            @open-path="handleOpenPath"
          />
        </template>

        <template v-else-if="activeTab === 'storage'">
          <GlobalStorageSections :snapshot="storageSnapshot" />
          <RemoveAppDataSection v-if="showRemoveAppData" :platform="snapshot.appUpdate.platform" />
        </template>

        <template v-else-if="activeTab === 'advanced'">
          <GlobalSettingsMicroSection :title="snapshot.i18n.advanced">
            <SettingsSectionList
              :sections="advancedSections"
              @update-field="handleUpdateField"
              @open-path="handleOpenPath"
            />
          </GlobalSettingsMicroSection>

          <GlobalSettingsMicroSection :title="t('settings.cache')">
            <StorageDirRow
              v-if="cacheDirField"
              :label="cacheDirField.label || t('settings.cacheDir')"
              :path="fieldPath(cacheDirField)"
              @open="handleOpenCacheDir"
              @browse="handleBrowseCacheDir"
            />
          </GlobalSettingsMicroSection>
        </template>

        <template v-else-if="activeTab === 'logs'">
          <GlobalSettingsMicroSection :title="t('settings.diagnostics')">
            <Button
              type="button"
              variant="secondary"
              size="md"
              class="gs-logs-btn"
              @click="handleOpenLogsFolder"
            >
              <FileText :size="14" aria-hidden="true" />
              <span>{{ t('settings.openLogsFolder') }}</span>
            </Button>
          </GlobalSettingsMicroSection>
        </template>

        <template v-else-if="activeTab === 'development' && canOpenDraftApps">
          <DevelopmentSection />
        </template>
      </TabsContent>
    </Tabs>
  </div>
</template>
