import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · each image chat's graph is its own (Alex 11-11): a photo
 * prompt gets Mar's 6 nodes with its prompt, photo and picture; a text
 * prompt the 3-node text-to-image. Route D's side panel and ComfyUI, then
 * Regenerate (Output follows). No portrait pictures outside portraits.
 * Files: graph-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-graphs.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-graphs')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `graph-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
const srcs = (page, sel) =>
  page.locator(sel).evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''))
const noPortrait = async (page) =>
  (await srcs(page, 'img')).every((s) => !/portrait-(sun|window)/.test(s))

for (const [k, prompt, nodes, ref, pic] of [
  [
    'photo',
    'Put my sneaker photo on a marble pedestal, soft daylight',
    6,
    'ex-reshoot-sneaker',
    'sneaker'
  ],
  ['text', 'Create an image of a lighthouse at dusk', 3, null, 'lighthouse']
]) {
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
  for (const o of ['D · Split, graph grows', 'Agent box', 'New', 'Free'])
    await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
  const box = page.locator('.mar-prompt textarea')
  await box.fill(prompt)
  await box.press('Enter')
  await page
    .getByText(/Here's your/)
    .last()
    .waitFor({ timeout: 25000 })
  const graph = page.locator('.ha-graph')
  // The panel's header is the switcher now: count the graph's nodes.
  check(`${k}: ${nodes} nodes in the graph`, (await graph.locator('[data-node]').count()) === nodes)
  const texts = await graph
    .locator('textarea, p, div')
    .evaluateAll((els) => els.map((e) => (e.value ?? e.textContent ?? '').trim()))
  check(
    `${k}: prompt in the graph`,
    texts.some((t) => t.includes(prompt))
  )
  const imgs = await srcs(graph, 'img')
  check(
    `${k}: Output shows the card's picture`,
    imgs.some((s) => s.includes(pic))
  )
  if (ref)
    check(
      `${k}: Reference is the photo`,
      imgs.some((s) => s.includes(ref))
    )
  check(`${k}: no portrait pictures`, await noPortrait(page))
  await shot(page, `${k}-route-d`)
  await page.getByRole('button', { name: /^Regenerate/ }).click()
  await page.waitForTimeout(2600)
  const after = await srcs(graph, 'img')
  check(`${k}: Regenerate updates Output`, after.join() !== imgs.join() || k === 'text')
  await shot(page, `${k}-route-d-regenerated`)
  await page.locator('.ha-graph-expand').first().click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  check(`${k}: ComfyUI prompt`, (await page.getByText(prompt).count()) > 0)
  check(`${k}: ComfyUI no portrait`, await noPortrait(page))
  await shot(page, `${k}-comfyui`, 900)
  await ctx.close()
}

await browser.close()
