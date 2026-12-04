import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Homepage Agent · the Agent row under Home (Alex 12-04: the only entry on
 * Home; the title bar's Agent button is ComfyUI's). It opens the latest
 * chat, else the New chat empty state.
 * Files: entry-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-entry.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-entry')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `entry-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
async function fresh(opts) {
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
  for (const o of opts) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  return { ctx, page }
}
const agentRow = (page) =>
  page.locator('nav[aria-label="Create"]').getByRole('button', { name: 'Agent', exact: true })
const topAgent = (page) => page.locator('button[aria-label="Agent"][aria-pressed]')

{
  const { ctx, page } = await fresh(['Workflow beside chat, on click', 'New', 'Free'])
  check('no title-bar Agent on Home', (await topAgent(page).count()) === 0)
  check('sidebar row', (await agentRow(page).count()) === 1)
  await shot(page, 'sidebar-row-home')
  await agentRow(page).click()
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  await shot(page, 'row-opens-new-chat')
  const box = page.locator('.mar-composer textarea').first()
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page
    .getByText(/Here's your/)
    .last()
    .waitFor({ timeout: 25000 })
  await page.getByRole('button', { name: 'Back to home', exact: true }).click()
  await agentRow(page).click()
  await page.getByText(/Here's your tree/).waitFor()
  check('row opens the latest chat', true)
  await shot(page, 'row-opens-latest-chat')
  await ctx.close()
}

await browser.close()
