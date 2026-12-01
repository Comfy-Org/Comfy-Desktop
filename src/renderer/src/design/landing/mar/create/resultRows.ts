import { go } from '../../useProto'
import { can } from '../../milestones'
import { exploreStart, startQuery } from '../explore/exploreStart'
import { libraryNav } from '../shell/sidebarLayout'
import type { ArcItem } from '../userStates/arcItems'
import { closeCreate } from './createScreen'

export type RowKind = 'workflows' | 'templates' | 'apps'

export const ROW_NAMES: Record<RowKind, string> = {
  workflows: 'Your workflows',
  templates: 'Templates',
  apps: 'Apps'
}

export const ROW_ORDER: RowKind[] = ['workflows', 'templates', 'apps']

export interface ResultRow {
  id: RowKind
  name: string
  items: ArcItem[]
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

export function rowsOf(items: Record<RowKind, ArcItem[]>): ResultRow[] {
  return ROW_ORDER.filter((id) => items[id].length).map((id) => ({
    id,
    name: ROW_NAMES[id],
    items: items[id]
  }))
}

export function seeAllRow(kind: RowKind, query: string): void {
  startQuery.value = query.trim()
  closeCreate()
  if (kind === 'workflows') return go('workflows')
  exploreStart.value = kind
  go(can.value.onboarding && kind === 'apps' && !libraryNav.value ? 'apps' : 'explore')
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
