import { test, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { launchApp, type AppContext } from './launchApp'

const OUT = process.env['QA_OUT']!
const CASE = process.env['QA_CASE']!

let ctx: AppContext

test.afterAll(async () => {
  await ctx?.cleanup()
})

test(`Workflows page walk: ${CASE} @macos`, async () => {
  test.setTimeout(180_000)
  ctx = await launchApp(
    { settings: { firstUseCompleted: true, telemetryEnabled: false }, extraEnv: {
      COMFY_CATALOG_URL: process.env['QA_CATALOG_URL']!,
      COMFY_CATALOG_MEDIA_ORIGIN: process.env['QA_CATALOG_URL']!
    } },
    { stayOnHome: true }
  )
  await ctx.app.context().tracing.start({ screenshots: true, snapshots: true })
  await ctx.panel.waitForVisible('[data-testid="home-view"]')
  const cards = await ctx.panel.evaluate<{ id: string }[]>(
    `window.api.listCatalogWorkflows().then((list) => list.map(({ id }) => ({ id })))`
  )
  const opened = await ctx.panel.evaluate<boolean>(
    `(() => { const link = [...document.querySelectorAll('nav a, nav button, aside a, aside button')].find((el) => el.textContent.trim() === 'Templates'); link?.click(); return Boolean(link) })()`
  )
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  const png = await ctx.app.evaluate(async ({ webContents }) => {
    const panel = webContents.getAllWebContents().find((wc) => wc.getURL().includes('panel.html'))
    return (await panel!.capturePage()).toPNG().toString('base64')
  })
  const ids = cards.map(({ id }) => id)
  const alive = await ctx.app.evaluate(({ webContents }) => webContents.getAllWebContents().every((wc) => !wc.isCrashed()))
  await mkdir(path.join(OUT, 'shots'), { recursive: true })
  await writeFile(path.join(OUT, 'shots', `${CASE}.png`), Buffer.from(png, 'base64'))
  await writeFile(path.join(OUT, `${CASE}.json`), JSON.stringify({ opened, alive, count: ids.length, unique: new Set(ids).size, ids }, null, 2))
  await ctx.app.context().tracing.stop({ path: path.join(OUT, `trace-${CASE}.zip`) })
  expect(opened).toBe(true)
  expect(alive).toBe(true)
  expect(new Set(ids).size).toBe(ids.length)
})
