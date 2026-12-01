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

const runningLocal = computed(() => localBuildChoices.value.find(isRunning))

const comfyCloud = computed(() => cloudBuildChoices.value.find((i) => !i.deployment))

export const chosenBuild = computed<ProtoInstance | undefined>(
  () =>
    pickedBuild.value ??
    runningLocal.value ??
    comfyCloud.value ??
    localBuildChoices.value[0] ??
    cloudBuildChoices.value[0]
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
