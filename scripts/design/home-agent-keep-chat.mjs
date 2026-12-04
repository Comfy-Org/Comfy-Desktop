import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · New chat keeps the previous chat in Recent (Alex 11-11):
 * the kept chat's row, restoring it (asset with variants; a workflow in
 * route D with its panel; Make an app from it), the swap, and the palette's
 * Chat with the agent. Files: keep-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-keep-chat.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-keep-chat')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `keep-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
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
const result = (page) =>
  page
    .getByText(/Here's your/)
    .last()
    .waitFor({ timeout: 20000 })
async function homeSend(page, text) {
  const box = page.locator('.mar-prompt textarea')
  await box.fill(text)
  await box.press('Enter')
}
const newChat = (page) => page.getByRole('button', { name: 'New chat' }).first().click()
const recentRow = (page, title) =>
  page.locator('nav, aside').getByRole('button', { name: title, exact: true }).first()
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)

// 1 · Route B: a tree with a variant → New chat → back from Recent.
{
  const { ctx, page } = await fresh(['B · Hand off on result', 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await result(page)
  await page.getByRole('button', { name: /^Regenerate/ }).click()
  await page.waitForTimeout(2600)
  await newChat(page)
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  await shot(page, 'new-chat-keeps-oak-in-recent')
  await recentRow(page, 'Oak at golden hour').click()
  await result(page)
  check('variants kept', (await page.getByRole('button', { name: /^Variant/ }).count()) >= 2)
  await shot(page, 'oak-restored', 600)
  await ctx.close()
}

// 2 · Route D, a workflow: kept, then swapped back; its panel, card and
// Make an app still work.
{
  const { ctx, page } = await fresh(['D · Split, graph grows', 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Build me a workflow that upscales images')
  await result(page)
  await newChat(page)
  const box = page.locator('.mar-composer textarea').first()
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await result(page)
  await shot(page, 'second-chat-workflow-in-recent', 600)
  await recentRow(page, 'Upscale images').click()
  await result(page)
  check('graph panel back', (await page.locator('.ha-graph').count()) > 0)
  check('oak now in recent', (await recentRow(page, 'Oak at golden hour').count()) > 0)
  await shot(page, 'workflow-restored-panel', 600)
  await page.getByRole('button', { name: 'Make an app' }).first().click()
  await page.getByText(/Pick a layout/).waitFor({ timeout: 10000 })
  // Alex 11-12, "Yes, merge them": the builder continues in this chat.
  check(
    'app builder in the restored chat',
    (await page.getByText(/Pick a layout/).count()) > 0 &&
      (await page.getByText(/^App from/).count()) === 0
  )
  await shot(page, 'make-an-app-from-restored', 600)
  await ctx.close()
}

// 3 · P2's Chat with the agent keeps the chat too.
{
  const { ctx, page } = await fresh([
    'B · Hand off on result',
    'P2 · Hybrid typeahead',
    'New',
    'Free'
  ])
  await homeSend(page, 'Create an image of a tree')
  await result(page)
  await page.getByRole('button', { name: 'Home', exact: true }).first().click()
  await page.locator('.mar-prompt textarea').click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.getByText('What do you want to make?', { exact: true }).waitFor()
  check('palette path keeps oak', (await recentRow(page, 'Oak at golden hour').count()) > 0)
  await shot(page, 'palette-chat-keeps-oak')
  await ctx.close()
}

// 4 · The reviewer's race (B and D): New chat ~1.5 s into a tree run, a
// workflow in the new chat; the kept chat finishes as a tree, not a card.
for (const [k, route] of [
  ['B', 'B · Hand off on result'],
  ['D', 'D · Split, graph grows']
]) {
  const { ctx, page } = await fresh([route, 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await page.waitForTimeout(1500)
  await newChat(page)
  const box = page.locator('.mar-composer textarea').first()
  await box.fill('Build me a workflow that upscales images')
  await box.press('Enter')
  await result(page)
  check(`${k} new chat is the workflow`, (await page.getByText(/Here's your workflow/).count()) > 0)
  await page.waitForTimeout(5000)
  await recentRow(page, 'Oak at golden hour').click()
  await result(page)
  const tree = await page.locator('.ha-result img[src*="tree"]').count()
  const card = await page.getByRole('button', { name: 'Make an app' }).count()
  check(`${k} kept chat finished as a tree (no workflow card)`, tree > 0 && card === 0)
  await shot(page, `race-${k}-kept-tree`, 600)
  await ctx.close()
}

// 5 · A prompt from Home keeps the open chat too (Alex: "Yes, keep it too").
{
  const { ctx, page } = await fresh(['B · Hand off on result', 'Agent box', 'New', 'Free'])
  await homeSend(page, 'Create an image of a tree')
  await result(page)
  await page.getByRole('button', { name: 'Home', exact: true }).first().click()
  await homeSend(page, 'Build me a workflow that upscales images')
  await result(page)
  check('Home send keeps oak', (await recentRow(page, 'Oak at golden hour').count()) > 0)
  await shot(page, 'home-send-keeps-oak', 600)
  await ctx.close()
}

await browser.close()
