import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the agent sidebar's Recent ⋯ menu (Alex 11-11): hover ⋯,
 * the menu, Rename (the open chat's header too), Pin (a Pinned group),
 * Delete's confirm, Archive with Undo. Files: recent-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-recent.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-recent')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 350) {
  await page.waitForTimeout(settle)
  const file = `recent-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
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
for (const o of ['B · Hand off on result', 'Agent box', 'New', 'Free'])
  await page.evaluate((label) => window.__protoPick(label), o)
await page.keyboard.press('Escape')
await page.mouse.click(700, 70)
const box = page.locator('.mar-prompt textarea')
await box.fill('Create an image of a tree')
await box.press('Enter')
await page
  .getByText(/Here's your/)
  .last()
  .waitFor({ timeout: 25000 })

const row = (t) =>
  page
    .locator('.group')
    .filter({ has: page.getByRole('button', { name: t, exact: true }) })
    .first()
const more = (t) => page.getByRole('button', { name: `More for ${t}` })

// Hover the open chat's row: ⋯ shows; open the menu.
await row('Oak at golden hour').hover()
await shot(page, 'hover-more')
await more('Oak at golden hour').click()
await shot(page, 'menu-open')

// Rename the open chat: the header follows.
await page.getByRole('menuitem', { name: 'Rename' }).click()
await page.waitForTimeout(200)
await page.keyboard.press('Meta+a')
await page.keyboard.type('Golden oak')
await shot(page, 'renaming', 100)
await page.keyboard.press('Enter')
await page.waitForTimeout(300)
check('header renamed', (await page.locator('header h1', { hasText: 'Golden oak' }).count()) > 0)
await shot(page, 'renamed')

// Pin a demo chat: a Pinned group above Recent.
await row('Coca-Cola shade swatches app').hover()
await more('Coca-Cola shade swatches app').click()
await page.getByRole('menuitem', { name: 'Pin' }).click()
await page.waitForTimeout(300)
check('pinned group', (await page.getByText('Pinned', { exact: true }).count()) > 0)
await shot(page, 'pinned-group')

// Delete a demo chat: asked first, in the menu.
await row('Seasonal backgrounds for Nike').hover()
await more('Seasonal backgrounds for Nike').click()
await page.getByRole('menuitem', { name: 'Delete' }).click()
await shot(page, 'delete-confirm')
await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
await page.waitForTimeout(300)
check(
  'deleted',
  (await page
    .getByRole('button', { name: 'Seasonal backgrounds for Nike', exact: true })
    .count()) === 0
)

// Archive the open chat: the empty New chat state; Undo brings it back.
await row('Golden oak').hover()
await more('Golden oak').click()
await page.getByRole('menuitem', { name: 'Archive' }).click()
await page.getByText('What do you want to make?', { exact: true }).waitFor()
await shot(page, 'archived-undo-toast', 200)
await page.getByRole('button', { name: 'Undo' }).click()
await page.waitForTimeout(400)
check('undo restored', (await page.locator('header h1', { hasText: 'Golden oak' }).count()) > 0)
await shot(page, 'undo-restored')

await browser.close()
