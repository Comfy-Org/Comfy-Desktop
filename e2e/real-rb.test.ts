import { test } from '@playwright/test'
import { media } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import {
  CATALOG_MEDIA,
  clickText,
  heldTry,
  loadFiles,
  paidRun,
  paidWanted,
  shownPrice,
  wait
} from './support/realSteps'
import { expectNoBug } from './support/realKnown'

let a: RealApp
const wanted = paidWanted('RB')
const TIGER = CATALOG_MEDIA.tiger
const SAMURAI = CATALOG_MEDIA.samurai
const REMOVE = '[data-media-remove], #fileField button[aria-label*="Remove"]'

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(240_000)
  a = await openRealApp('remove-background', 'real-rb', { ready: '#go' })
  await a.chooseCloud()
})

test.afterAll(async () => {
  await a?.holdRuns(false)
  await a?.close()
})

async function trimTo(seconds: 'min'): Promise<string> {
  if (seconds === 'min') {
    await a.js(`document.getElementById('trimTo')?.focus()`)
    await a.press('Home')
    await wait(800)
  }
  return a.text('#clipNote')
}

test('@real-apps remove background: price on the button', async () => {
  await loadFiles(a, [{ kind: 'url', name: 'tiger.jpg', url: TIGER }], { remove: REMOVE })
  await a.set('#picModel-birefnet', true)
  await wait(1500)
  const p = await shownPrice(a)
  await a.finding(
    'price-not-shown',
    p.shown ? 'pass' : 'odd',
    `Price for a BiRefNet picture: worked out as "${p.title}", shown on screen: ${p.shown}`,
    p
  )
})

test('@real-apps remove background: examples made with a model the app no longer offers', async () => {
  await clickText(a, '[role="tab"], .ds-tab', 'Examples')
  await wait(1500)
  const used = await a.js<boolean>(`(() => {
    const b = document.querySelector('[data-example-id="tiger-bria"] [data-example-use]')
    if (!b) return false
    b.setAttribute('data-e2e-use', '1')
    return true
  })()`)
  if (used)
    await a.js(
      `(() => { const b = document.querySelector('[data-e2e-use="1"]'); b.scrollIntoView({ block: 'center' }); b.click(); return true })()`
    )
  await wait(3000)
  const picked = await a.js<string[]>(
    `[...document.querySelectorAll('#picModelBox input:checked, #methodBox input:checked')].map((i) => i.id)`
  )
  await a.shot('example-tiger')
  await a.finding(
    'example-model-mismatch',
    'odd',
    `The picture examples say they were made with Bria ("Comfy Cloud, Bria RMBG 3.0"), which the picture models no longer include; Use on "tiger-bria" leaves ${picked.join(', ') || 'nothing'} selected, so the result will not match the example`,
    { used, picked, status: await a.text('#status') }
  )
  await clickText(a, '[role="tab"], .ds-tab', 'Create')
})

test('@real-apps remove background: Bria picks the longest part of a long clip', async () => {
  await loadFiles(
    a,
    [{ kind: 'clip', name: 'short-3s.mp4', width: 320, height: 180, seconds: 3, fps: 10 }],
    { remove: REMOVE }
  )
  await a.set('#method-bria', true)
  await wait(800)
  await loadFiles(
    a,
    [{ kind: 'clip', name: 'long-70s.mp4', width: 320, height: 180, seconds: 70, fps: 10 }],
    { remove: REMOVE }
  )
  await wait(2000)
  const note = await a.text('#clipNote')
  const p = await shownPrice(a)
  await a.shot('bria-long')
  await a.finding(
    'bria-longest-span',
    /60/.test(note) ? 'odd' : 'info',
    `With Bria chosen, a 70 s clip arrives with "${note}" selected; the price worked out is "${p.title}" and is not shown`,
    { note, p }
  )
})

test('@real-apps remove background: a text file dropped in', async () => {
  await a.dropFiles(
    '#drop',
    media({ kind: 'junk', name: 'notes.txt', type: 'text/plain', bytes: 2000 })
  )
  await wait(2500)
  await a.finding(
    'drop-text-file',
    'info',
    `A .txt file dropped on the picker: status "${await a.text('#status')}", file info "${await a.text('#fileInfo')}"`
  )
})

test('@real-apps remove background: BiRefNet picture', async () => {
  test.skip(!wanted('birefnet'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'url', name: 'tiger.jpg', url: TIGER }], { remove: REMOVE })
  await a.set('#picModel-birefnet', true)
  await wait(1500)
  await paidRun(a, 'birefnet', 'BiRefNet on the catalog tiger picture (1600 x 904)')
  expectNoBug(a.bugs(), 'run-birefnet')
})

test('@real-apps remove background: RMBG 3.0 picture', async () => {
  test.skip(!wanted('rmbg'))
  test.setTimeout(900_000)
  await a.set('#picModel-rmbg3', true)
  await wait(1500)
  await paidRun(a, 'rmbg', 'RMBG 3.0 on the catalog tiger picture (1600 x 904)')
  expectNoBug(a.bugs(), 'run-rmbg')
})

test('@real-apps remove background: 1 x 1 picture', async () => {
  test.skip(!wanted('tiny'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'picture', name: 'one.png', width: 1, height: 1 }], {
    remove: REMOVE
  })
  await a.set('#picModel-birefnet', true)
  await wait(1500)
  const tried = await heldTry(a)
  await a.finding(
    'tiny-accepted',
    tried.sent ? 'odd' : 'pass',
    `A 1 x 1 picture: Remove background ${tried.sent ? 'sends a run' : `is refused: "${tried.status}"`}`
  )
  if (tried.sent) await paidRun(a, 'tiny', 'BiRefNet on a 1 x 1 picture')
  expectNoBug(a.bugs(), 'run-tiny')
})

test('@real-apps remove background: BiRefNet video, 1 s', async () => {
  test.skip(!wanted('video'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'url', name: 'samurai.mp4', url: SAMURAI }], { remove: REMOVE })
  await a.set('#method-birefnet', true)
  const note = await trimTo('min')
  await paidRun(a, 'video', `BiRefNet on the catalog samurai clip, ${note}`)
  expectNoBug(a.bugs(), 'run-video')
})

test('@real-apps remove background: Bria video, see-through, 1 s', async () => {
  test.skip(!wanted('bria'))
  test.setTimeout(900_000)
  await a.set('#method-bria', true)
  await a.set('#bg-transparent', true)
  const note = await trimTo('min')
  await paidRun(a, 'bria', `Bria on the catalog samurai clip, see-through, ${note}`)
  expectNoBug(a.bugs(), 'run-bria')
})
