import { can, hidesRecents } from '../../milestones'
import { proto } from '../../useProto'
import { ENTRIES, isAvailable, isChanged, type TunerEntry } from '../tuner/catalog'
import { inVersion } from '../tuner/scope'
import { onHome, when } from '../tunerContext'
import { EDGE_CASES, edgeCase } from '../edge/edgeStore'
import { leaveEdge, showEdge } from '../edge/showEdge'
import { CANT_RUN_CASES, type CantRunCase } from '../templateModal/templateData'
import { caseOpen, caseTemplateName, closeCase, openCase } from '../templateModal/openCase'
import {
  HOME_SECTIONS,
  hasHomeSections,
  homeSectionSlots,
  moveHomeSection,
  setHomeSectionShown,
  type HomeSectionId
} from '../home/homeSections'
import { ACCESSORS, toChoices, type Choice } from './accessors'
import {
  CONTEXT_CASES,
  CONTEXT_KEYS,
  PARTS,
  claimedKeys,
  type CaseRef,
  type InspectPart
} from './registry'

export type Section = 'design' | 'state'

export interface OptionRow {
  key: string
  label: string
  section: Section
  choices: Choice[] | null
  get: () => string
  set: (value: string) => void
  isDefault: () => boolean
  reset: () => void
  defaultValue?: string
}

export interface CaseRow {
  key: string
  label: string
  description: string
  active: () => boolean
  here: () => boolean
  show: () => void | Promise<void>
  reset: () => void
}

const entryByKey = new Map(ENTRIES.map((e) => [e.key, e]))

export const entryFor = (key: string): TunerEntry | undefined => entryByKey.get(key)

const appliesNow = (e: TunerEntry): boolean =>
  isAvailable(e) && inVersion(e.key) && (e.applies?.() ?? true)

function rowFor(key: string, section: Section, onScreenOnly: boolean): OptionRow | null {
  const e = entryByKey.get(key)
  if (!e) return null
  if (onScreenOnly ? !appliesNow(e) : !isAvailable(e)) return null
  const a = ACCESSORS[key]
  if (onScreenOnly && a?.relevant && !a.relevant()) return null
  const choices = a ? (a.choices?.() ?? toChoices(e.options ?? [])) : null
  return {
    key,
    label: e.label,
    section,
    choices,
    get: a?.get ?? (() => ''),
    set: a?.set ?? (() => undefined),
    isDefault: e.isDefault ?? (() => true),
    reset: e.reset ?? (() => undefined)
  }
}

const DEFAULT_ORDER = HOME_SECTIONS.map((s) => s.id)

const slotIndex = (id: HomeSectionId): number =>
  homeSectionSlots.value.findIndex((s) => s.id === id)

function homeRowOptions(id: HomeSectionId): OptionRow[] {
  if (!hasHomeSections() || !when.homeSections.value) return []
  const isShown = (): boolean => homeSectionSlots.value.find((s) => s.id === id)?.shown ?? true
  const positionDefault = (): boolean => slotIndex(id) === DEFAULT_ORDER.indexOf(id)
  return [
    {
      key: `homeRow:${id}:shown`,
      label: 'Shown on Home',
      section: 'design',
      choices: [
        { value: 'shown', label: 'Shown' },
        { value: 'hidden', label: 'Hidden' }
      ],
      get: () => (isShown() ? 'shown' : 'hidden'),
      set: (v) => setHomeSectionShown(id, v === 'shown'),
      isDefault: isShown,
      reset: () => setHomeSectionShown(id, true),
      defaultValue: 'shown'
    },
    {
      key: `homeRow:${id}:position`,
      label: 'Position on Home',
      section: 'design',
      choices: DEFAULT_ORDER.map((_, i) => ({
        value: String(i),
        label: String(i + 1)
      })),
      get: () => String(slotIndex(id)),
      set: (v) => moveHomeSection(slotIndex(id), Number(v)),
      isDefault: positionDefault,
      reset: () => moveHomeSection(slotIndex(id), DEFAULT_ORDER.indexOf(id)),
      defaultValue: String(DEFAULT_ORDER.indexOf(id))
    }
  ]
}

const EDGE_HERE: Partial<Record<string, () => boolean>> = {
  e17: () => proto.page === 'assets' && !proto.detail,
  e12: () => onHome.value
}

const edgeAvailable = (c: (typeof EDGE_CASES)[number]): boolean =>
  c.value !== 'off' &&
  when.edgeCase.value &&
  (!c.v3 || can.value.library) &&
  (!c.appAssets || can.value.appAssets)

const shortLabel = (label: string): string => label.replace(/^E\d+\s+/, '')

