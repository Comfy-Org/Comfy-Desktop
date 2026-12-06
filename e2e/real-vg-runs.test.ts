import { test } from '@playwright/test'
import { media } from './support/realMedia'
import { openRealApp, type RealApp } from './support/realApp'
import { CATALOG_MEDIA, paidRun, press, wait } from './support/realSteps'

let a: RealApp
const COCKPIT = CATALOG_MEDIA.cockpit
const SKATE_CLIP = CATALOG_MEDIA.skateClip
const SKATER = CATALOG_MEDIA.skater
const ONLY = (process.env['VG_RUNS'] ?? '').split(',').filter(Boolean)
const wanted = (id: string): boolean => !ONLY.length || ONLY.includes(id)

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(240_000)
  a = await openRealApp('video-generator', 'real-vg-runs', { ready: '#go' })
  await a.chooseCloud()
})

test.afterAll(async () => {
  await a?.close()
})

async function model(id: string): Promise<void> {
  await a.click('#modelOpen')
  await wait(400)
  await a.click(`.model-item[data-model="${id}"]`)
  await wait(700)
}

async function setup(options: {
  model: string
  quality: string
  seconds: string
  prompt: string
  seed?: string
  sound?: boolean
}): Promise<void> {
  await model(options.model)
  await a.set(`#quality-${options.quality}`, true)
  await a.set('#seconds', options.seconds)
  await a.set('#prompt', options.prompt)
  await a.set('#seed', options.seed ?? '')
  if (options.sound !== undefined && (await a.visible('#sound')))
    await a.set('#sound', options.sound)
  await wait(1500)
}

test('@real-apps video generator: text to video, cheapest', async () => {
  test.skip(!wanted('text'))
  test.setTimeout(900_000)
  await setup({
    model: 'pika',
    quality: '480p',
    seconds: '5',
    prompt:
      'A copper kettle on a gas stove in a small sunny kitchen starts to whistle, steam pouring from its spout. Static camera. Loud kettle whistle, gas hiss.',
    seed: '20261204',
    sound: true
  })
  await paidRun(a, 'text', 'Pika H3 Flex 480p 5 s, text only', { timeoutMs: 600_000 })
})

test('@real-apps video generator: first frame', async () => {
  test.skip(!wanted('frame'))
  test.setTimeout(900_000)
  await setup({
    model: 'pika',
    quality: '480p',
    seconds: '5',
    prompt:
      '1990s hand-drawn anime cel animation. The pilot shoves the throttle forward, the cockpit shakes and the stars outside stretch into streaks. A two-tone alarm.',
    seed: '20261204',
    sound: true
  })
  await a.dropFiles('#chips', media({ kind: 'url', name: 'cockpit.png', url: COCKPIT }))
  await wait(3000)
  await paidRun(
    a,
    'frame',
    "Pika H3 Flex 480p 5 s from a first frame (the catalog's cockpit still)",
    {
      timeoutMs: 600_000
    }
  )
})

test('@real-apps video generator: image and video references', async () => {
  test.skip(!wanted('refs'))
  test.setTimeout(900_000)
  await a.reopen()
  await a.chooseCloud()
  await setup({
    model: 'h3',
    quality: '480p',
    seconds: '5',
    prompt:
      'The woman in @image1 skates down the coastal road exactly like the skater in @video1, sunset light.',
    seed: '20261204',
    sound: true
  })
  await a.dropFiles(
    '#chips',
    media(
      { kind: 'url', name: 'skater.png', url: SKATER },
      { kind: 'url', name: 'skate.mp4', url: SKATE_CLIP }
    )
  )
  await wait(6000)
  await paidRun(a, 'refs', 'MiniMax H3 480p 5 s with an image and a video reference', {
    timeoutMs: 900_000
  })
})

