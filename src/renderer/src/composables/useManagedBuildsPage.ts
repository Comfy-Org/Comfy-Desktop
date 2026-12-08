import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore } from '../stores/authStore'
import {
  type DeletionOutcome,
  TRANSITION_HOLD_MS,
  useManagedBuildsStore
} from '../stores/managedBuildsStore'
import { useModal } from './useModal'
import { useWorkspaceBadge } from './useWorkspaceBadge'
import { emitTelemetryAction } from '../lib/telemetry'
import { isCloudOnlyBuild } from '../lib/cloudOnlyBuild'
import { isChangingStatus } from '../lib/cloudBuildStatus'
import { canStartDeployments } from '@comfyorg/desktop-host-contract/src/shared/workspaceRoles'
import type { FilterKey } from './useInstallList'
import type { ManagedBuildsGridContext } from '../views/chooser/ChooserFamilyGrid.vue'
import type { CloudBuildMenuAction } from '../views/chooser/ChooserCloudBuildTile.vue'
import type {
  CloudBuildAction,
  DevPlatformBuild,
  DevPlatformCloudBuild,
  DevPlatformCloudBuildStatus,
  Installation
} from '../types/ipc'

const MANAGED_SOURCE_ID = 'comfybuilder'
const MERGED_GRID_LIMIT = 2
const SECTION_PREVIEW_LIMIT = 4
const MEMBER_USABLE_STATUSES: ReadonlySet<DevPlatformCloudBuildStatus> = new Set([
  'running',
  'starting',
  'deploying'
])
const GRID_COLUMNS = 2

const DEPLOYMENT_PREFERENCE: readonly DevPlatformCloudBuildStatus[] = [
  'running',
  'starting',
  'deploying',
  'stopped'
]

export function pickDeployment(
  deployments: readonly DevPlatformCloudBuild[]
): DevPlatformCloudBuild | undefined {
  for (const status of DEPLOYMENT_PREFERENCE) {
    const match = deployments.find((build) => build.status === status)
    if (match) return match
  }
  return undefined
}

function tilesToFillRow(shownTiles: number): number {
  return GRID_COLUMNS - (shownTiles % GRID_COLUMNS)
}

export interface ManagedBuildsSection {
  key: 'builds' | 'local' | 'cloud'
  installations: Installation[]
  cloudBuilds: DevPlatformCloudBuild[]
  availableBuilds: DevPlatformBuild[]
  hiddenCount: number
  collapsible: boolean
  loadingTiles: number
}

type SectionContent = Omit<ManagedBuildsSection, 'hiddenCount' | 'collapsible' | 'loadingTiles'>

function sectionSize(section: SectionContent): number {
  return section.installations.length + section.cloudBuilds.length + section.availableBuilds.length
}

function previewOf(section: SectionContent): ManagedBuildsSection {
  let room = SECTION_PREVIEW_LIMIT
  const take = <T>(items: T[]): T[] => {
    const shown = items.slice(0, Math.max(room, 0))
    room -= shown.length
    return shown
  }
  const preview = {
    key: section.key,
    installations: take(section.installations),
    cloudBuilds: take(section.cloudBuilds),
    availableBuilds: take(section.availableBuilds)
  }
  return {
    ...preview,
    hiddenCount: sectionSize(section) - sectionSize(preview),
    collapsible: false,
    loadingTiles: 0
  }
}

function updatedTime(build: DevPlatformBuild): number {
  const time = build.updatedAt ? Date.parse(build.updatedAt) : NaN
  return Number.isNaN(time) ? 0 : time
}

function isParked(build: DevPlatformCloudBuild): boolean {
  return build.status === 'stopped' || build.status === 'stopping'
}

function deploymentTime(build: DevPlatformCloudBuild): number {
  const time = Date.parse(build.updatedAt)
  return Number.isNaN(time) ? 0 : time
}

function byRunningThenNewestStop(a: DevPlatformCloudBuild, b: DevPlatformCloudBuild): number {
  const parked = Number(isParked(a)) - Number(isParked(b))
  return parked || deploymentTime(b) - deploymentTime(a)
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name)
}

export const CHANGING_DEPLOYMENT_POLL_MS = 5000
export const START_CHECK_MS = 3000
export const START_WAIT_LIMIT_MS = 5 * 60 * 1000
export const RETURN_REFRESH_GAP_MS = 5000
export const DEPLOYMENT_WATCH_MS = 10_000
export const DEPLOYMENT_WATCH_LIMIT_MS = 10 * 60 * 1000
export const CHANGING_DEPLOYMENT_POLL_LIMIT = 60
export const SLOW_CHANGING_DEPLOYMENT_POLL_MS = 30_000

