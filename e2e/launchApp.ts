import { expect, type ElectronApplication } from '@playwright/test'
import { launchLauncherApp, type SeedOptions } from './support/electronHarness'
import {
  panelPage,
  titleBarPage,
  waitForWebContents,
  type WebContentsPage
} from './support/cdpPages'
import { evalWithRetry } from './support/evalRetry'
import { showBuildsPage } from './support/chooserHelpers'

async function waitForChooserWebContents(
  app: ElectronApplication,
  timeoutMs = 30_000
): Promise<void> {
  await expect
    .poll(
      () =>
        evalWithRetry(() =>
          app.evaluate(({ webContents }) => {
            const urls = webContents.getAllWebContents().map((wc) => wc.getURL())
            return {
              hasPanel: urls.some((u) => u.includes('panel.html')),
              hasTitleBar: urls.some((u) => u.includes('comfyTitleBar.html'))
            }
          })
        ).then((s) => s.hasPanel && s.hasTitleBar),
      { timeout: timeoutMs, intervals: [250, 500, 1000] }
    )
    .toBe(true)
}

export type { SeedOptions, SeedInstallation } from './support/electronHarness'

export interface AppContext {
  app: ElectronApplication
  panel: WebContentsPage
  titleBar: WebContentsPage
  homeDir: string
  cleanup: () => Promise<void>
}

export interface LaunchOptions {
  stayOnHome?: boolean
}

const HOME_VIEW = '[data-testid="home-view"]'

export async function launchApp(
  options?: SeedOptions,
  launchOptions: LaunchOptions = {}
): Promise<AppContext> {
  const { application: app, homeDir, cleanup } = await launchLauncherApp(options)
  try {
    await waitForChooserWebContents(app)

    await waitForWebContents(app, 'panel.html')
    await waitForWebContents(app, 'comfyTitleBar.html')

    const panel = panelPage(app)
    const titleBar = titleBarPage(app)

    await panel.waitForSelector('.panel-shell', { timeout: 30_000 })
    await panel.waitForSelector('.chooser-view, .panel-chooser, [data-testid="setup-screen"]', {
      timeout: 15_000
    })
    await titleBar.waitForSelector('.title-bar', { timeout: 15_000 })

    if (!launchOptions.stayOnHome && (await panel.isVisible(HOME_VIEW))) {
      await showBuildsPage(panel)
    }

    return { app, panel, titleBar, homeDir, cleanup }
  } catch (error) {
    await cleanup().catch((stopError: unknown) => {
      console.error(`[e2e-harness] could not stop the app after UI setup failed: ${stopError}`)
    })
    throw error
  }
}
