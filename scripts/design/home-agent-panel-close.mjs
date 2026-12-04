import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · route D's graph panel: open (header band), closed (the chat
 * widens), reopened from the asset card's ⋯ › Open workflow, pulsed when it
 * is already open, and the tree's graph in ComfyUI. Then a "build" prompt.
 *
 *   node scripts/design/home-agent-panel-close.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-panel-close')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)

async function fresh(expand = 'Manual') {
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
  for (const o of ['Workflow builds beside chat', expand, 'New'])
    await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  return { ctx, page }
}
async function send(page, prompt) {
  const box = page.locator('.mar-prompt textarea')
  await box.fill(prompt)
  await box.press('Enter')
}
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `panel-close-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}

{
  const { ctx, page } = await fresh()
  await send(page, 'Create an image of a tree')
  await page.waitForTimeout(2300)
  await shot(page, 'tree-graph-growing', 0)
  await page
    .getByText(/Here's your tree/)
    .last()
    .waitFor({ timeout: 25000 })
  await shot(page, 'open', 700)
  await page.getByRole('button', { name: 'Close workflow' }).click()
  await shot(page, 'closing', 220)
  await shot(page, 'closed', 600)
  await page.locator('.ha-result .mar-item').hover()
  await page.locator('.ha-result .mar-kebab').click()
  await shot(page, 'card-menu-open-workflow', 250)
  await page.getByRole('menuitem', { name: 'Open workflow' }).click()
  await shot(page, 'reopened', 700)
  await page.locator('.ha-result .mar-item').hover()
  await page.locator('.ha-result .mar-kebab').click()
  await page.getByRole('menuitem', { name: 'Open workflow' }).click()
  await shot(page, 'already-open-pulse', 250)
  await page.locator('.ha-graph-expand').click()
  await page.locator('aside.ha-panel').waitFor()
  await shot(page, 'tree-graph-in-comfyui', 700)
  await ctx.close()
}
{
  const { ctx, page } = await fresh()
  await send(page, 'Build me a workflow that upscales images')
  await page
    .getByText(/Here's your workflow/)
    .last()
    .waitFor({ timeout: 25000 })
  await shot(page, 'build-graph-unchanged', 700)
  await ctx.close()
}
await browser.close()
