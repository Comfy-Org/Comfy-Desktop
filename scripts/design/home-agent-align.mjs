import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the actions under a result, left-aligned (Alex 11-12:
 * "Yes, left-align"): at the card's (and the reply's) left edge; the
 * variants at the row's right end, so the buttons don't move when they
 * appear. Full screen and ComfyUI's Agent panel. Files: align-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-align.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-align')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `align-${String(++n).padStart(2, '0')}-${name}.png`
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

const lefts = (page, scope = '') =>
  page.evaluate((scope) => {
    const r = [...globalThis.document.querySelectorAll(`${scope} .ha-result`)].at(-1)
    const x = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null)
    const text = r?.closest('.ha-msg, li, article')?.querySelector('p')
    return {
      card: x(r?.querySelector('.mar-item')),
      actions: x(r?.querySelector('.ha-result-actions button')),
      strip: r?.querySelector('.ha-result-strip')
        ? Math.round(r.querySelector('.ha-result-strip').getBoundingClientRect().right)
        : null,
      cardRight: r?.querySelector('.mar-item')
        ? Math.round(r.querySelector('.mar-item').getBoundingClientRect().right)
        : null,
      text: x(text)
    }
  }, scope)

// Full screen (B): image, then variants, then a workflow row.
{
  const { ctx, page } = await chat('B · Hand off on result')
  const a = await lefts(page)
  check(`image: actions at the card's left edge (${a.actions} = ${a.card})`, a.actions === a.card)
  await shot(page, 'b-image')
  await page
    .getByRole('button', { name: /^Regenerate/ })
    .last()
    .click()
  await page.waitForFunction(
    () => globalThis.document.querySelectorAll('.ha-result-thumb:not(.is-pending)').length >= 2,
    null,
    { timeout: 25000 }
  )
  await page.waitForTimeout(600)
  const b = await lefts(page)
  check(`variants: buttons didn't move (${b.actions} = ${a.actions})`, b.actions === a.actions)
  check(
    `variants: at the right end (${b.strip} ≈ ${b.cardRight})`,
    Math.abs(b.strip - b.cardRight) <= 4
  )
  await shot(page, 'b-variants')
  await reply(page, 'Build a workflow that upscales these', /Here's the workflow, tested/)
  const w = await lefts(page)
  check(
    `workflow row: actions at the card's left edge (${w.actions} = ${w.card})`,
    w.actions === w.card
  )
  await shot(page, 'b-workflow-row')
  await ctx.close()
}

// B2: Open workflow in ComfyUI on the left too; then ComfyUI's panel.
{
  const { ctx, page } = await chat('B2 · No preview, promote ComfyUI')
  await reply(page, 'make it warmer', /Here's the new version/)
  const a = await lefts(page)
  check(`B2: actions at the card's left edge (${a.actions} = ${a.card})`, a.actions === a.card)
  await shot(page, 'b2-image')
  await page
    .getByRole('button', { name: /Open workflow in ComfyUI/ })
    .last()
    .click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  await page.waitForTimeout(800)
  const p = await lefts(page, 'aside.ha-panel')
  check(`panel: actions at the card's left edge (${p.actions} = ${p.card})`, p.actions === p.card)
  await shot(page, 'panel-image')
  await ctx.close()
}

await browser.close()
