import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · @ references (Alex 11-12, "brief the prototyper on @"):
 * the composer's @ list (the Home palette's rows and footer), filtered,
 * chips, the reply that uses them, the @ button, Esc and Backspace, the
 * New chat empty state, and ComfyUI's panel (both layouts, with Nodes).
 * Files: at-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-at.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-at')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `at-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
async function chat(route, extra = []) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  page.on(
    'console',
    (m) => m.type() === 'warning' && /Vue warn/.test(m.text()) && console.log(m.text())
  )
  await page.addInitScript(() =>
    Object.entries({
      'comfy.design.mar.inspectHintSeen': '1',
      'comfy.design.mar.flowsHintSeen': '1',
      'comfy.design.mar.homeTour': '{"id":"off"}'
    }).forEach(([k, v]) => localStorage.setItem(k, v))
  )
  await page.goto(`${base}/design-landing.html?view=overview&milestone=4.6&homeBox=ours`)
  await page.getByText("Let's create!").first().waitFor()
  await page.waitForFunction(() => window.__protoPick)
  for (const o of [route, 'Agent box', 'New', 'Using credits', 'Row', ...extra])
    await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
  return { ctx, page }
}
async function reply(page, text, wait) {
  const c = page.locator('.mar-composer textarea').last()
  await c.fill(text)
  await c.press('Enter')
  await page.getByText(wait).last().waitFor({ timeout: 25000 })
  await page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
  await page.waitForTimeout(400)
}
const list = (page) => page.locator('.ha-at')
const heads = async (page) =>
  (await list(page).locator('.mar-search-head').allTextContents()).map((x) => x.trim())

// Full screen (B): the list, filtered, chips, the reply.
{
  const { ctx, page } = await chat('B · Hand off on result')
  await reply(page, 'Create an image of a lighthouse at dusk', /Here's a new one/)
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  const box = page.locator('.mar-dock textarea')
  await box.click()
  await page.keyboard.type('Run @')
  await list(page).waitFor()
  const h = await heads(page)
  check(`list: sections in order (${h.join(', ')})`, h.join() === 'Workflows,Apps,Assets')
  const first = await list(page).locator('.mar-search-row').first().innerText()
  check(
    `list: this chat first ("${first.replace(/\n/g, ' · ')}")`,
    /Upscale these/.test(first) && /In this chat · 3 nodes/.test(first)
  )
  check(
    'list: 3 at most per section',
    (await list(page).locator('.mar-search-group').first().locator('.mar-search-row').count()) <= 3
  )
  check(
    'list: opens upward over the dock',
    (await list(page).getAttribute('class')).includes('is-up')
  )
  await shot(page, 'list-empty')
  await page.keyboard.type('upsc')
  await page.waitForTimeout(200)
  await shot(page, 'list-filtered')
  const rowsNow = await list(page).locator('.mar-search-label').allTextContents()
  check(
    `filtered across sections (${rowsNow.join(', ')})`,
    rowsNow.length >= 1 && rowsNow.every((x) => /upsc/i.test(x))
  )
  await page.keyboard.press('Enter')
  check(
    '↵ adds a chip, the @query leaves the text',
    (await page.locator('.mar-dock [data-ref="workflow"]').count()) === 1 &&
      (await box.inputValue()) === 'Run '
  )
  await page.keyboard.type('on @light')
  await page.waitForTimeout(200)
  await list(page)
    .locator('.mar-search-group', { hasText: 'Assets' })
    .locator('.mar-search-row', { hasText: 'Lighthouse at dusk' })
    .first()
    .click()
  check(
    'click adds an asset chip with its thumbnail',
    (await page.locator('.mar-dock [data-ref="asset"] img').count()) === 1
  )
  await shot(page, 'chips')
  await page.keyboard.press('Enter')
  await page.getByText(/Ran Upscale these on Lighthouse at dusk/).waitFor({ timeout: 25000 })
  await page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
  await page.waitForTimeout(800)
  check(
    'reply: the chips in the bubble',
    (await page.locator('.mar-bubble [data-ref]').count()) === 2
  )
  check(
    'reply: card says what it ran on',
    (await page
      .locator('.ha-result')
      .last()
      .getByText(/On Lighthouse at dusk/)
      .count()) > 0
  )
  await shot(page, 'reply')
  // The @ button, Esc, no matches, Backspace.
  await page.getByRole('button', { name: 'Reference' }).first().click()
  await list(page).waitFor()
  check('@ button opens it, with an "@"', (await box.inputValue()) === '@')
  await page.keyboard.type('zzzz')
  check('"No matches"', (await list(page).getByText('No matches').count()) === 1)
  await page.keyboard.press('Escape')
  check(
    'Esc closes, leaves the text',
    (await list(page).count()) === 0 && (await box.inputValue()) === '@zzzz'
  )
  // Reviewer: after Esc, a new "@" opens it again.
  await box.fill('')
  await page.keyboard.type('@')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await page.keyboard.type('@')
  check('after Esc, a new "@" reopens the list', (await list(page).count()) === 1)
  await page.keyboard.press('Escape')
  await box.fill('')
  await page.keyboard.type('@Oak')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Backspace')
  check(
    'Backspace at the start removes the chip',
    (await page.locator('.mar-dock [data-ref]').count()) === 0
  )
  await page.getByRole('button', { name: 'New chat' }).first().click()
  const start = page.locator('.mar-composer textarea').first()
  await start.click()
  await page.keyboard.type('@')
  await list(page).waitFor()
  check(
    'New chat: the list, under the centred box',
    (await list(page).getAttribute('class')).includes('is-down')
  )
  await shot(page, 'new-chat-list')
  await ctx.close()
}

// ComfyUI's panel, both layouts: a Nodes section.
for (const layout of ['Mar', 'Prod layout']) {
  const { ctx, page } = await chat('B2 · No preview, promote ComfyUI', [layout])
  await page
    .getByRole('button', { name: /^Continue in ComfyUI/ })
    .first()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await page.waitForTimeout(800)
  const f = page.locator('aside.ha-panel textarea, aside.ha-panel input[type="text"]').last()
  await f.click()
  await page.keyboard.type('@')
  await list(page).waitFor()
  const h = await heads(page)
  check(`${layout}: Nodes too (${h.join(', ')})`, h.includes('Nodes'))
  await shot(page, `panel-${layout === 'Prod layout' ? 'prod' : 'mar'}`)
  await ctx.close()
}

await browser.close()
