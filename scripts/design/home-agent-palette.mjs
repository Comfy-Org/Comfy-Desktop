import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the Home box as a command palette (Prototype menu ›
 * Composer): P2 Hybrid typeahead and P3 Router decides, the same moments in
 * each. Files: <p2|p3>-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-palette.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-palette')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)

const TREE = 'Create an image of a tree'
const LONG =
  'A cozy reading nook by a rainy window, warm lamp light, a cat asleep on a knitted blanket, soft film grain'
const QUESTION = 'How do I upscale an image?'
const BUILD = 'Build me a workflow that upscales images'

async function fresh(options) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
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
  for (const o of options) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  return { ctx, page }
}
const box = (page) => page.locator('.mar-prompt textarea')
async function type(page, text) {
  await box(page).click()
  await box(page).fill(text)
}

for (const [tag, label] of [
  ['p2', 'P2 · Hybrid typeahead'],
  ['p3', 'P3 · Router decides']
]) {
  let n = 0
  const shot = async (page, name, settle = 350) => {
    await page.waitForTimeout(settle)
    const file = `${tag}-${String(++n).padStart(2, '0')}-${name}.png`
    await page.screenshot({ path: resolve(out, file) })
    console.log(file)
  }
  // New user on Comfy Cloud: the moments.
  {
    const { ctx, page } = await fresh([label, 'New'])
    await box(page).click()
    await shot(page, 'empty-focus')
    await type(page, TREE)
    await shot(page, 'tree-prompt')
    await type(page, LONG)
    await shot(page, 'long-prompt')
    await type(page, QUESTION)
    await shot(page, 'question')
    await type(page, BUILD)
    await shot(page, 'build-prompt')
    if (tag === 'p3') {
      await type(page, TREE)
      await page.keyboard.press('Enter')
      await shot(page, 'router-confirmation', 300)
      await page.getByText(/Ran Text to image/).waitFor({ timeout: 10000 })
      await shot(page, 'router-result', 500)
    } else {
      await type(page, TREE)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await shot(page, 'arrow-to-app-row')
    }
    await ctx.close()
  }
  // Returning (My Local 1 is the composer's build): Tab changes one row's.
  {
    const { ctx, page } = await fresh([label, 'Returning'])
    await type(page, TREE)
    if (tag === 'p2') {
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
    }
    await shot(page, 'row-build-before')
    await page.keyboard.press('Tab')
    await shot(page, 'row-build-changed')
    await ctx.close()
  }
  // P3 on My Local 1 (returning): the app's run, no credits on Regenerate.
  if (tag === 'p3') {
    const { ctx, page } = await fresh([label, 'Returning'])
    await type(page, TREE)
    await page.keyboard.press('Enter')
    await page.getByText(/Ran Text to image/).waitFor({ timeout: 10000 })
    await shot(page, 'router-result-local', 500)
    await ctx.close()
  }
  // Out of credits (Agent state): P3's best match is Top up.
  {
    const { ctx, page } = await fresh([label, 'New', 'Out of credits'])
    await type(page, TREE)
    await shot(page, 'out-of-credits')
    await ctx.close()
  }
  // Signed out: results stay; a runnable row goes to sign-in, text kept.
  {
    const { ctx, page } = await fresh([label, 'New', 'Signed out'])
    await type(page, TREE)
    await shot(page, 'signed-out')
    if (tag === 'p2') {
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
    }
    await page.keyboard.press('Enter')
    await shot(page, 'signed-out-sign-in', 500)
    await ctx.close()
  }
}
await browser.close()
