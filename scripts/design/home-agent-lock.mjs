import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · "lock and trim" (Alex 11-11): a chat runs on the build it
 * started on (its composer says so, plain); the header drops "Runs on";
 * results' meta drops the model and "made on". Files: lock-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-lock.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-lock')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `lock-${String(++n).padStart(2, '0')}-${name}.png`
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
for (const o of ['Workflow beside chat, on click', 'New', 'Free', 'Row'])
  await page.evaluate((label) => window.__protoPick(label), o)
await page.keyboard.press('Escape')
await page.mouse.click(700, 70)

// A tree on Comfy Cloud.
const box = page.locator('.mar-prompt textarea')
await box.fill('Create an image of a tree')
await box.press('Enter')
await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
await page.waitForTimeout(500)
const dock = page.locator('.mar-dock')
check(
  'composer: plain "Runs on Comfy Cloud", no picker',
  (await dock.getByText('Comfy Cloud').count()) > 0 &&
    (await dock.locator('.mar-ro-trigger').count()) === 0
)
check(
  'header: no "Runs on"',
  (await page
    .locator('header')
    .getByText(/Runs on/)
    .count()) === 0
)
check(
  'asset meta: "just now"',
  (await page.locator('.ha-result .mar-item-meta').first().textContent()).trim() === 'just now'
)
check('no "Made on"', (await page.getByText(/Made on|made on/).count()) === 0)
await shot(page, 'asset-locked')

// A workflow row: "3 nodes · Upscale 2×", its title whole.
await page.getByRole('button', { name: 'New chat' }).first().click()
const start = page.locator('.mar-composer textarea').first()
await start.fill('Build me a workflow that upscales images')
await start.press('Enter')
await page.getByText(/Here's your workflow/).waitFor({ timeout: 25000 })
await page.waitForTimeout(500)
const meta = (await page.locator('.ha-result .mar-item-meta').first().textContent()).trim()
check(`workflow meta "${meta}"`, meta === '3 nodes · Upscale 2×')
const full = await page
  .locator('.ha-result .mar-item-name')
  .first()
  .evaluate((e) => e.scrollWidth <= e.clientWidth)
check('workflow title not cut', full)
await shot(page, 'workflow-row-trimmed')

// The lock: a chat started on My Local 1 stays there after Home's picker
// moves to Comfy Cloud (returning user).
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
  await p2.waitForFunction(() => window.__protoPick)
  for (const o of ['Workflow beside chat, on click', 'Returning', 'Ready', 'Free'])
    await p2.evaluate((label) => window.__protoPick(label), o)
  await p2.keyboard.press('Escape')
  await p2.mouse.click(700, 70)
  const b2 = p2.locator('.mar-prompt textarea')
  await b2.fill('Create an image of a tree')
  await b2.press('Enter')
  await p2.getByText(/Here's your tree/).waitFor({ timeout: 30000 })
  const first = (await p2.locator('.mar-dock').textContent()) ?? ''
  const startedOn = /My Local 1/.test(first) ? 'My Local 1' : 'Comfy Cloud'
  await p2
    .getByRole('button', { name: /^(Back to home|Home)$/ })
    .first()
    .click()
  await p2.locator('.mar-prompt .mar-ro-trigger').first().click()
  await p2
    .getByRole('menuitem', { name: startedOn === 'My Local 1' ? /Comfy Cloud/ : /My Local 1/ })
    .first()
    .click()
  await p2.getByRole('button', { name: 'Agent', exact: true }).first().click()
  await p2.getByText(/Here's your tree/).waitFor()
  check(
    `still runs on ${startedOn}`,
    (await p2.locator('.mar-dock').getByText(startedOn).count()) > 0
  )
  const c = p2.locator('.mar-composer textarea').last()
  await c.fill('Make it 4:3')
  await c.press('Enter')
  await p2.getByText(/Done: it's 4:3 now/).waitFor({ timeout: 25000 })
  await p2.waitForTimeout(500)
  check(
    `reply ran on ${startedOn}`,
    (await p2.getByText(new RegExp(`Ran on ${startedOn}`)).count()) > 0
  )
  await shot(p2, 'locked-after-picker-change')
  await c2.close()
}

await browser.close()
