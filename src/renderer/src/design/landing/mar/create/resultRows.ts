import { go, instanceById } from '../../useProto'
import { can } from '../../milestones'
import { catalogName, ownWorkflowsName } from '../shell/sidebarSections'
import { thumb } from '../../mock'
import type { Found } from './smartSearch'
import { startQuery } from '../explore/exploreStart'
import { openCatalog } from '../explore/catalogNav'
import type { ArcItem } from '../userStates/arcItems'
import { closeCreate } from './createScreen'

export type RowKind = 'workflows' | 'templates' | 'apps'

export const ROW_NAMES: Record<RowKind, string> = {
  workflows: 'Your workflows',
  templates: 'Templates',
  apps: 'Apps'
}

const libraryRowNames = (): Record<RowKind, string> => ({
  workflows: ownWorkflowsName.value,
  templates: catalogName.value,
  apps: 'Apps'
})

export const rowName = (id: RowKind): string =>
  (can.value.library ? libraryRowNames() : ROW_NAMES)[id]

export const ROW_ORDER: RowKind[] = ['workflows', 'templates', 'apps']

export interface RecentCard {
  id: string
  title: string
  meta: string
  right: string
  src: string
  open: () => void
}

export interface ResultRow {
  id: RowKind
  name: string
  items: ArcItem[]
  recents?: RecentCard[]
}

export function recentCards(found: Found[], open: (f: Found) => void): RecentCard[] {
  return found.flatMap((f) => {
    const w = f.workflow
    if (!w) return []
    const env = w.envId ? instanceById(w.envId) : undefined
    return [
      {
        id: f.id,
        title: w.name.replace(/\.json$/, ''),
        meta: env?.name ?? '',
        right: w.modified,
        src: thumb(w.thumbId),
        open: () => open(f)
      }
    ]
  })
}

export interface RowCard {
  id: string
  label: string
  does: string
  src?: string
  topic?: ArcItem['topic']
}

export function rowItem(card: RowCard, open: () => void): ArcItem {
  return {
    id: card.id,
    label: card.label,
    does: card.does,
    kind: card.id.startsWith('a:') ? 'app' : 'template',
    topic: card.topic ?? 'image',
    src: card.src ?? '',
    open
  }
}

export function rowsOf(items: Record<RowKind, ArcItem[]>, recents?: RecentCard[]): ResultRow[] {
  return ROW_ORDER.filter((id) => items[id].length).map((id) => ({
    id,
    name: rowName(id),
    items: items[id],
    recents: id === 'workflows' && recents?.length ? recents : undefined
  }))
}

export function seeAllRow(kind: RowKind, query: string): void {
  startQuery.value = query.trim()
  closeCreate()
  if (kind === 'workflows') return go('workflows')
  openCatalog(kind)
}

function locate(lines: string[][], id: string): [number, number] | null {
  for (const [row, line] of lines.entries()) {
    const at = line.indexOf(id)
    if (at >= 0) return [row, at]
  }
  return null
}

export function rowStep(lines: string[][], id: string, step: 1 | -1): string | null {
  const filled = lines.filter((line) => line.length)
  const from = locate(filled, id)
  if (!from) return filled[0]?.[0] ?? null
  const [row, at] = from
  const line = filled[(row + step + filled.length) % filled.length]!
  return line[Math.min(at, line.length - 1)] ?? null
}

export function acrossStep(lines: string[][], id: string, step: 1 | -1): string | null {
  const from = locate(lines, id)
  if (!from) return null
  const line = lines[from[0]]!
  return line[Math.max(0, Math.min(line.length - 1, from[1] + step))] ?? null
}

export function linesOf(ids: string[], rows: ResultRow[]): string[][] {
  const rowOf = new Map(rows.flatMap((row) => row.items.map((x) => [x.id, row.id] as const)))
  const lines: string[][] = []
  let last: string | undefined
  for (const id of ids) {
    const group = rowOf.get(id) ?? id
    if (group !== last || !lines.length) lines.push([])
    lines[lines.length - 1]!.push(id)
    last = group
  }
  return lines
}
