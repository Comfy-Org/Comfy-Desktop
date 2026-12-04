import { media, type MediaSpec } from './realMedia'
import type { RealApp, RunOptions, RunResult } from './realApp'
import { currentTier, recordSpend } from './realSpend'

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const CATALOG = 'https://comfy.org/catalog-media/'

export const CATALOG_MEDIA = {
  cockpit: `${CATALOG}336dd7c6-2e13-4e46-94f0-43c537714286/636ed6b1-95ad-438e-982c-ba1848b0a8ce`,
  skateClip: `${CATALOG}ff65635c-ad2f-45c2-9fa3-c64dd98598b4/dcf22f29-9dee-47c9-bc7f-0b1d68279e53`,
  skater: `${CATALOG}46f6b10b-b558-4a0f-82e4-ac933a72a4db/7ace8dd5-bf0e-4a49-9ec3-29d1e18a7f1f`,
  cowboy: `${CATALOG}7ed56ed4-1549-4907-9cd4-1577a8c878a6/b1f138e4-03f9-468a-aa91-3534d4bd07c7`,
  tiger: `${CATALOG}e7da4bf2-03ee-4bd0-8493-0622867531d1/a31be11b-08a3-489d-8cf9-3dd87470c76d`,
  samurai: `${CATALOG}ff459e5f-8919-45ed-a4cc-972677c2019c/420db4b9-e8b8-4490-9058-be8b45e6527e`,
  lamp: `${CATALOG}bbe10401-acb8-4b9b-adbc-99fd4b422b4d/bdc220b8-dde1-4d41-9a65-3adcac915df3`,
  burningCar: `${CATALOG}d6c959a8-060f-4b17-a875-8a8ac4a57992/36f40d37-c9ee-4950-a9d5-ef067ca6a18f`,
  suitcaseClip: `${CATALOG}75578c3e-26c0-448e-a382-5552ed9c57a3/d44f5ef6-a21a-47fa-b90a-cb98d14f1564`,
  suitcase: `${CATALOG}9b1e05f9-dd51-414a-90ea-e1a874e328f7/7a1675e7-d9af-4f88-adb0-de814f27f302`,
  sonus: `${CATALOG}f2b0662a-3117-4cc3-b604-09bf6ee0731f/59ec8da6-a50f-4313-a330-f06672410730`,
  sonusScene: `${CATALOG}cfae4101-8631-4f17-a7e5-5b28bba98f8b/586725c1-5ec4-4c75-aea1-b75728491fc6`
}

export type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>

export const graphOf = (body: string | null): Graph =>
  body ? (JSON.parse(body) as { prompt: Graph }).prompt : {}

export const nodesOf = (
  graph: Graph | null,
  type: RegExp
): { id: string; type: string; inputs: Record<string, unknown> }[] =>
  Object.entries(graph ?? {})
    .filter(([, n]) => type.test(n.class_type))
    .map(([id, n]) => ({ id, type: n.class_type, inputs: n.inputs }))

export const typesOf = (graph: Graph | null): string[] => [
  ...new Set(Object.values(graph ?? {}).map((n) => n.class_type))
]

export const textsOf = (graph: Graph | null): string[] =>
  Object.values(graph ?? {}).flatMap((n) =>
    Object.values(n.inputs ?? {}).filter((v): v is string => typeof v === 'string' && v.length > 15)
  )

export const inputsMatching = (graph: Graph | null, key: RegExp): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(graph ?? {}).flatMap(([id, n]) =>
      Object.entries(n.inputs ?? {})
        .filter(([k]) => key.test(k))
        .map(([k, v]) => [`${id}.${k}`, v])
    )
  )

export function paidWanted(prefix: string): (id: string) => boolean {
  const only = (process.env[`${prefix}_RUNS`] ?? '').split(',').filter(Boolean)
  const paid = process.env[`${prefix}_PAID`] === '1'
  return (id) => paid && currentTier() !== 'free' && (!only.length || only.includes(id))
}

