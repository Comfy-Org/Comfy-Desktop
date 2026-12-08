<script setup lang="ts">
import { computed, ref, shallowRef, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import {
  CircleStop,
  Cloud,
  Download,
  Ellipsis,
  ExternalLink,
  Link,
  LoaderCircle,
  Play,
  Trash2
} from '@lucide/vue'
import StatusChip from '../components/ui/StatusChip.vue'
import BaseCopyButton from '../components/ui/BaseCopyButton.vue'
import { useManagedBuildsPage } from '../composables/useManagedBuildsPage'
import type { FilterKey } from '../composables/useInstallList'
import { DESTRUCTIVE_MENU_ITEM_CLASS } from '../lib/destructiveStyles'
import { isChangingStatus } from '../lib/cloudBuildStatus'
import { formatRelativeFromMs } from '../lib/datetime'
import { joinDistinctFacts } from '../lib/formatting'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import type { CloudBuildMenuAction } from '../views/chooser/ChooserCloudBuildTile.vue'
import type { Installation } from '../types/ipc'

interface MenuEntry {
  id: CloudBuildMenuAction
  label: string
  icon: Component
  disabled?: boolean
  separator?: boolean
  danger?: boolean
}

const { deploymentId } = defineProps<{ deploymentId: string }>()
const emit = defineEmits<{ back: []; install: [] }>()

const { t } = useI18n()
const store = useManagedBuildsStore()
const authStore = useAuthStore()
const dashboardScope = useDashboardScopeStore()

const managedBuilds = useManagedBuildsPage({
  searchQuery: ref(''),
  activeFilter: ref<FilterKey>('all'),
  scopedInstalls: ref<Installation[]>([]),
  scopedVisibleInstalls: ref<Installation[]>([]),
  selectedWorkspaceId: computed(() => dashboardScope.selectedWorkspaceId),
  selectedManagedWorkspaceId: computed(() =>
    authStore.sessionWorkspaceFor(dashboardScope.selectedWorkspaceId)
  ),
  requestInstall: () => emit('install'),
  keepsFresh: false
})

const deployment = computed(
  () => store.cloudBuilds.find((build) => build.deploymentId === deploymentId) ?? null
)

if (!authStore.buildsLoaded && !authStore.loadingBuilds) void authStore.fetchBuilds()

const BYTES_PER_GB = 1e9

function countLabel(key: 'models' | 'nodes', count: number | undefined): string {
  return count === undefined
    ? t('devPlatform.managedBuilds.contents.unknown')
    : t(`devPlatform.managedBuilds.contents.${key}`, { count }, count)
}

const contents = computed(() => {
  const buildId = deployment.value?.buildId
  const build = buildId ? authStore.builds.find((candidate) => candidate.id === buildId) : undefined
  if (!build) return ''
  return [
    countLabel('models', build.numModels),
    countLabel('nodes', build.numCustomNodes),
    typeof build.sizeBytes === 'number' && build.sizeBytes > 0
      ? t('devPlatform.managedBuilds.sizeGb', { size: (build.sizeBytes / BYTES_PER_GB).toFixed(1) })
      : t('devPlatform.managedBuilds.contents.unknown')
  ].join(' · ')
})

const listedWorkspace = computed(
  () =>
    store.loadedWorkspaceId !== null &&
    store.loadedWorkspaceId === authStore.status.workspaceId &&
    store.loadedWorkspaceId === authStore.sessionWorkspaceFor(dashboardScope.selectedWorkspaceId)
)
watch(
  () => listedWorkspace.value && !store.cloudBuildsLoading && deployment.value === null,
  (gone) => {
    if (gone) emit('back')
  },
  { immediate: true }
)
watch(
  () => dashboardScope.selectedWorkspaceId,
  () => emit('back')
)

const startsDeployments = computed(
  () => managedBuilds.gridContext.value?.startsDeployments ?? false
)
const installsHere = computed(() =>
  deployment.value
    ? (managedBuilds.gridContext.value?.installsHere(deployment.value.buildId) ?? false)
    : false
)

const title = computed(() => {
  const build = deployment.value
  if (!build) return ''
  return build.deploymentName?.trim() || build.name
})

const metaLine = computed(() => {
  const build = deployment.value
  if (!build) return ''
  return joinDistinctFacts([
    t('devPlatform.managedBuilds.comfyCloud'),
    build.version !== undefined ? t('devPlatform.build.version', { version: build.version }) : ''
  ])
})

const status = computed(() => {
  const build = deployment.value
  if (!build) return null
  const label = t(`devPlatform.managedBuilds.status.${build.status}`)
  if (build.status === 'running') return { tone: 'go', label } as const
  if (build.status === 'failed') return { tone: 'bad', label } as const
  if (isChangingStatus(build.status)) return { tone: 'quiet', label, spinning: true } as const
  return { tone: 'quiet', label } as const
})

const updated = computed(() => {
  const time = Date.parse(deployment.value?.updatedAt ?? '')
  return Number.isNaN(time) ? '' : formatRelativeFromMs(time, t)
})

const canOpen = computed(
  () => !!deployment.value && (startsDeployments.value || deployment.value.status === 'running')
)
const canStart = computed(() => deployment.value?.status === 'stopped' && startsDeployments.value)
const canStop = computed(
  () =>
    startsDeployments.value &&
    !!deployment.value &&
    deployment.value.status !== 'stopped' &&
    deployment.value.status !== 'stopping'
)

const menuItems = computed<MenuEntry[]>(() => [
  {
    id: 'install',
    label: t('devPlatform.managedBuilds.menu.installHere'),
    icon: Download,
    disabled: !installsHere.value
  },
  {
    id: 'manage',
    label: t('devPlatform.managedBuilds.menu.manageOnPlatform'),
    icon: ExternalLink
  },
  { id: 'copy-link', label: t('devPlatform.managedBuilds.menu.copyLink'), icon: Link },
  ...(startsDeployments.value
    ? [
        {
          id: 'delete' as const,
          label: t('devPlatform.managedBuilds.menu.delete'),
          icon: Trash2,
          danger: true,
          separator: true
        }
      ]
    : [])
])

const menuOpen = shallowRef(false)

const link = ref<string | null>(null)
watch(
  () => deployment.value?.deploymentId,
  async (id) => {
    link.value = null
    if (!id) return
    const next = await window.api.comfybuilder.cloudBuildLink(id).catch(() => null)
    if (deployment.value?.deploymentId === id) link.value = next
  },
  { immediate: true }
)

function open(): void {
  if (deployment.value) managedBuilds.handlers['open-cloud-build'](deployment.value)
}

function act(action: CloudBuildMenuAction): void {
  menuOpen.value = false
  if (deployment.value) managedBuilds.handlers['cloud-build-action'](deployment.value, action)
}
</script>

<template>
  <div
    v-if="deployment"
    class="cloud-deployment-details flex min-h-0 w-full flex-auto flex-col"
    data-testid="cloud-deployment-details"
  >
    <div class="mx-auto flex min-h-0 w-full max-w-300 flex-auto flex-col px-10">
      <header class="flex shrink-0 flex-wrap items-center gap-x-[18px] gap-y-3 pt-9 pb-6">
        <div class="min-w-0 flex-1 basis-60">
          <div class="flex min-w-0 items-center gap-2">
            <h1
              class="m-0 flex min-w-0 text-display font-semibold tracking-[-0.055em] text-foreground"
              data-testid="cloud-deployment-details-title"
            >
              <span class="truncate">{{ title }}</span>
            </h1>
            <StatusChip
              v-if="status"
              :tone="status.tone"
              data-testid="cloud-deployment-details-status"
            >
              <template v-if="'spinning' in status" #icon>
                <LoaderCircle
                  :size="11"
                  class="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              </template>
              {{ status.label }}
            </StatusChip>
          </div>
          <p
            class="m-0 mt-1.5 flex min-w-0 items-center gap-1.5 text-[13px]/5 text-muted-foreground"
            data-testid="cloud-deployment-details-meta"
          >
            <Cloud :size="14" class="shrink-0" aria-hidden="true" />
            <span class="truncate">{{ metaLine }}</span>
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Button
            v-if="canStart"
            variant="secondary"
            size="md"
            type="button"
            class="gap-1.5 px-3 text-[13px]/5"
            data-testid="cloud-deployment-details-start"
            @click="act('start')"
          >
            <Play :size="15" class="shrink-0 opacity-85" aria-hidden="true" />
            <span>{{ t('devPlatform.managedBuilds.menu.start') }}</span>
          </Button>
          <Button
            v-else-if="canStop"
            variant="secondary"
            size="md"
            type="button"
            class="gap-1.5 px-3 text-[13px]/5"
            data-testid="cloud-deployment-details-stop"
            @click="act('stop')"
          >
            <CircleStop :size="15" class="shrink-0 opacity-85" aria-hidden="true" />
            <span>{{ t('devPlatform.managedBuilds.menu.stop') }}</span>
          </Button>
          <Button
            variant="inverted"
            size="md"
            type="button"
            class="gap-1.5 px-3 text-[13px]/5"
            :disabled="!canOpen"
            data-testid="cloud-deployment-details-open"
            @click="open"
          >
            <ExternalLink :size="15" class="shrink-0 opacity-85" aria-hidden="true" />
            <span>{{ t('chooser.openInstall') }}</span>
          </Button>
          <Menu
            v-model:open="menuOpen"
            :modal="false"
            align="end"
            :side-offset="4"
            class="z-[10000] w-[232px]"
            data-testid="cloud-deployment-details-menu"
          >
            <template #trigger>
              <Button
                variant="secondary"
                size="icon"
                type="button"
                :aria-label="t('chooser.moreActions')"
                :title="t('chooser.moreActions')"
                data-testid="cloud-deployment-details-more"
              >
                <Ellipsis :size="16" aria-hidden="true" />
              </Button>
            </template>
            <template v-for="(item, index) in menuItems" :key="item.id">
              <MenuSeparator v-if="item.separator && index > 0" />
              <MenuItem
                :class="item.danger && DESTRUCTIVE_MENU_ITEM_CLASS"
                :disabled="item.disabled"
                :text-value="item.label"
                :data-testid="`cloud-deployment-details-menu-${item.id}`"
                @select="act(item.id)"
              >
                <component :is="item.icon" :size="15" class="shrink-0" aria-hidden="true" />
                {{ item.label }}
              </MenuItem>
            </template>
          </Menu>
        </div>
      </header>

      <div class="grid gap-2.5 sm:grid-cols-3" data-testid="cloud-deployment-details-overview">
        <section
          class="flex min-w-0 flex-col gap-1 overflow-hidden rounded-[14px] bg-card px-[18px] py-4"
          aria-labelledby="cloud-deployment-details-build"
        >
          <span id="cloud-deployment-details-build" class="text-[12px]/4 text-muted-foreground">{{
            t('cloudDeploymentDetails.build')
          }}</span>
          <span
            class="truncate text-[22px]/7 font-semibold tracking-[-0.01em] text-foreground"
            :title="deployment.name"
            data-testid="cloud-deployment-details-build-name"
            >{{ deployment.name }}</span
          >
          <span
            v-if="deployment.version !== undefined"
            class="text-[12px]/4 text-muted-foreground"
            >{{ t('devPlatform.build.version', { version: deployment.version }) }}</span
          >
          <span
            v-if="contents"
            class="truncate text-[12px]/4 text-muted-foreground"
            :title="contents"
            data-testid="cloud-deployment-details-contents"
            >{{ contents }}</span
          >
        </section>
        <section
          class="flex min-w-0 flex-col gap-1 overflow-hidden rounded-[14px] bg-card px-[18px] py-4"
          aria-labelledby="cloud-deployment-details-state"
        >
          <span id="cloud-deployment-details-state" class="text-[12px]/4 text-muted-foreground">{{
            t('cloudDeploymentDetails.status')
          }}</span>
          <span class="truncate text-[22px]/7 font-semibold tracking-[-0.01em] text-foreground">{{
            status?.label
          }}</span>
          <span v-if="updated" class="text-[12px]/4 text-muted-foreground">{{
            t('cloudDeploymentDetails.changed', { when: updated })
          }}</span>
        </section>
        <section
          class="flex min-w-0 flex-col gap-1 overflow-hidden rounded-[14px] bg-card px-[18px] py-4"
          aria-labelledby="cloud-deployment-details-link"
        >
          <span id="cloud-deployment-details-link" class="text-[12px]/4 text-muted-foreground">{{
            t('cloudDeploymentDetails.link')
          }}</span>
          <span class="flex min-w-0 items-center gap-1">
            <span
              class="min-w-0 truncate font-mono text-[12px]/7 text-foreground"
              :title="link ?? ''"
              data-testid="cloud-deployment-details-link-value"
              >{{ link ?? '—' }}</span
            >
            <BaseCopyButton v-if="link" :value="link" />
          </span>
        </section>
      </div>
    </div>
  </div>
</template>
