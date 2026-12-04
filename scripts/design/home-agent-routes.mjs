import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · Homepage Agent (DES-1328): the four hand-off routes
 * (Prototype menu › Hand-off route), each as a new user (H1 first), a new
 * user signed out and a returning user, with a screenshot at each moment that matters.
 *
 *   node scripts/design/home-agent-routes.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-routes')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })

// Alex's test prompt (11-10): a tree, with its own picture and steps.
const PROMPT = process.env.PROMPT ?? 'Create an image of a tree'

const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)

// [key, tune options]. D's Expand: Manual (default) stays in the split and
// runs there; Auto zooms into ComfyUI once wired. ONLY=D,D-auto picks some.
const ALL_ROUTES = [
  ['B', ['Workflow beside chat, on click']],
  ['C', ['C · Auto hand-off']],
  ['D', ['Workflow builds beside chat', 'Manual']],
  ['D-auto', ['Workflow builds beside chat', 'Auto']]
]
const only = process.env.ONLY?.split(',')
const ROUTES = only ? ALL_ROUTES.filter(([k]) => only.includes(k)) : ALL_ROUTES
// The reply above the result card (asset: tree or image; build: workflow).
const FIRST = /Here's your (tree|image|workflow)/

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
async function send(page, prompt = PROMPT) {
  const box = page.locator('.mar-prompt textarea')
  await box.fill(prompt)
  await box.press('Enter')
}
const visible = (page, sel) => page.locator(sel).first().waitFor({ timeout: 15000 })
const result = (page) => page.getByText(FIRST).last().waitFor({ timeout: 20000 })

function shooter(prefix) {
  let n = 0
  return async (page, name, settle = 350) => {
    await page.waitForTimeout(settle)
    const file = `${prefix}-${String(++n).padStart(2, '0')}-${name}.png`
    await page.screenshot({ path: resolve(out, file) })
    console.log(file)
  }
}

/** One route from send to the agent running in ComfyUI's panel. */
async function play(page, route, shot) {
  if (route === 'A') {
    await visible(page, '.ha-starting').catch(() => {})
    if (await page.locator('.ha-starting').count()) await shot(page, 'starting-build', 150)
    await page.locator('aside.ha-panel .ag-steps').first().waitFor()
    await page.waitForTimeout(1200)
    await shot(page, 'agent-working-in-panel', 0)
    await result(page)
    await shot(page, 'result-in-comfyui')
  } else if (route === 'B') {
    await page.waitForTimeout(1600)
    await shot(page, 'full-screen-working', 0)
    await result(page)
    await shot(page, 'full-screen-result')
    // The way in from a result: the asset viewer's Open workflow.
    await page.locator('.ha-result .mar-item').last().click()
    await visible(page, '.mad-scrim')
    await shot(page, 'asset-viewer-open-workflow', 500)
    await page.locator('.mad-scrim').getByRole('button', { name: 'Open workflow' }).click()
    await visible(page, 'aside.ha-panel')
    await shot(page, 'comfyui-panel')
  } else if (route === 'C') {
    await page.waitForTimeout(1600)
    await shot(page, 'full-screen-building', 0)
    await visible(page, '.ha-move')
    await shot(page, 'moving-to-comfyui', 250)
    await visible(page, 'aside.ha-panel')
    await shot(page, 'panel-runs-it', 300)
    await result(page)
    await shot(page, 'result-in-comfyui')
  } else if (route === 'D') {
    // Manual: the split stays; it runs there; Open in ComfyUI zooms in.
    await page.waitForTimeout(2100)
    await shot(page, 'split-nodes-growing', 0)
    await visible(page, '.ha-graph[data-ha-wired="true"]')
    await shot(page, 'split-wired-open-in-comfyui', 150)
    await result(page)
    await shot(page, 'split-result-in-chat', 500)
    await page.locator('.ha-graph-expand').click()
    await visible(page, '.ha-graph.is-zooming')
    await shot(page, 'zooming-into-comfyui', 350)
    await visible(page, 'aside.ha-panel')
    await shot(page, 'comfyui-panel', 400)
  } else {
    await page.waitForTimeout(2100)
    await shot(page, 'split-nodes-growing', 0)
    await visible(page, '.ha-graph[data-ha-wired="true"]')
    await shot(page, 'split-wired', 150)
    await visible(page, '.ha-graph.is-zooming')
    await shot(page, 'zooming-into-comfyui', 350)
    await visible(page, 'aside.ha-panel')
    await result(page)
    await shot(page, 'result-in-comfyui')
  }
}

