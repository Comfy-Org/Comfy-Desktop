import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · free agent credits (Alex 11-11): "Free" with a usage ring
 * or "Using credits" in the box (Home's three composers, the chat, New
 * chat, ComfyUI's panel) and their hover popovers; signed out and no build
 * in the box (nothing under it); the switch card before a turn and the
 * pause partway through one; Add credits; the palette's Ask agent row.
 * Prototype menu › Agent credits sets each moment. Files: turns-NN-*.png.
 *
 *   node scripts/design/home-agent-turns.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-turns')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `turns-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
async function tune(page, opts) {
  await page.waitForFunction(() => window.__protoPick)
  for (const o of opts) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
}
async function fresh(opts) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  await page.addInitScript(() =>
    Object.entries({
      'comfy.design.mar.inspectHintSeen': '1',
      'comfy.design.mar.flowsHintSeen': '1',
      'comfy.design.mar.homeTour': '{"id":"off"}'
    }).forEach(([k, v]) => localStorage.setItem(k, v))
  )
  await page.goto(`${base}/design-landing.html?view=overview&milestone=4.6&homeBox=ours`)
  await page.getByText("Let's create!").first().waitFor()
  await tune(page, opts)
  return { ctx, page }
}
const done = (page) =>
  page
    .getByText(/Here's (your|the new)/)
    .last()
    .waitFor({ timeout: 25000 })
async function homeSend(page, text) {
  const box = page.locator('.mar-prompt textarea')
  await box.fill(text)
  await box.press('Enter')
}
async function reply(page, text) {
  const box = page.locator('.mar-composer textarea').last()
  await box.fill(text)
  await box.press('Enter')
}
const usage = (page) => page.locator('.ha-usage').first()
const B = 'B · Hand off on result'

// 1 · Home, P2's palette open: "Free" stays in the box; Ask agent · free.
{
  const { ctx, page } = await fresh(['P2 · Hybrid typeahead', 'New', 'Free'])
  const box = page.locator('.mar-prompt textarea')
  await box.click()
  await box.fill('Create an image of a tree')
  check('palette Ask agent · free', (await page.getByText('on Cloud · free').count()) > 0)
  await shot(page, 'home-p2-free')
  await ctx.close()
}

// 2 · The ring low and almost used, and its popover; Using credits and its.
for (const [k, state] of [
  ['low', 'Free'],
  ['almost', 'Free, almost used'],
  ['using-credits', 'Using credits']
]) {
  const { ctx, page } = await fresh(['Agent box', 'New', state])
  await usage(page).hover()
  await page.waitForTimeout(500)
  await shot(page, `home-${k}-popover`, 100)
  await ctx.close()
}

// 3 · Signed out and No build: in the box, nothing under it.
for (const [k, state] of [
  ['signed-out', 'Signed out'],
  ['no-build', 'No build']
]) {
  const { ctx, page } = await fresh(['Agent box', 'Returning', state])
  const line = await page.getByText(/Send anyway/).count()
  check(`${k}: nothing under the box`, line === 0)
  await shot(page, `home-${k}`)
  if (k === 'no-build') {
    await page.getByRole('button', { name: 'Choose where' }).click()
    await shot(page, 'no-build-choose-where-open')
    await page.keyboard.press('Escape')
  }
  await ctx.close()
}

// 4 · Almost used: the next run pauses partway; Continue finishes it on
// credits (13,853 → 13,822); the chat composer then says Using credits.
{
  const { ctx, page } = await fresh([B, 'Agent box', 'New', 'Free, almost used'])
  await homeSend(page, 'Create an image of a tree')
  await page.getByText('Your free agent credits are used up').waitFor({ timeout: 15000 })
  await shot(page, 'paused-mid-turn')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await done(page)
  check('composer says Using credits', (await page.getByText('Using credits').count()) > 0)
  await page.locator('.mar-dock .ha-usage').hover()
  await page.waitForTimeout(500)
  check('balance 13,822', (await page.getByText('13,822 credits left').count()) > 0)
  await shot(page, 'resumed-chat-using-credits-popover', 100)
  await ctx.close()
}

// 5 · Using credits, not yet OK'd: the card before the turn; Cancel.
{
  const { ctx, page } = await fresh([B, 'Agent box', 'New', 'Using credits'])
  await homeSend(page, 'Create an image of a tree')
  await page.getByText('Your free agent credits are used up').waitFor()
  await shot(page, 'before-turn-card')
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await shot(page, 'before-turn-cancelled')
  await ctx.close()
}

// 6 · ComfyUI's panel (route A is gone: B › Show workflow › Open in
// ComfyUI): almost used, a reply in the panel pauses there.
{
  const { ctx, page } = await fresh([B, 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await done(page)
  await page.getByRole('button', { name: 'Show workflow' }).click()
  await page
    .getByRole('button', { name: /Open in ComfyUI/ })
    .first()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await tune(page, ['Free, almost used'])
  const input = page.locator('aside.ha-panel input, aside.ha-panel textarea').first()
  await input.fill('Make it autumn')
  await input.press('Enter')
  await page
    .locator('aside.ha-panel')
    .getByText('Your free agent credits are used up')
    .waitFor({ timeout: 15000 })
  check('still in ComfyUI', (await page.locator('aside.ha-panel').count()) > 0)
  await shot(page, 'panel-paused')
  await page
    .locator('aside.ha-panel')
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await done(page)
  await shot(page, 'panel-resumed', 600)
  await ctx.close()
}

// 7 · Out of credits and almost used: the pause asks for credits; Add
// credits › dialog › lands › it finishes by itself.
{
  const { ctx, page } = await fresh([B, 'Agent box', 'New', 'Free, almost used', 'Out of credits'])
  await homeSend(page, 'Create an image of a tree')
  await page.getByText("You're out of credits").waitFor({ timeout: 15000 })
  await shot(page, 'paused-out-of-credits')
  await page.getByRole('button', { name: 'Add credits' }).last().click()
  await page.getByRole('dialog').waitFor()
  await shot(page, 'add-credits-dialog')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Continue/ })
    .click()
  await page.getByText('Checkout opened in your browser').first().waitFor()
  await shot(page, 'add-credits-opened', 200)
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 8000 })
  await done(page)
  check('finished after Add credits', (await page.getByText('Using your credits').count()) > 0)
  await shot(page, 'add-credits-finished', 600)
  await ctx.close()
}

