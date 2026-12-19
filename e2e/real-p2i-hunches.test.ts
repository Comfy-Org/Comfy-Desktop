import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'
import { expectKnownBug, expectNoBug } from './support/realKnown'

let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-hunches')
})
test.afterAll(async () => {
  await s?.close()
})

async function createMode(): Promise<void> {
  await s.dismissFailures()
  await s.click('image-view')
  await s.set('create', true)
  await s.set('lock-seed', false)
  await s.set('seed', '')
}
const form = async (): Promise<{
  model: string
  ratio: string
  width: string
  height: string
  cfg: string
  cfgShown: boolean
}> => ({
  model: await s.value('model'),
  ratio: await s.value('ratio'),
  width: await s.value('width'),
  height: await s.value('height'),
  cfg: await s.value('cfg'),
  cfgShown: await s.js<boolean>(
    `(() => { const f = document.getElementById('cfg-field'); return !f.hidden && getComputedStyle(f).display !== 'none' && !document.getElementById('cfg').disabled })()`
  )
})

test('free: a MiniMax-only size does not follow you to a model that cannot make it @real-apps', async () => {
  expectKnownBug('real-p2i-hunches', 'size-carried-to-other-model')
  await createMode()
  await s.set('model', 'minimax')
  await s.set('ratio', '21:9')
  const before = await form()
  await s.set('model', 'zimage')
  const after = await form()
  const carried =
    after.ratio === 'custom' && after.width === before.width && after.height === before.height
  await s.finding(
    'size-carried-to-other-model',
    carried ? 'bug' : 'pass',
    carried
      ? `MiniMax at 21:9 (${before.width} x ${before.height}), then switching to Z-Image Turbo, leaves Z-Image set to Custom ${after.width} x ${after.height} (its largest preset is 1536 x 864)`
      : `After MiniMax 21:9 -> Z-Image Turbo the size is "${after.ratio}" ${after.width} x ${after.height}`,
    { before, after }
  )
  await s.shot('size-carried')
  await s.set('ratio', '1:1')
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  expectNoBug(s.bugs(), 'size-carried-to-other-model')
})

test('free: Qwen CFG comes back after the negative prompt is removed and added again @real-apps', async () => {
  expectKnownBug('real-p2i-hunches', 'qwen-cfg-empty-after-toggle')
  await createMode()
  await s.set('model', 'qwen')
  await s.set('ratio', 'small')
  await s.set('negative-prompt', '')
  const plain = await form()
  await s.set('negative-prompt', 'blurry')
  const withNegative = await form()
  await s.set('cfg', '')
  await s.set('negative-prompt', '')
  await s.set('negative-prompt', 'blurry')
  const again = await form()
  await s.set('prompt', 'cfg probe, must never run')
  const got = again.cfg === '' ? await s.tryRun() : null
  await s.finding(
    'qwen-cfg-empty-after-toggle',
    again.cfg === '' ? 'bug' : 'pass',
    again.cfg === ''
      ? `Qwen: add a negative prompt (CFG shows ${withNegative.cfg}), clear CFG, remove and re-add the negative: CFG stays empty and Generate answers "${got?.status}"`
      : `Qwen: CFG after removing and re-adding the negative prompt is ${again.cfg}`,
    { plain, withNegative, again, got }
  )
  if (got?.queued) await s.waitIdle()
  await s.click('reset-sampling').catch(() => {})
  await s.set('negative-prompt', '')
  await s.set('model', 'moss-turbo')
  expectNoBug(s.bugs(), 'qwen-cfg-empty-after-toggle')
})

test('free: a picture longer than 16,384 pixels on one side can be imported but then every edit is refused @real-apps', async () => {
  expectKnownBug('real-p2i-hunches', 'edit-long-side-over-16384')
  await createMode()
  const before = await s.versions()
  await s.chooseFiles(
    'file',
    `async () => {
      const c = document.createElement('canvas'); c.width = 16385; c.height = 8
      const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 16385, 8)
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
      return [new File([blob], 'ribbon-16385x8.png', { type: 'image/png' })]
    }`
  )
  await new Promise((resolve) => setTimeout(resolve, 3000))
  const imported = (await s.versions()) === before + 1
  const afterImport = {
    status: await s.status(),
    dims: await s.text('dimensions'),
    ratio: await s.value('ratio'),
    width: await s.value('width')
  }
  let got = null
  if (imported) {
    await s.set('prompt', 'Make it blue.')
    got = await s.tryRun()
  }
  const visible = imported
    ? await s.js<boolean>(`!document.getElementById('custom-size').hidden`)
    : false
  await s.shot('ribbon')
  await s.finding(
    'edit-long-side-over-16384',
    !imported ? 'pass' : got && !got.queued && !visible ? 'bug' : got?.queued ? 'info' : 'odd',
    !imported
      ? `A 16385 x 8 picture is refused at import: "${afterImport.status.text}"`
      : got?.queued
        ? 'A 16385 x 8 picture was imported and the edit started'
        : `A 16385 x 8 picture is imported fine (shown as ${afterImport.dims}), but Apply edit answers "${got?.status}" while the width box it refers to is ${visible ? 'visible' : 'hidden'}`,
    { afterImport, got, visible }
  )
  if (got?.queued) {
    await s.js(`(() => { document.querySelector('#jobs li button')?.click(); return true })()`)
    await s.waitIdle(120_000).catch(() => {})
  }
  expectNoBug(s.bugs(), 'edit-long-side-over-16384')
})

