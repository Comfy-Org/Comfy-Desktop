import { test } from '@playwright/test'
import { media, type MediaSpec } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import {
  CATALOG_MEDIA,
  clickText,
  heldTry,
  paidRun,
  paidWanted,
  shownPrice,
  wait,
  graphOf,
  inputsMatching,
  nodesOf,
  textsOf
} from './support/realSteps'
import { expectKnownBug, expectNoBug } from './support/realKnown'

const SKATE_CLIP = CATALOG_MEDIA.skateClip
const SKATER = CATALOG_MEDIA.skater
const SUITCASE_CLIP = CATALOG_MEDIA.suitcaseClip
const SUITCASE = CATALOG_MEDIA.suitcase

async function clip(a: RealApp, spec: MediaSpec): Promise<void> {
  await a.chooseFiles('#clipFile', media(spec))
  await wait(4000)
}

async function pictures(a: RealApp, specs: MediaSpec[]): Promise<void> {
  await a.dropFiles('#refs .drop', media(...specs))
  await wait(3000)
}

async function span(a: RealApp, extraTenths: number): Promise<string> {
  await a.js(`document.getElementById('trimTo')?.focus()`)
  await a.press('Home')
  for (let i = 0; i < extraTenths; i++) await a.press('Right')
  await wait(800)
  return a.text('#trimLength')
}

async function useExample(a: RealApp, id: string): Promise<boolean> {
  await clickText(a, '[role="tab"], .ds-tab', 'Examples')
  await wait(1500)
  const found = await a.js<boolean>(`(() => {
    const b = document.querySelector('[data-example-id=${JSON.stringify(id)}] [data-example-use]')
    if (!b) return false
    b.setAttribute('data-e2e-use', '1')
    return true
  })()`)
  if (found)
    await a.js(
      `(() => { const b = document.querySelector('[data-e2e-use="1"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true })()`
    )
  await wait(6000)
  return found
}

test.describe('character swap', () => {
  test.describe.configure({ mode: 'serial' })
  let a: RealApp
  const wanted = paidWanted('CS')

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    a = await openRealApp('character-swap', 'real-cs', { ready: '#go' })
    await a.chooseCloud()
  })
  test.afterAll(async () => {
    await a?.holdRuns(false)
    await a?.close()
  })

  test('@real-apps character swap: price and empty prompt', async () => {
    await clip(a, { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP })
    await pictures(a, [{ kind: 'url', name: 'skater.png', url: SKATER }])
    const p = await shownPrice(a)
    await a.finding(
      'no-price',
      'odd',
      `No price anywhere before a run (the page has no price element: "${p.title}")`,
      p
    )
    await a.set('#prompt', '')
    const tried = await heldTry(a)
    const sentPrompt =
      textsOf(graphOf(tried.body)).find((s) => /@?video|person|replace/i.test(s)) ?? ''
    await a.finding(
      'empty-prompt-refilled',
      tried.sent ? 'odd' : 'pass',
      tried.sent
        ? `Prompt emptied, Generate still sends a run: the box is refilled with "${await a.value('#prompt')}" and the run carries "${sentPrompt.slice(0, 80)}"; the "Say what to do." check never fires`
        : `Empty prompt refused: "${tried.status}"`,
      { tried: { ...tried, body: undefined } }
    )
  })

  test('@real-apps character swap: three pictures, prompt names one', async () => {
    await a.set('#prompt', 'Replace the person in @video1 with the person in @image1.')
    await pictures(a, [
      { kind: 'picture', name: 'second.png', width: 768, height: 1024 },
      { kind: 'picture', name: 'third.png', width: 768, height: 1024, look: 'flat' }
    ])
    const fields = await a.js<number>(`document.querySelectorAll('#refs .media-field').length`)
    const tried = await heldTry(a)
    const g = graphOf(tried.body)
    const images = nodesOf(g, /^LoadImage/)
    await a.finding(
      'extra-pictures-dropped',
      fields >= 3 && images.length < fields ? 'odd' : 'pass',
      `${fields} pictures added, prompt names only @image1: the run sent uses ${images.length} of them (${images.map((n) => String(n.inputs['image'])).join(', ')}), with no message that the others are ignored`,
      { images, status: tried.status }
    )
  })

  test('@real-apps character swap: Seedance length rounding', async () => {
    await a.set('#models', 'seedance')
    await wait(1000)
    const shown = await span(a, 5)
    const tried = await heldTry(a)
    const g = graphOf(tried.body)
    await a.finding(
      'seedance-duration-rounded',
      'info',
      `Span "${shown}" is sent as ${JSON.stringify(inputsMatching(g, /duration|length/i))}`,
      { status: tried.status }
    )
  })

  test('@real-apps character swap: Wan 3.0, 480p, 2 s', async () => {
    test.skip(!wanted('wan'))
    test.setTimeout(1_200_000)
    await a.reopen()
    await a.chooseCloud()
    await clip(a, { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP })
    await pictures(a, [{ kind: 'url', name: 'skater.png', url: SKATER }])
    await a.set('#models', 'wan3')
    await a.set('#quality', '480p')
    const shown = await span(a, 0)
    await a.set('#seed', '20261204')
    await paidRun(
      a,
      'cs-wan',
      `Wan 3.0 480p, ${shown}, catalog skate clip and the catalog woman picture`
    )
    expectNoBug(a.bugs(), 'run-cs-wan')
  })

  test('@real-apps character swap: Pika H3 Flex on Comfy Cloud', async () => {
    test.skip(!wanted('pika'))
    test.setTimeout(1_200_000)
    await a.set('#models', 'h3pika')
    await a.set('#quality', '480p')
    await wait(1000)
    const shown = await span(a, 0)
    await paidRun(a, 'cs-pika', `Pika H3 Flex 480p on Comfy Cloud, ${shown}`)
    expectNoBug(a.bugs(), 'run-cs-pika')
  })

  test('@real-apps character swap: Seedance 2.5 from an example', async () => {
    test.skip(!wanted('seedance'))
    test.setTimeout(1_200_000)
    await a.reopen()
    await a.chooseCloud()
    const used = await useExample(a, 'skate-kai')
    await clickText(a, '[role="tab"], .ds-tab', 'Create')
    await a.set('#quality', '480p')
    const shown = await span(a, 0)
    await paidRun(
      a,
      'cs-seedance',
      `Seedance 2.5 480p, ${shown}, from the example "Skating a coastal road" (Use clicked: ${used})`
    )
    expectNoBug(a.bugs(), 'run-cs-seedance')
  })
})

