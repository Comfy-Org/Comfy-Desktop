import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the workflow card ("build …") with its action row (Open in
 * ComfyUI, Make an app) and its graph cover, in each hand-off route.
 * Files: build-actions-<route>.png. Make an app: home-agent-make-app.mjs.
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
const ALL = [
  ['B', ['B · Hand off on result']],
  ['C', ['C · Auto hand-off']],
  ['D', ['D · Split, graph grows', 'Manual']]
]
const only = process.env.ONLY?.split(',')
const ROUTES = only ? ALL.filter(([k]) => only.includes(k)) : ALL
for (const [key, opts] of ROUTES) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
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
  for (const o of [...opts, 'Agent box', 'New'])
    await page.evaluate((label) => window.__protoPick(label), o)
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
  await ctx.close()
}
await browser.close()