// H1 first (Jo, on the PRD): a new Desktop user, nothing local, on Comfy
// Cloud, then the same signed out; the returning user after.
for (const [key, label] of ROUTES) {
  // 1 · New user: Comfy Cloud, nothing to start.
  {
    const { ctx, page } = await fresh()
    const shot = shooter(`${key}-1-new`)
    await tune(page, ...label, 'New')
    await shot(page, 'home')
    await send(page)
    await play(page, key, shot)
    await ctx.close()
  }
  // 2 · New user, signed out: the card first, in full screen; the route
  // after sign-in.
  {
    const { ctx, page } = await fresh()
    const shot = shooter(`${key}-2-new-signed-out`)
    await tune(page, ...label, 'New', 'Signed out')
    await send(page)
    await page.getByText('Sign in to run this').waitFor()
    await shot(page, 'setup-card')
    await page.locator('.mar-card').getByRole('button', { name: 'Sign in' }).click()
    await play(page, key, shot)
    await ctx.close()
  }
  // 3 · Returning, ready, on My Local 1 (stopped: it has to start).
  {
    const { ctx, page } = await fresh()
    const shot = shooter(`${key}-3-returning`)
    await tune(page, ...label)
    await send(page)
    await play(page, key, shot)
    // The way back: Home keeps the chat.
    await page.getByRole('button', { name: 'Back to Home' }).click()
    await shot(page, 'back-home-pick-up')
    await ctx.close()
  }
}

// Regenerate (same workflow, new seed) and Mar's asset viewer, from the
// chat: route B, new user on Cloud.
if (!only || only.includes('assets')) {
  const { ctx, page } = await fresh()
  const shot = shooter('assets-new')
  await tune(page, 'Workflow beside chat, on click', 'New')
  await send(page)
  // The card appears during the run, MarItem's own chip on it.
  await page
    .getByText(/Generating · \d+%/)
    .first()
    .waitFor({ timeout: 15000 })
  await shot(page, 'generating', 300)
  await result(page)
  await shot(page, 'result-card')
  await page.locator('.ha-result .mar-kebab').first().click()
  await shot(page, 'card-menu', 250)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /Regenerate/ }).click()
  await page.waitForTimeout(400)
  await shot(page, 'regenerating', 0)
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: /Regenerate/ }).click()
  await page.waitForTimeout(1900)
  await shot(page, 'regenerate-3-variants')
  await page.getByRole('button', { name: 'Variant 1' }).click()
  await shot(page, 'variant-1-picked')
  await page.locator('.ha-result .mar-item').click()
  await visible(page, '.mad-scrim')
  await shot(page, 'asset-viewer-from-chat', 600)
  await ctx.close()
}

// Demo: "build …" gets a workflow card (Mar's Workflows card), new user,
// each route. Its click (or ⋯ › Open in ComfyUI) is the way in; in D the
// graph's button.
const BUILD = 'Build me a workflow that upscales images'
for (const [key, label] of ROUTES) {
  if (only && !only.includes('build')) break
  const { ctx, page } = await fresh()
  const shot = shooter(`build-${key}-new`)
  await tune(page, ...label, 'New')
  await send(page, BUILD)
  await result(page)
  await shot(page, 'workflow-card', 500)
  if (key === 'B') {
    await page.locator('.ha-result .mar-item').last().click()
    await visible(page, 'aside.ha-panel')
    await shot(page, 'comfyui-from-card', 400)
  } else if (key === 'D') {
    await page.locator('.ha-graph-expand').click()
    await visible(page, 'aside.ha-panel')
    await shot(page, 'comfyui-from-graph', 400)
  }
  await ctx.close()
}

// D (Auto) · Expand before the wiring: the zoom happens on demand.
if (!only || only.includes('D-auto')) {
  const { ctx, page } = await fresh()
  const shot = shooter('D-expand-early')
  await tune(page, 'Workflow builds beside chat', 'Auto')
  await send(page)
  await page.waitForTimeout(2000)
  await page.locator('.ha-graph-expand').click()
  await visible(page, 'aside.ha-panel')
  await shot(page, 'panel-carries-on', 300)
  await result(page)
  await shot(page, 'result-in-comfyui')
  await ctx.close()
}

await browser.close()
