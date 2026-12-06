import os from 'node:os'
import { test } from '@playwright/test'
import { findWebContentsId } from './support/cdpPages'
import { openRealApp } from './support/realApp'
import { openStudio } from './support/realStudio'
import { media } from './support/realMedia'
import { CATALOG_MEDIA, clickText, loadFiles, wait } from './support/realSteps'

const BUILD = 'This computer'
const ONLY = (process.env['LOCAL_RUNS'] ?? '').split(',').filter(Boolean)
const wanted = (id: string): boolean => !ONLY.length || ONLY.includes(id)
const LAMP = CATALOG_MEDIA.lamp
const TIGER = CATALOG_MEDIA.tiger
const CAR = CATALOG_MEDIA.burningCar
const REMOVE = '[data-media-remove], #fileField button[aria-label*="Remove"]'

test.describe.configure({ mode: 'serial' })

test('@real-apps local: what the Run on menu lists', async () => {
  test.skip(!ONLY.includes('menu'))
  test.setTimeout(300_000)
  for (const appId of ['prompt-to-image', 'sdr-to-hdr']) {
    const a = await openRealApp(appId, `real-local-menu/${appId}`)
    try {
      await wait(5000)
      await a.click('.where-run > button')
      await wait(1200)
      const items = await a.js<unknown[]>(
        `[...document.querySelectorAll('button, [role="menuitem"], [role="option"], [role="menuitemradio"]')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({ tag: el.tagName, role: el.getAttribute('role'), text: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 80), disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true', cls: el.className }))`
      )
      const menu = await a.js<string>(
        `(() => { const m = document.querySelector('.where-run'); return m ? m.outerHTML.slice(0, 3000) : '' })()`
      )
      await a.note('menu', { items, menu })
      await a.shot('menu')
    } finally {
      await a.close()
    }
  }
})

test('@real-apps local: Prompt to Image, Anima Base with a LoRA, then Open in ComfyUI', async () => {
  test.skip(!wanted('p2i'))
  test.setTimeout(1_500_000)
  const s = await openStudio('real-local-p2i')
  try {
    const where = await s.chooseWhere(BUILD)
    await s.finding(
      'choose-local-build',
      where ? 'pass' : 'bug',
      `Run on menu set to "${BUILD}": ${where}`
    )
    if (!where) throw new Error('could not pick This computer; not running on the cloud by mistake')
    await s.set('model', 'anima')
    await wait(3000)
    const loras = await s.js<string[]>(
      `[...document.getElementById('lora-file')?.options ?? []].map((o) => o.value).filter(Boolean)`
    )
    await s.finding(
      'lora-list',
      loras.length ? 'pass' : 'bug',
      `Installed LoRAs listed for Anima on this computer: ${loras.length} (${loras.slice(0, 6).join(', ')})`,
      loras
    )
    const pick = loras.find((l) => /anima/i.test(l)) ?? loras[0]
    if (pick) {
      await s.set('lora-file', pick)
      await wait(1500)
    }
    const stack = await s.js<string[]>(
      `[...document.querySelectorAll('#lora-stack li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`
    )
    await s.set(
      'prompt',
      'A hand-painted storybook scene of a little red train crossing a stone bridge above an alpine meadow.'
    )
    await s.set('seed', '20261204')
    await s.shot('before-run')
    const run = await s.generate({ timeoutMs: 1_200_000 })
    const art = run.ok ? await s.saveArt('anima-lora') : null
    await s.finding(
      'local-anima-lora-run',
      run.ok ? 'pass' : 'bug',
      `Anima Base on this computer with LoRA ${pick ?? '(none)'} (${stack.join(' | ')}): ${run.ok ? 'picture made' : `failed "${run.status}"`} in ${run.seconds} s`,
      { run, art, stack }
    )
    if (run.ok) {
      const before = await s.ctx.app.evaluate(({ webContents }) =>
        webContents.getAllWebContents().map((wc) => wc.getURL().split('?')[0] ?? '')
      )
      await s.click('workflow')
      await wait(15_000)
      const after = await s.ctx.app.evaluate(({ webContents }) =>
        webContents.getAllWebContents().map((wc) => wc.getURL().split('?')[0] ?? '')
      )
      const opened = after.filter((u) => !before.includes(u))
      let graph: unknown = null
      const comfy = opened.find((u) => /127\.0\.0\.1|localhost/.test(u))
      if (comfy) {
        const id = await findWebContentsId(s.ctx.app, comfy)
        graph = await s.ctx.app.evaluate(async ({ webContents }, wcId) => {
          const wc = webContents.fromId(wcId!)
          return wc?.executeJavaScript(
            `(() => { const g = window.app?.graph; return g ? { nodes: g._nodes?.length ?? g.nodes?.length, types: [...new Set((g._nodes ?? g.nodes ?? []).map((n) => n.type))].slice(0, 30) } : null })()`
          )
        }, id)
      }
      await s.shot('open-in-comfyui')
      await s.finding(
        'open-in-comfyui-local',
        comfy && graph ? 'pass' : 'bug',
        `Open in ComfyUI after a local run: new pages ${JSON.stringify(opened)}; graph in ComfyUI ${JSON.stringify(graph)}`,
        { opened, graph }
      )
    }
  } finally {
    await s.close()
  }
})