function edgeRows(id: string): CaseRow[] {
  const c = EDGE_CASES.find((x) => x.value === id)
  if (!c || !edgeAvailable(c)) return []
  return [
    {
      key: `edge:${c.value}`,
      label: shortLabel(c.label),
      description: c.where,
      active: () => edgeCase.id === c.value,
      here: () => EDGE_HERE[c.value]?.() ?? false,
      show: () => showEdge(c.value),
      reset: leaveEdge
    }
  ]
}

const cantRunRow = (c: CantRunCase): CaseRow => ({
  key: `cantRun:${c.id}`,
  label: c.label,
  description: `Opens ${caseTemplateName(c)}, as it reads when it can't run.`,
  active: () => caseOpen.value?.id === c.id,
  here: () => caseOpen.value?.id === c.id,
  show: () => openCase(c),
  reset: closeCase
})

function cantRunRows(id: string): CaseRow[] {
  if (!can.value.onboarding) return []
  const list = id === '*' ? CANT_RUN_CASES : CANT_RUN_CASES.filter((c) => c.id === id)
  return list.map(cantRunRow)
}

const caseApplies = (r: CaseRef): boolean => !(r.kind === 'edge' && r.recents && hidesRecents.value)

export function caseRows(refs: readonly CaseRef[]): CaseRow[] {
  return refs
    .filter(caseApplies)
    .flatMap((r) => (r.kind === 'edge' ? edgeRows(r.id) : cantRunRows(r.id)))
}

const NO_OPTIONS: PartOptions = { design: [], state: [], cases: [], count: 0 }

export interface PartOptions {
  design: OptionRow[]
  state: OptionRow[]
  cases: CaseRow[]
  count: number
}

export function optionsFor(part: InspectPart): PartOptions {
  if (part.recents && hidesRecents.value) return NO_OPTIONS
  const design = [
    ...(part.homeRow ? homeRowOptions(part.homeRow) : []),
    ...(part.design ?? []).flatMap((k) => rowFor(k, 'design', true) ?? [])
  ]
  const state = (part.state ?? []).flatMap((k) => rowFor(k, 'state', true) ?? [])
  const cases = caseRows(part.cases ?? [])
  return { design, state, cases, count: design.length + state.length + cases.length }
}

export const partOptions = (id: string): PartOptions | undefined => {
  const p = PARTS.find((x) => x.id === id)
  return p && optionsFor(p)
}

export function contextRows(): { main: OptionRow[]; more: OptionRow[] } {
  const main = CONTEXT_KEYS.slice(0, 4).flatMap((k) => rowFor(k, 'state', false) ?? [])
  const claimed = claimedKeys()
  const unclaimed = ENTRIES.map((e) => e.key).filter((k) => !claimed.has(k))
  const more = [...CONTEXT_KEYS.slice(4), ...unclaimed].flatMap(
    (k) => rowFor(k, 'design', false) ?? []
  )
  return { main, more }
}

export function contextCases(): CaseRow[] {
  const inParts = PARTS.flatMap((p) => p.cases ?? [])
  const edges = [...CONTEXT_CASES, ...inParts].filter(
    (r, i, all) =>
      r.kind === 'edge' && all.findIndex((x) => x.kind === 'edge' && x.id === r.id) === i
  )
  const order = EDGE_CASES.map((c) => c.value as string)
  return caseRows(edges).sort(
    (a, b) => order.indexOf(a.key.slice(5)) - order.indexOf(b.key.slice(5))
  )
}

export interface Change {
  key: string
  label: string
  value: string
  reset: () => void
}

function valueLabel(e: TunerEntry): string {
  const a = ACCESSORS[e.key]
  if (!a) return 'Changed'
  const v = a.get()
  const choices = a.choices?.() ?? toChoices(e.options ?? [])
  return choices.find((c) => c.value === v)?.label ?? v
}

export function changes(): Change[] {
  const tweaks = ENTRIES.filter(isChanged)
    .filter((e) => e.key !== 'edgeCase')
    .map((e) => ({ key: e.key, label: e.label, value: valueLabel(e), reset: () => e.reset?.() }))
  const edge = EDGE_CASES.find((c) => c.value !== 'off' && c.value === edgeCase.id)
  const edges: Change[] = edge
    ? [{ key: 'edgeCase', label: 'Edge case', value: shortLabel(edge.label), reset: leaveEdge }]
    : []
  const open = caseOpen.value
  const cases: Change[] = open
    ? [{ key: 'tplCases', label: "Can't-run case", value: open.label, reset: closeCase }]
    : []
  return [...tweaks, ...edges, ...cases]
}

export const isRowChanged = (r: OptionRow): boolean => !r.isDefault()
