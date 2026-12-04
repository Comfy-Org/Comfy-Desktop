import { test } from '@playwright/test'
import { media, type MediaSpec } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import {
  CATALOG_MEDIA,
  heldTry,
  paidRun,
  paidWanted,
  press,
  shownPrice,
  wait,
  graphOf,
  typesOf
} from './support/realSteps'
import { expectNoBug } from './support/realKnown'

const SKATE_CLIP = CATALOG_MEDIA.skateClip
const SONUS = CATALOG_MEDIA.sonus
const SONUS_SCENE = CATALOG_MEDIA.sonusScene

async function clip(a: RealApp, spec: MediaSpec): Promise<void> {
  await a.chooseFiles('#clipFile', media(spec))
  await wait(5000)
}

const pressed = (a: RealApp, selector: string): Promise<string> =>
  a.js<string>(
    `document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') ?? ''`
  )

test.describe('extend video', () => {
  test.describe.configure({ mode: 'serial' })
  let a: RealApp
  const wanted = paidWanted('EV')

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    a = await openRealApp('extend-video', 'real-ev', { ready: '#go' })
    await a.chooseCloud()
  })
  test.afterAll(async () => {
    await a?.holdRuns(false)
    await a?.close()
  })

  test('@real-apps extend video: price, Turbo and Advanced', async () => {
    await clip(a, { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP })
    await a.set('#model', 'h3')
    await wait(800)
    const p = await shownPrice(a)
    await a.finding(
      'price-not-shown',
      p.shown ? 'pass' : 'odd',
      `Price for MiniMax H3: worked out as "${p.title}", shown on screen: ${p.shown}`,
      p
    )
    await a.set('#steps', '12')
    await a.click('#turbo')
    await wait(800)
    const steps = await a.value('#steps')
    await a.finding(
      'turbo-resets-advanced',
      steps === '12' ? 'pass' : 'odd',
      `Steps set to 12 in Advanced, then Turbo pressed: Steps now "${steps}" with no message`,
      { turbo: await pressed(a, '#turbo') }
    )
    if ((await pressed(a, '#turbo')) === 'false') await a.click('#turbo')
  })

  test('@real-apps extend video: 4K clip, length versus Add', async () => {
    await clip(a, {
      kind: 'clip',
      name: 'uhd-30fps-6s.mp4',
      width: 3840,
      height: 2160,
      seconds: 6,
      fps: 30,
      sound: true
    })
    const rows: Record<string, unknown>[] = []
    for (const add of ['4', '13']) {
      await a.set('#add', add)
      await wait(1200)
      rows.push({
        add,
        selected: await a.text('#trimLength'),
        note: await a.text('#clipNote'),
        status: await a.text('#status')
      })
    }
    await a.note('uhd', rows)
    await a.finding(
      'uhd-selection-shrinks',
      rows[0]!['selected'] !== rows[1]!['selected'] ? 'odd' : 'info',
      `3840 x 2160 30 fps clip: Add 4 s selects "${String(rows[0]!['selected'])}", Add 13 s selects "${String(rows[1]!['selected'])}"`,
      rows
    )
    await a.set('#add', '4')
  })

  test('@real-apps extend video: Pika H3 Flex, 480p, add 4 s', async () => {
    test.skip(!wanted('pika'))
    test.setTimeout(1_200_000)
    await clip(a, { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP })
    await a.set('#model', 'pika')
    await a.set('#quality', '480p')
    await a.set('#add', '4')
    await a.set(
      '#prompt',
      'The skater keeps rolling down the coastal road, then kicks the board up and catches it. Wheels on asphalt, wind.'
    )
    await a.set('#seed', '20261204')
    await wait(1500)
    await paidRun(
      a,
      'ev-pika',
      `Pika H3 Flex 480p, add 4 s to the catalog skate clip (${await a.text('#trimLength')} kept)`
    )
    expectNoBug(a.bugs(), 'run-ev-pika')
  })

  test('@real-apps extend video: H3 Turbo, a clip with no sound', async () => {
    test.skip(!wanted('silent'))
    test.setTimeout(1_200_000)
    await clip(a, {
      kind: 'clip',
      name: 'silent-5s.mp4',
      width: 854,
      height: 480,
      seconds: 5,
      sound: false
    })
    await a.set('#model', 'h3')
    if ((await pressed(a, '#turbo')) === 'false') await a.click('#turbo')
    await a.set('#quality', '480p')
    await a.set('#add', '4')
    await a.set('#prompt', 'The red ball keeps bouncing across the frame.')
    await wait(1500)
    await paidRun(
      a,
      'ev-silent',
      'MiniMax H3 Turbo 480p, add 4 s to a clip that has no sound track'
    )
    expectNoBug(a.bugs(), 'run-ev-silent')
  })

  test('@real-apps extend video: Seedance 2.5, 480p, add 4 s', async () => {
    test.skip(!wanted('seedance'))
    test.setTimeout(1_200_000)
    await clip(a, { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP })
    await a.set('#model', 'seedance')
    await a.set('#quality', '480p')
    await a.set('#add', '4')
    await a.set('#prompt', 'The skater keeps rolling down the coastal road into the sunset.')
    await wait(1500)
    await paidRun(
      a,
      'ev-seedance',
      `Seedance 2.5 480p, add 4 s to the catalog skate clip (${await a.text('#trimLength')} kept)`
    )
    expectNoBug(a.bugs(), 'run-ev-seedance')
  })
})