test('@real-apps local: Prompt to Image LoRA, same seed with and without', async () => {
  test.skip(!ONLY.includes('lora'))
  test.setTimeout(1_500_000)
  const s = await openStudio('real-local-lora')
  try {
    if (!(await s.chooseWhere(BUILD)))
      throw new Error('could not pick This computer; not running on the cloud by mistake')
    await s.set('model', 'anima')
    await s.set(
      'prompt',
      'A girl with short silver hair in a yellow raincoat stands under a streetlight at night, rain.'
    )
    await s.set('seed', '777')
    await s.set('lock-seed', true).catch(() => undefined)
    const plain = await s.generate({ timeoutMs: 1_200_000 })
    const plainArt = plain.ok ? await s.saveArt('no-lora') : null
    const seen: Record<string, unknown>[] = []
    for (let i = 0; i < 6; i++) {
      await s.js(
        `(() => { const d = document.getElementById('lora-panel'); if (d) d.open = true })()`
      )
      await s.click('lora-refresh').catch(() => false)
      await wait(3000)
      const list = await s.js<string[]>(
        `[...document.getElementById('lora-file')?.options ?? []].map((o) => o.value).filter(Boolean)`
      )
      seen.push({ try: i, count: list.length, note: await s.text('lora-note') })
      if (list.length) break
    }
    const loras = await s.js<string[]>(
      `[...document.getElementById('lora-file')?.options ?? []].map((o) => o.value).filter(Boolean)`
    )
    await s.shot('lora-panel')
    await s.finding(
      'lora-list-after-start',
      loras.length ? 'pass' : 'bug',
      `With ComfyUI running, LoRAs listed: ${loras.length} (${loras.slice(0, 8).join(', ')})`,
      { seen, loras }
    )
    const pick =
      loras.find((l) => /anima_10mp_loha_003000_ema/.test(l)) ?? loras.find((l) => /anima/i.test(l))
    if (!pick) return
    await s.set('lora-file', pick)
    await wait(1500)
    const stack = await s.js<string[]>(
      `[...document.querySelectorAll('#lora-stack li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`
    )
    await s.set('seed', '777')
    const withLora = await s.generate({ timeoutMs: 1_200_000 })
    const loraArt = withLora.ok ? await s.saveArt('with-lora') : null
    await s.finding(
      'local-lora-run',
      withLora.ok && loraArt && plainArt && loraArt.sha !== plainArt.sha ? 'pass' : 'bug',
      `Same prompt and seed 777, without and with LoRA ${pick} (${stack.join(' | ')}): ${plain.ok ? 'made' : 'failed'} / ${withLora.ok ? 'made' : `failed "${withLora.status}"`}; pictures differ: ${!!loraArt && !!plainArt && loraArt.sha !== plainArt.sha}`,
      {
        plain: { ok: plain.ok, seconds: plain.seconds, art: plainArt },
        withLora: {
          ok: withLora.ok,
          seconds: withLora.seconds,
          status: withLora.status,
          art: loraArt
        }
      }
    )
  } finally {
    await s.close()
  }
})

