import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'

const CHEAP_MODEL = 'moss-turbo'
let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-inputs')
  await s.set('model', CHEAP_MODEL)
  await s.set('ratio', 'small')
})
test.afterAll(async () => {
  await s?.close()
})

async function cheap(): Promise<void> {
  await s.set('model', CHEAP_MODEL)
  await s.set('ratio', 'small')
  await s.set('lock-seed', false)
  await s.set('seed', '')
}

const recipe = (): Promise<{ text: string; prompt: string; name: string; dims: string }> =>
  s.js(`({
    text: document.getElementById('recipe-text').textContent,
    prompt: document.getElementById('recipe-text').title,
    name: document.getElementById('art-name').textContent,
    dims: document.getElementById('dimensions').textContent
  })`)

test('free: out-of-range seeds, steps, CFG and sizes are refused before anything runs @real-apps', async () => {
  await cheap()
  await s.set('prompt', 'validation probe, must never run')
  const before = await s.versions()
  const cases: [string, string, string, string][] = [
    ['seed', '-1', 'below 0', ''],
    ['seed', '4294967296', 'above 2^32-1', ''],
    ['seed', '1.5', 'not a whole number', ''],
    ['steps', '0', 'below 1', 'advanced'],
    ['steps', '10001', 'above 10000', 'advanced'],
    ['steps', '2.5', 'not a whole number', 'advanced'],
    ['steps', '', 'empty', 'advanced'],
    ['width', '0', 'below 1', 'custom'],
    ['width', '16385', 'above 16384', 'custom'],
    ['width', '100.5', 'not a whole number', 'custom'],
    ['height', '', 'empty', 'custom']
  ]
  const stopNow = async (): Promise<void> => {
    await s.js(
      `(() => { for (const b of document.querySelectorAll('#jobs li:not(.error) button')) b.click(); return true })()`
    )
    await s.waitIdle(120_000).catch(() => {})
    await s.dismissFailures()
  }
  for (const [field, value, why, needs] of cases) {
    await cheap()
    if (needs === 'advanced') {
      await s.set('model', 'moss')
      await s.set('ratio', 'small')
    }
    if (needs === 'custom') {
      await s.set('ratio', 'custom')
      await s.set('width', 512)
      await s.set('height', 512)
    }
    const good = await s.value(field)
    await s.set(field, value)
    const got = await s.tryRun()
    const versions = await s.versions()
    const refused = !got.queued && versions === before
    await s.finding(
      `refuse-${field}-${value || 'empty'}`,
      refused ? (got.error && got.status ? 'pass' : 'odd') : 'bug',
      `${field}=${JSON.stringify(value)} (${why}) ${refused ? 'is refused' : 'STARTED A RUN'}`,
      {
        ...got,
        value: await s.value(field),
        model: await s.value('model'),
        readOnly: await s.js<boolean>(`document.getElementById(${JSON.stringify(field)}).readOnly`)
      }
    )
    if (!refused) await stopNow()
    await s.set(field, good)
  }
  await s.set('model', 'moss')
  await s.set('ratio', 'small')
  for (const value of ['-1', '101', '']) {
    const good = await s.value('cfg')
    await s.set('cfg', value)
    const got = await s.tryRun()
    const refused = !got.queued && (await s.versions()) === before
    await s.finding(
      `refuse-cfg-${value || 'empty'}`,
      refused ? (got.error && got.status ? 'pass' : 'odd') : 'bug',
      `cfg=${JSON.stringify(value)} ${refused ? 'is refused' : 'STARTED A RUN'}`,
      got
    )
    if (!refused) await stopNow()
    await s.set('cfg', good)
  }
  expect(s.bugs().filter((f) => f.id.startsWith('refuse-'))).toEqual([])
})