test('editing a picture MiniMax just made at its default size: is it too big to upload? @real-apps', async () => {
  expectKnownBug('real-p2i-hunches', 'edit-own-minimax-output')
  await createMode()
  const found = await s.js<{
    index: number
    dims: string
    recipe: string
    bytes: number
  } | null>(`(async () => {
    const all = Array.from(document.getElementById('versions').children)
    for (let i = all.length - 1; i >= 0; i--) {
      all[i].click()
      await new Promise((r) => setTimeout(r, 200))
      if (document.getElementById('dimensions').textContent.replace(/\\s/g, '') === '4096×4096') {
        const blob = await (await fetch(document.getElementById('art').src)).blob()
        return { index: i, dims: '4096x4096', recipe: document.getElementById('recipe-text').textContent, bytes: blob.size }
      }
    }
    return null
  })()`)
  test.skip(!found, 'no 4096 x 4096 version in this project; run the model matrix first')
  await s.set('edit', true)
  await new Promise((resolve) => setTimeout(resolve, 600))
  await s.set('ratio', 'small')
  await s.set('prompt', 'Make the sky pink.')
  const editModel = await s.value('model')
  const balanceBefore = await s.balanceCents()
  const run = await s.generate({ timeoutMs: 240_000 })
  const tooBig = /smaller than 20 MB/i.test(run.status)
  await s.finding(
    'edit-own-minimax-output',
    run.ok ? 'pass' : tooBig ? 'bug' : 'bug',
    run.ok
      ? `Editing a MiniMax 4096 x 4096 picture (${(found!.bytes / 1e6).toFixed(1)} MB as stored) worked`
      : `A picture the app itself made with ${found!.recipe.split(' · ')[0]} at the default size (${(found!.bytes / 1e6).toFixed(1)} MB as stored) cannot be edited on Comfy Cloud: "${run.status}"`,
    { found, editModel, run, balanceBefore }
  )
  if (run.ok) await s.saveArt('edit-minimax-output')
  await s.dismissFailures()
  await s.set('create', true)
  expectNoBug(s.bugs(), 'edit-own-minimax-output')
})

test('pressing Enter in the Seed box: does it start a paid run? @real-apps', async () => {
  await createMode()
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  await s.set('prompt', 'A white teacup on a blue saucer.')
  const before = await s.versions()
  await s.js(`document.getElementById('seed').focus()`)
  await s.page.fill('#seed', '42')
  await s.press('Enter')
  await new Promise((resolve) => setTimeout(resolve, 1500))
  const queued = await s.js<number>(`document.querySelectorAll('#jobs li').length`)
  await s.finding(
    'enter-in-seed-starts-run',
    queued > 0 ? 'odd' : 'pass',
    queued > 0
      ? 'Typing a seed and pressing Enter starts a run on Comfy Cloud straight away (no confirmation; it spends credits)'
      : 'Enter in the Seed box does not start a run',
    { queued }
  )
  const started = Date.now()
  while (
    (await s.js<number>(`document.querySelectorAll('#jobs li:not(.error)').length`)) > 0 &&
    Date.now() - started < 180_000
  ) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  await s.dismissFailures()

  await s.set('seed', 4242)
  await s.set('lock-seed', false)
  const first = await s.generate({ timeoutMs: 180_000 })
  const recipe1 = await s.js<string>(`document.getElementById('recipe-text').textContent`)
  await s.set('seed', 4242)
  const second = await s.generate({ timeoutMs: 180_000 })
  const recipe2 = await s.js<string>(`document.getElementById('recipe-text').textContent`)
  const box = await s.value('seed')
  await s.finding(
    'typed-seed-replaced-on-repeat',
    first.ok && second.ok ? (recipe2.endsWith('Seed 4242') ? 'pass' : 'odd') : 'bug',
    first.ok && second.ok
      ? recipe2.endsWith('Seed 4242')
        ? 'Typing the same seed twice (Lock off) used that seed both times'
        : `Seed 4242 typed twice with Lock off: first run "${recipe1}", second run "${recipe2}" (the page swapped in another seed and rewrote the box to ${box})`
      : 'A run failed',
    { first, second, recipe1, recipe2, versionsAdded: (await s.versions()) - before }
  )
  expectNoBug(s.bugs(), 'enter-in-seed-starts-run')
  expectNoBug(s.bugs(), 'typed-seed-replaced-on-repeat')
})

