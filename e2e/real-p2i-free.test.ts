import { test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'
import { expectKnownBug, expectNoBug } from './support/realKnown'

let s: Studio

test.setTimeout(5 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-free')
})
test.afterAll(async () => {
  await s?.close()
})

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const view = (): Promise<string> =>
  s.js(`document.getElementById('image-panel').hidden ? 'board' : 'image'`)
const focusId = (): Promise<string> =>
  s.js(`document.activeElement?.id ?? document.activeElement?.tagName ?? ''`)
async function reload(): Promise<void> {
  await s.js(`(() => { setTimeout(() => location.reload(), 50); return true })()`)
  await wait(2500)
  await s.page.waitForSelector('#project-switch', { timeout: 30_000 })
  await wait(2500)
}
async function imageCreate(): Promise<void> {
  await s.click('image-view')
  await s.set('create', true)
  await wait(300)
}
const visibleCards = (): Promise<string[]> =>
  s.js(
    `Array.from(document.querySelectorAll('#board-images [data-image-id]')).filter((c) => { const st = getComputedStyle(c); return st.display !== 'none' && st.visibility !== 'hidden' && c.getClientRects().length }).map((c) => c.dataset.imageId)`
  )

test('Board: after removing two pictures one after the other, Undo brings back both @real-apps', async () => {
  test.skip((await s.versions()) < 3, 'needs three pictures')
  expectKnownBug('real-p2i-free', 'board-undo-only-last')
  await s.click('board-view')
  await wait(1200)
  const start = Number(await s.text('board-count'))
  const cards = await visibleCards()
  const removeCard = (id: string): Promise<unknown> =>
    s.js(
      `(() => { document.querySelector('#board-images [data-image-id="' + ${JSON.stringify(id)} + '"] .card-remove').click(); return true })()`
    )
  await removeCard(cards[0]!)
  await wait(700)
  await removeCard(cards[1]!)
  await wait(700)
  const afterTwo = Number(await s.text('board-count'))
  const note = await s.text('board-removal-note')
  await s.click('undo-board-removal')
  await wait(900)
  const afterUndo = Number(await s.text('board-count'))
  const undoStillOffered = await s.js<boolean>(`!document.getElementById('board-removal').hidden`)
  await s.shot('board-undo-once')
  await s.finding(
    'board-undo-only-last',
    afterUndo === start ? 'pass' : 'bug',
    afterUndo === start
      ? 'Undo restored both removed pictures'
      : `Removed two pictures one by one (Board ${start} -> ${afterTwo}, bar said "${note}"); Undo brought back only one (Board ${afterUndo}) and the Undo bar is ${undoStillOffered ? 'still there' : 'gone'}, so the first one can no longer be undone from the Board`,
    { start, afterTwo, afterUndo, undoStillOffered }
  )
  await s.click('image-view')
  await s.js(`(async () => {
    for (const b of Array.from(document.getElementById('versions').children)) {
      b.click(); await new Promise((r) => setTimeout(r, 150))
      const add = document.getElementById('restore-board-image')
      if (!add.hidden) { add.click(); await new Promise((r) => setTimeout(r, 400)) }
    }
    return true
  })()`)
  await wait(500)
  await s.finding(
    'board-restore-from-image-tab',
    Number(await s.text('board-count')) === start ? 'pass' : 'odd',
    `"Add to Board" in the Image tab brought the Board back to ${await s.text('board-count')} of ${start}`,
    {}
  )
  expectNoBug(s.bugs(), 'board-undo-only-last')
  expectNoBug(s.bugs(), 'board-restore-from-image-tab')
})

test('keyboard: Alt+1 while typing a prompt does not take the cursor away @real-apps', async () => {
  await imageCreate()
  await s.set('prompt', 'typing here')
  await s.js(`document.getElementById('prompt').focus()`)
  const before = await focusId()
  await s.press('1', ['alt'])
  const after = await focusId()
  await s.finding(
    'alt-1-steals-focus-while-typing',
    after === before ? 'pass' : 'odd',
    after === before
      ? 'Alt+1 inside the prompt box leaves the cursor there'
      : `Alt+1 pressed while typing in the prompt (already on the Image tab) moves focus from #${before} to #${after}; the next keys typed go nowhere`,
    { before, after, view: await view() }
  )
  expectNoBug(s.bugs(), 'alt-1-steals-focus-while-typing')
})

test('"New image" on the Board: the Generate button stops saying "to Board" once you go back to normal work @real-apps', async () => {
  test.skip((await s.versions()) < 2, 'needs two pictures')
  await s.click('board-view')
  await wait(800)
  await s.click('new-board-image')
  await wait(600)
  const afterNew = { view: await view(), run: await s.text('run') }
  await s.js(
    `(() => { document.getElementById('versions').firstElementChild.click(); return true })()`
  )
  await wait(400)
  const afterThumb = await s.text('run')
  await s.js(
    `(() => { document.getElementById('create').closest('label').click(); return true })()`
  )
  await wait(300)
  const afterRadio = await s.text('run')
  await s.finding(
    'generate-to-board-sticky',
    /to Board/.test(afterThumb) || /to Board/.test(afterRadio) ? 'odd' : 'pass',
    /to Board/.test(afterThumb)
      ? `After Board -> New image, the button reads "${afterNew.run}"; picking another version and clicking "Text to image" still leaves it as "${afterRadio}" (the next Generate jumps to the Board)`
      : `After Board -> New image the button reads "${afterNew.run}", and "${afterThumb}" after picking a version`,
    { afterNew, afterThumb, afterRadio }
  )
  await s.click('board-view')
  await wait(400)
  await s.click('image-view')
  expectNoBug(s.bugs(), 'generate-to-board-sticky')
})