test('an empty or blank prompt: what Generate does @real-apps', async () => {
  await cheap()
  for (const [id, text] of [
    ['empty', ''],
    ['blank', '  \n\t  ']
  ] as const) {
    await s.set('prompt', text)
    const balance = await s.balanceCents()
    const run = await s.generate({ timeoutMs: 180_000 })
    const used = await s.value('prompt')
    await s.finding(
      `prompt-${id}`,
      run.ok ? 'odd' : 'info',
      run.ok
        ? `A ${id} prompt still ran: the page silently filled in its own example prompt and generated`
        : `A ${id} prompt did not produce a version`,
      { run, promptAfter: used, balanceBefore: balance, recipe: run.ok ? await recipe() : null }
    )
    if (run.ok) await s.saveArt(`prompt-${id}`)
  }
})

test('markup, quotes and template characters in a prompt stay text everywhere it is shown @real-apps', async () => {
  await cheap()
  const nasty =
    `<img src=x onerror="window.__xss='img'"><script>window.__xss='script'</script>` +
    `<svg onload="window.__xss='svg'"> "double" 'single' \`tick\` \\back\\slash {curly} {{double}} ` +
    `\${dollar} %s %d &amp; &lt; </textarea></title> (paren:1.5) [bracket] <lora:none:1> __wild__ {a|b|c}` +
    ` a red apple on a table`
  await s.set('prompt', nasty)
  const run = await s.generate({ timeoutMs: 180_000 })
  const seen = await s.js<{ xss: unknown; injected: number; name: string; title: string }>(`({
    xss: window.__xss ?? null,
    injected: document.querySelectorAll('img[src="x"], svg[onload], script:not([src]):not([type])').length,
    name: document.getElementById('art-name').textContent,
    title: document.getElementById('recipe-text').title
  })`)
  await s.click('board-view')
  await new Promise((resolve) => setTimeout(resolve, 800))
  const board = await s.js<{ xss: unknown; injected: number; cards: number }>(`({
    xss: window.__xss ?? null,
    injected: document.querySelectorAll('#image-board img[src="x"], #image-board svg[onload]').length,
    cards: document.querySelectorAll('#board-images [data-image-id]').length
  })`)
  await s.shot('nasty-board')
  await s.click('image-view')
  await s.finding(
    'prompt-markup-not-executed',
    seen.xss === null && board.xss === null && !seen.injected && !board.injected ? 'pass' : 'bug',
    'Markup in a prompt is never turned into elements or run',
    { seen, board }
  )
  await s.finding(
    'prompt-markup-kept-verbatim',
    !run.ok ? 'bug' : seen.name === nasty && seen.title === nasty ? 'pass' : 'odd',
    run.ok
      ? 'The saved version keeps the prompt character for character'
      : 'The run with special characters failed',
    { run, sent: nasty, name: seen.name, title: seen.title }
  )
  if (run.ok) await s.saveArt('prompt-markup')
  expect(s.bugs().filter((f) => f.id.startsWith('prompt-markup'))).toEqual([])
})

test('Chinese, emoji, right-to-left text and line breaks in a prompt @real-apps', async () => {
  await cheap()
  const mixed =
    '一只戴着红色围巾的柴犬🐕坐在雪地里，背景是富士山\nשלום עולם مرحبا\n\tTabbed line — “curly quotes” ‘and’ ½ ℃ 👩‍👩‍👧‍👦 🇯🇵'
  await s.set('prompt', mixed)
  const run = await s.generate({ timeoutMs: 180_000 })
  const got = run.ok ? await recipe() : null
  await s.finding(
    'prompt-unicode',
    !run.ok ? 'bug' : got?.prompt === mixed ? 'pass' : 'odd',
    run.ok ? 'A multilingual prompt runs and is saved as typed' : 'A multilingual prompt failed',
    { run, sent: mixed, saved: got }
  )
  if (run.ok) await s.saveArt('prompt-unicode')
  expect(s.bugs().filter((f) => f.id === 'prompt-unicode')).toEqual([])
})

