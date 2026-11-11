import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the workflow card ("build …") with its action row (Open in
 * ComfyUI, Make an app) and its graph cover, in each hand-off route; then
 * Make an app in B. Files: build-actions-<route>.png.
 *
 *   node scripts/design/home-agent-build-actions.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-build-actions')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
const BUILD = 'Build me a workflow that upscales images'
const ROUTES = [
  ['A', ['A · Hand off on send']],
  ['B', ['B · Hand off on result']],
  ['C', ['C · Auto hand-off']],
  ['D', ['D · Split, graph grows', 'Manual']]
]
for (const [key, opts] of ROUTES) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
  await page.goto(`${base}/design-landing.html?view=overview`)
  await page.getByText("Let's create!").first().waitFor()
  await page.getByRole('button', { name: 'Prototype' }).click()
  for (const o of [...opts, 'Agent box', 'New'])
    await page.getByRole('radio', { name: o, exact: true }).click()
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill(BUILD)
  await box.press('Enter')
  await page
    .getByText(/Here's your workflow/)
    .last()
    .waitFor({ timeout: 25000 })
  await page.waitForTimeout(800)
  await page.locator('.ha-result').last().scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(out, `build-actions-${key}.png`) })
  console.log(`build-actions-${key}.png`)
  if (key === 'B') {
    await page.getByRole('button', { name: 'Make an app' }).click()
    await page.getByText(/as an app/).waitFor({ timeout: 10000 })
    await page.waitForTimeout(600)
    await page.screenshot({ path: resolve(out, 'build-actions-B-make-an-app.png') })
    console.log('build-actions-B-make-an-app.png')
  }
  await ctx.close()
}
await browser.close()
