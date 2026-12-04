import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'

/**
 * Milestone 12 · attachments (Alex 11-12, "Yes, all three"): files dropped
 * from the computer ("Drop to add"), a picture dragged from the chat into
 * the composer, the + menu (Upload from computer, From your assets and its
 * picker), the chips, and the reply that uses an attached photo as the
 * 6-node graph's Reference. Files: attach-NN-<moment>.png.
 *
 *   node scripts/design/home-agent-attach.mjs [outDir] [baseUrl]
 *   (no Playwright browser installed: PW_CHANNEL=chrome node …)
 */
const out = resolve(process.argv[2] ?? 'design-shots/home-agent-attach')
const base = process.argv[3] ?? 'http://localhost:5199'
mkdirSync(out, { recursive: true })
const browser = await chromium.launch(
  process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}
)
let n = 0
async function shot(page, name, settle = 600) {
  await page.waitForTimeout(settle)
  const file = `attach-${String(++n).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: resolve(out, file) })
  console.log(file)
}
const check = (what, ok) => console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}`)
async function chat(route, extra = []) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2
  })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.log('pageerror', e.message))
  page.on(
    'console',
    (m) => m.type() === 'warning' && /Vue warn/.test(m.text()) && console.log(m.text())
  )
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
  for (const o of [route, 'Agent box', 'New', 'Using credits', 'Row', ...extra])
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
// A tiny PNG (and a PDF), as Finder would hand them over.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
async function dragFiles(page, selector, type) {
  await page.evaluate(
    ({ selector, type, PNG }) => {
      const dt = new globalThis.DataTransfer()
      const bin = Uint8Array.from(globalThis.atob(PNG), (c) => c.charCodeAt(0))
      dt.items.add(new globalThis.File([bin], 'product-photo.png', { type: 'image/png' }))
      dt.items.add(new globalThis.File(['%PDF'], 'brief.pdf', { type: 'application/pdf' }))
      const el = globalThis.document.querySelector(selector)
      el.dispatchEvent(
        new globalThis.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })
      )
    },
    { selector, type, PNG }
  )
}
const chips = (page) => page.locator('.mar-dock [data-ref]')

{
  const { ctx, page } = await chat('B · Hand off on result')
  // 1 · From the computer.
  await dragFiles(page, '.mar-agent', 'dragover')
  await page.waitForTimeout(200)
  check('files: "Drop to add" over the chat', (await page.getByText('Drop to add').count()) === 1)
  await shot(page, 'drop-overlay', 200)
  await dragFiles(page, '.mar-agent', 'drop')
  await page.waitForTimeout(300)
  check(
    'files: the image is a chip with its name',
    (await chips(page).filter({ hasText: 'product-photo.png' }).count()) === 1
  )
  check(
    'files: the PDF gets a note',
    (await page.getByText(/brief\.pdf isn't an image or video/).count()) === 1
  )
  check('files: the overlay is gone', (await page.getByText('Drop to add').count()) === 0)
  await shot(page, 'file-chip')
  await chips(page)
    .getByRole('button', { name: /^Remove/ })
    .click()
  // 2 · From the chat: the oak card into the composer.
  await page.evaluate(() => {
    const dt = new globalThis.DataTransfer()
    dt.setData('application/x-comfy-ref', '{}')
    globalThis.document
      .querySelector('.mar-dock form')
      .dispatchEvent(
        new globalThis.DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
      )
  })
  check(
    'chat picture: the composer lights up',
    (await page.locator('.mar-dock form.ha-drop-box').count()) === 1
  )
  await shot(page, 'drag-card-over-box', 200)
  await page.locator('.ha-result-drag').first().dragTo(page.locator('.mar-dock form'))
  await page.waitForTimeout(300)
  check(
    'chat picture: a chip with its title',
    (await chips(page).filter({ hasText: 'Oak at golden hour' }).count()) === 1
  )
  await chips(page)
    .getByRole('button', { name: /^Remove/ })
    .click()
  // 3 · The + menu and the asset picker.
  await page.locator('.mar-dock').getByRole('button', { name: 'Attach' }).click()
  await page.getByRole('menuitem', { name: 'From your assets' }).waitFor()
  await shot(page, 'plus-menu', 300)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('menuitem', { name: 'Upload from computer' }).click()
  ])
  await chooser.setFiles({
    name: 'packshot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG, 'base64')
  })
  await page.waitForTimeout(300)
  check(
    'Upload from computer: a chip',
    (await chips(page).filter({ hasText: 'packshot.png' }).count()) === 1
  )
  await chips(page)
    .getByRole('button', { name: /^Remove/ })
    .click()
  await page.locator('.mar-dock').getByRole('button', { name: 'Attach' }).click()
  await page.getByRole('menuitem', { name: 'From your assets' }).click()
  const picker = page.getByRole('dialog', { name: 'Your assets' })
  await picker.waitFor()
  check('picker: a grid, 3 across', (await picker.getByRole('option').count()) >= 3)
  await shot(page, 'asset-picker', 300)
  await page.keyboard.type('hero')
  await page.waitForTimeout(150)
  check('picker: search filters', (await picker.getByRole('option').count()) >= 1)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(200)
  check(
    'picker: ↵ adds a chip and closes',
    (await chips(page).count()) === 1 && (await picker.count()) === 0
  )
  await shot(page, 'chips')
  // 4 · The reply: the photo is the Reference.
  const want = await chips(page).first().locator('img').getAttribute('src')
  const box = page.locator('.mar-dock textarea')
  await box.fill('put this on a marble pedestal')
  await box.press('Enter')
  await page.getByText(/as the reference/).waitFor({ timeout: 25000 })
  await page.waitForFunction(() => !globalThis.document.querySelector('.mar-steps .is-active'))
  await page.waitForTimeout(800)
  await page.getByRole('button', { name: 'Show workflow' }).last().click()
  await page.locator('.ha-graph [data-node="ref"]').waitFor({ timeout: 5000 })
  await page.waitForTimeout(600)
  const got = await page.locator('.ha-graph [data-node="ref"] img').first().getAttribute('src')
  check(
    'reply: the 6-node graph, the photo as its Reference',
    (await page.locator('.ha-graph [data-node]').count()) === 6 && got === want
  )
  await shot(page, 'reply-reference')
  await ctx.close()
}

await browser.close()
