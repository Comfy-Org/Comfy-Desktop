import type { RouterAnswer, RouterHit, RouterOption } from './routerSearch'
import { simonOn } from './simonSearch'

export const HOME_RESULTS_CAP = 5
const OWN_CAP = 1
const TEMPLATES_PER_APP = 2

/** Simon's tweak: results grouped as Recent, Workflows and Apps, each capped. */
const SIMON_RECENT_CAP = 2
const SIMON_WORKFLOW_CAP = 4
const SIMON_APP_CAP = 2

export type HomeRow =
  | RouterOption
  | { id: 'all'; kind: 'all' }
  | { id: 'blank'; kind: 'blank' }
  | { id: 'browse'; kind: 'browse' }

export type HomeGroup = 'Recent' | 'Workflows' | 'Apps'

/** The group a row sits under in Simon's tweak; the best match sits above all groups. */
export function groupOf(row: HomeRow): HomeGroup | null {
  if (row.kind === 'found') return 'Recent'
  if (row.kind === 'hit') return row.hit.kind === 'app' ? 'Apps' : 'Workflows'
  return null
}

function mixed(templates: RouterHit[], apps: RouterHit[]): RouterHit[] {
  const out: RouterHit[] = []
  let t = 0
  let a = 0
  while (t < templates.length || a < apps.length) {
    const appTurn = (out.length + 1) % (TEMPLATES_PER_APP + 1) === 0
    if ((appTurn && a < apps.length) || t >= templates.length) out.push(apps[a++]!)
    else out.push(templates[t++]!)
  }
  return out
}

function grouped(answer: RouterAnswer): HomeRow[] {
  const best: HomeRow[] = answer.route ? [{ id: 'best', kind: 'best', route: answer.route }] : []
  const hit = (h: RouterHit): HomeRow => ({ id: h.id, kind: 'hit', hit: h })
  const results: HomeRow[] = [
    ...best,
    ...answer.workflows
      .slice(0, SIMON_RECENT_CAP)
      .map((found): HomeRow => ({ id: found.id, kind: 'found', found })),
    ...answer.templates.slice(0, SIMON_WORKFLOW_CAP).map(hit),
    ...answer.apps.slice(0, SIMON_APP_CAP).map(hit)
  ]
  const agent: HomeRow[] = answer.agent ? [{ id: 'agent', kind: 'agent' }] : []
  if (results.length) return [...results, { id: 'all', kind: 'all' }, ...agent]
  return [...agent, { id: 'blank', kind: 'blank' }, { id: 'browse', kind: 'browse' }]
}

export function homeRows(answer: RouterAnswer): HomeRow[] {
  if (simonOn()) return grouped(answer)
  const best: HomeRow[] = answer.route ? [{ id: 'best', kind: 'best', route: answer.route }] : []
  const own: HomeRow[] = answer.workflows
    .slice(0, OWN_CAP)
    .map((found) => ({ id: found.id, kind: 'found', found }))
  const hits: HomeRow[] = mixed(answer.templates, answer.apps).map((hit) => ({
    id: hit.id,
    kind: 'hit',
    hit
  }))
  const results = [...best, ...own, ...hits].slice(0, best.length + HOME_RESULTS_CAP)
  if (results.length) return [...results, { id: 'all', kind: 'all' }]
  const ways: HomeRow[] = [
    { id: 'blank', kind: 'blank' },
    { id: 'browse', kind: 'browse' }
  ]
  return answer.agent ? [{ id: 'agent', kind: 'agent' }, ...ways] : ways
}

/**
 * The row Enter picks before the arrows move. Simon's tweak: with no best
 * match, Enter opens See all results, never the agent's empty canvas.
 */
export function enterRow(rows: HomeRow[]): number {
  if (!simonOn() || rows[0]?.kind === 'best') return 0
  const all = rows.findIndex((r) => r.kind === 'all')
  return all >= 0 ? all : 0
}

export function kindTagged(rows: HomeRow[]): Set<string> {
  const named = rows.flatMap((r) =>
    r.kind === 'hit' ? [r.hit] : r.kind === 'best' ? [r.route.hit] : []
  )
  const kindsOf = new Map<string, Set<string>>()
  for (const h of named) {
    const key = h.name.toLowerCase()
    kindsOf.set(key, (kindsOf.get(key) ?? new Set()).add(h.kind))
  }
  return new Set(
    named.filter((h) => (kindsOf.get(h.name.toLowerCase())?.size ?? 0) > 1).map((h) => h.id)
  )
}