test.describe('product ads', () => {
  test.describe.configure({ mode: 'serial' })
  let a: RealApp
  const wanted = paidWanted('PA')

  test.beforeAll(async () => {
    test.setTimeout(240_000)
    a = await openRealApp('product-ads', 'real-pa', { ready: '#go' })
    await a.chooseCloud()
  })
  test.afterAll(async () => {
    await a?.holdRuns(false)
    await a?.close()
  })

  const cost = (): Promise<string> => a.text('#cost')

  async function product(spec: MediaSpec): Promise<void> {
    await a.dropFiles('#product .drop', media(spec))
    await wait(3000)
  }

  test('@real-apps product ads: price and shape', async () => {
    await product({ kind: 'url', name: 'sonus.jpg', url: SONUS })
    await a.set('#model', 'Seedance 2.5')
    await a.set('#length', '6')
    await wait(2000)
    const tall = await cost()
    await press(a, '#ratio [data-ratio="16:9"]')
    await wait(2000)
    const wide = await cost()
    await a.set('#length', '7')
    await wait(1500)
    await a.set('#length', '6')
    await wait(2000)
    const wideAgain = await cost()
    await a.finding(
      'price-and-shape',
      'info',
      `Seedance 2.5, 6 s: price shown "${tall}" at 9:16; after picking 16:9 "${wide}"; after changing Length away and back "${wideAgain}"`,
      { tall, wide, wideAgain }
    )
  })

  test('@real-apps product ads: a sample tile replaces what was typed', async () => {
    await a.set('#direction', 'Slow and moody, warm gold light, drifting petals')
    const before = await a.value('#direction')
    const clicked = await a.js<boolean>(`(() => {
      const b = document.querySelector('#product [data-sample], #product .sample, #product .samples button')
      if (!b) return false
      b.setAttribute('data-e2e-sample', '1')
      return true
    })()`)
    if (clicked) await a.click('[data-e2e-sample="1"]')
    await wait(2500)
    const after = await a.value('#direction')
    await a.finding(
      'sample-wipes-direction',
      clicked && before && !after ? 'odd' : 'info',
      clicked
        ? `Direction "${before}" before picking a sample product, "${after}" after`
        : 'No sample tile found to click',
      { clicked }
    )
  })

  test('@real-apps product ads: a hidden own prompt skips the writer', async () => {
    await product({ kind: 'url', name: 'sonus.jpg', url: SONUS })
    await a.set('#model', 'MiniMax H3 + Pika H3 Flex')
    await a.set('#length', '5')
    await a.set('#direction', 'Bright beach picnic, playful, many quick cuts')
    await a.set('#shots', '4')
    await a.js(`document.getElementById('advBox').open = true`)
    await a.set(
      '#ownPrompt',
      'A speaker on a stone plinth in a dark studio. Slow push in. Deep bass hum.'
    )
    await a.js(`document.getElementById('advBox').open = false`)
    const tried = await heldTry(a)
    const g = graphOf(tried.body)
    const writer = typesOf(g).some((t) => /TextGenerate/.test(t))
    await a.finding(
      'own-prompt-overrides',
      !writer ? 'odd' : 'pass',
      `With text left in the closed Advanced > Prompt box, Generate ${writer ? 'still runs the writer' : 'skips the writer and films that text directly'}; the Direction ("Bright beach picnic…") and Shots (4) are not used, with nothing on screen saying so`,
      { types: typesOf(g), status: tried.status }
    )
    await a.js(`document.getElementById('advBox').open = true`)
    await a.set('#ownPrompt', '')
    await a.js(`document.getElementById('advBox').open = false`)
  })

  test('@real-apps product ads: a photo just over 20 MB', async () => {
    await product({ kind: 'picture', name: 'big.png', width: 2600, height: 2600, look: 'noise' })
    await a.finding(
      'photo-size-message',
      'info',
      `A 2600 x 2600 noise PNG: "${await a.text('#status')}"`
    )
  })

  test('@real-apps product ads: cheapest ad, H3 + Pika, 5 s, square', async () => {
    test.skip(!wanted('h3'))
    test.setTimeout(1_800_000)
    await a.reopen()
    await a.chooseCloud()
    await product({ kind: 'url', name: 'sonus.jpg', url: SONUS })
    await a.set('#model', 'MiniMax H3 + Pika H3 Flex')
    await a.set('#length', '5')
    await a.set('#shots', '2')
    await press(a, '#ratio [data-ratio="1:1"]')
    await a.set('#direction', '')
    await wait(2000)
    const shown = await cost()
    await paidRun(
      a,
      'pa-h3',
      `MiniMax H3 + Pika H3 Flex, 5 s, 2 shots, 1:1, catalog SONUS speaker photo (price shown "${shown}")`,
      { timeoutMs: 1_500_000 }
    )
    await a.note(
      'pa-h3-card',
      await a.js(`document.querySelector('#history .card')?.innerText ?? ''`)
    )
    expectNoBug(a.bugs(), 'run-pa-h3')
  })

  test('@real-apps product ads: Seedance 2.5, 4 s, two photos', async () => {
    test.skip(!wanted('seedance'))
    test.setTimeout(1_800_000)
    await a.reopen()
    await a.chooseCloud()
    await product({ kind: 'url', name: 'sonus.jpg', url: SONUS })
    await a.dropFiles('#more .drop', media({ kind: 'url', name: 'scene.jpg', url: SONUS_SCENE }))
    await wait(3000)
    await a.set('#model', 'Seedance 2.5')
    await a.set('#length', '4')
    await a.set('#shots', '2')
    await wait(2000)
    const shown = await cost()
    await paidRun(
      a,
      'pa-seedance',
      `Seedance 2.5, 4 s, 2 shots, 9:16, catalog SONUS photos (price shown "${shown}")`,
      { timeoutMs: 1_500_000 }
    )
    await a.note(
      'pa-seedance-card',
      await a.js(`document.querySelector('#history .card')?.innerText ?? ''`)
    )
    expectNoBug(a.bugs(), 'run-pa-seedance')
  })
})