interface ManagedBuildsPageOptions {
  searchQuery: Ref<string>
  activeFilter: Ref<FilterKey>
  scopedInstalls: Ref<Installation[]>
  scopedVisibleInstalls: Ref<Installation[]>
  selectedWorkspaceId: Ref<string>
  selectedManagedWorkspaceId: Ref<string | null>
  requestInstall: () => void
  keepsFresh?: boolean
  sortOrder?: Ref<'used' | 'name'>
}

export function managedBuildIdOf(inst: Installation): string | null {
  if (inst.sourceId !== MANAGED_SOURCE_ID) return null
  return typeof inst.distributionId === 'string' && inst.distributionId ? inst.distributionId : null
}

function hasBuiltArtifact(build: DevPlatformBuild): boolean {
  return (
    build.state === 'installable' || build.runsOnCloud === true || (build.targetOs ?? []).length > 0
  )
}

function isAvailableBuild(build: DevPlatformBuild): boolean {
  return (
    (build.state === 'installable' || build.state === 'platform-mismatch') &&
    build.installedVersion === undefined &&
    hasBuiltArtifact(build)
  )
}

export function useManagedBuildsPage(opts: ManagedBuildsPageOptions) {
  const { t } = useI18n()
  const modal = useModal()
  const authStore = useAuthStore()
  const store = useManagedBuildsStore()

  const active = computed(
    () =>
      store.enabled &&
      authStore.isSignedIn &&
      opts.selectedManagedWorkspaceId.value !== null &&
      authStore.status.workspaceId === opts.selectedManagedWorkspaceId.value
  )

  const installedBuildIds = computed(
    () =>
      new Set(
        opts.scopedInstalls.value.map(managedBuildIdOf).filter((id): id is string => id !== null)
      )
  )

  const startsDeployments = computed(() => canStartDeployments(authStore.status.role))

  const usableCloudBuilds = computed(() =>
    startsDeployments.value
      ? store.cloudBuilds
      : store.cloudBuilds.filter((build) => MEMBER_USABLE_STATUSES.has(build.status))
  )

  const cloudBuilds = computed(() => (active.value ? usableCloudBuilds.value : []))

  const deployedBuildIds = computed(
    () => new Set(usableCloudBuilds.value.map((build) => build.buildId))
  )

  const availableBuilds = computed(() =>
    active.value
      ? authStore.builds.filter(
          (build) =>
            isAvailableBuild(build) &&
            (startsDeployments.value || !isCloudOnlyBuild(build)) &&
            !installedBuildIds.value.has(build.id) &&
            !deployedBuildIds.value.has(build.id)
        )
      : []
  )

  function sortsByName(): boolean {
    return opts.sortOrder?.value === 'name'
  }

  function matchesSearch(name: string): boolean {
    const query = opts.searchQuery.value.trim().toLocaleLowerCase()
    return !query || name.toLocaleLowerCase().includes(query)
  }

  const shownCloudBuilds = computed(() =>
    opts.activeFilter.value === 'all' || opts.activeFilter.value === 'cloud'
      ? cloudBuilds.value
          .filter((build) => matchesSearch(build.name))
          .sort(sortsByName() ? byName : byRunningThenNewestStop)
      : []
  )

  const shownAvailableBuilds = computed(() =>
    availableBuilds.value
      .filter((build) => matchesSearch(build.name))
      .filter((build) => {
        if (opts.activeFilter.value === 'all') return true
        if (opts.activeFilter.value === 'remote') return false
        return (opts.activeFilter.value === 'cloud') === isCloudOnlyBuild(build)
      })
      .sort(
        sortsByName()
          ? byName
          : (a, b) =>
              Number(a.state !== 'installable') - Number(b.state !== 'installable') ||
              updatedTime(b) - updatedTime(a)
      )
  )

  const hasChangingDeployment = computed(() =>
    cloudBuilds.value.some((build) => isChangingStatus(build.status))
  )

  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  let changingPoll: ReturnType<typeof setTimeout> | undefined
  let changingPolls = 0

  function stopChangingPoll(): void {
    clearTimeout(changingPoll)
    changingPoll = undefined
  }

  function scheduleChangingPoll(): void {
    stopChangingPoll()
    if (disposed || !active.value || !hasChangingDeployment.value) return
    const delay =
      changingPolls >= CHANGING_DEPLOYMENT_POLL_LIMIT
        ? SLOW_CHANGING_DEPLOYMENT_POLL_MS
        : CHANGING_DEPLOYMENT_POLL_MS
    changingPoll = setTimeout(() => {
      changingPolls += 1
      void store.fetchCloudBuilds().finally(scheduleChangingPoll)
    }, delay)
  }

  const keepsFresh = opts.keepsFresh !== false

  watch(
    [active, hasChangingDeployment, opts.selectedWorkspaceId],
    ([isActive, changing]) => {
      if (!keepsFresh || !isActive || !changing) {
        stopChangingPoll()
        changingPolls = 0
        return
      }
      if (changingPoll === undefined) scheduleChangingPoll()
    },
    { immediate: true }
  )
  onScopeDispose(stopChangingPoll)

  let deploymentWatch: ReturnType<typeof setTimeout> | undefined
  let deploymentWatchGeneration = 0
  function stopDeploymentWatch(): void {
    deploymentWatchGeneration += 1
    clearTimeout(deploymentWatch)
    deploymentWatch = undefined
  }
  function watchForDeployment(buildId: string): void {
    stopDeploymentWatch()
    const generation = deploymentWatchGeneration
    const giveUpAt = Date.now() + DEPLOYMENT_WATCH_LIMIT_MS
    const check = (): void => {
      deploymentWatch = setTimeout(() => {
        void store.fetchCloudBuilds().finally(() => {
          if (disposed || generation !== deploymentWatchGeneration) return
          const appeared = store.cloudBuilds.some((build) => build.buildId === buildId)
          if (appeared || !active.value || Date.now() >= giveUpAt) stopDeploymentWatch()
          else check()
        })
      }, DEPLOYMENT_WATCH_MS)
    }
    check()
  }
  onScopeDispose(stopDeploymentWatch)

  let lastReturnFetch = 0
  function refreshOnReturn(): void {
    if (!active.value || document.visibilityState === 'hidden') return
    const now = Date.now()
    if (now - lastReturnFetch < RETURN_REFRESH_GAP_MS) return
    lastReturnFetch = now
    void store.fetchCloudBuilds()
  }
  if (keepsFresh) {
    window.addEventListener('focus', refreshOnReturn)
    document.addEventListener('visibilitychange', refreshOnReturn)
    onScopeDispose(() => {
      window.removeEventListener('focus', refreshOnReturn)
      document.removeEventListener('visibilitychange', refreshOnReturn)
    })
  }

  const expandedSections = ref(new Set<ManagedBuildsSection['key']>())

  watch(opts.selectedWorkspaceId, () => {
    expandedSections.value = new Set()
  })

  function showAll(key: ManagedBuildsSection['key']): void {
    expandedSections.value = new Set([...expandedSections.value, key])
  }

  function showLess(key: ManagedBuildsSection['key']): void {
    const next = new Set(expandedSections.value)
    next.delete(key)
    expandedSections.value = next
  }

  const showsLoadingTile = computed(
    () =>
      active.value &&
      store.workspaceHasBuilds &&
      opts.activeFilter.value !== 'local' &&
      ((store.cloudBuildsLoading && !store.cloudBuildsLoaded) ||
        (authStore.loadingBuilds && !authStore.buildsLoaded))
  )

  const awaitsWorkspaceBuilds = computed(() => authStore.loadingBuilds && !authStore.buildsLoaded)

  const hasManagedBuilds = computed(
    () => cloudBuilds.value.length > 0 || availableBuilds.value.length > 0 || showsLoadingTile.value
  )

  const showsNothing = computed(
    () =>
      !showsLoadingTile.value &&
      opts.scopedVisibleInstalls.value.length === 0 &&
      shownCloudBuilds.value.length === 0 &&
      shownAvailableBuilds.value.length === 0
  )

  watch(
    () =>
      [
        store.cloudBuildsLoaded,
        cloudBuilds.value.length,
        active.value,
        opts.selectedManagedWorkspaceId.value
      ] as const,
    ([loaded, count, isActive, workspaceId]) => {
      if (loaded && isActive && workspaceId) store.knownCloudBuildCounts[workspaceId] = count
    },
    { immediate: true }
  )

  const cloudCountForLayout = computed(() => {
    if (store.cloudBuildsLoaded || opts.activeFilter.value === 'local') {
      return shownCloudBuilds.value.length
    }
    const workspaceId = opts.selectedManagedWorkspaceId.value
    return (workspaceId && store.knownCloudBuildCounts[workspaceId]) || 0
  })

  function awaitsCloudBuilds(section: SectionContent): boolean {
    return section.key === 'cloud' && section.cloudBuilds.length === 0 && showsLoadingTile.value
  }

  const sections = computed<ManagedBuildsSection[]>(() => {
    const installs = opts.scopedVisibleInstalls.value
    const cloud = shownCloudBuilds.value
    const cloudOnly = shownAvailableBuilds.value.filter(isCloudOnlyBuild)
    const localAvailable = shownAvailableBuilds.value.filter((build) => !isCloudOnlyBuild(build))
    const localInstalls = installs.filter((inst) => inst.sourceCategory !== 'cloud')
    const cloudInstalls = installs.filter((inst) => inst.sourceCategory === 'cloud')
    const localCount = localInstalls.length + localAvailable.length
    const cloudCount = cloudInstalls.length + cloudCountForLayout.value + cloudOnly.length
    const sections: SectionContent[] =
      localCount === 0 || cloudCount === 0 || localCount + cloudCount <= MERGED_GRID_LIMIT
        ? [
            {
              key: 'builds',
              installations: [...localInstalls, ...cloudInstalls],
              cloudBuilds: cloud,
              availableBuilds: [...localAvailable, ...cloudOnly]
            }
          ]
        : [
            {
              key: 'local',
              installations: localInstalls,
              cloudBuilds: [],
              availableBuilds: localAvailable
            },
            {
              key: 'cloud',
              installations: cloudInstalls,
              cloudBuilds: cloud,
              availableBuilds: cloudOnly
            }
          ]
    const listsEverything =
      opts.activeFilter.value !== 'all' || opts.searchQuery.value.trim() !== ''
    const shown: ManagedBuildsSection[] = sections
      .filter((section) => sectionSize(section) > 0 || awaitsCloudBuilds(section))
      .map((section) =>
        listsEverything
          ? { ...section, hiddenCount: 0, collapsible: false, loadingTiles: 0 }
          : expandedSections.value.has(section.key)
            ? {
                ...section,
                hiddenCount: 0,
                collapsible: sectionSize(section) > SECTION_PREVIEW_LIMIT,
                loadingTiles: 0
              }
            : previewOf(section)
      )
    if (!showsLoadingTile.value) return shown
    const target = shown.find(awaitsCloudBuilds) ?? shown.at(-1)
    if (!target) {
      return [
        {
          key: 'builds',
          installations: [],
          cloudBuilds: [],
          availableBuilds: [],
          hiddenCount: 0,
          collapsible: false,
          loadingTiles: GRID_COLUMNS
        }
      ]
    }
    if (target.hiddenCount === 0) target.loadingTiles = tilesToFillRow(sectionSize(target))
    const local = shown.find((section) => section.key === 'local')
    const localSize = local ? sectionSize(local) : 0
    if (
      local &&
      local !== target &&
      local.hiddenCount === 0 &&
      awaitsWorkspaceBuilds.value &&
      localSize % GRID_COLUMNS !== 0
    ) {
      local.loadingTiles = tilesToFillRow(localSize)
    }
    return shown
  })

  const workspaceBadge = useWorkspaceBadge(opts.selectedWorkspaceId)

  const gridContext = computed<ManagedBuildsGridContext | undefined>(() =>
    active.value
      ? {
          badgeFor: (inst) => (managedBuildIdOf(inst) ? workspaceBadge.value : undefined),
          runsOnCloud: (inst) =>
            startsDeployments.value &&
            managedBuildIdOf(inst) !== null &&
            inst.status === 'installed',
          installsHere: (buildId) =>
            authStore.builds.some((build) => build.id === buildId && build.state === 'installable'),
          startsDeployments: startsDeployments.value
        }
      : undefined
  )

  async function refresh(): Promise<void> {
    if (!(await store.resolveEnabled())) return
    if (!active.value) {
      store.clearCloudBuilds()
      return
    }
    await store.fetchCloudBuilds()
  }

  async function alertFailure(name: string, message: string): Promise<void> {
    await modal.alert({
      title: t('devPlatform.managedBuilds.actionFailedTitle', { name }),
      message
    })
  }

  async function runCloudAction(
    cloudBuild: DevPlatformCloudBuild,
    action: CloudBuildAction
  ): Promise<boolean> {
    try {
      const result = await window.api.comfybuilder.runCloudBuildAction(
        cloudBuild.deploymentId,
        action
      )
      if (result.ok) return true
      await alertFailure(cloudBuild.name, result.message)
    } catch (err) {
      await alertFailure(cloudBuild.name, (err as Error)?.message || String(err))
    }
    return false
  }

  async function changeCloudBuild(
    cloudBuild: DevPlatformCloudBuild,
    action: 'start' | 'stop'
  ): Promise<boolean> {
    store.markCloudBuildStatus(
      cloudBuild.deploymentId,
      action === 'start' ? 'starting' : 'stopping'
    )
    if (await runCloudAction(cloudBuild, action)) return true
    void store.fetchCloudBuilds({ releaseHold: cloudBuild.deploymentId })
    return false
  }

  function statusOf(deploymentId: string): DevPlatformCloudBuild['status'] | undefined {
    return store.cloudBuilds.find((build) => build.deploymentId === deploymentId)?.status
  }

  type StartWait = 'running' | 'failed' | 'abandoned'

  async function waitUntilRunning(deploymentId: string): Promise<StartWait> {
    const workspaceId = opts.selectedWorkspaceId.value
    const abandoned = () =>
      disposed || !active.value || opts.selectedWorkspaceId.value !== workspaceId
    const giveUpAt = Date.now() + START_WAIT_LIMIT_MS
    while (Date.now() < giveUpAt) {
      await new Promise((resolve) => setTimeout(resolve, START_CHECK_MS))
      if (abandoned()) return 'abandoned'
      await store.fetchCloudBuilds()
      if (abandoned()) return 'abandoned'
      const status = statusOf(deploymentId)
      if (status === 'running') return 'running'
      if (status !== undefined && status !== 'starting' && status !== 'deploying') return 'failed'
    }
    return 'failed'
  }

  const openingDeployments = new Set<string>()

  async function openCloudBuild(cloudBuild: DevPlatformCloudBuild): Promise<void> {
    if (openingDeployments.has(cloudBuild.deploymentId)) return
    openingDeployments.add(cloudBuild.deploymentId)
    try {
      await openCloudBuildOnce(cloudBuild)
    } finally {
      openingDeployments.delete(cloudBuild.deploymentId)
    }
  }

  async function openCloudBuildOnce(cloudBuild: DevPlatformCloudBuild): Promise<void> {
    const startsHere = startsDeployments.value
    if (!startsHere && cloudBuild.status !== 'running') return
    if (cloudBuild.status === 'stopping') return
    if (cloudBuild.status === 'failed') {
      return window.api.comfybuilder.openOnPlatform({
        kind: 'deployment',
        deploymentId: cloudBuild.deploymentId
      })
    }
    if (
      startsHere &&
      cloudBuild.status === 'stopped' &&
      !(await changeCloudBuild(cloudBuild, 'start'))
    ) {
      return
    }
    const needsStart =
      startsHere &&
      (cloudBuild.status === 'stopped' ||
        cloudBuild.status === 'starting' ||
        cloudBuild.status === 'deploying')
    if (needsStart) {
      const wait = await waitUntilRunning(cloudBuild.deploymentId)
      if (wait === 'abandoned') return
      if (wait === 'failed') {
        await alertFailure(cloudBuild.name, t('devPlatform.managedBuilds.startTimedOut'))
        return
      }
    }
    store.recordCloudBuildUse(cloudBuild.deploymentId)
    await window.api.comfybuilder.openCloudBuild(
      cloudBuild.deploymentId,
      cloudBuild.deploymentName ?? cloudBuild.name
    )
  }

  async function startCloudBuild(cloudBuild: DevPlatformCloudBuild): Promise<void> {
    if (!startsDeployments.value || cloudBuild.status !== 'stopped') return
    if (await changeCloudBuild(cloudBuild, 'start')) {
      await store.fetchCloudBuilds()
    }
  }

  async function runBuildOnCloud(buildId: string, entry: string): Promise<void> {
    const deployed = pickDeployment(
      usableCloudBuilds.value.filter((build) => build.buildId === buildId)
    )
    emitTelemetryAction('comfy.desktop.managed_builds.run_on_cloud', {
      entry,
      target: deployed ? 'cloud' : 'platform'
    })
    if (deployed) return openCloudBuild(deployed)
    await window.api.comfybuilder.openOnPlatform({ kind: 'build', buildId })
    watchForDeployment(buildId)
  }

  function installBuild(buildId: string, entry: string): void {
    emitTelemetryAction('comfy.desktop.managed_builds.install_clicked', { entry })
    store.requestInstall(buildId)
    opts.requestInstall()
  }

  async function deleteCloudBuild(cloudBuild: DevPlatformCloudBuild): Promise<void> {
    const confirmed = await modal.confirm({
      title: t('devPlatform.managedBuilds.deleteTitle', { name: cloudBuild.name }),
      message: t('devPlatform.managedBuilds.deleteMessage'),
      confirmLabel: t('devPlatform.managedBuilds.deleteConfirm'),
      confirmStyle: 'danger'
    })
    if (!confirmed) return
    if (!(await runCloudAction(cloudBuild, 'delete'))) return
    store.forgetCloudBuild(cloudBuild.deploymentId)
    const outcome = await waitUntilDeleted(cloudBuild.deploymentId)
    if (outcome === 'failed' || outcome === 'timed-out') {
      await whenModalFree()
      if (disposed) return
      await alertFailure(
        cloudBuild.name,
        t(
          outcome === 'failed'
            ? 'devPlatform.managedBuilds.deleteFailed'
            : 'devPlatform.managedBuilds.deleteTimedOut'
        )
      )
    }
  }

  async function whenModalFree(): Promise<void> {
    while (modal.state.visible) {
      await new Promise<void>((resolve) => {
        const stop = watch(
          () => modal.state.visible,
          (visible) => {
            if (visible) return
            stop()
            resolve()
          }
        )
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  async function waitUntilDeleted(deploymentId: string): Promise<DeletionOutcome | 'abandoned'> {
    const workspaceId = opts.selectedWorkspaceId.value
    const abandoned = () => disposed || opts.selectedWorkspaceId.value !== workspaceId
    const giveUpAt = Date.now() + TRANSITION_HOLD_MS + START_CHECK_MS
    for (;;) {
      await store.fetchCloudBuilds()
      if (abandoned()) return 'abandoned'
      const outcome = store.deletionOutcome(deploymentId)
      if (outcome !== 'pending') return outcome
      if (Date.now() >= giveUpAt) return 'timed-out'
      await new Promise((resolve) => setTimeout(resolve, START_CHECK_MS))
      if (abandoned()) return 'abandoned'
    }
  }

  async function onCloudBuildAction(
    cloudBuild: DevPlatformCloudBuild,
    action: CloudBuildMenuAction
  ): Promise<void> {
    emitTelemetryAction('comfy.desktop.managed_builds.cloud_action', { action })
    if (action === 'start') return startCloudBuild(cloudBuild)
    if (action === 'install') return installBuild(cloudBuild.buildId, 'cloud_build_menu')
    if (action === 'manage') {
      return window.api.comfybuilder.openOnPlatform({
        kind: 'deployment',
        deploymentId: cloudBuild.deploymentId
      })
    }
    if (action === 'copy-link') {
      const link = await window.api.comfybuilder.cloudBuildLink(cloudBuild.deploymentId)
      if (link) await navigator.clipboard.writeText(link)
      return
    }
    if (action === 'delete') return deleteCloudBuild(cloudBuild)
    if (action === 'stop' && (await changeCloudBuild(cloudBuild, 'stop'))) {
      void store.fetchCloudBuilds()
    }
  }

  function reportFailures(name: string, task: Promise<void>): void {
    task.catch((err: unknown) => alertFailure(name, (err as Error)?.message || String(err)))
  }

  const handlers = {
    'run-installation-on-cloud': (inst: Installation) => {
      const buildId = managedBuildIdOf(inst)
      if (buildId) reportFailures(inst.name, runBuildOnCloud(buildId, 'installed_build'))
    },
    'run-build-on-cloud': (build: DevPlatformBuild) =>
      reportFailures(build.name, runBuildOnCloud(build.id, 'available_build')),
    'install-build': (build: DevPlatformBuild) => installBuild(build.id, 'available_build'),
    'open-cloud-build': (cloudBuild: DevPlatformCloudBuild) =>
      reportFailures(cloudBuild.name, openCloudBuild(cloudBuild)),
    'cloud-build-action': (cloudBuild: DevPlatformCloudBuild, action: CloudBuildMenuAction) =>
      reportFailures(cloudBuild.name, onCloudBuildAction(cloudBuild, action))
  }

  return {
    active,
    hasCloudBuilds: computed(() => cloudBuilds.value.length > 0),
    shownCloudBuilds,
    hasManagedBuilds,
    showsNothing,
    sections,
    gridContext,
    handlers,
    showAll,
    showLess,
    refresh
  }
}
