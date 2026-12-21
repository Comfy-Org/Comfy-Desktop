import { test } from '@playwright/test'
import { media } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import { clickText, inputsMatching, nodesOf, textsOf, wait, type Graph } from './support/realSteps'
import { expectKnownBug, expectNoBug } from './support/realKnown'

let a: RealApp

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(240_000)
  a = await openRealApp('video-generator', 'real-vg-free', { ready: '#go' })
  const cloud = await a.chooseCloud()
  await a.finding(
    'choose-cloud',
    cloud ? 'pass' : 'bug',
    `Run on menu set to Comfy Cloud: ${cloud}`
  )
  await a.holdRuns(true)
})

test.afterAll(async () => {
  await a?.holdRuns(false)
  await a?.close()
})

async function model(id: string): Promise<void> {
  await a.click('#modelOpen')
  await wait(400)
  await a.click(`.model-item[data-model="${id}"]`)
  await wait(700)
}

async function heldSubmit(): Promise<{
  graph: Graph | null
  extra: unknown
  status: string
  submits: number
}> {
  const since = Date.now()
  await a.click('#go')
  for (let i = 0; i < 60; i++) {
    await wait(500)
    if ((await a.submits(since)).length) break
  }
  await wait(1500)
  const sent = await a.submits(since)
  const body = sent.at(-1)?.body
  const parsed = body ? (JSON.parse(body) as { prompt: Graph; extra_data?: unknown }) : null
  return {
    graph: parsed?.prompt ?? null,
    extra: parsed?.extra_data ?? null,
    status: await a.text('#status'),
    submits: sent.length
  }
}

async function chips(): Promise<Record<string, unknown>> {
  return a.js(`(() => {
    const row = document.getElementById('chips')
    return {
      picks: [...row.querySelectorAll('.pick')].map((p) => ({
        key: p.querySelector('[data-pick]')?.dataset.pick,
        off: p.classList.contains('off'),
        removable: !p.classList.contains('bare'),
        thumb: !!p.querySelector('.pick-thumb')
      })),
      add: !!row.querySelector('#addOpen')
    }
  })()`)
}

test('@real-apps video generator: price shown before a run', async () => {
  await model('pika')
  await a.set('#quality-480p', true)
  await a.set('#seconds', '5')
  await wait(1500)
  const price = await a.js<Record<string, unknown>>(`(() => {
    const p = document.getElementById('goPrice')
    const r = p?.getBoundingClientRect()
    return { text: p?.textContent?.trim(), title: p?.title, hidden: p?.hidden, shown: !!r && r.width > 0, dock: document.querySelector('.go-dock')?.innerText.replace(/\\s+/g, ' ') }
  })()`)
  await a.shot('price')
  await a.finding(
    'price-not-shown',
    price['shown'] ? 'pass' : 'odd',
    price['shown']
      ? `Price shown on Generate: ${String(price['text'])}`
      : `The page works out "${String(price['text'])}" (${String(price['title'])}) for Pika H3 Flex 480p 5 s, but the element stays hidden; nothing on screen says what a run costs`,
    price
  )
})

test('@real-apps video generator: whitespace prompt is refused', async () => {
  await a.set('#prompt', '    ')
  const since = Date.now()
  await a.click('#go')
  await wait(2500)
  const status = await a.text('#status')
  const sent = (await a.submits(since)).length
  await a.finding(
    'whitespace-prompt',
    sent === 0 ? 'pass' : 'bug',
    `Prompt of only spaces: status "${status}", runs sent ${sent}`
  )
  expectNoBug(a.bugs(), 'choose-cloud')
  expectNoBug(a.bugs(), 'whitespace-prompt')
})

test('@real-apps video generator: empty prompt', async () => {
  await a.set('#prompt', '')
  const got = await heldSubmit()
  const placeholder = textsOf(got.graph).find((t) => /glass bottle/i.test(t))
  await a.finding(
    'empty-prompt-sends-placeholder',
    got.submits && placeholder ? 'odd' : 'info',
    got.submits
      ? `Empty prompt was sent as a run with the grey placeholder text as its prompt: "${(placeholder ?? textsOf(got.graph)[0] ?? '').slice(0, 90)}..."`
      : `Empty prompt: no run sent; status "${got.status}"`,
    { status: got.status, texts: textsOf(got.graph).map((t) => t.slice(0, 120)) }
  )
  await a.note('graph-empty-prompt', got.graph)
})