test.describe('product swap', () => {
  test.describe.configure({ mode: 'serial' })
  let a: RealApp
  const wanted = paidWanted('PS')

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    a = await openRealApp('product-swap', 'real-ps', { ready: '#go' })
    await a.chooseCloud()
  })
  test.afterAll(async () => {
    await a?.holdRuns(false)
    await a?.close()
  })

  test('@real-apps product swap: new clip span and price', async () => {
    await clip(a, {
      kind: 'clip',
      name: 'twenty-seconds.mp4',
      width: 640,
      height: 360,
      seconds: 20,
      fps: 12
    })
    const selected = await a.text('#trimLength')
    const p = await shownPrice(a)
    await a.finding(
      'new-clip-longest-span',
      /15/.test(selected) ? 'odd' : 'pass',
      `A new 20 s clip starts with "${selected}" (the longest and most expensive span); estimate worked out as "${p.title}", shown on screen: ${p.shown}`,
      p
    )
    await pictures(a, [{ kind: 'url', name: 'suitcase.png', url: SUITCASE }])
    await a.set('#prompt', '')
    const tried = await heldTry(a)
    await a.finding(
      'empty-prompt',
      tried.sent ? 'bug' : 'pass',
      `Empty prompt: "${tried.status}", runs sent ${tried.sent}`
    )
    expectNoBug(a.bugs(), 'empty-prompt')
  })

  test('@real-apps product swap: H3 + Pika from an example', async () => {
    test.skip(!wanted('example'))
    test.setTimeout(1_200_000)
    await a.reopen()
    await a.chooseCloud()
    const used = await useExample(a, 'pink-suitcase')
    await clickText(a, '[role="tab"], .ds-tab', 'Create')
    const names = await a.js<string[]>(
      `[...document.querySelectorAll('#refs .media-field .label, #clipInfo, #clipNote')].map((x) => x.innerText)`
    )
    await a.set('#model', 'h3pika')
    await a.set('#quality', '480p')
    const shown = await span(a, 0)
    await paidRun(
      a,
      'ps-h3',
      `MiniMax H3 + Pika H3 Flex 480p, ${shown}, from the example "Swap the suitcase" (Use clicked: ${used}; ${names.join(' | ')})`
    )
    expectNoBug(a.bugs(), 'run-ps-h3')
  })

  test('@real-apps product swap: H3 + Pika with a silent clip', async () => {
    test.skip(!wanted('silent'))
    test.setTimeout(1_200_000)
    await a.reopen()
    await a.chooseCloud()
    await clip(a, {
      kind: 'clip',
      name: 'silent-6s.mp4',
      width: 768,
      height: 432,
      seconds: 6,
      sound: false
    })
    await pictures(a, [{ kind: 'url', name: 'suitcase.png', url: SUITCASE }])
    await a.set('#prompt', 'Replace the red ball in @video1 with the suitcase in @image1.')
    await a.set('#model', 'h3pika')
    await a.set('#quality', '480p')
    const shown = await span(a, 0)
    await paidRun(
      a,
      'ps-silent',
      `MiniMax H3 + Pika H3 Flex 480p, ${shown}, a clip with no sound track`
    )
    expectNoBug(a.bugs(), 'run-ps-silent')
  })

  test('@real-apps product swap: Seedance 2.5 Flash', async () => {
    test.skip(!wanted('flash'))
    expectKnownBug('real-ps', 'flash-sound')
    test.setTimeout(1_200_000)
    await a.reopen()
    await a.chooseCloud()
    await clip(a, { kind: 'url', name: 'suitcase.mp4', url: SUITCASE_CLIP })
    await pictures(a, [{ kind: 'url', name: 'suitcase.png', url: SUITCASE }])
    await a.set('#model', 'flash')
    await a.set('#quality', '480p')
    const shown = await span(a, 0)
    const out = await paidRun(
      a,
      'ps-flash',
      `Seedance 2.5 Flash 480p, ${shown}, catalog suitcase clip and picture`
    )
    const sound = (field: string): boolean =>
      !!(out.files.find((f) => f.field === field)?.probe as { audio?: unknown } | null)?.audio
    await a.finding(
      'flash-sound',
      sound('source') && !sound('result') ? 'bug' : 'pass',
      `Source clip has sound: ${sound('source')}; result has sound: ${sound('result')}`
    )
    expectNoBug(a.bugs(), 'run-ps-flash')
    expectNoBug(a.bugs(), 'flash-sound')
  })
})