test('prompt rewrites that the page throws away after paying for them @real-apps', async () => {
  await createMode()
  await s.set('model', 'moss-turbo')
  const wait = async (): Promise<string[]> => {
    const started = Date.now()
    while (
      (await s.js<number>(`document.querySelectorAll('#jobs li:not(.error)').length`)) > 0 &&
      Date.now() - started < 240_000
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    return s.failures()
  }
  await s.set('prompt', 'x')
  const compressEnabled = await s.js<boolean>(`!document.getElementById('compress').disabled`)
  await s.click('compress')
  const compressFailed = await wait()
  const afterCompress = await s.value('prompt')
  await s.finding(
    'compress-one-letter',
    compressFailed.length ? 'odd' : 'info',
    compressFailed.length
      ? `Compress is offered for the one-letter prompt "x" (button enabled: ${compressEnabled}); it runs a paid job that can only fail: "${compressFailed.join(' | ')}"`
      : `Compress on "x" finished without an error; prompt is now "${afterCompress}"`,
    { compressEnabled, compressFailed, afterCompress, status: await s.status() }
  )
  await s.dismissFailures()

  const text = 'A gluten-free bakery storefront with a hands-free sliding door, morning light.'
  await s.set('prompt', text)
  await s.click('expand')
  const expandFailed = await wait()
  const afterExpand = await s.value('prompt')
  await s.finding(
    'expand-free-words',
    expandFailed.length ? 'odd' : 'pass',
    expandFailed.length
      ? `Expand on a prompt containing "gluten-free" / "hands-free" ran, then discarded the result: "${expandFailed.join(' | ')}"`
      : `Expand on a prompt containing "gluten-free" / "hands-free" worked (${afterExpand.length} characters)`,
    { expandFailed, afterExpand }
  )
  await s.dismissFailures()
  expectNoBug(s.bugs(), 'compress-one-letter')
  expectNoBug(s.bugs(), 'expand-free-words')
})

test('closing Desktop in the middle of a run: is the picture lost and still charged? @real-apps', async () => {
  expectKnownBug('real-p2i-hunches', 'quit-mid-run')
  await createMode()
  await s.set('model', 'moss')
  await s.set('ratio', '1:1')
  await s.set('prompt', 'A stone bridge over a narrow river in autumn.')
  const before = await s.versions()
  const balanceBefore = await s.settledCents()
  await s.click('run')
  let state = ''
  const started = Date.now()
  while (Date.now() - started < 60_000) {
    state = await s.js<string>(`document.querySelector('#jobs li small')?.textContent ?? ''`)
    if (/Sampling|Running|Queued on/i.test(state)) break
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  const quitPrompt = await s.ctx.panel.evaluate<string>(
    `Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).map((d) => d.textContent.trim().slice(0, 160)).join(' || ')`
  )
  await s.close()
  await new Promise((resolve) => setTimeout(resolve, 60_000))
  s = await openStudio('real-p2i-hunches')
  await new Promise((resolve) => setTimeout(resolve, 5_000))
  const after = {
    versions: await s.versions(),
    jobs: await s.js<number>(`document.querySelectorAll('#jobs li').length`),
    status: await s.status()
  }
  const balanceAfter = await s.settledCents()
  const charged =
    balanceBefore !== null && balanceAfter !== null
      ? +(balanceBefore - balanceAfter).toFixed(4)
      : null
  const lost = after.versions === before
  await s.finding(
    'quit-mid-run',
    lost && (charged ?? 0) > 0.2 ? 'bug' : lost ? 'odd' : 'pass',
    lost
      ? `Desktop closed while the job was "${state}": after reopening there is no picture and no sign a run ever existed` +
          ((charged ?? 0) > 0.2
            ? `, but ${charged} cents were charged`
            : ` (charged ${charged} cents)`)
      : `Desktop closed while the job was "${state}": after reopening the picture is there`,
    { state, quitPrompt, after, balanceBefore, balanceAfter, charged }
  )
  expect(true).toBe(true)
  expectNoBug(s.bugs(), 'quit-mid-run')
})
