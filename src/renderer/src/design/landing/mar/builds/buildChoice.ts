import { computed, reactive, watch } from 'vue'
import type { ProtoInstance } from '../../mock'
import { instances, proto, workspace } from '../../useProto'
import { can } from '../../milestones'
import { appRunsOn, type OpenWhere } from '../apps/openAppInComfy'

const KEY = 'comfy.design.mar.build'
const PARAM = 'build'

function stored(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

function store(id: string): void {
  try {
    localStorage.setItem(KEY, id)
  } catch {
    return
  }
}

const fromLink = (): string => new URLSearchParams(location.search).get(PARAM) ?? ''

function writeLink(id: string): void {
  const q = new URLSearchParams(location.search)
  if (q.get(PARAM) === id) return
  q.set(PARAM, id)
  history.replaceState(history.state, '', `${location.pathname}?${q}`)
}

export const buildChoice = reactive<{ id: string }>({ id: fromLink() || stored() })

const isRunning = (i: ProtoInstance): boolean =>
  i.state === 'running' || proto.tabs.some((t) => t.instanceId === i.id)

const byRecent = (a: ProtoInstance, b: ProtoInstance): number =>
  Number(isRunning(b)) - Number(isRunning(a)) || a.lastUsedRank - b.lastUsedRank

export const localBuildChoices = computed(() =>
  instances.value.filter((i) => i.kind === 'local' && !i.deployment).sort(byRecent)
)

export const cloudBuildChoices = computed(() =>
  instances.value
    .filter((i) => i.kind === 'cloud')
    .sort((a, b) => Number(Boolean(a.deployment)) - Number(Boolean(b.deployment)) || byRecent(a, b))
)

export const workspaceBuilds = computed(() => [
  ...localBuildChoices.value,
  ...cloudBuildChoices.value
])

export const workspaceName = computed(() => workspace.value.name)

export const pickedBuild = computed<ProtoInstance | undefined>(() =>
  workspaceBuilds.value.find((i) => i.id === buildChoice.id)
)

interface BuildOption {
  inst: ProtoInstance
  disabled?: boolean
}

export function recommendedBuild<T extends BuildOption>(
  options: T[],
  hasModels: (option: T) => boolean
): T | undefined {
  const local = options
    .filter((o) => o.inst.kind === 'local' && !o.inst.deployment)
    .sort((a, b) => byRecent(a.inst, b.inst))
  const running = (o: T): boolean => isRunning(o.inst)
  return (
    local.find((o) => running(o) && hasModels(o)) ??
    local.find(hasModels) ??
    local.find(running) ??
    options.find((o) => o.inst.kind === 'cloud' && !o.inst.deployment) ??
    local[0] ??
    options[0]
  )
}

export function defaultBuildFor<T extends BuildOption>(
  options: T[],
  hasModels: (option: T) => boolean
): T | undefined {
  const usable = options.filter((o) => !o.disabled)
  return usable.find((o) => o.inst.id === buildChoice.id) ?? recommendedBuild(usable, hasModels)
}

export const chosenBuild = computed<ProtoInstance | undefined>(
  () =>
    pickedBuild.value ??
    recommendedBuild(
      workspaceBuilds.value.map((inst) => ({ inst })),
      () => false
    )?.inst
)

export function chooseBuild(id: string): void {
  if (!id || buildChoice.id === id) return
  buildChoice.id = id
}

watch(
  () => buildChoice.id,
  (id) => {
    store(id)
    writeLink(id)
  }
)

export const placeOf = (i: ProtoInstance | undefined): OpenWhere | undefined =>
  i ? (i.kind === 'cloud' ? 'cloud' : 'local') : undefined

watch(
  [() => can.value.library, () => placeOf(chosenBuild.value), () => appRunsOn.id],
  ([shared, place, tuned]) => {
    if (shared && place && place !== tuned) appRunsOn.id = place
  },
  { immediate: true }
)
