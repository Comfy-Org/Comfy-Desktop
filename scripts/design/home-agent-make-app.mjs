import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Make an app from the Home workflow card: Mar's app builder
 * opens with this chat's workflow loaded; the sidebar's chat row brings
 * you back. Files: make-app-01-card, -02-builder, -02b-layout-picked,
 * -03-back.
 *
 *   node scripts/design/home-agent-make-app.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-make-app')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2
})
const page = await ctx.newPage()
await page.goto(`${base}/design-landing.html?view=overview`)
await page.getByText("Let's create!").first().waitFor()
await page.getByRole('button', { name: 'Prototype' }).click()
for (const o of ['B · Hand off on result', 'Agent box', 'New'])
  await page.getByRole('radio', { name: o, exact: true }).click()
await page.keyboard.press('Escape')
await page.mouse.click(700, 70)
const box = page.locator('.mar-prompt textarea')
await box.fill('Build me a workflow that upscales images')
await box.press('Enter')
await page
  .getByText(/Here's your workflow/)
  .last()
  .waitFor({ timeout: 25000 })
await page.waitForTimeout(800)
await page.screenshot({ path: resolve(out, 'make-app-01-card.png') })
console.log('make-app-01-card.png')
await page.locator('.ha-result').getByRole('button', { name: 'Make an app' }).click()
await page.getByText(/Your graph stays as it is/).waitFor({ timeout: 10000 })
// Straight on to her layout step (no source card to click again).
await page.getByText(/Pick a layout/).waitFor({ timeout: 10000 })
await page.waitForTimeout(900)
await page.screenshot({ path: resolve(out, 'make-app-02-builder.png') })
console.log('make-app-02-builder.png')
// Pick a layout: the app beside it keeps this workflow's name and inputs.
await page.getByRole('button', { name: 'Inputs left' }).click()
await page.getByText(/People change/).waitFor({ timeout: 10000 })
await page.waitForTimeout(2600)
await page.screenshot({ path: resolve(out, 'make-app-02b-layout-picked.png') })
console.log('make-app-02b-layout-picked.png')
await page.getByRole('button', { name: 'Upscale images', exact: true }).click()
await page
  .getByText(/Here's your workflow/)
  .last()
  .waitFor({ timeout: 10000 })
await page.waitForTimeout(600)
await page.screenshot({ path: resolve(out, 'make-app-03-back.png') })
console.log('make-app-03-back.png')
await browser.close()
