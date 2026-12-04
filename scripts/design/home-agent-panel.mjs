import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · ComfyUI's Agent panel (Alex 11-11), Prototype menu ›
 * Agent panel: "Prod layout" (docked right, prod's header, empty state and
 * composer) and "Mar" (her floating box), both on Mar's floating surface.
 * Continued from Home (B › Show workflow › Open in ComfyUI), Prod's empty
 * state (+), a starter sent from the panel. Files: panel-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-panel.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-panel')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 500) {
  await page.waitForTimeout(settle)
  const file = `panel-${String(++n).padStart(2, '0')}-${name}.png`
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
async function intoComfy(opts) {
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
  await tune(page, ['B · Hand off on result', 'Agent box', 'New', 'Free', ...opts])
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
  await page.getByRole('button', { name: 'Show workflow' }).click()
  await page
    .getByRole('button', { name: /Open in ComfyUI/ })
    .first()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  return { ctx, page }
}

// 1 · Mar's box, continued from Home.
{
  const { ctx, page } = await intoComfy(['Mar'])
  check('Mar: no From Home badge', (await page.getByText('From Home').count()) === 0)
  check(
    'Mar: no Home icon',
    (await page.locator('aside.ha-panel [aria-label="Back to Home"]').count()) === 0
  )
  await shot(page, 'mar-continued')
  await ctx.close()
}

// 2 · Prod layout, continued; then + gives its empty state; a starter
// sent from the panel runs there.
{
  const { ctx, page } = await intoComfy(['Prod layout'])
  const panel = page.locator('aside.ha-panel')
  check('Prod: Comfy Agent header', (await panel.getByText('Comfy Agent').count()) === 1)
  check('Prod: chat title row', (await panel.getByText('Oak at golden hour').count()) > 0)
  await shot(page, 'prod-continued')
  await panel.getByRole('button', { name: 'New chat' }).click()
  await panel.getByText('What do you want to make?').waitFor()
  await shot(page, 'prod-empty')
  await panel.getByRole('button', { name: 'Build an image-to-video workflow' }).click()
  await panel.getByRole('button', { name: 'Send' }).click()
  await page.getByText(/Here's your workflow/).waitFor({ timeout: 25000 })
  check('Prod: ran in the panel', (await page.locator('aside.ha-panel').count()) > 0)
  // Reviewer: the tab and the canvas follow the new chat.
  check(
    'tab renamed to the new chat',
    (await page.getByText(/^An image-to-video w/).count()) > 0 &&
      (await page.getByText('Oak at golden hour', { exact: true }).count()) === 0
  )
  await shot(page, 'prod-started-here', 800)
  await ctx.close()
}

// 3 · Light theme, Prod layout.
{
  const { ctx, page } = await intoComfy(['Prod layout'])
  await page.evaluate(() =>
    globalThis.document.documentElement.setAttribute('data-ds-theme', 'light')
  )
  await shot(page, 'prod-light')
  await ctx.close()
}

// 4 · Reviewer: after a panel new chat, the kept chat gets back into
// ComfyUI (full screen › Recent › its graph's Open in ComfyUI).
{
  const { ctx, page } = await intoComfy(['Prod layout'])
  const panel = page.locator('aside.ha-panel')
  await panel.getByRole('button', { name: 'New chat' }).click()
  await panel.locator('textarea').fill('Create an image of a lighthouse at dusk')
  await panel.getByRole('button', { name: 'Send' }).click()
  await page.getByText(/Here's your image/).waitFor({ timeout: 25000 })
  await panel.getByRole('button', { name: 'Full screen' }).click()
  await page.getByRole('button', { name: 'Oak at golden hour', exact: true }).first().click()
  await page.getByText(/Here's your tree/).waitFor()
  const show = page.getByRole('button', { name: 'Show workflow' })
  if (await show.count()) await show.click()
  await page
    .getByRole('button', { name: /Open in ComfyUI/ })
    .first()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  check(
    'kept chat back in ComfyUI',
    (await page.locator('aside.ha-panel').getByText('Oak at golden hour').count()) > 0
  )
  await shot(page, 'kept-chat-back-in-comfyui')
  await ctx.close()
}

await browser.close()
