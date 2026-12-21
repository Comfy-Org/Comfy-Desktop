import { test } from '@playwright/test'
import { media, type MediaSpec } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import {
  CATALOG_MEDIA,
  clickText,
  paidRun,
  paidWanted,
  press,
  wait,
  type PaidOutcome
} from './support/realSteps'
import { expectKnownBug, expectNoBug } from './support/realKnown'

let a: RealApp
const COWBOY = CATALOG_MEDIA.cowboy
const wanted = paidWanted('EP')

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(240_000)
  a = await openRealApp('extend-picture', 'real-ep', { ready: '#go' })
  await a.chooseCloud()
})

test.afterAll(async () => {
  await a?.holdRuns(false)
  await a?.close()
})

async function picture(spec: MediaSpec): Promise<void> {
  const files = await a.makeFiles(media(spec))
  if (await a.visible('#drop')) await a.pickFiles('#drop .drop-hint', files)
  else await a.pickFiles('#replacePic', files)
  await wait(2500)
}

async function ratio(text: string): Promise<boolean> {
  await press(a, '#ratioOpen')
  await wait(500)
  return clickText(a, '#ratioPop .model-item', text)
}

async function model(text: string): Promise<boolean> {
  await press(a, '#modelOpen')
  await wait(500)
  return clickText(a, '#modelPop .model-item', text)
}

async function frame(): Promise<Record<string, unknown>> {
  return a.js(`(() => {
    return {
      meta: document.getElementById('picMeta')?.innerText,
      size: [...document.querySelectorAll('.fr-size')].map((x) => x.innerText).filter(Boolean),
      note: [...document.querySelectorAll('.fe-note')].filter((x) => x.innerText.trim()).map((x) => x.className + ': ' + x.innerText.trim()),
      status: document.getElementById('status')?.innerText,
      price: document.getElementById('goPrice')?.title,
      go: document.getElementById('go')?.disabled
    }
  })()`)
}

async function tryGo(): Promise<{ status: string; sent: number }> {
  await a.holdRuns(true)
  const since = Date.now()
  await a.click('#go')
  await wait(3000)
  const sent = (await a.submits(since)).length
  await a.holdRuns(false)
  return { status: await a.text('#status'), sent }
}

test('@real-apps extend picture: tiny and thin pictures', async () => {
  await picture({ kind: 'picture', name: 'tiny-8.png', width: 8, height: 8 })
  const tiny = await frame()
  await a.finding('tiny-picture', 'pass', `8 x 8 picture: "${String(tiny['status'])}"`, tiny)
  await picture({ kind: 'picture', name: 'strip-8000x400.png', width: 8000, height: 400 })
  const strip = await frame()
  const got = await tryGo()
  await a.shot('strip')
  await a.finding(
    'thin-picture-shrunk-then-blocked',
    got.sent === 0 && String(strip['meta']).includes('205') ? 'odd' : 'info',
    `8000 x 400 picture loads as "${String(strip['meta'])}" (over the 256 px rule after shrinking), frame note ${JSON.stringify(strip['note'])}; pressing Extend: "${got.status}", runs sent ${got.sent}`,
    { strip, got }
  )
  expectNoBug(a.bugs(), 'tiny-picture')
  expectNoBug(a.bugs(), 'thin-picture-shrunk-then-blocked')
})

test('@real-apps extend picture: same shape at 1x', async () => {
  await picture({ kind: 'picture', name: 'wide-1600x900.png', width: 1600, height: 900 })
  await ratio('Original')
  const f = await frame()
  const got = await tryGo()
  await a.finding(
    'same-shape-refused',
    got.sent === 0 ? 'pass' : 'bug',
    `1600 x 900 picture with ratio Original at 1x: note ${JSON.stringify(f['note'])}; Extend: "${got.status}", runs sent ${got.sent}`,
    { f, got }
  )
  expectNoBug(a.bugs(), 'same-shape-refused')
})

test('@real-apps extend picture: result size and the original', async () => {
  const rows: Record<string, unknown>[] = []
  for (const [w, h, shape, size] of [
    [1000, 750, '3:4', '1k'],
    [4000, 3000, '16:9', '1k'],
    [300, 400, '16:9', '2k']
  ] as const) {
    await picture({
      kind: 'picture',
      name: `pic-${w}x${h}.jpg`,
      width: w,
      height: h,
      type: 'image/jpeg'
    })
    await ratio(shape)
    await a.set(`#size-${size}`, true)
    await wait(800)
    rows.push({ input: `${w} x ${h}`, shape, res: size, ...(await frame()) })
  }
  await a.note('sizes', rows)
  await a.shot('sizes')
  await a.finding(
    'original-rescaled',
    'odd',
    `Result size follows Resolution, not the picture: ${rows.map((r) => `${String(r['input'])} at ${String(r['shape'])} ${String(r['res'])} -> ${String((r['size'] as string[])[0])}`).join('; ')}`,
    rows
  )
})

