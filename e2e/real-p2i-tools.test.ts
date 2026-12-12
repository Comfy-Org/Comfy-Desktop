import { expect, test } from '@playwright/test'
import { openStudio, type Studio } from './support/realStudio'
import { expectKnownBug } from './support/realKnown'

let s: Studio

test.setTimeout(9 * 60_000)
test.beforeAll(async () => {
  s = await openStudio('real-p2i-tools')
})
test.afterAll(async () => {
  await s?.close()
})

async function cheap(prompt: string): Promise<void> {
  await s.dismissFailures()
  await s.click('image-view')
  await s.set('create', true)
  await s.set('model', 'moss-turbo')
  await s.set('ratio', 'small')
  await s.set('lock-seed', false)
  await s.set('seed', '')
  await s.set('prompt', prompt)
}
const jobCount = (): Promise<number> =>
  s.js(`document.querySelectorAll('#jobs li:not(.error)').length`)
async function untilNoJobs(timeoutMs: number): Promise<number> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if ((await jobCount()) === 0) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  return Math.round((Date.now() - started) / 1000)
}

test('Expand rewrites the prompt and Undo restores it; Compress shortens it; a rewrite that arrives after the prompt changed waits for review @real-apps', async () => {
  const short = 'a fox in snow'
  await cheap(short)
  const writers = await s.js<string[]>(
    `Array.from(document.getElementById('prompt-writer').options).map((o) => o.value + '=' + o.textContent.trim())`
  )
  const before = await s.balanceCents()
  await s.click('expand')
  await new Promise((resolve) => setTimeout(resolve, 800))
  const label = await s.js<string>(`document.querySelector('#jobs li strong')?.textContent ?? ''`)
  const seconds = await untilNoJobs(240_000)
  const failed = await s.failures()
  const expanded = await s.value('prompt')
  const status = await s.status()
  const undoShown = await s.js<boolean>(`!document.getElementById('undo-prompt').hidden`)
  await s.finding(
    'expand',
    failed.length ? 'bug' : expanded !== short && expanded.length > short.length ? 'pass' : 'bug',
    failed.length
      ? `Expand failed: "${failed.join(' | ')}"`
      : `Expand (${seconds}s, job "${label}") turned "${short}" into ${expanded.length} characters; status "${status.text}"`,
    { writers, expanded, status, undoShown }
  )
  await s.dismissFailures()
  if (undoShown) {
    await s.click('undo-prompt')
    const restored = await s.value('prompt')
    await s.finding(
      'expand-undo',
      restored === short ? 'pass' : 'bug',
      `Undo after Expand gives back "${restored}"`,
      { status: await s.status() }
    )
  }

  const long =
    'A wide cinematic photograph of a small red fox standing alert in deep fresh snow at the edge of a birch forest, ' +
    'early morning blue hour light, soft mist between the trunks, visible breath in the cold air, detailed fur with frost on the whiskers, ' +
    'shallow depth of field, 85mm lens, muted palette of blues and warm orange, quiet and still atmosphere, award-winning wildlife photography.'
  await s.set('prompt', long)
  await s.click('compress')
  const compressSeconds = await untilNoJobs(240_000)
  const compressFailed = await s.failures()
  const compressed = await s.value('prompt')
  await s.finding(
    'compress',
    compressFailed.length
      ? 'bug'
      : compressed !== long && compressed.length < long.length
        ? 'pass'
        : 'odd',
    compressFailed.length
      ? `Compress failed: "${compressFailed.join(' | ')}"`
      : `Compress (${compressSeconds}s) took ${long.length} characters down to ${compressed.length}`,
    { compressed, status: await s.status() }
  )
  await s.dismissFailures()

  await s.set('prompt', 'a heron at dawn')
  await s.click('expand')
  await new Promise((resolve) => setTimeout(resolve, 1500))
  await s.set('prompt', 'I typed something new meanwhile')
  await untilNoJobs(240_000)
  const kept = await s.value('prompt')
  const review = await s.js<{ shown: boolean; text: string }>(
    `({ shown: !document.getElementById('suggestion').hidden, text: document.getElementById('suggestion-text').textContent })`
  )
  await s.shot('rewrite-arrived-late')
  await s.finding(
    'expand-does-not-overwrite-new-typing',
    kept === 'I typed something new meanwhile' ? (review.shown ? 'pass' : 'odd') : 'bug',
    kept === 'I typed something new meanwhile'
      ? `A rewrite that arrived after the prompt changed did not overwrite it; review box ${review.shown ? 'offered the suggestion' : 'was NOT shown'}`
      : `A rewrite that arrived late REPLACED what was typed meanwhile: "${kept.slice(0, 80)}"`,
    { kept, review, status: await s.status(), failures: await s.failures() }
  )
  if (review.shown) {
    await s.click('dismiss-suggestion')
    const gone = await s.js<boolean>(`document.getElementById('suggestion').hidden`)
    await s.finding(
      'expand-dismiss-suggestion',
      gone ? 'pass' : 'bug',
      `Dismiss ${gone ? 'closes' : 'does NOT close'} the suggestion`,
      {}
    )
  }
  await new Promise((resolve) => setTimeout(resolve, 31_000))
  const after = await s.balanceCents()
  await s.finding(
    'prompt-tools-cost',
    'info',
    `Three prompt rewrites cost ${before !== null && after !== null ? (before - after).toFixed(3) : '?'} cents in total`,
    { before, after }
  )
  expect(s.bugs().filter((f) => f.id.startsWith('expand') || f.id === 'compress')).toEqual([])
})

