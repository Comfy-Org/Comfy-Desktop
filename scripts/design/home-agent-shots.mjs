/* global document */
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Homepage Agent (DES-1328): clicks through the whole flow
 * in the running design preview and saves a screenshot of each step.
 *
 *   pnpm exec vite --config scripts/design/vite.config.mjs   (port 5199)
 *   node scripts/design/home-agent-shots.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 *
 * Each scenario starts in a clean browser context (no saved prototype
 * state), so it opens on the latest milestone: 12.
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })

// Playwright's own Chromium, else the installed Chrome (PW_CHANNEL=chrome).
// Alex's test prompt (11-10): a tree, with its own picture and steps.
const PROMPT = process.env.PROMPT ?? 'Create an image of a tree'

const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name) {
  await page.waitForTimeout(450)
  const file = `${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}

async function fresh() {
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
  return { ctx, page }
}

async function tune(page, ...options) {
  await page.waitForFunction(() => window.__protoPick)
  for (const o of options) await page.evaluate((label) => window.__protoPick(label), o)
  await page.keyboard.press('Escape')
  await page.mouse.click(700, 70)
}

const composer = (page) => page.locator('.mar-prompt textarea')
// Typed, not from a chip: the default Home apps (D, the carousel) has none.
async function sendStarter(page) {
  await composer(page).fill(PROMPT)
  await composer(page).press('Enter')
}
const firstResult = (page) =>
  page
    .getByText(/Here's your (tree|image|workflow)/)
    .first()
    .waitFor()

// 1 · Home, agent first: D carousel (default), A, C, B, new user, typing.
// (Route B, the default: full screen, hand off on result. The routes have
// their own script, home-agent-routes.mjs.)
{
  const { ctx, page } = await fresh()
  await shot(page, 'home-D-carousel-default')
  await page
    .getByRole('button', { name: /^Run on / })
    .first()
    .click()
  await shot(page, 'home-runs-on-menu')
  await page.keyboard.press('Escape')
  await tune(page, 'A · Small cards')
  await shot(page, 'home-A-small-cards')
  await tune(page, 'C · Collapsed')
  await shot(page, 'home-C-collapsed')
  await page.getByRole('button', { name: 'See all apps' }).click()
  await shot(page, 'home-C-expanded')
  await tune(page, 'B · Starter chips')
  await shot(page, 'home-B-starter-chips')
  await tune(page, 'New')
  await shot(page, 'home-new-user')
  await tune(page, 'Returning')
  await composer(page).fill(PROMPT)
  await shot(page, 'home-typing')

  // 2 · Send: full screen, steps, result, reply box.
  await composer(page).press('Enter')
  await page.waitForTimeout(1500)
  await shot(page, 'agent-working')
  await firstResult(page)
  await shot(page, 'agent-result')

  // 3 · Into ComfyUI from the result: the asset viewer's Open workflow
  // (route B). The graph, the panel on the Home chat.
  await page.locator('.ha-result .mar-item').click()
  await page.locator('.mad-scrim').waitFor()
  await page.locator('.mad-scrim').getByRole('button', { name: 'Open workflow' }).click()
  await page.locator('aside.ha-panel').waitFor()
  await shot(page, 'comfyui-agent-panel-from-home')
  await page.locator('aside.ha-panel input').fill('Make the light warmer')
  await page.locator('aside.ha-panel input').press('Enter')
  await page.getByText('Done. I changed the Prompt node').first().waitFor()
  await shot(page, 'comfyui-follow-up')
  await page.getByRole('button', { name: 'Full screen' }).click()
  await shot(page, 'back-to-full-screen')
  await page.getByRole('button', { name: 'Home', exact: true }).first().click()
  await shot(page, 'back-to-home-pick-up')
  await ctx.close()
}

// 4 · Blocked: signed out, then no build installed.
{
  const { ctx, page } = await fresh()
  await tune(page, 'Signed out')
  await shot(page, 'signed-out-home')
  await sendStarter(page)
  await page.getByText('Sign in to run this').waitFor()
  await shot(page, 'signed-out-setup-card')
  await page.locator('.mar-card').getByRole('button', { name: 'Sign in' }).click()
  await firstResult(page)
  await shot(page, 'signed-in-agent-resumed')
  await ctx.close()
}
{
  const { ctx, page } = await fresh()
  await tune(page, 'No build')
  await shot(page, 'no-build-home')
  await sendStarter(page)
  await page.getByText('Pick where to run it', { exact: true }).waitFor()
  await shot(page, 'no-build-setup-card-and-cost')
  await page.getByRole('button', { name: 'Run on Comfy Cloud' }).click()
  await firstResult(page)
  await shot(page, 'no-build-ran-on-cloud')
  await ctx.close()
}

// New user: Comfy Cloud straight away, the cost note before the first run.
{
  const { ctx, page } = await fresh()
  await tune(page, 'New')
  await sendStarter(page)
  await firstResult(page)
  await shot(page, 'new-user-ran-on-cloud')
  await ctx.close()
}

await browser.close()
