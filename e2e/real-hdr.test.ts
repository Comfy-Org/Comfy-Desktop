import { test } from '@playwright/test'
import { openRealApp, type RealApp } from './support/realApp'
import {
  CATALOG_MEDIA,
  loadFiles,
  paidRun,
  paidWanted,
  shownPrice,
  wait
} from './support/realSteps'
import { expectKnownBug, expectNoBug } from './support/realKnown'

let a: RealApp
const wanted = paidWanted('HDR')
const LAMP = CATALOG_MEDIA.lamp
const CAR = CATALOG_MEDIA.burningCar
const REMOVE = '[data-media-remove], #fileField button[aria-label*="Remove"]'

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(240_000)
  a = await openRealApp('sdr-to-hdr', 'real-hdr', { ready: '#go' })
  await a.chooseCloud()
})

test.afterAll(async () => {
  await a?.holdRuns(false)
  await a?.close()
})

async function shortest(): Promise<string> {
  await a.js(`document.getElementById('trimTo')?.focus()`)
  await a.press('Home')
  await wait(800)
  return a.text('#clipNote, .trim-note')
}

test('@real-apps sdr to hdr: price on the button', async () => {
  await loadFiles(a, [{ kind: 'url', name: 'lamp.png', url: LAMP }], { remove: REMOVE })
  await wait(1500)
  const p = await shownPrice(a)
  const help = await a.js<string>(`document.body.innerText.match(/price[^.]*\\./i)?.[0] ?? ''`)
  await a.finding(
    'price-not-shown',
    p.shown ? 'pass' : 'odd',
    `Price for a picture: worked out as "${p.title}", shown on screen: ${p.shown}${help ? `; the page says "${help}"` : ''}`,
    p
  )
})

test('@real-apps sdr to hdr: ProRes stays ticked for the next video', async () => {
  await loadFiles(
    a,
    [{ kind: 'clip', name: 'first-2s.mp4', width: 640, height: 360, seconds: 2 }],
    { remove: REMOVE }
  )
  const shown = await a.visible('#prores')
  if (shown) await a.set('#prores', true)
  const p1 = await shownPrice(a)
  await loadFiles(
    a,
    [{ kind: 'clip', name: 'second-10s.mp4', width: 640, height: 360, seconds: 10 }],
    { remove: REMOVE }
  )
  const still = await a.js<boolean>(`!!document.getElementById('prores')?.checked`)
  const p2 = await shownPrice(a)
  await a.finding(
    'prores-carried',
    still ? 'odd' : 'pass',
    `ProRes ticked for one clip ${still ? 'stays ticked' : 'is cleared'} when another clip is imported (estimate "${p1.title}" then "${p2.title}", not shown on screen)`,
    { shown, p1, p2 }
  )
  if (shown) await a.set('#prores', false)
})

test('@real-apps sdr to hdr: picture, Normal', async () => {
  test.skip(!wanted('picture'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'url', name: 'lamp.png', url: LAMP }], { remove: REMOVE })
  await a.set('#bright-normal', true)
  await wait(1500)
  await paidRun(a, 'picture', 'Catalog lamp picture (1344 x 768), Normal brightness')
  const card = await a.js<Record<string, unknown>>(`(() => {
    const card = document.querySelector('#history .card, .card')
    return {
      images: [...(card?.querySelectorAll('img') ?? [])].map((i) => ({ src: i.currentSrc.slice(0, 40), w: i.naturalWidth, h: i.naturalHeight })),
      downloads: [...(card?.querySelectorAll('button, a') ?? [])].map((b) => (b.innerText || b.getAttribute('aria-label') || '').trim()).filter(Boolean)
    }
  })()`)
  await a.note('picture-card', card)
  expectNoBug(a.bugs(), 'run-picture')
})

test('@real-apps sdr to hdr: video, 1 s', async () => {
  test.skip(!wanted('video'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'url', name: 'car.mp4', url: CAR }], { remove: REMOVE })
  const note = await shortest()
  await paidRun(a, 'video', `Catalog burning-car clip (1280 x 720), ${note}`)
  expectNoBug(a.bugs(), 'run-video')
})

test('@real-apps sdr to hdr: odd-sized video, 1 s', async () => {
  test.skip(!wanted('odd'))
  expectKnownBug('real-hdr', 'run-odd')
  test.setTimeout(900_000)
  await loadFiles(
    a,
    [
      {
        kind: 'clip',
        name: 'odd-641x361.webm',
        width: 641,
        height: 361,
        seconds: 2,
        format: 'webm'
      }
    ],
    { remove: REMOVE }
  )
  const note = await shortest()
  await paidRun(a, 'odd', `A 641 x 361 WebM clip, ${note}`)
  expectNoBug(a.bugs(), 'run-odd')
})

test('@real-apps sdr to hdr: video with ProRes, 1 s', async () => {
  test.skip(!wanted('prores'))
  test.setTimeout(900_000)
  await loadFiles(a, [{ kind: 'url', name: 'car.mp4', url: CAR }], { remove: REMOVE })
  const note = await shortest()
  await a.set('#prores', true)
  await wait(1000)
  await paidRun(a, 'prores', `Catalog burning-car clip with Save in ProRes, ${note}`)
  await a.set('#prores', false)
  expectNoBug(a.bugs(), 'run-prores')
})
