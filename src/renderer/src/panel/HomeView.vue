<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AppWindow, ChevronRight, Plus, Workflow } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import EmptyState from '../components/ui/EmptyState.vue'
import Tooltip from '../components/ui/Tooltip.vue'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import HomeBuildCard from './home/HomeBuildCard.vue'
import HomeNewBuildTile from './home/HomeNewBuildTile.vue'
import HomeRow from './home/HomeRow.vue'
import HomeRecentWorkflows from './home/HomeRecentWorkflows.vue'
import { isCloudBuild } from './home/homeBuild'
import { catalogWorkflowsEnabled } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflows'
import { useHomeApps } from './home/useHomeApps'
import { useOpenComfyUI } from './home/useOpenComfyUI'
import { useAutoStartBuild } from '../composables/useAutoStartBuild'
import {
  launchFailed,
  useInstallingBuilds,
  useViewBuildLogs
} from '../composables/useBuildProgress'
import { useProgressStore } from '../stores/progressStore'
import { PAGE_SPOTLIGHT_CLASS } from '../lib/pageSpotlight'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useInstallationStore } from '../stores/installationStore'
import { useSessionStore } from '../stores/sessionStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import { managedBuildIdOf, useManagedBuildsPage } from '../composables/useManagedBuildsPage'
import type { FilterKey } from '../composables/useInstallList'
import ChooserCloudBuildTile from '../views/chooser/ChooserCloudBuildTile.vue'
import { useWorkspaceBadge, type WorkspaceBadge } from '../composables/useWorkspaceBadge'
import type { AppCard, AppCover, CatalogWorkflow, Installation } from '../types/ipc'
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import { workflowBadges } from './workflowBadges'
import { formatBytes } from './useWorkflowLabels'

type WorkflowState = 'idle' | 'loading' | 'ready' | 'empty' | 'unavailable'

const HOME_BUILD_LIMIT = 3
const BRIGHTEN_ON_HOVER_CLASS =
  'text-subtle-foreground hover:bg-transparent hover:text-foreground focus-visible:text-foreground'
const BUILDS_TITLE_LINK_CLASS = '-my-1 h-8 gap-1'
const ROW_HEADER_CLASS = 'mb-2.5 flex h-6 items-center justify-between gap-3'
const SEE_ALL_CLASS =
  '-my-1 -mr-1.5 h-8 shrink-0 gap-1 rounded-lg pr-1.5 pl-2.5 text-xs font-normal text-subtle-foreground hover:bg-transparent hover:text-muted-foreground focus-visible:text-muted-foreground'
const ROW_HEIGHT_CLASS = 'h-[clamp(220px,28vh,260px)]'
const ROW_SKELETON_CLASS = `flex gap-2.5 overflow-hidden ${ROW_HEIGHT_CLASS}`
const SKELETON_CARD_CLASS = 'aspect-[4/5] h-full shrink-0 rounded-card'
const ROW_MESSAGE_CLASS = `flex flex-col items-center justify-center gap-3 ${ROW_HEIGHT_CLASS}`
const SKELETON_CARDS = 6

const emit = defineEmits<{
  'open-app': [app: AppCard]
  'open-workflow': [workflow: CatalogWorkflow, position: number]
  pick: [installation: Installation]
  'open-build': [installation: Installation]
  'show-builds': []
  'show-apps': []
  'show-workflows': []
  'new-build': []
}>()

const { t } = useI18n()
const installationStore = useInstallationStore()
const sessionStore = useSessionStore()

