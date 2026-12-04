import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Make an app, in the same chat (Alex 11-12, "Yes, merge
 * them"): Mar's builder's turns land in the Home chat (her steps, her
 * layout card, inputs, look, try, publish), the app's preview takes the
 * side panel (B, D; B2 only for the app), the switcher lists the app under
 * its workflow, New chat keeps it with the chat, and ComfyUI's panel sends
 * Make an app to the full-screen chat. Files: app-NN-<route>-<moment>.png.
 *
 *   node scripts/design/home-agent-make-app.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-make-app')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `app-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
async function chat(route) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  page.on(
    'console',
    (m) => m.type() === 'warning' && /Vue warn/.test(m.text()) && console.log(m.text())
  )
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
  for (const o of [route, 'Agent box', 'New', 'Using credits', 'Row'])
    await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
  return { ctx, page }
}
async function reply(page, text, wait) {
  const c = page.locator('.mar-composer textarea').last()
  await c.fill(text)
  await c.press('Enter')
  await page.getByText(wait).last().waitFor({ timeout: 25000 })
  await page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
  await page.waitForTimeout(400)
}
const idle = (page) =>
  page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
const card = (page) => page.locator('.ha-app-card').last()
const preview = (page) => page.locator('[aria-label="App preview"]')

/** Make an app on the upscaler, then her flow to live. */
async function build(page, route) {
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  await page.locator('.ha-result').last().getByRole('button', { name: 'Make an app' }).click()
  await page.getByText(/Pick a layout/).waitFor({ timeout: 10000 })
  await idle(page)
  check(
    `${route}: same chat (the tree is still above)`,
    (await page.getByText(/Here's your tree/).count()) > 0
  )
  check(
    `${route}: her steps, in this thread`,
    (await page.getByText(/Read 3 nodes · found 1 output/).count()) > 0
  )
  check(
    `${route}: a short user line`,
    (await page.locator('.mar-bubble', { hasText: /^Make an app$/ }).count()) === 1
  )
  check(`${route}: the app preview in the side panel`, (await preview(page).count()) === 1)
  check(
    `${route}: header counts workflows and the app`,
    (await page.getByRole('button', { name: 'Workflows · 2 · Apps · 1' }).count()) === 1
  )
  await shot(page, `${route}-layout`)
  // A message the builder doesn't act on is answered, and a look request
  // is remembered for the Look step (reviewer and driver, 6d85ad15).
  const c = page.locator('.mar-composer textarea').last()
  await c.fill('use a dark theme')
  await c.press('Enter')
  await page
    .getByText(/Noted: “use a dark theme”/)
    .waitFor({ timeout: 5000 })
    .catch(() => {})
  check(
    `${route}: a look request at the layout step is noted`,
    (await page.getByText(/Noted: “use a dark theme”/).count()) === 1
  )
  await c.fill('make it faster')
  await c.press('Enter')
  await page
    .getByText(/I can’t change that here yet/)
    .waitFor({ timeout: 5000 })
    .catch(() => {})
  check(
    `${route}: anything else gets a way forward`,
    (await page.getByText(/I can’t change that here yet/).count()) === 1
  )
  await card(page).getByRole('button', { name: 'Prompt bar' }).click()
  await page.getByText(/People change/).waitFor({ timeout: 10000 })
  await idle(page)
  await page.waitForTimeout(800)
  check(
    `${route}: inputs on the app`,
    (await preview(page).locator('textarea, input, select, button').count()) > 0
  )
  await shot(page, `${route}-inputs`)
  await card(page).getByRole('button', { name: 'Continue' }).click()
  await page.getByText(/Now the look/).waitFor({ timeout: 10000 })
  await idle(page)
  check(
    `${route}: the noted look lands at the Look step`,
    (await page.getByText(/I used “use a dark theme”/).count()) === 1
  )
  await card(page).getByRole('button', { name: 'Keep the default look' }).click()
  await page.getByText(/I ran the example on Comfy Cloud/).waitFor({ timeout: 10000 })
  await idle(page)
  check(
    `${route}: try says this workflow, in credits`,
    (await page.getByText('All 3 nodes are on Comfy Cloud').count()) > 0 &&
      (await page.getByText(/\$0\.04|relight/).count()) === 0
  )
  await shot(page, `${route}-try`)
  await card(page).getByRole('button', { name: 'Continue' }).click()
  await page.getByText(/Who can use it/).waitFor({ timeout: 10000 })
  await idle(page)
  await shot(page, `${route}-publish`)
  await card(page).getByRole('button', { name: 'Publish' }).click()
  await page.getByText(/is live/).waitFor({ timeout: 15000 })
  await page.waitForTimeout(600)
  check(
    `${route}: live`,
    (await page.getByText('Upscale these app is live.', { exact: false }).count()) > 0
  )
  await shot(page, `${route}-live`)
}

// B: full flow, the switcher, a reply after it's live, kept with New chat.
{
  const { ctx, page } = await chat('B · Hand off on result')
  await build(page, 'b')
  const sw = () =>
    page
      .locator('.ha-graph-head')
      .getByRole('button', { name: /Switch workflow/ })
      .click()
  await sw()
  const items = await page.getByRole('menuitem').allInnerTexts()
  check(
    `B: switcher lists the app under its workflow (${items.map((x) => x.split('\n')[0]).join(' / ')})`,
    items.length === 3 &&
      /Upscale these\n/.test(items[0]) &&
      /Upscale these app\nApp · live/.test(items[1])
  )
  await shot(page, 'b-switcher', 300)
  await page.getByRole('menuitem', { name: /^Upscale these 3 nodes/ }).click()
  await page.waitForTimeout(500)
  check(
    'B: picking the workflow shows its graph',
    (await page.locator('.ha-graph [data-node]').count()) > 0 && (await preview(page).count()) === 0
  )
  await sw()
  await page.getByRole('menuitem', { name: /^Upscale these app/ }).click()
  await page.waitForTimeout(400)
  check('B: picking the app shows the preview', (await preview(page).count()) === 1)
  // Live: the composer is the chat's again.
  await reply(page, 'make it 4x', /Done: it's 4× now/)
  check(
    "B: after live, replies are the chat's",
    (await page.getByText(/Done: it's 4× now/).count()) > 0
  )
  // Asked again: it shows the app (one per chat).
  await page
    .locator('.ha-result.is-workflow')
    .last()
    .getByRole('button', { name: 'Make an app' })
    .click()
  await page.getByText(/This chat already makes an app/).waitFor({ timeout: 5000 })
  check('B: one app per chat', (await page.locator('.ha-app-card').count()) <= 1)
  // New chat keeps it; Recent brings it back with its app.
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  check('B: no separate "App from" row', (await page.getByText(/^App from/).count()) === 0)
  await page
    .locator('nav, aside')
    .getByRole('button', { name: 'Oak at golden hour', exact: true })
    .first()
    .click()
  await page
    .getByText(/is live/)
    .first()
    .waitFor({ timeout: 5000 })
  await page.waitForTimeout(500)
  check(
    'B: restored with its app',
    (await page.getByText(/Read 3 nodes · found 1 output/).count()) > 0 &&
      (await page.getByRole('button', { name: 'Workflows · 2 · Apps · 1' }).count()) === 1
  )
  await shot(page, 'b-restored')
  await ctx.close()
}

// D: to publish.
{
  const { ctx, page } = await chat('D · Split, graph grows')
  await build(page, 'd')
  await ctx.close()
}

// B2: no side panel, except for the app.
{
  const { ctx, page } = await chat('B2 · No preview, promote ComfyUI')
  check('B2: no side panel before', (await page.locator('.ha-graph').count()) === 0)
  await build(page, 'b2')
  await page.locator('.ha-graph-head').getByRole('button', { name: 'Close workflow' }).click()
  await page.waitForTimeout(1000)
  check('B2: closed, no panel', (await page.locator('.ha-graph').count()) === 0)
  await page.getByRole('button', { name: 'Workflows · 2 · Apps · 1' }).click()
  const items = await page.getByRole('menuitem').allInnerTexts()
  check(
    'B2: the header list has the app',
    items.some((x) => /Upscale these app/.test(x))
  )
  await shot(page, 'b2-list', 300)
  await page.getByRole('menuitem', { name: /^Upscale these app/ }).click()
  await page.waitForTimeout(500)
  check('B2: the app opens the side panel', (await preview(page).count()) === 1)
  await ctx.close()
}

// ComfyUI's Agent panel: Make an app goes to the full-screen chat.
{
  const { ctx, page } = await chat('B2 · No preview, promote ComfyUI')
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  await page
    .getByRole('button', { name: /^Continue in ComfyUI/ })
    .first()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await page.waitForTimeout(800)
  await page
    .locator('aside.ha-panel .ha-result.is-workflow')
    .last()
    .getByRole('button', { name: 'Make an app' })
    .click()
  await page.getByText(/Pick a layout/).waitFor({ timeout: 10000 })
  await page.waitForTimeout(800)
  check(
    'panel: Make an app opens the full-screen chat with the preview',
    (await page.locator('aside.ha-panel').count()) === 0 && (await preview(page).count()) === 1
  )
  await shot(page, 'panel-to-full-screen')
  await ctx.close()
}

await browser.close()
