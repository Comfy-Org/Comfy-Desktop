import { reactive } from 'vue'
import type { ProtoInstance } from '../../mock'
import { hostActions, instanceById, instances, proto } from '../../useProto'
import { offline } from '../offline/connection'
import { notify } from '../pages/undo'

export interface OwnWorkflow {
  name: string
  envId?: string
  source?: string
}

export type OwnCase = 'none' | 'removed' | 'newer'

export const ownCase = reactive<{ id: OwnCase; workflow: string }>({ id: 'none', workflow: '' })

export const OWN_COPY = {
  cloudOffline: 'Comfy Cloud needs a connection',
  tryAgain: 'Try again',
  pickTitle: (name: string): string => `Open ${name} on`,
  pickBody: 'The build it was saved in is no longer on this computer. Pick another one.',
  newerTitle: (name: string): string => `${name} needs a newer ComfyUI`,
  newerBody: (build: string, need: string, has: string): string =>
    `It was saved with ComfyUI ${need}. ${build} has ${has}.`,
  update: (build: string): string => `Update ${build}`,
  another: 'Open on another build',
  updating: (build: string): string => `Updating ${build}`
}

export const NEWER_COMFY = 'v0.38.0'

export const ownOpen = reactive<{
  pick: OwnWorkflow | null
  newer: { w: OwnWorkflow; env: ProtoInstance } | null
}>({ pick: null, newer: null })

const cleanName = (w: OwnWorkflow): string => w.name.replace(/\.json$/, '')

const affected = (w: OwnWorkflow): boolean => cleanName(w) === ownCase.workflow

function buildOf(w: OwnWorkflow): ProtoInstance | undefined {
  if (ownCase.id === 'removed' && affected(w)) return undefined
  return w.envId ? instanceById(w.envId) : undefined
}

const needsNewer = (w: OwnWorkflow): boolean => ownCase.id === 'newer' && affected(w)

export function openOwnIn(env: ProtoInstance, w: OwnWorkflow): void {
  ownOpen.pick = null
  ownOpen.newer = null
  const workflow = cleanName(w)
  if (env.kind === 'cloud' && !proto.signedIn) return hostActions.launch(env, workflow)
  proto.detail = null
  proto.activeInstanceId = env.id
  const id = `tab-${Date.now()}`
  proto.tabs.push({ id, title: env.name, instanceId: env.id, workflow })
  proto.activeTab = id
}

export function openOwnWorkflow(w: OwnWorkflow): void {
  const env = buildOf(w)
  const cloud = w.source === 'cloud' || env?.kind === 'cloud'
  if (cloud && offline.value)
    return notify(OWN_COPY.cloudOffline, () => openOwnWorkflow(w), 'error', OWN_COPY.tryAgain)
  if (!env) {
    ownOpen.pick = w
    return
  }
  if (needsNewer(w)) {
    ownOpen.newer = { w, env }
    return
  }
  openOwnIn(env, w)
}

export const pickableBuilds = (w: OwnWorkflow): ProtoInstance[] =>
  instances.value.filter((i) => !(ownCase.id === 'removed' && affected(w) && i.id === w.envId))

const UPDATE_MS = 1400

export function updateAndOpen(env: ProtoInstance, w: OwnWorkflow): void {
  ownOpen.newer = null
  notify(OWN_COPY.updating(env.name), undefined, 'info')
  setTimeout(() => {
    if (ownCase.id === 'newer' && affected(w)) ownCase.id = 'none'
    openOwnIn(env, w)
  }, UPDATE_MS)
}
