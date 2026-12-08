import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { reserveFreePort, writeFakeComfyInstall } from './support/fakeComfyInstall'
import { evalWithRetry } from './support/evalRetry'

const INSTALL_ID = 'inst-same-window'
const CARD = `[data-testid="home-build"][data-build-id="${INSTALL_ID}"]`

let ctx: AppContext
let installPath: string
let port = 0

test.describe.configure({ mode: 'serial', timeout: 180_000 })

test.beforeAll(async () => {
  installPath = await mkdtemp(path.join(os.tmpdir(), 'comfyui-same-window-'))
  port = await reserveFreePort()
  await writeFakeComfyInstall({ installPath, port })
  ctx = await launchApp(
    {
      settings: { firstUseCompleted: true, telemetryEnabled: false, openComfyInNewWindow: false },
      installations: [
        {
          id: INSTALL_ID,
          name: 'Same Window Fixture',
          sourceId: 'comfybuilder',
          sourceLabel: 'ComfyBuilder',
          installPath,
          status: 'installed',
          launchArgs: `--port ${port}`,
          launchMode: 'window',
          browserPartition: 'unique',
          seen: true
        }
      ]
    },
    { stayOnHome: true }
  )
  await ctx.panel.waitForVisible('[data-testid="home-view"]', { timeout: 15_000 })
})

test.afterAll(async () => {
  await ctx?.cleanup()
  if (installPath) await rm(installPath, { recursive: true, force: true })
})

interface WindowState {
  count: number
  comfyWindows: number
}

function windowState(): Promise<WindowState> {
  return evalWithRetry(() =>
    ctx.app.evaluate(({ BrowserWindow, WebContentsView }, p) => {
      const wins = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed())
      return {
        count: wins.length,
        comfyWindows: wins.filter((w) =>
          w.contentView.children.some(
            (v) => v instanceof WebContentsView && v.webContents.getURL().includes(`:${p}`)
          )
        ).length
      }
    }, port)
  )
}

test('with Open ComfyUI in a new window off, Start on a Home card opens ComfyUI in the Desktop window @linux @macos', async () => {
  expect(await windowState()).toEqual({ count: 1, comfyWindows: 0 })
  await ctx.panel.waitForVisible(CARD, { timeout: 15_000 })
  expect(await ctx.panel.click(CARD)).toBe(true)

  await expect
    .poll(windowState, { timeout: 90_000, intervals: [250, 500, 1_000] })
    .toEqual({ count: 1, comfyWindows: 1 })
})
