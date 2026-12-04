import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · ComfyUI's Agent panel, Prod layout (Alex 11-11): its
 * edges line up with the canvas toolbars, on the Run toolbar's surface; a
 * workflow chat's lines make sense inside ComfyUI; the title bar's ✦ Agent
 * toggles the panel in a ComfyUI tab. Files: dock-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-panel-dock.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-panel-dock')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `dock-${String(++n).padStart(2, '0')}-${name}.png`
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
for (const o of ['D · Split, graph grows', 'Agent box', 'New', 'Free', 'Prod layout', 'Row'])
  await page.evaluate((label) => window.__protoPick(label), o)
await page.keyboard.press('Escape')
await page.mouse.click(700, 70)
const box = page.locator('.mar-prompt textarea')
await box.fill('Build me a workflow that upscales images')
await box.press('Enter')
await page.getByText(/Here's your workflow/).waitFor({ timeout: 25000 })
await page
  .getByRole('button', { name: /Open in ComfyUI/ })
  .first()
  .click()
await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
await page.waitForTimeout(900)

const r = await page.evaluate(() => {
  const d = globalThis.document
  const b = (s) => d.querySelector(s).getBoundingClientRect()
  const bg = (s) => globalThis.getComputedStyle(d.querySelector(s)).backgroundColor
  return {
    top: [b('aside.ha-panel').top, b('.mg-runblock').top],
    bottom: [b('aside.ha-panel').bottom, b('.mg-corner').bottom],
    bg: [bg('aside.ha-panel'), bg('.mg-actionbar')]
  }
})
check(`top lines up with the Run toolbar (${r.top})`, r.top[0] === r.top[1])
check(`bottom lines up with the corner tools (${r.bottom})`, r.bottom[0] === r.bottom[1])
check(`the Run toolbar's surface (${r.bg[0]})`, r.bg[0] === r.bg[1])
check(
  'no "from the graph beside it"',
  (await page.getByText(/from the graph beside it/).count()) === 0
)
check(
  'workflow hand-off line',
  (await page.getByText('This is your workflow on the canvas').count()) > 0
)
await shot(page, 'workflow-in-panel')

const btn = page.locator('button[aria-label="Agent"][aria-pressed]')
check('✦ Agent pressed while open', (await btn.getAttribute('aria-pressed')) === 'true')
await btn.click()
await page.waitForTimeout(500)
check('✦ Agent closes the panel', (await page.locator('aside.ha-panel').count()) === 0)
check('still in ComfyUI', (await page.locator('.mg-runblock').count()) > 0)
check('not pressed when closed', (await btn.getAttribute('aria-pressed')) === 'false')
await shot(page, 'toggled-closed')
await btn.click()
await page.waitForTimeout(500)
check(
  'reopens on the chat',
  (await page.locator('aside.ha-panel').getByText('Upscale images').count()) > 0
)
await shot(page, 'toggled-open')

await browser.close()