test('@real-apps local: what the video apps want to download', async () => {
  test.skip(!ONLY.includes('survey'))
  test.setTimeout(1_500_000)
  const clipSpec = {
    kind: 'url' as const,
    name: 'skate.mp4',
    url: CATALOG_MEDIA.skateClip
  }
  const picSpec = {
    kind: 'url' as const,
    name: 'skater.png',
    url: CATALOG_MEDIA.skater
  }
  const plans: [string, (a: Awaited<ReturnType<typeof openRealApp>>) => Promise<void>][] = [
    [
      'video-generator',
      async (a) => {
        await a.set('#prompt', 'A paper boat on a rainy street.')
      }
    ],
    [
      'extend-video',
      async (a) => {
        await a.chooseFiles('#clipFile', media(clipSpec))
        await wait(5000)
      }
    ],
    [
      'character-swap',
      async (a) => {
        await a.chooseFiles('#clipFile', media(clipSpec))
        await wait(5000)
        await a.dropFiles('#refs .drop', media(picSpec))
        await wait(3000)
      }
    ],
    [
      'product-swap',
      async (a) => {
        await a.chooseFiles('#clipFile', media(clipSpec))
        await wait(5000)
        await a.dropFiles('#refs .drop', media(picSpec))
        await wait(3000)
      }
    ],
    [
      'product-ads',
      async (a) => {
        await a.dropFiles('#product .drop', media(picSpec))
        await wait(3000)
      }
    ]
  ]
  const only = (process.env['SURVEY_APPS'] ?? '').split(',').filter(Boolean)
  for (const [appId, setup] of plans.filter(([id]) => !only.length || only.includes(id))) {
    const a = await openRealApp(appId, `real-local-survey/${appId}`, { ready: '#go' })
    try {
      if (!(await a.chooseWhere(BUILD)))
        throw new Error('could not pick This computer; not running on the cloud by mistake')
      await setup(a)
      await a.holdRuns(true)
      const since = Date.now()
      await a.click('#go')
      let dialog = ''
      let auto = ''
      for (let i = 0; i < 90 && !dialog && !auto; i++) {
        await wait(2000)
        dialog = await a.js<string>(
          `[...document.querySelectorAll('dialog[open]')].map((d) => d.innerText.replace(/\\s+/g, ' ').trim()).join(' || ')`
        )
        const live = await a.text('.live, #status')
        if (!dialog && /download|getting the models|\bGB\b/i.test(live)) auto = live.slice(0, 300)
        if ((await a.submits(since)).length) break
      }
      await a.shot('asked')
      const status = await a.text('#status')
      if (dialog) await clickText(a, 'dialog[open] button', 'Not now')
      await a.finding(
        'download-question',
        dialog ? 'info' : 'odd',
        `${appId} on this computer: ${dialog || (auto ? `started downloading without asking: "${auto}"` : `no download question; status "${status}"`)}`,
        { status, auto, submits: (await a.submits(since)).length }
      )
    } finally {
      await a.holdRuns(false)
      await a.close()
    }
  }
})

test('@real-apps local: Video Generator, Pika H3 Flex 480p 5 s, with the model download', async () => {
  test.skip(!ONLY.includes('video'))
  test.setTimeout(5_400_000)
  const a = await openRealApp('video-generator', 'real-local-video', { ready: '#go' })
  try {
    if (!(await a.chooseWhere(BUILD)))
      throw new Error('could not pick This computer; not running on the cloud by mistake')
    await a.click('#modelOpen')
    await wait(400)
    await a.click('.model-item[data-model="pika"]')
    await wait(700)
    await a.set('#quality-480p', true)
    await a.set('#seconds', '5')
    await a.set(
      '#prompt',
      'A copper kettle on a gas stove in a small sunny kitchen starts to whistle, steam pouring from its spout. Static camera. Loud kettle whistle, gas hiss.'
    )
    await a.set('#seed', '20261204')
    await wait(1500)
    let asked = ''
    let lowestFreeGb = os.freemem() / 1e9
    const run = await a.run({
      timeoutMs: 5_000_000,
      onTick: async () => {
        lowestFreeGb = Math.min(lowestFreeGb, os.freemem() / 1e9)
        if (asked) return
        const dialog = await a.js<string>(
          `[...document.querySelectorAll('dialog[open]')].map((d) => d.innerText.replace(/\\s+/g, ' ').trim()).join(' || ')`
        )
        if (dialog) {
          asked = dialog
          await a.shot('download-question')
          await clickText(a, 'dialog[open] button', 'Download')
        }
      }
    })
    let take = run.takes[0]
    let second = null as Awaited<ReturnType<typeof a.run>> | null
    if (take?.state !== 'done') {
      second = await a.run({
        timeoutMs: 5_000_000,
        onTick: async () => {
          lowestFreeGb = Math.min(lowestFreeGb, os.freemem() / 1e9)
        }
      })
      take = second.takes[0] ?? take
    }
    const files = take ? await a.takeFiles(take.id, 'video') : []
    await a.shot('done')
    await a.note('video-run', { asked, run, second, lowestFreeGb })
    await a.finding(
      'local-video-download-question',
      asked ? 'pass' : 'info',
      `Download question: ${asked || '(none)'}`
    )
    await a.finding(
      'local-video-run',
      take?.state === 'done' ? 'pass' : 'bug',
      `Pika H3 Flex 480p 5 s on this computer (RTX 4090 Laptop 16 GB, 32 GB RAM): ${take?.state ?? `no run ("${run.status}")`}${take?.error ? ` ("${take.error}")` : ''}; first run ${run.seconds} s${second ? `, second ${second.seconds} s` : ''}; lowest free RAM ${lowestFreeGb.toFixed(1)} GB; files ${JSON.stringify(files.map((f) => f.probe))}`,
      { timeline: run.timeline, second: second?.timeline }
    )
  } finally {
    await a.close()
  }
})