test('@real-apps video generator: cancel while it draws', async () => {
  test.skip(!wanted('cancel'))
  test.setTimeout(900_000)
  await a.reopen()
  await a.chooseCloud()
  await setup({
    model: 'pika',
    quality: '480p',
    seconds: '5',
    prompt: 'A lighthouse beam sweeps across a stormy sea at night.',
    sound: false
  })
  let cancelledAt = ''
  const { result, cents } = await paidRun(
    a,
    'cancel',
    'Pika H3 Flex 480p 5 s, cancelled while it draws',
    {
      timeoutMs: 600_000,
      expectDone: false,
      onTick: async (seconds, fresh) => {
        if (cancelledAt || !fresh[0]) return
        if (fresh[0].stage === 'draw' || fresh[0].stage === 'load') {
          cancelledAt = `${fresh[0].stage} at ${seconds} s`
          await press(a, '.live-stop')
        }
      }
    }
  )
  const take = result.takes[0]
  await a.finding(
    'cancel-charge',
    'info',
    `Cancel pressed during "${cancelledAt || 'never reached'}": run ended ${take?.state}/${take?.stage}; charged ${cents} cents`,
    { timeline: result.timeline, take }
  )
})

test('@real-apps video generator: network lost while it draws', async () => {
  test.skip(!wanted('offline'))
  test.setTimeout(900_000)
  await setup({
    model: 'pika',
    quality: '480p',
    seconds: '5',
    prompt: 'A paper airplane glides through a sunlit library.',
    sound: false
  })
  let cut = ''
  await paidRun(a, 'offline', 'Pika H3 Flex 480p 5 s, network cut for 20 s while it draws', {
    timeoutMs: 600_000,
    onTick: async (_seconds, fresh) => {
      if (cut || !fresh[0]) return
      if (['load', 'draw'].includes(String(fresh[0].stage))) {
        cut = String(fresh[0].stage)
        await a.offline(true)
        await wait(20_000)
        await a.offline(false)
      }
    }
  })
})

test('@real-apps video generator: Desktop closed mid-run', async () => {
  test.skip(!wanted('restart'))
  test.setTimeout(900_000)
  await setup({
    model: 'pika',
    quality: '480p',
    seconds: '5',
    prompt: 'A red balloon drifts up past a brick chimney.',
    sound: false
  })
  const before = await a.settledCents()
  const known = new Set((await a.takes()).map((t) => t.id))
  await a.click('#go')
  let stage = ''
  for (let i = 0; i < 60 && !stage; i++) {
    await wait(1000)
    const fresh = (await a.takes()).filter((t) => !known.has(t.id))
    if (fresh[0]?.runId) stage = String(fresh[0].stage)
  }
  await a.reopen()
  await a.chooseCloud()
  let take = null as Awaited<ReturnType<RealApp['takes']>>[number] | null
  for (let i = 0; i < 180; i++) {
    await wait(2000)
    take = (await a.takes()).find((t) => !known.has(t.id)) ?? null
    if (take && take.state !== 'waiting') break
  }
  const after = await a.settledCents()
  await a.shot('restart-done')
  const files = take ? await a.takeFiles(take.id, 'restart') : []
  await a.finding(
    'restart-mid-run',
    take?.state === 'done' ? 'pass' : 'bug',
    `Desktop closed during "${stage}" and reopened: run ${take ? `${take.state}${take.error ? ` ("${take.error}")` : ''}` : 'is gone'}; charged ${before !== null && after !== null ? Math.round((before - after) * 10000) / 10000 : null} cents`,
    { take, files: files.map((f) => f.probe) }
  )
})

test('@real-apps video generator: LTX 2.5 with Enhance', async () => {
  test.skip(!wanted('ltx'))
  test.setTimeout(900_000)
  await setup({
    model: 'ltx25',
    quality: '480p',
    seconds: '5',
    prompt: 'fox in snow',
    seed: '20261204'
  })
  const enhance = await a.js<string>(
    `document.getElementById('enhance')?.getAttribute('aria-pressed') ?? ''`
  )
  const { result } = await paidRun(a, 'ltx', `LTX 2.5 480p 5 s, Enhance ${enhance}`, {
    timeoutMs: 600_000
  })
  await a.finding(
    'ltx25-enhanced-prompt',
    'info',
    `Enhanced prompt: "${String(result.takes[0]?.fields['enhanced'] ?? '').slice(0, 160)}"`
  )
})
