import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Hand-off route B2 (no preview, promote ComfyUI): the tree
 * result with the header's Continue in ComfyUI, the recipe and the action
 * row; the header's states; the two nudges; the build card; after
 * Continue. Files: b2-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-b2.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-b2')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
const B2 = 'B2 · No preview, promote ComfyUI'
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `b2-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
async function fresh(opts) {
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
  await tune(page, [B2, 'Agent box', ...opts])
  return { ctx, page }
}
async function tune(page, opts) {
  await page.waitForFunction(() => window.__protoPick)
  for (const o of opts) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
}
async function send(page, text) {
  const box = page.locator('.mar-prompt textarea')
  await box.fill(text)
  await box.press('Enter')
}
async function reply(page, text) {
  const box = page.locator('.mar-composer textarea').last()
  await box.fill(text)
  await box.press('Enter')
}
const regen = (page) =>
  page
    .locator('.ha-result')
    .last()
    .getByRole('button', { name: /^Regenerate/ })

// New user on Cloud: the tree, then 3 Regenerates, then "make it 4:3", then Continue.
{
  const { ctx, page } = await fresh(['New'])
  await send(page, 'Create an image of a tree')
  await page
    .getByText(/Here's your tree/)
    .last()
    .waitFor({ timeout: 25000 })
  await shot(page, 'tree-result-header-recipe-row', 700)
  for (let i = 0; i < 3; i++) {
    await regen(page).click()
    await page.waitForTimeout(2100)
  }
  await page.locator('.ha-result-nudge').waitFor({ timeout: 5000 })
  await page.locator('.ha-result-nudge').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot(page, 'nudge-after-3-regenerates')
  await reply(page, 'make it 4:3')
  await page.getByText(/You can also change this directly in ComfyUI/).waitFor({ timeout: 15000 })
  await page.waitForTimeout(600)
  await shot(page, 'nudge-after-make-it-4-3')
  await tune(page, ['Signed out'])
  await shot(page, 'header-signed-out')
  await tune(page, ['Ready'])
  await page
    .locator('header')
    .getByRole('button', { name: /Continue in ComfyUI/ })
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await shot(page, 'after-continue-comfyui-panel', 900)
  await ctx.close()
}
// Returning, on My Local 1 (stopped): the header says it starts.
{
  const { ctx, page } = await fresh(['Returning'])
  await send(page, 'Create an image of a tree')
  await page
    .getByText(/Here's your tree/)
    .last()
    .waitFor({ timeout: 25000 })
  await shot(page, 'header-starts-my-local-1', 700)
  await ctx.close()
}
// "build …": the workflow card's row (Continue in ComfyUI, Make an app).
{
  const { ctx, page } = await fresh(['New'])
  await send(page, 'Build me a workflow that upscales images')
  await page
    .getByText(/Here's your workflow/)
    .last()
    .waitFor({ timeout: 25000 })
  await shot(page, 'build-workflow-card', 800)
  await ctx.close()
}
await browser.close()
