import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'

const SEED = 20261202
const SPEND_CAP_CENTS = Number(process.env['P2I_SPEND_CAP_CENTS'] ?? 250)
const ONLY = (process.env['P2I_MODELS'] ?? '')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean)
const RATIO = process.env['P2I_RATIO'] ?? '1:1'
const ONLY_PROMPTS = (process.env['P2I_PROMPTS'] ?? '')
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean)
const ALL_PROMPTS: Record<string, string> = {
  wide: 'A long red freight train crossing a flat desert from the far left edge to the far right edge of the frame, distant blue mountains, wide panorama, clear sky.',
  text: 'A screenprinted concert poster. The big title text reads "LAKE DAY 2026". Below it, smaller text reads "湖畔音乐节". A yellow canoe on a blue lake, flat colors.',
  count:
    'Product photo on a plain white table: exactly three red apples in a row on the left, exactly two green pears on the right, and one blue ceramic mug behind them in the center. Soft daylight.',
  hands:
    "Close-up photograph of a pianist's two hands playing a grand piano, five fingers on each hand clearly visible, shallow depth of field."
}
const PROMPTS = Object.fromEntries(
  Object.entries(ALL_PROMPTS).filter(([name]) =>
    ONLY_PROMPTS.length ? ONLY_PROMPTS.includes(name) : name !== 'wide'
  )
)
const TAG = RATIO === '1:1' ? '' : `__${RATIO.replace(/[^0-9a-z]/gi, '-')}`

let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-models')
})
test.afterAll(async () => {
  await s?.close()
})

test('every model renders three capability prompts at its default size @real-apps', async () => {
  const offered = await s.js<string[]>(
    `Array.from(document.getElementById('model').options).map((o) => o.value)`
  )
  const models = ONLY.length ? offered.filter((m) => ONLY.includes(m)) : offered
  const rows: unknown[] = []
  const startCents = await s.balanceCents()
  let lastCents = startCents
  let lastReadAt = Date.now()

  await s.set('seed', SEED)
  await s.set('lock-seed', true)

  for (const model of models) {
    await s.set('model', model)
    await s.set('ratio', RATIO)
    const ratioTaken = await s.value('ratio')
    const label = await s.js<string>(
      `document.getElementById('model').selectedOptions[0].textContent.trim()`
    )
    for (const [name, prompt] of Object.entries(PROMPTS)) {
      await s.set('prompt', prompt)
      const sent = {
        steps: await s.value('steps'),
        cfg: await s.value('cfg'),
        sampler: await s.value('sampler'),
        seed: await s.value('seed'),
        size: `${await s.value('width')}x${await s.value('height')}`
      }
      const run = await s.generate({ timeoutMs: 240_000 })
      const art = run.ok ? await s.saveArt(`${model}__${name}${TAG}`) : null
      rows.push({
        model,
        label,
        prompt: name,
        ratio: ratioTaken,
        ...sent,
        ok: run.ok,
        seconds: run.seconds,
        status: run.status,
        network: run.network,
        alerts: run.alerts,
        stages: run.stages,
        art,
        recipe: run.ok
          ? await s.js<string>(`document.getElementById('recipe-text').textContent`)
          : '',
        dimensions: run.ok ? await s.text('dimensions') : ''
      })
      if (!run.ok) await s.shot(`FAILED-${model}__${name}`)
      await s.waitIdle(60_000).catch(() => {})
    }
    const wait = 32_000 - (Date.now() - lastReadAt)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    const cents = await s.balanceCents()
    lastReadAt = Date.now()
    rows.push({
      model,
      spentCents: lastCents !== null && cents !== null ? +(lastCents - cents).toFixed(4) : null
    })
    lastCents = cents
    await s.note(`results-${models[0]}${TAG}`, rows)
    if (startCents !== null && cents !== null && startCents - cents > SPEND_CAP_CENTS) {
      rows.push({ stopped: `spend cap ${SPEND_CAP_CENTS} cents reached` })
      break
    }
  }
  await s.note(`results-${models[0]}${TAG}`, rows)
  const failures = rows.filter((row) => (row as { ok?: boolean }).ok === false)
  expect(failures, JSON.stringify(failures, null, 2)).toEqual([])
})
