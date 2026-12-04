import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · "N credits used in this chat" (Alex 11-11, "Yes, brief
 * it"): under the latest reply once the chat spent paid credits, the same
 * number the balance went down by; in the Using credits popover; in
 * ComfyUI's panel. Plus "make it 4x" in an upscale chat (in place, no new
 * picture). Files: spent-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-spent.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-spent')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `spent-${String(++n).padStart(2, '0')}-${name}.png`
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
async function reply(page, text, wait) {
  const c = page.locator('.mar-composer textarea').last()
  await c.fill(text)
  await c.press('Enter')
  const card = page.getByRole('button', { name: 'Continue', exact: true })
  await page.waitForTimeout(1200)
  if (await card.count()) await card.click()
  await page.getByText(wait).last().waitFor({ timeout: 25000 })
  await page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
  await page.waitForTimeout(500)
}
const lines = (page) => page.getByText(/credits? used in this chat/)
// The sidebar's Credits row (its number), from the page's text.
const balance = async (page) =>
  Number(
    (
      await page.evaluate(
        () => /Credits\s*([\d,]+)/.exec(globalThis.document.body.innerText)?.[1] ?? '0'
      )
    ).replace(/,/g, '')
  )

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
await tune(page, ['B · Hand off on result', 'Agent box', 'New', 'Free', 'Prod layout', 'Row'])
const box = page.locator('.mar-prompt textarea')
await box.fill('Create an image of a tree')
await box.press('Enter')
await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
await page.waitForTimeout(500)
check('free: no line', (await lines(page).count()) === 0)
await shot(page, 'before-first-paid-turn')

const start = await balance(page)
await tune(page, ['Using credits'])
await reply(page, 'make it warmer', /Here's the new version/)
const after1 = await balance(page)
const spent1 = start - after1
check(
  `first paid turn: "${spent1} credits used in this chat"`,
  (await lines(page).first().textContent()).includes(`${spent1} credits used in this chat`)
)
await shot(page, 'after-first-paid-turn')
await reply(page, 'make it golden', /Here's the new version/)
await page.waitForTimeout(800)
const spent2 = start - (await balance(page))
console.log('lines:', await lines(page).allTextContents())
check('only under the latest reply', (await lines(page).count()) === 1)
check(
  `total ${spent2} = the balance's drop`,
  (await lines(page).first().textContent()).includes(`${spent2.toLocaleString('en-US')} credits`)
)
await page.locator('.mar-dock .ha-usage').hover()
await page.waitForTimeout(500)
check('popover: This chat', (await page.getByText(`This chat: ${spent2} credits`).count()) > 0)
await shot(page, 'popover', 100)
await page.mouse.move(10, 10)
await page
  .getByRole('button', { name: /Show workflow/ })
  .first()
  .click()
await page
  .getByRole('button', { name: /Open in ComfyUI/ })
  .first()
  .click()
await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
check(
  'panel: the line',
  (await page
    .locator('aside.ha-panel')
    .getByText(/credits used in this chat/)
    .count()) === 1
)
await shot(page, 'panel', 800)
await ctx.close()

// "make it 4x" in an upscale chat: in place, no new picture.
{
  const c2 = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const p2 = await c2.newPage()
  await p2.addInitScript(() =>
    Object.entries({
      'comfy.design.mar.inspectHintSeen': '1',
      'comfy.design.mar.flowsHintSeen': '1',
      'comfy.design.mar.homeTour': '{"id":"off"}'
    }).forEach(([k, v]) => localStorage.setItem(k, v))
  )
  await p2.goto(`${base}/design-landing.html?view=overview&milestone=4.6&homeBox=ours`)
  await p2.getByText("Let's create!").first().waitFor()
  await tune(p2, ['B · Hand off on result', 'Agent box', 'New', 'Free', 'Row'])
  const b2 = p2.locator('.mar-prompt textarea')
  await b2.fill('Build me a workflow that upscales images')
  await b2.press('Enter')
  await p2.getByText(/Here's your workflow/).waitFor({ timeout: 25000 })
  const cards = await p2.locator('.ha-result').count()
  await reply(p2, 'make it 4x', /Done: it's 4× now\. Same workflow\./)
  check('4x: no new card', (await p2.locator('.ha-result').count()) === cards)
  check('4x: row reads "Upscale 4×"', (await p2.getByText('3 nodes · Upscale 4×').count()) > 0)
  await shot(p2, 'upscale-4x')
  await c2.close()
}

await browser.close()
