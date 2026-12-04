import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Sidebar New chat and the palette's "Chat with the agent":
 * the empty agent chat, sending from it, and the P2/P3 empty-focus list.
 * Files: new-chat-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-new-chat.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-new-chat')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 400) {
  await page.waitForTimeout(settle)
  const file = `new-chat-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
async function fresh(opts = []) {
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
  if (opts.length) {
    await page.waitForFunction(() => window.__protoPick)
    for (const o of opts) await page.evaluate((label) => window.__protoPick(label), o)
    await page.keyboard.press('Escape')
    await page.mouse.click(700, 70)
  }
  return { ctx, page }
}

// 1 · Sidebar New chat → the empty agent chat → send from it.
{
  const { ctx, page } = await fresh(['New'])
  // New chat lives in the agent's sidebar: start a chat from Home first.
  const home = page.locator('.mar-prompt textarea')
  await home.fill('Build me a workflow that upscales images')
  await home.press('Enter')
  await page.locator('.ha-result-actions').first().waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: 'New chat' }).first().click()
  await page.getByText('What do you want to make?').waitFor()
  await shot(page, 'empty')
  const focused = await page.evaluate(() => globalThis.document.activeElement?.tagName)
  console.log('focused:', focused)
  await page.keyboard.type('Create an image of a tree')
  await shot(page, 'typed', 150)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1600)
  await shot(page, 'working', 0)
  await page
    .getByText(/Here's your/)
    .last()
    .waitFor({ timeout: 20000 })
  await shot(page, 'result', 800)
  await ctx.close()
}

// 2 · The palette's empty-focus list, P2 and P3; Enter on an empty box.
for (const [p, opt] of [
  ['P2', 'P2 · Hybrid typeahead'],
  ['P3', 'P3 · Router decides']
]) {
  const { ctx, page } = await fresh([opt, 'New'])
  await page.locator('.mar-prompt textarea').click()
  await shot(page, `palette-${p}`)
  // Nothing highlighted on an empty box: Enter does nothing.
  const agentStart = () => page.getByText('What do you want to make?', { exact: true }).count()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(600)
  console.log(p, 'Enter on empty opens the agent:', (await agentStart()) > 0)
  // ↓ reaches "Chat with the agent"; Enter opens the empty agent chat.
  await page.keyboard.press('ArrowDown')
  await shot(page, `palette-${p}-agent-row`, 200)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(800)
  console.log(p, '↓ Enter opens the agent:', (await agentStart()) > 0)
  if (p === 'P2') await shot(page, 'palette-agent-chat')
  await ctx.close()
}

await browser.close()
