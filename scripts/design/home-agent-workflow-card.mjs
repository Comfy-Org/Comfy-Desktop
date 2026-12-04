import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Prototype menu › Workflow card (Alex 11-11): "Row" (Mar's
 * list item with her workflow icon, default) or "Card" (her WorkflowCover,
 * 384px). Route B full screen, then ComfyUI's Agent panel.
 * Files: wfcard-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-workflow-card.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-workflow-card')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `wfcard-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)

for (const style of ['Row', 'Card']) {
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
  await page.waitForFunction(() => window.__protoPick)
  for (const o of ['B · Hand off on result', 'Agent box', 'New', 'Free', 'Prod layout', style])
    await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Build me a workflow that upscales images')
  await box.press('Enter')
  await page.getByText(/Here's your workflow/).waitFor({ timeout: 25000 })
  await page.waitForTimeout(600)
  const item = page.locator('.ha-result .mar-item').last()
  const b = await item.boundingBox()
  console.log(`${style}: ${Math.round(b.width)}×${Math.round(b.height)}`)
  check(`${style}: 384px wide`, Math.abs(b.width - 384) < 2)
  if (style === 'Row') check('Row: compact height', b.height <= 64)
  await shot(page, `${style.toLowerCase()}-route-b`)
  await page
    .getByRole('button', { name: /Open in ComfyUI/ })
    .last()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await shot(page, `${style.toLowerCase()}-panel`, 900)
  await ctx.close()
}

await browser.close()
