import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · the in-chat switcher (Alex 11-11): the workflows one chat
 * built. The header's "Workflows · N" (B, D: the side panel; B2: a list),
 * the side panel's switcher, a result card opening its own workflow.
 * Files: switch-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-switcher.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-switcher')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `switch-${String(++n).padStart(2, '0')}-${name}.png`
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
  await page.goto(`${base}/design-landing.html?view=overview`)
  await page.getByText("Let's create!").first().waitFor()
  await page.getByRole('button', { name: 'Prototype' }).click()
  for (const o of [route, 'Agent box', 'New', 'Using credits', 'Row'])
    await page.getByRole('radio', { name: o, exact: true }).click()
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
const workflowsBtn = (page) => page.getByRole('button', { name: /^Workflows · \d/ })

// B: three workflows (a "build", a new subject); "make it warmer" updates
// in place.
{
  const { ctx, page } = await chat('B · Hand off on result')
  // The reviewer's wording: "for this" is the shown one, not a subject.
  await reply(page, 'Build me a workflow for this', /Here's the workflow, tested/)
  check(
    'B: "for this" names it after the shown one',
    (await page.getByText('Oak at golden hour workflow').count()) > 0 &&
      (await page.getByText(/^Thi\b/).count()) === 0
  )
  await reply(page, 'Create an image of a lighthouse at dusk', /Here's a new one/)
  await reply(page, 'make it warmer', /Here's the new version/)
  check(
    'B: "make it warmer" stays a lighthouse',
    (await page.locator('.ha-result').last().getByText('Lighthouse at dusk').count()) > 0
  )
  check(
    'B: "Workflows · 3"',
    (await page.getByRole('button', { name: 'Workflows · 3' }).count()) === 1
  )
  await workflowsBtn(page).click()
  await page.locator('.ha-graph').waitFor()
  check(
    'B: the button shows the panel, pressed',
    (await workflowsBtn(page).getAttribute('aria-pressed')) === 'true'
  )
  check(
    'B: shows the newest',
    (await page.locator('.ha-graph-head').getByText('Lighthouse at dusk').count()) > 0
  )
  await shot(page, 'b-three-workflows')
  await page
    .locator('.ha-graph-head')
    .getByRole('button', { name: /Switch workflow/ })
    .click()
  check('B: switcher lists 3', (await page.getByRole('menuitem').count()) === 3)
  await shot(page, 'b-switcher-open', 300)
  await page.getByRole('menuitem', { name: /^Oak at golden hour 3 nodes/ }).click()
  await page.waitForTimeout(500)
  const prompts = await page
    .locator('.ha-graph textarea')
    .evaluateAll((els) => els.map((e) => e.value))
  check(
    'B: graph swapped to the tree',
    prompts.some((v) => /old oak/.test(v))
  )
  await shot(page, 'b-switched-to-tree')
  // The "for this" entry is the same graph: its Output is the oak too.
  const outSrc = () => page.locator('.ha-graph [data-node="out"] img').first().getAttribute('src')
  const treeOut = await outSrc()
  await page
    .locator('.ha-graph-head')
    .getByRole('button', { name: /Switch workflow/ })
    .click()
  await page.getByRole('menuitem', { name: /^Oak at golden hour workflow/ }).click()
  await page.waitForTimeout(500)
  const wfPrompts = await page
    .locator('.ha-graph textarea')
    .evaluateAll((els) => els.map((e) => e.value))
  check(
    'B: "for this" entry is the oak graph, oak on Output',
    wfPrompts.some((v) => /old oak/.test(v)) && !!treeOut && (await outSrc()) === treeOut
  )
  await shot(page, 'b-for-this-workflow')
  await page
    .locator('.ha-graph-head')
    .getByRole('button', { name: /Switch workflow/ })
    .click()
  await page.getByRole('menuitem', { name: /^Oak at golden hour 3 nodes/ }).click()
  await page.waitForTimeout(300)
  // The workflow row opens its own workflow.
  await page.locator('.ha-result.is-workflow .mar-item').first().click()
  await page.waitForTimeout(400)
  check(
    'B: the row selects its workflow',
    (await page.locator('.ha-graph-head').getByText('Oak at golden hour workflow').count()) > 0
  )
  await ctx.close()
}

// D: two workflows, the side panel's switcher.
{
  const { ctx, page } = await chat('D · Split, graph grows')
  await reply(page, 'Create an image of a lighthouse at dusk', /Here's a new one/)
  check(
    'D: "Workflows · 2"',
    (await page.getByRole('button', { name: 'Workflows · 2' }).count()) === 1
  )
  await page
    .locator('.ha-graph-head')
    .getByRole('button', { name: /Switch workflow/ })
    .click()
  await shot(page, 'd-switcher-open', 300)
  await page.keyboard.press('Escape')
  await ctx.close()
}

// B2: no side panel; the header's list continues in ComfyUI.
{
  const { ctx, page } = await chat('B2 · No preview, promote ComfyUI')
  await reply(page, 'Build a workflow from this', /Here's the workflow, tested/)
  await workflowsBtn(page).click()
  check('B2: list of 2', (await page.getByRole('menuitem').count()) === 2)
  await page.getByRole('menuitem').first().hover()
  await shot(page, 'b2-list-open', 300)
  await page.getByRole('menuitem').first().click()
  await page.locator('aside.ha-panel').waitFor({ timeout: 15000 })
  check('B2: continued in ComfyUI on it', (await page.locator('aside.ha-panel').count()) > 0)
  await shot(page, 'b2-continued', 800)
  await ctx.close()
}

await browser.close()