const dashboardScope = useDashboardScopeStore()
const authStore = useAuthStore()
void dashboardScope.initialize()
const managedBuildsStore = useManagedBuildsStore()
void managedBuildsStore.resolveEnabled()
const workspaceBadge = useWorkspaceBadge(computed(() => dashboardScope.selectedWorkspaceId))
function workspaceBadgeFor(build: Installation): WorkspaceBadge | undefined {
  return managedBuilds.active.value && managedBuildIdOf(build) ? workspaceBadge.value : undefined
}
const {
  workspaceBuilds,
  statusOf: buildStatus,
  opensWhenReady
} = useOpenComfyUI((build) => emit('pick', build))
const workspaceBuildIds = computed(() => new Set(workspaceBuilds.value.map((build) => build.id)))
const isInstalling = useInstallingBuilds()
const progressStore = useProgressStore()
const viewBuildLogs = useViewBuildLogs()
const autoStart = useAutoStartBuild()
function isInUse(build: Installation): boolean {
  return (
    sessionStore.isRunning(build.id) ||
    sessionStore.isLaunching(build.id) ||
    sessionStore.isStopping(build.id)
  )
}
const builds = computed(() => {
  const installing = workspaceBuilds.value.filter((build) => isInstalling(build.id))
  const settled = workspaceBuilds.value.filter((build) => !isInstalling(build.id))
  const shown = new Set(
    [
      ...installing,
      ...settled.filter((build) => isInUse(build)),
      ...settled.filter((build) => !isInUse(build))
    ]
      .slice(0, HOME_BUILD_LIMIT)
      .map((build) => build.id)
  )
  return [...installing, ...settled].filter((build) => shown.has(build.id))
})
const managedBuilds = useManagedBuildsPage({
  searchQuery: ref(''),
  activeFilter: ref<FilterKey>('all'),
  scopedInstalls: workspaceBuilds,
  scopedVisibleInstalls: workspaceBuilds,
  selectedWorkspaceId: computed(() => dashboardScope.selectedWorkspaceId),
  selectedManagedWorkspaceId: computed(() =>
    authStore.sessionWorkspaceFor(dashboardScope.selectedWorkspaceId)
  ),
  requestInstall: () => emit('new-build'),
  keepsFresh: false
})
const newBuildTileReserved = computed(() => builds.value.every((build) => isCloudBuild(build)))
const deployments = computed(() => {
  if (installationStore.loading) return []
  const free = HOME_BUILD_LIMIT - builds.value.length - (newBuildTileReserved.value ? 1 : 0)
  return free > 0 ? managedBuilds.shownCloudBuilds.value.slice(0, free) : []
})
const showNewBuildSlot = computed(
  () =>
    !installationStore.loading &&
    (builds.value.length + deployments.value.length < HOME_BUILD_LIMIT ||
      newBuildTileReserved.value)
)
const NARROW_BUILD_LIMIT = 2
const newBuildTileFitsNarrow = computed(() => builds.value.length < NARROW_BUILD_LIMIT)
const buildRowSize = computed(
  () => builds.value.length + deployments.value.length + (showNewBuildSlot.value ? 1 : 0)
)
const narrowDeploymentCount = computed(() => {
  const narrowBuilds = Math.min(builds.value.length, NARROW_BUILD_LIMIT)
  const narrowTile = showNewBuildSlot.value && newBuildTileFitsNarrow.value ? 1 : 0
  return Math.max(0, NARROW_BUILD_LIMIT - narrowBuilds - narrowTile)
})
const narrowBuildIds = computed(() => {
  const [latest, ...rest] = builds.value
  if (!latest) return new Set<string>()
  const second =
    rest.find((build) => isInUse(build)) ?? rest.find((build) => isCloudBuild(build)) ?? rest[0]
  return new Set([latest.id, ...(second ? [second.id] : [])])
})
function openBuild(build: Installation): void {
  if (build.statusTag?.style !== 'danger' && opensWhenReady.openWhenReady(build)) return
  opensWhenReady.forget()
  if (build.status === 'failed' && build.installFailureSaved) viewBuildLogs(build.id)
  else if (build.statusTag?.style === 'danger') emit('open-build', build)
  else if (launchFailed(progressStore, build.id)) viewBuildLogs(build.id)
  else emit('pick', build)
}

const { state: appsState, apps, loadApps } = useHomeApps()
const workflowState = ref<WorkflowState>('idle')
const workflows = ref<CatalogWorkflow[]>([])
const workflowCards = computed(() => {
  const now = Date.now()
  return workflows.value.map((workflow) => ({
    ...workflow,
    badges: workflowBadges(workflow, t, now)
  }))
})

function openWorkflow(card: CatalogWorkflow): void {
  const position = workflows.value.findIndex(({ id }) => id === card.id)
  emit('open-workflow', workflows.value[position] ?? card, Math.max(position, 0))
}
const workflowsLoading = computed(
  () => workflowState.value === 'idle' || workflowState.value === 'loading'
)

function coversOf(app: AppCard): readonly AppCover[] {
  return app.covers
}

function downloadSizeOf(workflow: CatalogWorkflow): string | null {
  return workflow.downloadBytes ? formatBytes(workflow.downloadBytes) : null
}

function thumbnailOf(workflow: CatalogWorkflow): readonly AppCover[] {
  return workflow.thumbnailUrl
    ? [{ url: workflow.thumbnailUrl, stillUrl: workflow.thumbnailUrl }]
    : []
}

