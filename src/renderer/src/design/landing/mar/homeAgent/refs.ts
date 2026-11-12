import type { Component } from 'vue'
import { AppWindow, Box, Image } from 'lucide-vue-next'
import { ComfyWorkflow } from '../icons/comfyIcons'
import { flow, LIB } from '../../appFlow'
import { thumb } from '../../mock'
import { workflows } from '../pages/workflowsStore'
import { assets } from '../pages/assetsStore'
import { agentCanvas, currentWorkflow, homeAgent, workflowMeta, type AgentRef } from './homeAgent'

/**
 * Milestone 12 · @ references (Alex 11-12, "brief the prototyper on @"):
 * what the composer's @ list offers, in the Home palette's sections:
 * Workflows, Apps, Assets (and, in ComfyUI's Agent panel, Nodes, as prod
 * has). Before typing, each shows 3 at most, this chat's first ("In this
 * chat · 3 nodes"), then recent ones from the library ("12 min ago");
 * typing filters across all of them.
 */
export interface RefItem extends AgentRef {
  sub: string
  icon: Component
}
export interface RefSection {
  name: string
  items: RefItem[]
}

export const REF_ICON: Record<AgentRef['kind'], Component> = {
  workflow: ComfyWorkflow,
  app: AppWindow,
  asset: Image,
  node: Box,
  file: Image
}

// One per label in a section: this chat's wins over the library's.
const uniq = (items: RefItem[]): RefItem[] =>
  items.filter((x, i) => items.findIndex((y) => y.label === x.label) === i)

function workflowItems(): RefItem[] {
  const here = [...homeAgent.workflows].reverse().map(
    (w): RefItem => ({
      kind: 'workflow',
      key: `wf-${w.id}`,
      label: w.title,
      wf: w.id,
      sub: `In this chat · ${workflowMeta(w.id).split(' · ')[0]}`,
      icon: ComfyWorkflow
    })
  )
  const lib = [...workflows.items]
    .sort((a, b) => a.age - b.age)
    .map(
      (w): RefItem => ({
        kind: 'workflow',
        key: `lib-wf-${w.id}`,
        label: w.name,
        sub: w.modified,
        icon: ComfyWorkflow
      })
    )
  return uniq([...here, ...lib])
}

function appItems(): RefItem[] {
  const here: RefItem[] =
    homeAgent.app && flow.draft
      ? [
          {
            kind: 'app',
            key: 'app-here',
            label: flow.draft.name,
            image: thumb(flow.draft.thumbId),
            sub: `In this chat · ${flow.stage === 'live' ? 'live' : 'draft'}`,
            icon: AppWindow
          }
        ]
      : []
  const lib = LIB.map(
    (a): RefItem => ({
      kind: 'app',
      key: `lib-app-${a.id}`,
      label: a.name,
      image: thumb(a.thumbId),
      sub: 'App',
      icon: AppWindow
    })
  )
  return uniq([...here, ...lib])
}

export function assetItems(): RefItem[] {
  const here = homeAgent.messages
    .filter((m) => m.result?.kind === 'asset' && m.result.variants.length)
    .reverse()
    .map(
      (m): RefItem => ({
        kind: 'asset',
        key: `res-${m.id}`,
        label: m.result!.title,
        image: m.result!.variants[m.result!.pick],
        sub: 'In this chat',
        icon: Image
      })
    )
  const lib = [...assets.items]
    .filter((a) => (a.type === 'image' || a.type === 'video') && (a.src || a.thumbId))
    .sort((a, b) => a.age - b.age)
    .map(
      (a): RefItem => ({
        kind: 'asset',
        key: `lib-asset-${a.id}`,
        label: a.name,
        image: a.src ?? thumb(a.thumbId!),
        sub: a.when,
        icon: Image
      })
    )
  return uniq([...here, ...lib])
}

function nodeItems(): RefItem[] {
  const nodes = agentCanvas(currentWorkflow.value.title)?.nodes ?? []
  return nodes.map(
    (n, i): RefItem => ({
      kind: 'node',
      key: `node-${n.id}`,
      label: n.title,
      sub: `Node #${i + 1}`,
      icon: Box
    })
  )
}

/** The @ list's sections for a query ('' = before typing: 3 each). */
export function refSections(query: string, panel: boolean): RefSection[] {
  const q = query.trim().toLowerCase()
  const pick = (items: RefItem[]): RefItem[] =>
    q ? items.filter((x) => x.label.toLowerCase().includes(q)) : items.slice(0, 3)
  const out: RefSection[] = [
    { name: 'Workflows', items: pick(workflowItems()) },
    { name: 'Apps', items: pick(appItems()) },
    { name: 'Assets', items: pick(assetItems()) }
  ]
  if (panel) out.push({ name: 'Nodes', items: pick(nodeItems()) })
  return out.filter((s) => s.items.length)
}