test('@real-apps video generator: seed above 2^31', async () => {
  await a.set('#prompt', 'A red kite over a green hill, slow camera pan.')
  const results: Record<string, unknown> = {}
  for (const typed of ['2147483648', '4294967295', '0']) {
    await a.set('#seed', typed)
    const shown = await a.value('#seed')
    const got = await heldSubmit()
    results[typed] = { shown, sent: Object.values(inputsMatching(got.graph, /seed/i)) }
  }
  const sentAbove = (results['2147483648'] as { sent: unknown[] }).sent
  const wrapped = sentAbove.includes(0)
  await a.finding(
    'seed-wraps',
    wrapped ? 'odd' : sentAbove.length ? 'pass' : 'info',
    `Seed typed 2147483648 is sent as ${JSON.stringify((results['2147483648'] as { sent: unknown[] }).sent)}; 4294967295 as ${JSON.stringify((results['4294967295'] as { sent: unknown[] }).sent)} (the box keeps showing what was typed)`,
    results
  )
  await a.set('#seed', '')
})

test('@real-apps video generator: Turbo after switching model', async () => {
  await model('h3')
  const first = await a.js<string>(`document.getElementById('turbo').getAttribute('aria-pressed')`)
  if (first === 'true') await a.click('#turbo')
  const off = await a.js<string>(`document.getElementById('turbo').getAttribute('aria-pressed')`)
  await model('pika')
  await model('h3')
  const after = await a.js<string>(`document.getElementById('turbo').getAttribute('aria-pressed')`)
  await a.finding(
    'turbo-reset-on-model-switch',
    off === 'false' && after === 'true' ? 'odd' : 'pass',
    `MiniMax H3: Turbo switched off (${off}), then Pika and back to H3: Turbo is ${after === 'true' ? 'on again' : 'still off'}`
  )
  await model('pika')
})

test('@real-apps video generator: example with a first frame', async () => {
  expectKnownBug('real-vg-free', 'example-first-frame-not-loaded')
  await clickText(a, '[role="tab"], .ds-tab', 'Examples')
  await wait(1500)
  const used = await a.js<boolean>(`(() => {
    const card = document.querySelector('[data-example-id="cockpit-1990s-anime"]')
    const b = card?.querySelector('[data-example-use]')
    if (!b) return false
    b.setAttribute('data-e2e-use', '1')
    return true
  })()`)
  if (used)
    await a.js(
      `(() => { const b = document.querySelector('[data-e2e-use="1"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true })()`
    )
  await wait(1500)
  const state = await chips()
  const prompt = await a.value('#prompt')
  const got = await heldSubmit()
  const images = nodesOf(got.graph, /^LoadImage/)
  await a.shot('example-cockpit')
  await a.finding(
    'example-first-frame-not-loaded',
    used && images.length === 0 ? 'bug' : used ? 'pass' : 'info',
    used
      ? `Use on the example "Cockpit, 1990s Anime" (made from a first frame) restores the prompt (${prompt.slice(0, 40)}...) but ${images.length ? 'also' : 'not'} the first frame: the run sent has ${images.length} picture inputs`
      : 'Could not find the Cockpit example',
    { chips: state, images, status: got.status }
  )
  expectNoBug(a.bugs(), 'example-first-frame-not-loaded')
})