test('Board: Esc while writing the variation instruction does not throw the text away @real-apps', async () => {
  test.skip((await s.versions()) < 1, 'needs a picture')
  await s.click('board-view')
  await wait(1000)
  await s.js(
    `(() => { document.querySelector('#board-images [data-image-id] .card-mood').click(); return true })()`
  )
  await wait(900)
  const open = await s.js<boolean>(`!document.getElementById('mood-composer').hidden`)
  await s.set('mood-direction', 'custom')
  await s.js(`document.getElementById('mood-guidance').focus()`)
  await s.page.fill('#mood-guidance', 'Make every version a winter scene with heavy snow')
  await s.press('Escape')
  await wait(600)
  const closed = await s.js<boolean>(`document.getElementById('mood-composer').hidden`)
  await s.click('board-view')
  await wait(500)
  await s.js(
    `(() => { document.querySelector('#board-images [data-image-id] .card-mood').click(); return true })()`
  )
  await wait(900)
  const kept = await s.value('mood-guidance')
  await s.shot('mood-after-esc')
  await s.finding(
    'esc-discards-variation-instruction',
    !open ? 'info' : closed && kept === '' ? 'odd' : 'pass',
    !open
      ? 'The variation composer did not open'
      : closed && kept === ''
        ? 'Pressing Esc while the cursor is in the "Your instruction" box closes the whole variation panel and the typed instruction is gone when it is reopened'
        : `Esc in the instruction box: panel ${closed ? 'closed' : 'stayed open'}, text afterwards "${kept}"`,
    { open, closed, kept }
  )
  await s.js(
    `(() => { const c = document.getElementById('close-mood'); if (!document.getElementById('mood-composer').hidden) c.click(); return true })()`
  )
  await wait(400)
  await s.click('image-view')
  expectNoBug(s.bugs(), 'esc-discards-variation-instruction')
})

test('Edit image: the brush size you pick is still there after a reload @real-apps', async () => {
  test.skip((await s.versions()) < 1, 'needs a picture')
  await s.click('image-view')
  await s.set('edit', true)
  await wait(600)
  const was = await s.value('size')
  const want = was === '20' ? '11' : '20'
  await s.set('size', want)
  await wait(800)
  const shown = await s.text('size-text')
  await reload()
  await s.set('edit', true).catch(() => {})
  await wait(600)
  const after = await s.value('size')
  await s.finding(
    'brush-size-not-saved',
    after === want ? 'pass' : 'odd',
    after === want
      ? `Brush size ${want} survived a reload`
      : `Brush size changed from ${was} to ${want} (shown "${shown}"); after a reload it is ${after} again`,
    { was, want, after }
  )
  await s.set('size', was)
  await s.set('create', true)
  expectNoBug(s.bugs(), 'brush-size-not-saved')
})

test('a damaged saved draft does not lock you out of the project @real-apps', async () => {
  expectKnownBug('real-p2i-free', 'damaged-draft-loras-is-a-number')
  const versions = await s.versions()
  const key = await s.js<string | null>(
    `Object.keys(localStorage).find((k) => k.endsWith('riff:studio-draft:v1') && (localStorage.getItem('riff:current-project') === 'main' ? k === 'riff:studio-draft:v1' : k.includes(localStorage.getItem('riff:current-project')))) ?? null`
  )
  const draftKey = key ?? 'riff:studio-draft:v1'
  const saved = await s.js<string | null>(`localStorage.getItem(${JSON.stringify(draftKey)})`)
  const results: Record<string, unknown> = {}
  for (const [name, bad] of [
    ['loras-is-a-number', '{"loras":5}'],
    ['selected-is-a-number', '{"selectedImages":5}']
  ] as const) {
    await s.js(
      `(() => { localStorage.setItem(${JSON.stringify(draftKey)}, ${JSON.stringify(bad)}); return true })()`
    )
    await reload()
    await wait(1500)
    const seen = {
      models: await s.js<number>(`document.getElementById('model')?.options.length ?? -1`),
      versions: await s.versions(),
      status: await s.status(),
      runText: await s.text('run'),
      prompt: await s.value('prompt')
    }
    results[name] = seen
    await s.shot(`draft-${name}`)
    const broken = seen.models <= 0 || seen.versions !== versions
    await s.finding(
      `damaged-draft-${name}`,
      broken ? 'bug' : seen.status.error ? 'odd' : 'pass',
      broken
        ? `With the saved draft set to ${bad}, reopening shows ${seen.models} models in the list and ${seen.versions} of ${versions} pictures; status "${seen.status.text}"`
        : `With the saved draft set to ${bad}, the project still opens (${seen.versions} pictures)` +
            (seen.status.error ? `, but shows "${seen.status.text}"` : ''),
      seen
    )
  }
  await s.js(
    `(() => { const v = ${JSON.stringify(saved)}; if (v === null) localStorage.removeItem(${JSON.stringify(draftKey)}); else localStorage.setItem(${JSON.stringify(draftKey)}, v); return true })()`
  )
  await reload()
  await s.finding(
    'damaged-draft-recovered',
    (await s.versions()) === versions ? 'pass' : 'bug',
    `After putting the draft back, the project shows ${await s.versions()} of ${versions} pictures`,
    {}
  )
  expectNoBug(s.bugs(), /^damaged-draft-/)
})