test('Regenerate makes a new seed from the same recipe; Reuse settings puts the recipe back into the form @real-apps', async () => {
  await cheap('A brass key on a green velvet cloth.')
  await s.set('seed', 77)
  await s.set('lock-seed', true)
  const first = await s.generate({ timeoutMs: 180_000 })
  const recipeA = await s.js<string>(`document.getElementById('recipe-text').textContent`)
  await s.set('lock-seed', false)
  await s.set('seed', '')
  const before = await s.versions()
  const rerollLabel = await s.text('reroll')
  await s.click('reroll')
  const started = Date.now()
  while (
    (await s.versions()) === before &&
    Date.now() - started < 180_000 &&
    !(await s.failures()).length
  ) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  await s.js(
    `(() => { document.getElementById('versions').lastElementChild.click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 400))
  const recipeB = await s.js<string>(`document.getElementById('recipe-text').textContent`)
  const promptB = await s.js<string>(`document.getElementById('recipe-text').title`)
  await s.finding(
    'regenerate',
    first.ok &&
      (await s.versions()) === before + 1 &&
      recipeB !== recipeA &&
      promptB === 'A brass key on a green velvet cloth.'
      ? 'pass'
      : 'bug',
    `Regenerate ("${rerollLabel}"): from "${recipeA}" to "${recipeB}", ${(await s.versions()) - before} new version`,
    { first, recipeA, recipeB, promptB, failures: await s.failures() }
  )
  await s.dismissFailures()

  await s.js(
    `(() => { const all = document.getElementById('versions').children; all[all.length - 2].click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 400))
  await s.set('model', 'anima')
  await s.set('ratio', '16:9')
  await s.set('prompt', 'scrambled')
  await s.js(
    `(() => { document.getElementById('recipe').open = true; document.getElementById('reuse').click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 800))
  const form = {
    model: await s.value('model'),
    ratio: await s.value('ratio'),
    size: `${await s.value('width')}x${await s.value('height')}`,
    prompt: await s.value('prompt'),
    seed: await s.value('seed'),
    locked: await s.js<boolean>(`document.getElementById('lock-seed').checked`),
    steps: await s.value('steps')
  }
  const back =
    form.model === 'moss-turbo' &&
    form.prompt === 'A brass key on a green velvet cloth.' &&
    form.seed === '77' &&
    form.size === '512x512'
  await s.finding(
    'reuse-settings',
    back ? 'pass' : 'bug',
    back
      ? 'Reuse settings restored model, prompt, size and seed 77'
      : `Reuse settings left the form as ${JSON.stringify(form)}`,
    form
  )
  expect(s.bugs().filter((f) => f.id === 'regenerate' || f.id === 'reuse-settings')).toEqual([])
})

test('version strip and keyboard: arrows move between versions, Alt+2 opens the Board, typing in the prompt does not trigger shortcuts @real-apps', async () => {
  await s.click('image-view')
  const count = await s.versions()
  test.skip(count < 2, 'needs two versions')
  const currentIndex = (): Promise<number> =>
    s.js(
      `Array.from(document.getElementById('versions').children).findIndex((b) => b.getAttribute('aria-current') === 'true')`
    )
  await s.js(
    `(() => { document.getElementById('versions').lastElementChild.click(); document.getElementById('surface').focus(); return true })()`
  )
  const last = await currentIndex()
  await s.press('Left')
  const afterLeft = await currentIndex()
  await s.press('Right')
  const afterRight = await currentIndex()
  await s.press('Right')
  const pastEnd = await currentIndex()
  await s.finding(
    'keys-arrows',
    afterLeft === last - 1 && afterRight === last && pastEnd === last ? 'pass' : 'bug',
    `Arrow keys on the canvas: from ${last} Left -> ${afterLeft}, Right -> ${afterRight}, Right again at the end -> ${pastEnd}`,
    {}
  )

  await s.set('prompt', '')
  await s.js(`document.getElementById('prompt').focus()`)
  const versionBefore = await currentIndex()
  await s.press('Left')
  await s.press('Space')
  const tabWhileTyping = await s.js<string>(
    `document.getElementById('image-panel').hidden ? 'board' : 'image'`
  )
  const versionAfter = await currentIndex()
  await s.finding(
    'keys-not-while-typing',
    versionAfter === versionBefore && tabWhileTyping === 'image' ? 'pass' : 'bug',
    `Left arrow and Space inside the prompt box: selected version ${versionBefore} -> ${versionAfter}, view ${tabWhileTyping}`,
    {}
  )

  await s.press('2', ['alt'])
  const viewAlt2 = await s.js<string>(
    `document.getElementById('image-panel').hidden ? 'board' : 'image'`
  )
  await s.press('1', ['alt'])
  const viewAlt1 = await s.js<string>(
    `document.getElementById('image-panel').hidden ? 'board' : 'image'`
  )
  await s.finding(
    'keys-alt-tabs',
    viewAlt2 === 'board' && viewAlt1 === 'image' ? 'pass' : 'bug',
    `Alt+2 -> ${viewAlt2}, Alt+1 -> ${viewAlt1}`,
    {}
  )
  expect(s.bugs().filter((f) => f.id.startsWith('keys-'))).toEqual([])
})

test('Board: every picture has a card; Remove takes it off and Undo brings it back; the picture stays in the project @real-apps', async () => {
  const versions = await s.versions()
  test.skip(versions < 2, 'needs two versions')
  await s.click('board-view')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const cards = (): Promise<number> =>
    s.js(
      `Array.from(document.querySelectorAll('#board-images [data-image-id]')).filter((c) => getComputedStyle(c).display !== 'none' && getComputedStyle(c).visibility !== 'hidden').length`
    )
  const counted = await s.text('board-count')
  const shown = await cards()
  await s.shot('board')
  await s.finding(
    'board-count-matches',
    Number(counted) === shown ? 'pass' : 'odd',
    `Board tab says ${counted}; ${shown} cards are visible; the project has ${versions} versions`,
    {}
  )
  await s.js(
    `(() => { document.querySelector('#board-images [data-image-id] .card-remove')?.click(); return true })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 900))
  const afterRemove = {
    count: await s.text('board-count'),
    cards: await cards(),
    note: await s.text('board-removal-note'),
    undo: await s.js<boolean>(`!document.getElementById('board-removal').hidden`)
  }
  await s.click('image-view')
  const stillInProject = await s.versions()
  await s.click('board-view')
  await s.click('undo-board-removal')
  await new Promise((resolve) => setTimeout(resolve, 900))
  const afterUndo = { count: await s.text('board-count'), cards: await cards() }
  await s.finding(
    'board-remove-undo',
    Number(afterRemove.count) === Number(counted) - 1 &&
      afterRemove.undo &&
      stillInProject === versions &&
      afterUndo.count === counted
      ? 'pass'
      : 'bug',
    `Remove: count ${counted} -> ${afterRemove.count} ("${afterRemove.note}"), versions in project still ${stillInProject}; Undo: count -> ${afterUndo.count}`,
    { afterRemove, afterUndo }
  )
  await s.click('image-view')
  expect(s.bugs().filter((f) => f.id.startsWith('board-'))).toEqual([])
})

