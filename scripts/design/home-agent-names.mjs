import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · duplicate names (Alex 11-12: "With the same workflow
 * names, we should append '(#)' at the end just for mock purposes"):
 * chats in Recent, workflows in a chat's switcher, apps in the library.
 * Files: names-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-names.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-names')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `names-${String(++n).padStart(2, '0')}-${name}.png`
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

{
  const { ctx, page } = await chat('B · Hand off on result')
  // The same workflow twice in one chat.
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  check(
    'workflow: "Upscale these (2)"',
    (await page.locator('.ha-result').last().getByText('Upscale these (2)').count()) > 0
  )
  // Its app, then a second chat with the same subject.
  await page.locator('.ha-result').last().getByRole('button', { name: 'Make an app' }).click()
  await page.getByText(/Pick a layout/).waitFor({ timeout: 10000 })
  check(
    'app: named after its numbered workflow',
    (await page.getByText('Upscale these (2) app').count()) > 0
  )
  await page
    .locator('.ha-graph-head')
    .getByRole('button', { name: /Switch workflow/ })
    .click()
  await shot(page, 'switcher', 300)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'New chat' }).first().click()
  const box = page.locator('.mar-composer textarea').first()
  await box.fill('Create an image of a tree')
  await box.press('Enter')
  await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })
  check(
    'chat: "Oak at golden hour (2)"',
    (await page.locator('header h1').getByText('Oak at golden hour (2)').count()) === 1
  )
  const rows = await page
    .locator('nav, aside')
    .getByRole('button', { name: /^Oak at golden hour/ })
    .allInnerTexts()
  check(`Recent: both (${rows.join(' / ')})`, rows.length >= 2)
  await shot(page, 'recent')
  await ctx.close()
}
await browser.close()
