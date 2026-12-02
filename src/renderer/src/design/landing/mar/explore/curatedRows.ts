import { reactive, ref } from 'vue'
import { hubById, HUB_WORKFLOWS, type HubWorkflow } from './hubWorkflows'
import {
  CURATED_ROWS,
  HOME_ROW_PICKS,
  heavyNotFirst,
  usesNativeNodes,
  type CuratedRow,
  type CuratedRowId
} from './hubCatalog'

const defaults = (): Record<CuratedRowId, string[]> =>
  Object.fromEntries(CURATED_ROWS.map((r) => [r.id, [...r.ids]])) as Record<CuratedRowId, string[]>

export const curated = reactive<Record<CuratedRowId, string[]>>(defaults())

export const curatedAtDefault = (): boolean =>
  CURATED_ROWS.every((r) => curated[r.id].join('|') === r.ids.join('|'))

export function resetCurated(): void {
  Object.assign(curated, defaults())
}

export const curatedRowById = (id: CuratedRowId): CuratedRow =>
  CURATED_ROWS.find((r) => r.id === id) ?? CURATED_ROWS[0]!

export const isCuratedRowId = (v: string | null | undefined): v is CuratedRowId =>
  CURATED_ROWS.some((r) => r.id === v)

const known = (ids: string[]): HubWorkflow[] =>
  ids.map(hubById).filter((w): w is HubWorkflow => !!w && usesNativeNodes(w))

export const curatedWorkflows = (id: CuratedRowId): HubWorkflow[] => known(curated[id])

export const curatedForHome = (id: CuratedRowId): HubWorkflow[] =>
  heavyNotFirst(curatedWorkflows(id))

export const homeWorkflows = (): HubWorkflow[] => {
  const picked = CURATED_ROWS.flatMap((r) => curatedWorkflows(r.id).slice(0, HOME_ROW_PICKS[r.id]))
  return heavyNotFirst([...new Map(picked.map((w) => [w.id, w])).values()])
}

export const curatedOrder = (): string[] => [
  ...new Set([
    ...homeWorkflows().map((w) => w.id),
    ...CURATED_ROWS.flatMap((r) => curatedForHome(r.id).map((w) => w.id))
  ])
]

export const rowsHolding = (workflowId: string): CuratedRowId[] =>
  CURATED_ROWS.filter((r) => curated[r.id].includes(workflowId)).map((r) => r.id)

export const addableTo = (id: CuratedRowId): HubWorkflow[] =>
  HUB_WORKFLOWS.filter((w) => usesNativeNodes(w) && !curated[id].includes(w.id))

export function moveCurated(id: CuratedRowId, from: number, to: number): void {
  const list = [...curated[id]]
  if (from === to || to < 0 || to >= list.length) return
  const [moved] = list.splice(from, 1)
  if (!moved) return
  list.splice(to, 0, moved)
  curated[id] = list
}

export function addCurated(id: CuratedRowId, workflowId: string): void {
  if (!curated[id].includes(workflowId)) curated[id] = [...curated[id], workflowId]
}

export function removeCurated(id: CuratedRowId, workflowId: string): void {
  curated[id] = curated[id].filter((x) => x !== workflowId)
}

export const startCollection = ref<CuratedRowId | null>(null)

export function takeStartCollection(): CuratedRowId | null {
  const id = startCollection.value
  startCollection.value = null
  return id
}