test('@real-apps extend picture: prompt kept for the next picture', async () => {
  await picture({ kind: 'picture', name: 'first.png', width: 1024, height: 768 })
  await a.set('#prompt', 'A snowy pine forest at dusk around the scene.')
  await picture({ kind: 'picture', name: 'second.png', width: 768, height: 1024, look: 'flat' })
  const kept = await a.value('#prompt')
  await a.finding(
    'prompt-kept-for-new-picture',
    kept ? 'odd' : 'pass',
    kept
      ? `Importing another picture keeps the prompt written for the previous one ("${kept.slice(0, 50)}"); with a prompt in the box the app skips describing the new picture`
      : 'The prompt is cleared for a new picture'
  )
  await a.set('#prompt', '')
})

test('@real-apps extend picture: price on the button', async () => {
  await model('Qwen')
  await ratio('16:9')
  await a.set('#size-1k', true)
  await wait(1500)
  const p = await a.js<Record<string, unknown>>(`(() => {
    const p = document.getElementById('goPrice')
    const r = p?.getBoundingClientRect()
    return { text: p?.textContent?.trim(), title: p?.title, shown: !!r && r.width > 0 }
  })()`)
  await a.finding(
    'price-not-shown',
    p['shown'] ? 'pass' : 'odd',
    `Price for Qwen 1K: worked out as "${String(p['title'])}", shown on screen: ${String(p['shown'])}`,
    p
  )
})

async function extendRun(
  id: string,
  setup: () => Promise<void>,
  label: string
): Promise<PaidOutcome> {
  await setup()
  const planned = await frame()
  return paidRun(a, id, `${label}; planned ${JSON.stringify(planned['size'])}`)
}

test('@real-apps extend picture: Qwen 1K, tall', async () => {
  test.skip(!wanted('qwen'))
  test.setTimeout(900_000)
  await extendRun(
    'qwen',
    async () => {
      await picture({ kind: 'url', name: 'cowboy.jpg', url: COWBOY })
      await model('Qwen')
      await ratio('9:16')
      await a.set('#size-1k', true)
      await a.set('#count-1', true)
      await a.set('#prompt', '')
      await wait(1500)
    },
    'Qwen Image 2.1, 1K, 9:16, the catalog cowboy picture, empty prompt'
  )
  expectNoBug(a.bugs(), 'run-qwen')
})

test('@real-apps extend picture: MiniMax H3, two pictures', async () => {
  test.skip(!wanted('h3'))
  expectKnownBug('real-ep', 'run-h3')
  test.setTimeout(900_000)
  await extendRun(
    'h3',
    async () => {
      await model('MiniMax')
      await ratio('1:1')
      await a.set('#size-1k', true)
      await a.set('#count-2', true)
      await a.set('#prompt', 'An old wooden ranch house and dusty yard around him.')
      await wait(1500)
    },
    'MiniMax H3 Image, 1K, 1:1, 2 pictures, with a prompt'
  )
  expectNoBug(a.bugs(), 'run-h3')
})

test('@real-apps extend picture: Ideogram', async () => {
  test.skip(!wanted('ideogram'))
  test.setTimeout(900_000)
  await extendRun(
    'ideogram',
    async () => {
      await picture({ kind: 'url', name: 'cowboy.jpg', url: COWBOY })
      await model('Ideogram')
      await ratio('9:16')
      await a.set('#size-1k', true)
      await a.set('#count-1', true)
      await a.set('#prompt', '')
      await wait(1500)
    },
    'Ideogram Precise Edit, 1K, 9:16, the catalog cowboy picture, empty prompt'
  )
  expectNoBug(a.bugs(), 'run-ideogram')
})

test('@real-apps extend picture: see-through picture', async () => {
  test.skip(!wanted('alpha'))
  expectKnownBug('real-ep', 'alpha-kept')
  test.setTimeout(900_000)
  const out = await extendRun(
    'alpha',
    async () => {
      await picture({
        kind: 'picture',
        name: 'see-through.png',
        width: 1024,
        height: 1024,
        look: 'see-through'
      })
      await model('Qwen')
      await ratio('16:9')
      await a.set('#size-1k', true)
      await a.set('#count-1', true)
      await a.set('#prompt', 'A plain studio backdrop.')
      await wait(1500)
    },
    'Qwen 1K 16:9 from a PNG that is see-through apart from a red figure'
  )
  const clear = (field: string): number =>
    Number(
      (out.files.find((f) => f.field === field)?.probe as { seeThrough?: number } | null)
        ?.seeThrough ?? 0
    )
  const input = clear('input')
  const result = clear('pictures.0')
  await a.finding(
    'alpha-kept',
    input > 0 && result === 0 ? 'bug' : 'pass',
    `A picture that is ${Math.round(input * 100)}% see-through comes back ${Math.round(result * 100)}% see-through`,
    { input, result }
  )
  expectNoBug(a.bugs(), 'run-alpha')
  expectNoBug(a.bugs(), 'alpha-kept')
})