test('a 30,000-character prompt @real-apps', async () => {
  await cheap()
  const sentence = 'A lighthouse on a cliff at dusk with waves below and gulls overhead. '
  const long = sentence.repeat(Math.ceil(30_000 / sentence.length)).slice(0, 30_000)
  await s.set('prompt', long)
  const kept = (await s.value('prompt')).length
  const run = await s.generate({ timeoutMs: 240_000 })
  const got = run.ok ? await recipe() : null
  const draft = await s.js<{ local: number; hasLocal: boolean }>(`(() => {
    const key = Object.keys(localStorage).find((k) => k.includes('studio-draft'))
    return { hasLocal: !!key, local: key ? localStorage.getItem(key).length : 0 }
  })()`)
  await s.finding(
    'prompt-30k',
    run.ok
      ? got?.prompt.length === long.length
        ? 'info'
        : 'odd'
      : run.statusIsError && run.status
        ? 'info'
        : 'bug',
    run.ok
      ? `A 30,000-character prompt ran (${run.seconds}s); saved prompt length ${got?.prompt.length}`
      : `A 30,000-character prompt did not run: "${run.status}"`,
    { keptInBox: kept, run, savedLength: got?.prompt.length, draft }
  )
  if (run.ok) await s.saveArt('prompt-30k')
  expect(s.bugs().filter((f) => f.id === 'prompt-30k')).toEqual([])
})

test('seed 0 and the largest seed are used as typed, and a locked seed repeats the same picture @real-apps', async () => {
  await cheap()
  await s.set('prompt', 'A single red cube on a white table, studio light.')
  const shas: Record<string, string[]> = {}
  for (const seed of ['0', '4294967295']) {
    await s.set('seed', seed)
    await s.set('lock-seed', true)
    shas[seed] = []
    for (const round of [1, 2]) {
      const run = await s.generate({ timeoutMs: 180_000 })
      const got = run.ok ? await recipe() : null
      const art = run.ok ? await s.saveArt(`seed-${seed}-run${round}`) : null
      if (art) shas[seed]!.push(art.sha)
      if (round === 1) {
        await s.finding(
          `seed-${seed}-used`,
          !run.ok ? 'bug' : got?.text.endsWith(`Seed ${seed}`) ? 'pass' : 'bug',
          run.ok
            ? `Seed ${seed}: the saved version says "${got?.text}"`
            : `Seed ${seed}: the run failed`,
          { run, saved: got, seedBoxAfter: await s.value('seed') }
        )
      }
    }
    const [first, second] = shas[seed]!
    await s.finding(
      `seed-${seed}-repeatable`,
      first && second ? (first === second ? 'pass' : 'odd') : 'bug',
      first === second
        ? `Seed ${seed} locked: two runs gave the identical picture`
        : `Seed ${seed} locked: two runs with the same prompt, model, size and seed gave different pictures`,
      { shas: shas[seed] }
    )
  }
  expect(s.bugs().filter((f) => f.id.startsWith('seed-'))).toEqual([])
})

test('odd custom sizes: what is asked for and what comes back @real-apps', async () => {
  await cheap()
  await s.set('prompt', 'A single red cube on a white table, studio light.')
  for (const [w, h] of [
    [1000, 1000],
    [513, 767],
    [64, 64],
    [1, 1],
    [2048, 64]
  ] as const) {
    await s.set('ratio', 'custom')
    await s.set('width', w)
    await s.set('height', h)
    const run = await s.generate({ timeoutMs: 180_000 })
    const art = run.ok ? await s.saveArt(`size-${w}x${h}`) : null
    const exact = art?.width === w && art?.height === h
    await s.finding(
      `size-${w}x${h}`,
      run.ok ? (exact ? 'pass' : 'odd') : run.statusIsError && run.status ? 'info' : 'bug',
      run.ok
        ? `Asked ${w} x ${h}, got ${art?.width} x ${art?.height}` +
            (exact ? '' : ' with no note to the user')
        : `Asked ${w} x ${h}: no picture, message "${run.status}"`,
      { run, art, shown: run.ok ? await s.text('dimensions') : '' }
    )
    if (!run.ok) await s.shot(`size-${w}x${h}-failed`)
    await s.waitIdle(60_000).catch(() => {})
  }
  expect(s.bugs().filter((f) => f.id.startsWith('size-'))).toEqual([])
})