test('@real-apps local: SDR to HDR picture and video', async () => {
  test.skip(!wanted('hdr'))
  test.setTimeout(1_500_000)
  const a = await openRealApp('sdr-to-hdr', 'real-local-hdr', { ready: '#go' })
  try {
    const where = await a.chooseWhere(BUILD)
    await a.finding(
      'choose-local-build',
      where ? 'pass' : 'bug',
      `Run on menu set to "${BUILD}": ${where}`
    )
    if (!where) throw new Error('could not pick This computer; not running on the cloud by mistake')
    await loadFiles(a, [{ kind: 'url', name: 'lamp.png', url: LAMP }], { remove: REMOVE })
    const pic = await a.run({ timeoutMs: 900_000 })
    const pt = pic.takes[0]
    const pf = pt ? await a.takeFiles(pt.id, 'picture') : []
    await a.shot('picture-done')
    await a.finding(
      'local-picture',
      pt?.state === 'done' ? 'pass' : 'bug',
      `Lamp picture on this computer: ${pt?.state ?? `no run ("${pic.status}")`}${pt?.error ? ` ("${pt.error}")` : ''} in ${pic.seconds} s; files kept in the page ${pf.length}`,
      { pic, files: pf.map((f) => ({ field: f.field, type: f.type, probe: f.probe })) }
    )
    await loadFiles(a, [{ kind: 'url', name: 'car.mp4', url: CAR }], { remove: REMOVE })
    const prores = await a.visible('#prores')
    const seq = await a.visible('#seq')
    await a.js(`document.getElementById('trimTo')?.focus()`)
    await a.press('Home')
    await wait(800)
    const vid = await a.run({ timeoutMs: 900_000 })
    const vt = vid.takes[0]
    await a.shot('video-done')
    await a.finding(
      'local-video',
      vt?.state === 'done' ? 'pass' : 'bug',
      `Burning-car clip, shortest part, on this computer: ${vt?.state ?? `no run ("${vid.status}")`}${vt?.error ? ` ("${vt.error}")` : ''} in ${vid.seconds} s; ProRes box shown before the run: ${prores}; EXR sequence box shown: ${seq}`,
      { vid }
    )
    await a.finding(
      'local-prores-after-run',
      'info',
      `After one local video run, ProRes box shown: ${await a.visible('#prores')}`
    )
  } finally {
    await a.close()
  }
})

test('@real-apps local: Remove Background BiRefNet, with the model download', async () => {
  test.skip(!wanted('rb'))
  test.setTimeout(1_500_000)
  const a = await openRealApp('remove-background', 'real-local-rb', { ready: '#go' })
  try {
    if (!(await a.chooseWhere(BUILD)))
      throw new Error('could not pick This computer; not running on the cloud by mistake')
    await loadFiles(a, [{ kind: 'url', name: 'tiger.jpg', url: TIGER }], { remove: REMOVE })
    await a.set('#picModel-birefnet', true)
    await wait(1000)
    let asked = ''
    const run = await a.run({
      timeoutMs: 1_200_000,
      onTick: async () => {
        if (asked) return
        const dialog = await a.js<string>(
          `[...document.querySelectorAll('dialog[open]')].map((d) => d.innerText.replace(/\\s+/g, ' ').trim()).join(' || ')`
        )
        if (dialog) {
          asked = dialog
          await a.shot('download-question')
          await clickText(a, 'dialog[open] button', 'Download')
        }
      }
    })
    let take = run.takes[0]
    if (!take && asked) {
      const again = await a.run({ timeoutMs: 1_200_000 })
      take = again.takes[0]
    }
    const files = take ? await a.takeFiles(take.id, 'birefnet') : []
    await a.shot('done')
    await a.finding(
      'local-download-question',
      asked ? 'pass' : 'info',
      `Download question: ${asked || '(none shown)'}`
    )
    await a.finding(
      'local-birefnet',
      take?.state === 'done' ? 'pass' : 'bug',
      `BiRefNet on this computer: ${take?.state ?? `no run ("${run.status}")`}${take?.error ? ` ("${take.error}")` : ''}; files ${JSON.stringify(files.map((f) => f.probe))}`,
      { run }
    )
  } finally {
    await a.close()
  }
})