// 8 · P3, Using credits: Ask agent · uses credits. New chat: Free in its box.
{
  const { ctx, page } = await fresh(['P3 · Router decides', 'New', 'Using credits'])
  const box = page.locator('.mar-prompt textarea')
  await box.click()
  await box.fill('Build me a workflow that upscales images')
  check(
    'P3 Ask agent · uses credits',
    (await page.getByText('on Cloud · uses credits').count()) > 0
  )
  await shot(page, 'p3-uses-credits')
  await ctx.close()
}
{
  const { ctx, page } = await fresh([B, 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await done(page)
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  await shot(page, 'new-chat-free')
  await ctx.close()
}

// 9 · Reviewer: No build › "Choose where" picks Comfy Cloud and resolves
// the pick card; a reply at "almost" pauses before anything generates.
{
  const { ctx, page } = await fresh([B, 'Agent box', 'Returning', 'No build', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await page.getByText('Pick where to run it').first().waitFor()
  await page.getByRole('button', { name: 'Choose where' }).last().click()
  await page
    .getByRole('menuitem', { name: /Comfy Cloud/ })
    .first()
    .click()
  await done(page)
  check('Choose where resolves the pick card', true)
  await tune(page, ['Free, almost used'])
  await reply(page, 'Make it autumn')
  await page.getByText('Your free agent credits are used up').waitFor({ timeout: 15000 })
  const cards = await page.locator('.ha-result').count()
  check('reply paused before generating (still 1 card)', cards === 1)
  await shot(page, 'reply-paused-before-run')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page
    .getByText(/Here's (a new one|the new version)/)
    .last()
    .waitFor({ timeout: 20000 })
  check('resumed into a new card', (await page.locator('.ha-result').count()) === 2)
  await ctx.close()
}

await browser.close()
