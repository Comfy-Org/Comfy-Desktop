import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · each follow-up picks its own intent (Alex 11-11): a
 * picture, then a workflow, run it, a setting, a new subject, a question
 * (text only) and "make an app". Files: logic-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-chat-logic.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-chat-logic')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 500) {
  await page.waitForTimeout(settle)
  const file = `logic-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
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
for (const o of ['B · Hand off on result', 'Agent box', 'New', 'Using credits'])
  await page.evaluate((label) => window.__protoPick(label), o)
await page.keyboard.press('Escape')
await page.mouse.click(700, 70)

const box = page.locator('.mar-prompt textarea')
await box.fill('Create an image of a tree')
await box.press('Enter')
await page.getByRole('button', { name: 'Continue', exact: true }).click()
await page.getByText(/Here's your tree/).waitFor({ timeout: 25000 })

const cards = () => page.locator('.ha-result').count()
const apps = () => page.getByRole('button', { name: 'Make an app' }).count()
async function reply(text, waitFor) {
  const before = await cards()
  const c = page.locator('.mar-composer textarea').last()
  await c.fill(text)
  const said = await page.getByText(waitFor).count()
  await c.press('Enter')
  // This turn's reply (a new one, not an earlier match), once it's done.
  await page.waitForFunction(
    ([re, n]) =>
      [...globalThis.document.querySelectorAll('p')].filter((p) =>
        new RegExp(re).test(p.textContent ?? '')
      ).length > n,
    [waitFor.source, said],
    { timeout: 25000 }
  )
  await page.waitForFunction(
    () => !globalThis.document.querySelector('.mar-steps .is-active'),
    null,
    {
      timeout: 25000
    }
  )
  await page.waitForTimeout(400)
  return (await cards()) - before
}

check(
  'workflow card',
  (await reply('Build a workflow from this', /Here's the workflow, tested/)) === 1 &&
    (await apps()) > 0
)
await shot(page, 'workflow-card')
check('run it → picture', (await reply('Run it', /Here's what the workflow made/)) === 1)
await shot(page, 'run-it-picture')
check('setting', (await reply('Make it 4:3', /Done: it's 4:3 now/)) === 1)
check('new subject', (await reply('Create an image of a lighthouse', /Here's a new one/)) === 1)
await shot(page, 'new-subject')
check('question: no card', (await reply('How does this work?', /Short answer/)) === 0)
// Reviewer: requests phrased as questions still act; "make it …" changes.
check(
  '"Can you make it 4:3?" → setting',
  (await reply('Can you make it 4:3?', /Done: it's 4:3 now/)) === 1
)
check(
  '"What about a lighthouse at dusk" → picture',
  (await reply('What about a lighthouse at dusk', /Here's a new one/)) === 1
)
check(
  'title "Lighthouse at dusk"',
  (await page.getByText('Lighthouse at dusk', { exact: true }).count()) > 0
)
check(
  '"make it warmer" → changed prompt',
  (await reply('make it warmer', /Here's the new version/)) === 1
)
await shot(page, 'question-answer')
const c = page.locator('.mar-composer textarea').last()
await c.fill('make an app')
await c.press('Enter')
await page
  .getByText(/App from/)
  .first()
  .waitFor({ timeout: 10000 })
check('make an app → builder', true)
await shot(page, 'make-an-app', 1200)

await browser.close()