test('Board variations: Preview prompts writes the asked number, one of them generates, and "Use prompt" gives back the prompt that was shown @real-apps', async () => {
  test.skip((await s.versions()) < 1, 'needs a picture')
  expectKnownBug('real-p2i-tools', 'variation-use-prompt-returns-boilerplate')
  await cheap('placeholder')
  await s.set('model', 'qwen')
  await s.set('ratio', 'small')
  await s.click('board-view')
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const opened = await s.js<string | null>(`(() => {
    const cards = Array.from(document.querySelectorAll('#board-images [data-image-id]'))
    const card = cards.find((c) => /512 × 512/.test(c.querySelector('small')?.textContent ?? '') && c.getClientRects().length)
    if (!card) return null
    card.querySelector('.card-mood').click()
    return card.querySelector('small').textContent
  })()`)
  test.skip(!opened, 'no 512 x 512 card on the Board')
  await new Promise((resolve) => setTimeout(resolve, 900))
  await s.set('mood-direction', 'scene')
  await s.set('mood-count', '2')
  const setsBefore = await s.js<number>(
    `document.querySelectorAll('#board-images .variation-set').length`
  )
  const buttonText = await s.text('write-variations')
  await s.click('write-variations')
  const started = Date.now()
  let cards = 0
  let note = ''
  while (Date.now() - started < 240_000) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    cards = await s.js<number>(
      `(() => { const sets = document.querySelectorAll('#board-images .variation-set'); const set = sets[0]; return sets.length > ${setsBefore} ? set.querySelectorAll('.variation-card').length : 0 })()`
    )
    note = await s.js<string>(
      `document.querySelector('#board-images .variation-set')?.querySelector('.set-heading')?.textContent ?? ''`
    )
    const busy = await s.js<number>(`document.querySelectorAll('#jobs li:not(.error)').length`)
    if (cards > 0 || (busy === 0 && Date.now() - started > 8000)) break
  }
  const writeSeconds = Math.round((Date.now() - started) / 1000)
  const prompts = await s.js<string[]>(
    `Array.from(document.querySelector('#board-images .variation-set')?.querySelectorAll('.variation-card textarea') ?? []).map((t) => t.value)`
  )
  await s.shot('variations-written')
  await s.finding(
    'variations-preview-prompts',
    cards === 2 ? 'pass' : cards > 0 ? 'odd' : 'bug',
    cards > 0
      ? `"${buttonText}" for 2 variations of "${opened}" returned ${cards} prompt(s) in ${writeSeconds}s`
      : `"${buttonText}" returned no prompts after ${writeSeconds}s: "${note}" / failures ${JSON.stringify(await s.failures())}`,
    { prompts, note, failures: await s.failures() }
  )
  await s.dismissFailures()
  if (cards > 0) {
    const versionsBefore = await s.versions()
    await s.js(`(() => {
      const card = document.querySelector('#board-images .variation-set .variation-card')
      Array.from(card.querySelectorAll('.variation-actions button')).find((b) => b.textContent.trim() === 'Generate').click()
      return true
    })()`)
    const runStarted = Date.now()
    let state = ''
    while (Date.now() - runStarted < 300_000) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
      state = await s.js<string>(
        `document.querySelector('#board-images .variation-set .variation-card small[role="status"]')?.textContent ?? ''`
      )
      const busy = await s.js<number>(`document.querySelectorAll('#jobs li:not(.error)').length`)
      if (state || (busy === 0 && Date.now() - runStarted > 8000)) break
    }
    const made = (await s.versions()) - versionsBefore
    await s.shot('variation-generated')
    await s.finding(
      'variation-generate-one',
      made === 1 && state === 'Saved to project' ? 'pass' : 'bug',
      made === 1
        ? `One variation generated with Qwen in ${Math.round((Date.now() - runStarted) / 1000)}s (card says "${state}")`
        : `Generating one variation gave ${made} picture(s); card says "${state}"; failures ${JSON.stringify(await s.failures())}`,
      { state, made }
    )
    if (made === 1) {
      await s.js(
        `(() => { document.querySelector('#board-images .variation-set .variation-card .use-prompt').click(); return true })()`
      )
      await new Promise((resolve) => setTimeout(resolve, 900))
      const used = await s.value('prompt')
      const shown = prompts[0] ?? ''
      await s.click('image-view')
      await s.js(
        `(() => { document.getElementById('versions').lastElementChild.click(); return true })()`
      )
      await new Promise((resolve) => setTimeout(resolve, 400))
      const name = await s.text('art-name')
      await s.saveArt('variation-result')
      await s.finding(
        'variation-use-prompt-returns-boilerplate',
        used.trim() === shown.trim() ? 'pass' : 'bug',
        used.trim() === shown.trim()
          ? '"Use prompt" on a generated variation gives back the prompt shown on the card'
          : `"Use prompt" on a generated variation puts this into the prompt box instead of the card's text: "${used.slice(0, 150)}..." (the card showed "${shown.slice(0, 80)}..."); the saved picture is also named "${name.slice(0, 80)}..."`,
        { used, shown, name }
      )
    }
  }
  await s.dismissFailures()
  await s.click('image-view')
  expect(s.bugs().filter((f) => f.id.startsWith('variation'))).toEqual([])
})
