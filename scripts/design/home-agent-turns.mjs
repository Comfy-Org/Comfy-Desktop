import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · free agent turns (Alex 11-11): the note in the box (Home
 * with P2's palette open, the chat, New chat), the last free turn, the
 * one-time switch card, a paid turn's cost, and the palette's Ask agent row
 * free vs paid. Prototype menu › Agent turns sets each moment.
 * Files: turns-NN-<moment>.png.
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
async function tune(page, opts) {
  await page.getByRole('button', { name: 'Prototype' }).click()
  for (const o of opts) await page.getByRole('radio', { name: o, exact: true }).click()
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
  await page.goto(`${base}/design-landing.html?view=overview`)
  await page.getByText("Let's create!").first().waitFor()
  await tune(page, opts)
  return { ctx, page }
}
const done = (page) =>
  page
    .getByText(/Here's (your|the new)/)
    .last()
    .waitFor({ timeout: 20000 })
async function reply(page, text) {
  const box = page.locator('.mar-composer textarea').last()
  await box.fill(text)
  await box.press('Enter')
}

// 1 · Home with P2's palette open: the note stays in the box; Ask agent
// says "free turn". Then the Agent box, no palette.
{
  const { ctx, page } = await fresh(['P2 · Hybrid typeahead', 'New', '2 free'])
  const box = page.locator('.mar-prompt textarea')
  await box.click()
  await box.fill('Create an image of a tree')
  await shot(page, 'home-p2-palette-free')
  await tune(page, ['Agent box'])
  await shot(page, 'home-agent-box')
  await ctx.close()
}

// 2 · One free turn left: the last-free note; the reply hits the switch
// card; Continue; the paid turn's cost; the chat composer shows credits.
{
  const { ctx, page } = await fresh(['B · Hand off on result', 'Agent box', 'New', '1 free'])
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await done(page)
  await shot(page, 'last-free-turn', 600)
  await reply(page, 'Make it autumn')
  await page.getByText('Your free agent turns are used up').waitFor()
  await shot(page, 'switch-card')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByText(/this turn: \d+ credits/).waitFor({ timeout: 20000 })
  await page.waitForTimeout(800)
  await page.locator('.mar-dock').scrollIntoViewIfNeeded()
  await shot(page, 'paid-turn-chat-composer')
  await ctx.close()
}

// 3 · The switch card's Cancel.
{
  const { ctx, page } = await fresh(['B · Hand off on result', 'Agent box', 'New', '0 free'])
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page.getByText('Your free agent turns are used up').waitFor()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await shot(page, 'switch-cancelled')
  await ctx.close()
}

// 4 · No free turns: the palette's Ask agent row (P2, P3) says credits.
for (const [p, opt] of [
  ['p2', 'P2 · Hybrid typeahead'],
  ['p3', 'P3 · Router decides']
]) {
  const { ctx, page } = await fresh([opt, 'New', '0 free'])
  const box = page.locator('.mar-prompt textarea')
  await box.click()
  await box.fill('Build me a workflow that upscales images')
  if (p === 'p2') await page.keyboard.press('ArrowDown')
  await shot(page, `${p}-ask-agent-uses-credits`)
  await ctx.close()
}

// 5 · New chat's empty state.
{
  const { ctx, page } = await fresh(['Agent box', 'New', '2 free'])
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Build me a workflow that upscales images')
  await box.press('Enter')
  await done(page).catch(() => {})
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  await shot(page, 'new-chat-1-free-left')
  await ctx.close()
}

await browser.close()