test('@real-apps video generator: first frame and references at the same time', async () => {
  expectKnownBug('real-vg-free', 'hidden-frame-with-refs')
  await clickText(a, '[role="tab"], .ds-tab', 'Create')
  await model('pika')
  await a.set('#prompt', 'The figure in @image1 walks toward the figure in @image2.')
  await a.dropFiles(
    '#chips',
    media(
      { kind: 'picture', name: 'ref-a.png', width: 768, height: 768 },
      { kind: 'picture', name: 'ref-b.png', width: 768, height: 768, look: 'flat' }
    )
  )
  await wait(2500)
  const withRefs = await chips()
  await model('ltx23')
  const onLtx = await chips()
  await a.dropFiles(
    '#chips',
    media({ kind: 'picture', name: 'frame.png', width: 1024, height: 576 })
  )
  await wait(2500)
  const ltxFrame = await chips()
  await model('pika')
  const back = await chips()
  await a.shot('frame-and-refs')
  const got = await heldSubmit()
  const images = nodesOf(got.graph, /^LoadImage/)
  const startShown = (back['picks'] as { key: string; thumb: boolean }[]).some(
    (p) => p.key === 'start' && p.thumb
  )
  await a.finding(
    'hidden-frame-with-refs',
    startShown ? 'bug' : 'pass',
    `Pika with 2 references, switch to LTX 2.3, add a first frame, switch back to Pika: chips show ${JSON.stringify((back['picks'] as unknown[]).length)} items, first frame shown: ${startShown}, removable: ${JSON.stringify((back['picks'] as { key: string; removable: boolean }[]).find((p) => p.key === 'start')?.removable)}; the run sends ${images.length} pictures (${images.map((n) => String(n.inputs['image'])).join(', ')})`,
    { withRefs, onLtx, ltxFrame, back, images, status: got.status }
  )
  expectNoBug(a.bugs(), 'hidden-frame-with-refs')
})

test('@real-apps video generator: checks before a run', async () => {
  const results: Record<string, unknown> = {}
  const tryRun = async (label: string): Promise<void> => {
    const since = Date.now()
    await a.click('#go')
    await wait(3000)
    results[label] = { status: await a.text('#status'), sent: (await a.submits(since)).length }
  }
  await a.reopen()
  await a.chooseCloud()
  await a.holdRuns(true)
  await model('seedance-2.5')
  await a.set('#prompt', 'A paper boat drifts down a rainy street.')
  await a.dropFiles(
    '#chips',
    media({ kind: 'picture', name: 'small.png', width: 200, height: 200 })
  )
  await wait(2000)
  await tryRun('seedance first frame 200 x 200')
  await a.reopen()
  await a.chooseCloud()
  await a.holdRuns(true)
  await model('pika')
  await a.dropFiles(
    '#chips',
    media({ kind: 'clip', name: 'short.mp4', width: 640, height: 360, seconds: 1 })
  )
  await wait(4000)
  results['pika 1 s video reference'] = { status: await a.text('#status'), chips: await chips() }
  await model('kling-3')
  await a.set('#prompt', 'x'.repeat(2501))
  await tryRun('kling 3 prompt 2501 characters')
  await a.note('checks', results)
  for (const [label, got] of Object.entries(results)) {
    const sent = (got as { sent?: number }).sent ?? 0
    await a.finding(
      `check-${label.replace(/[^a-z0-9]+/gi, '-')}`,
      sent ? 'bug' : 'pass',
      `${label}: ${(got as { status: string }).status || '(no message)'}; runs sent ${sent}`,
      got
    )
  }
  expectNoBug(a.bugs(), /^check-/)
})

test('@real-apps video generator: partner model prices', async () => {
  await a.click('#modelOpen')
  await wait(600)
  const ids = await a.js<string[]>(
    `[...document.querySelectorAll('.model-item[data-model]')].map((b) => b.dataset.model)`
  )
  await a.press('Escape')
  const table: Record<string, unknown>[] = []
  await a.set('#prompt', 'A red kite over a green hill.')
  for (const id of ids) {
    await model(id)
    const row = await a.js<Record<string, unknown>>(`(async () => {
      const radios = [...document.querySelectorAll('#quality input[type="radio"]')]
      radios[0]?.click()
      const s = document.getElementById('seconds')
      if (s && s.options.length) {
        s.value = s.options[0].value
        s.dispatchEvent(new Event('change', { bubbles: true }))
      }
      await new Promise((r) => setTimeout(r, 1500))
      const p = document.getElementById('goPrice')
      return { quality: radios[0]?.value, seconds: s?.value, text: p?.textContent?.trim(), title: p?.title }
    })()`)
    table.push({ id, ...row })
  }
  await a.note('prices', table)
  await a.finding(
    'partner-prices',
    'info',
    `Estimates read from the hidden price for ${table.length} models at their lowest quality and length`,
    table
  )
})
