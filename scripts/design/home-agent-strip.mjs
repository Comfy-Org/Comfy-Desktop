import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the variant strip under the asset card, in each route that
 * shows it (full screen: B, D; ComfyUI's panel: A, C, D-auto): one result,
 * regenerating, three variants, keyboard focus.
 *
 *   TAG=after node scripts/design/home-agent-strip.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-strip')
const base = process.argv[3] ?? 'http://localhost:5199'
const tag = process.env.TAG ?? 'after'
mkdirSync(out, { recursive: true })

const ROUTES = [
  ['B', ['Workflow beside chat, on click']],
  ['D', ['Workflow builds beside chat', 'Manual']],
  ['C', ['C · Auto hand-off']],
  ['D-auto', ['Workflow builds beside chat', 'Auto']]
]
const only = process.env.ONLY?.split(',')
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)

for (const [key, opts] of ROUTES) {
  if (only && !only.includes(key)) continue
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
  for (const o of [...opts, 'New']) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page
    .getByText(/Here's your tree/)
    .last()
    .waitFor({ timeout: 25000 })
  await page.waitForTimeout(600)
  const card = page.locator('.ha-result').last()
  const shot = async (name) => {
    await page.waitForTimeout(250)
    const file = `strip-${tag}-${key}-${name}.png`
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(out, file) })
    console.log(file)
  }
  await shot('1-single')
  const regen = card.getByRole('button', { name: /Regenerate/ })
  await regen.click()
  await page.waitForTimeout(500)
  await shot('2-regenerating')
  await page.waitForTimeout(1800)
  await regen.click()
  await page.waitForTimeout(2300)
  await shot('3-three-variants')
  await card.getByRole('button', { name: 'Variant 1' }).focus()
  await page.keyboard.press('ArrowRight')
  await shot('4-keyboard')
  await ctx.close()
}
await browser.close()