async function loadWorkflows(): Promise<void> {
  workflowState.value = 'loading'
  try {
    workflows.value = await window.api.listHomeWorkflows()
    workflowState.value = workflows.value.length > 0 ? 'ready' : 'empty'
  } catch {
    workflows.value = []
    workflowState.value = 'unavailable'
  }
}

onMounted(() => {
  if (catalogWorkflowsEnabled()) void loadWorkflows()
  if (installationStore.installations.length === 0) void installationStore.fetchInstallations()
})
</script>

<template>
  <div
    class="home-view relative flex min-h-0 w-full flex-auto flex-col overflow-x-hidden overflow-y-auto"
    :class="PAGE_SPOTLIGHT_CLASS"
    data-testid="home-view"
  >
    <div class="mx-auto w-full max-w-300 px-10 pb-16">
      <h1
        class="m-0 pt-[152px] text-center text-display font-semibold tracking-[-0.055em] text-foreground"
      >
        {{ t('home.title') }}
      </h1>

      <div class="mt-[74px] flex flex-col gap-10">
        <HomeRecentWorkflows
          :build-ids="workspaceBuildIds"
          :workspace-id="dashboardScope.selectedWorkspaceId"
        />

        <section
          v-if="catalogWorkflowsEnabled()"
          aria-labelledby="home-workflows-title"
          data-testid="home-workflows"
        >
          <div :class="ROW_HEADER_CLASS">
            <h2 id="home-workflows-title" :class="['m-0', SECTION_TITLE_CLASS]">
              {{ t('sidebar.workflows') }}
            </h2>
            <Button
              type="button"
              variant="muted-textonly"
              size="unset"
              :class="SEE_ALL_CLASS"
              :aria-label="t('home.seeAllWorkflows')"
              data-testid="home-see-all-workflows"
              @click="emit('show-workflows')"
            >
              {{ t('home.seeAll') }}
              <ChevronRight :size="13" aria-hidden="true" />
            </Button>
          </div>
          <div
            v-if="workflowsLoading"
            :class="ROW_SKELETON_CLASS"
            aria-busy="true"
            data-testid="home-workflows-loading"
          >
            <Skeleton v-for="slot in SKELETON_CARDS" :key="slot" :class="SKELETON_CARD_CLASS" />
          </div>
          <HomeRow
            v-else-if="workflowState === 'ready'"
            kind="workflows"
            :label="t('home.exampleWorkflows')"
            :cards="workflowCards"
            :pictures-of="thumbnailOf"
            :size-of="downloadSizeOf"
            @open="openWorkflow"
          />
          <EmptyState
            v-else-if="workflowState === 'empty'"
            :class="['justify-center', ROW_HEIGHT_CLASS]"
            data-testid="home-workflows-empty"
            :icon="Workflow"
            :title="t('workflows.emptyTitle')"
            :text="t('workflows.emptyBody')"
          />
          <div v-else :class="ROW_MESSAGE_CLASS" data-testid="home-workflows-unavailable">
            <p class="m-0 text-[13px]/5 text-muted-foreground">
              {{ t('home.workflowsUnavailable') }}
            </p>
            <Button type="button" variant="secondary" size="md" @click="loadWorkflows">
              {{ t('home.retry') }}
            </Button>
          </div>
        </section>

        <section aria-labelledby="home-apps-title" data-testid="home-apps">
          <div :class="ROW_HEADER_CLASS">
            <h2 id="home-apps-title" :class="['m-0', SECTION_TITLE_CLASS]">
              {{ t('sidebar.apps') }}
            </h2>
            <Button
              type="button"
              variant="muted-textonly"
              size="unset"
              :class="SEE_ALL_CLASS"
              :aria-label="t('home.seeAllApps')"
              data-testid="home-see-all-apps"
              @click="emit('show-apps')"
            >
              {{ t('home.seeAll') }}
              <ChevronRight :size="13" aria-hidden="true" />
            </Button>
          </div>
          <div
            v-if="appsState === 'loading'"
            :class="ROW_SKELETON_CLASS"
            aria-busy="true"
            data-testid="home-apps-loading"
          >
            <Skeleton v-for="slot in SKELETON_CARDS" :key="slot" :class="SKELETON_CARD_CLASS" />
          </div>
          <HomeRow
            v-else-if="appsState === 'ready'"
            kind="apps"
            :label="t('sidebar.apps')"
            :cards="apps"
            :pictures-of="coversOf"
            data-home-tour="apps-row"
            @open="emit('open-app', $event)"
          />
          <div
            v-else-if="appsState === 'failed'"
            :class="ROW_MESSAGE_CLASS"
            data-testid="home-apps-failed"
          >
            <p class="m-0 text-[13px]/5 text-muted-foreground">
              {{ t('home.appsUnavailable') }}
            </p>
            <Button type="button" variant="secondary" size="md" @click="loadApps">
              {{ t('home.retry') }}
            </Button>
          </div>
          <EmptyState
            v-else
            :class="['justify-center', ROW_HEIGHT_CLASS]"
            data-testid="home-apps-empty"
            :icon="AppWindow"
            :title="t('apps.emptyTitle')"
            :text="t('apps.emptyBody')"
          />
        </section>
      </div>

      <section
        v-if="builds.length > 0 || showNewBuildSlot"
        class="@container/home-builds mt-[50px]"
        aria-labelledby="home-builds"
        data-testid="home-builds"
        data-home-tour="home-builds"
      >
        <div class="mb-2.5 flex h-6 items-center justify-between">
          <h2 id="home-builds" class="m-0">
            <Button
              type="button"
              variant="muted-textonly"
              size="unset"
              :class="[SECTION_TITLE_CLASS, BUILDS_TITLE_LINK_CLASS, BRIGHTEN_ON_HOVER_CLASS]"
              data-testid="home-all-builds"
              @click="emit('show-builds')"
            >
              {{ t('sidebar.builds') }}
              <ChevronRight :size="13" aria-hidden="true" />
            </Button>
          </h2>
          <div
            v-if="!installationStore.loading && (!showNewBuildSlot || !newBuildTileFitsNarrow)"
            class="shrink-0"
            :class="showNewBuildSlot && 'hidden @max-[56rem]/home-builds:block'"
          >
            <Tooltip :text="t('sidebar.newBuild')">
              <Button
                type="button"
                variant="muted-textonly"
                size="icon"
                :class="['size-8 rounded-lg', BRIGHTEN_ON_HOVER_CLASS]"
                :aria-label="t('sidebar.newBuild')"
                data-testid="home-new-build-button"
                @click="emit('new-build')"
              >
                <Plus :size="16" aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
        </div>
        <ul
          class="m-0 grid list-none gap-[15px] p-0"
          :class="[
            buildRowSize > 2 ? 'grid-cols-3 @max-[56rem]/home-builds:grid-cols-2' : 'grid-cols-2',
            '@max-[40rem]/home-builds:grid-cols-1'
          ]"
        >
          <li
            v-for="build in builds"
            :key="build.id"
            class="min-w-0"
            :class="!narrowBuildIds.has(build.id) && '@max-[56rem]/home-builds:hidden'"
            :data-narrow-hidden="narrowBuildIds.has(build.id) ? undefined : 'true'"
          >
            <HomeBuildCard
              :build="build"
              :status="buildStatus(build)"
              :auto-start="autoStart.startsOnOpen(build.id)"
              :logged-out="authStore.isSignedOut"
              :workspace-badge="workspaceBadgeFor(build)"
              @open="openBuild(build)"
              @open-update="emit('open-build', build)"
            />
          </li>
          <li
            v-if="showNewBuildSlot"
            class="min-w-0"
            :class="!newBuildTileFitsNarrow && '@max-[56rem]/home-builds:hidden'"
          >
            <HomeNewBuildTile @open="emit('new-build')" />
          </li>
          <li
            v-for="(deployment, index) in deployments"
            :key="`deployment:${deployment.deploymentId}`"
            class="min-w-0"
            :class="index >= narrowDeploymentCount && '@max-[56rem]/home-builds:hidden'"
            data-testid="home-cloud-deployment"
          >
            <ChooserCloudBuildTile
              :cloud-build="deployment"
              :installs-here="
                managedBuilds.gridContext.value?.installsHere(deployment.buildId) ?? false
              "
              :starts-deployments="managedBuilds.gridContext.value?.startsDeployments ?? false"
              @open="managedBuilds.handlers['open-cloud-build']"
              @action="managedBuilds.handlers['cloud-build-action']"
            />
          </li>
        </ul>
        <div class="mt-4 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="md"
            class="px-3 text-[13px]/5"
            data-testid="home-see-all-builds"
            @click="emit('show-builds')"
          >
            {{ t('home.seeAllBuilds') }}
          </Button>
        </div>
      </section>
    </div>
  </div>
</template>
