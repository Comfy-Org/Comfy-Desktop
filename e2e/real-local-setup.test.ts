import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { PROFILE_DIR } from './support/realApp'
import { captureHostWindow } from './support/windowCapture'

const INSTALL = process.env['REAL_LOCAL_INSTALL'] ?? ''
const NAME = process.env['REAL_LOCAL_NAME'] ?? 'Local ComfyUI'
const dir = path.resolve('real-evidence', 'real-local-setup')
let ctx: AppContext

interface Installation {
  id: string
  name: string
  installPath: string
  sourceId: string
  version?: string
  comfyVersion?: unknown
  [key: string]: unknown
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  test.setTimeout(180_000)
  await mkdir(dir, { recursive: true })
  ctx = await launchApp({
    profileDir: PROFILE_DIR,
    settings: { firstUseCompleted: true, telemetryEnabled: false, language: 'en' }
  })
})

test.afterAll(async () => {
  await ctx?.cleanup()
})

test('@real-apps register the local ComfyUI install', async () => {
  test.skip(!INSTALL, 'REAL_LOCAL_INSTALL not set')
  test.setTimeout(180_000)
  const before = await ctx.panel.evaluate<Installation[]>(`window.api.getInstallations()`)
  let mine = before.find(
    (i) => !!i.installPath && path.resolve(i.installPath) === path.resolve(INSTALL)
  )
  if (!mine) {
    await ctx.app.evaluate(({ dialog }, dirPath) => {
      ;(dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dirPath]
      })
    }, INSTALL)
    await ctx.panel.click('[data-testid="build-actions-menu-trigger"]')
    await ctx.panel.waitForVisible('[data-testid="build-actions-add-existing"]')
    await ctx.panel.click('[data-testid="build-actions-add-existing"]')
    await ctx.panel.waitForVisible('[data-testid="track-modal"]', { timeout: 10_000 })
    await ctx.panel.click(
      '[data-testid="track-browse"], .track-browse, [data-testid$="track-browse"]'
    )
    await wait(4000)
    const summary = await ctx.panel.allText('.track-summary-value')
    await captureHostWindow(ctx.app, ctx.panel, path.join(dir, 'track-modal.png'))
    await ctx.panel.evaluate<void>(`(() => {
      const el = document.querySelector('#track-name')
      if (!el) return
      el.value = ${JSON.stringify(NAME)}
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await ctx.panel.click('.track-save')
    await wait(4000)
    await writeFile(path.join(dir, 'track-summary.json'), JSON.stringify(summary, null, 2))
    const after = await ctx.panel.evaluate<Installation[]>(`window.api.getInstallations()`)
    mine = after.find(
      (i) => !!i.installPath && path.resolve(i.installPath) === path.resolve(INSTALL)
    )
  }
  await writeFile(path.join(dir, 'installation.json'), JSON.stringify(mine ?? null, null, 2))
  await captureHostWindow(ctx.app, ctx.panel, path.join(dir, 'builds.png'))
  console.log(
    `[local] registered: ${JSON.stringify(mine ? { id: mine.id, name: mine.name, version: mine.version } : null)}`
  )
})