export async function clickText(a: RealApp, selector: string, text: string): Promise<boolean> {
  const marked = await a.js<boolean>(`(() => {
    document.querySelectorAll('[data-e2e-text]').forEach((el) => el.removeAttribute('data-e2e-text'))
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getBoundingClientRect().width > 0 && (x.innerText || x.textContent || '').replace(/\\s+/g, ' ').trim().startsWith(${JSON.stringify(text)}))
    if (!el) return false
    el.setAttribute('data-e2e-text', '1')
    return true
  })()`)
  if (!marked) return false
  await a.click('[data-e2e-text="1"]')
  await wait(700)
  return true
}

export async function loadFiles(
  a: RealApp,
  specs: MediaSpec[],
  options: { zone?: string; remove?: string } = {}
): Promise<string[]> {
  const zone = options.zone ?? '#drop .drop-hint'
  const files = await a.makeFiles(media(...specs))
  if (!(await a.visible(zone)) && options.remove) {
    await a.click(options.remove)
    await wait(800)
  }
  await a.pickFiles(zone, files)
  await wait(3000)
  return files
}

export async function heldTry(
  a: RealApp,
  go = '#go'
): Promise<{ status: string; sent: number; body: string | null }> {
  await a.holdRuns(true)
  const since = Date.now()
  await a.click(go)
  for (let i = 0; i < 16; i++) {
    await wait(500)
    if ((await a.submits(since)).length) break
  }
  await wait(1500)
  const sent = await a.submits(since)
  await a.holdRuns(false)
  return { status: await a.text('#status'), sent: sent.length, body: sent.at(-1)?.body ?? null }
}

export async function shownPrice(
  a: RealApp
): Promise<{ text: string; title: string; shown: boolean }> {
  return a.js(`(() => {
    const p = document.getElementById('goPrice')
    const r = p?.getBoundingClientRect()
    return { text: (p?.textContent ?? '').trim(), title: p?.title ?? '', shown: !!r && r.width > 0 }
  })()`)
}

export interface PaidOutcome {
  result: RunResult
  cents: number | null
  estimate: string
  files: { field: string; bytes: number; type: string; probe: unknown; file: string }[]
}

export async function paidRun(
  a: RealApp,
  id: string,
  label: string,
  options: Pick<RunOptions, 'go' | 'timeoutMs' | 'expect' | 'onTick'> & {
    expectDone?: boolean
  } = {}
): Promise<PaidOutcome> {
  const estimate = (await shownPrice(a)).title
  const before = await a.settledCents()
  const result = await a.run({
    go: options.go,
    timeoutMs: options.timeoutMs ?? 900_000,
    expect: options.expect,
    onTick: options.onTick
  })
  const after = await a.settledCents()
  const cents =
    before !== null && after !== null ? Math.round((before - after) * 10000) / 10000 : null
  recordSpend(id, cents)
  const files: PaidOutcome['files'] = []
  for (const take of result.takes) {
    for (const f of await a.takeFiles(take.id, `${id}-${result.takes.indexOf(take)}`)) {
      files.push({ field: f.field, bytes: f.bytes, type: f.type, probe: f.probe, file: f.file })
    }
  }
  await a.shot(`${id}-done`)
  const take = result.takes[0]
  const ok = result.takes.length > 0 && result.takes.every((t) => t.state === 'done')
  await a.note(`${id}-run`, { label, estimate, cents, result, files })
  await a.finding(
    `run-${id}`,
    ok ? 'pass' : options.expectDone === false ? 'info' : 'bug',
    `${label}: ${take ? result.takes.map((t) => `${t.state}${t.error ? ` ("${t.error}")` : ''}`).join(', ') : `no run (status "${result.status}")`} in ${result.seconds} s; charged ${cents} cents; estimate "${estimate}"`,
    {
      timeline: result.timeline,
      network: result.network,
      files: files.map((f) => ({ field: f.field, type: f.type, bytes: f.bytes, probe: f.probe }))
    }
  )
  return { result, cents, estimate, files }
}

export async function press(a: RealApp, selector: string): Promise<void> {
  await a.js(
    `document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`
  )
  await wait(300)
  const landed = await a.click(selector).catch(() => false)
  if (!landed) await a.js(`document.querySelector(${JSON.stringify(selector)})?.click()`)
  await wait(700)
}
