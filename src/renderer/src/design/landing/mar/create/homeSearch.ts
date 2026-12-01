import type { RouterAnswer, RouterHit, RouterOption } from './routerSearch'

export const HOME_RESULTS_CAP = 5
const OWN_CAP = 1
const TEMPLATES_PER_APP = 2

export type HomeRow =
  | RouterOption
  | { id: 'all'; kind: 'all' }
  | { id: 'blank'; kind: 'blank' }
  | { id: 'browse'; kind: 'browse' }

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

export function homeRows(answer: RouterAnswer): HomeRow[] {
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
