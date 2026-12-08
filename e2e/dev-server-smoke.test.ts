import { expect, test } from '@playwright/test'
import { launchLauncherApp } from './support/electronHarness'
import {
  findWebContentsId,
  panelPage,
  systemModalPage,
  titleBarPage,
  waitForWebContents,
  type WebContentsPage
} from './support/cdpPages'
import { evalWithRetry } from './support/evalRetry'
import { startRendererDevServer } from './support/rendererDevServer'

const DEV_LOAD = { timeout: 60_000 }
const HOME_VIEW = '[data-testid="home-view"]'
const SIDEBAR_BUILDS = '[data-testid="app-sidebar-chooser"]'
const BUILDS_VIEW = '.chooser-view'
const SMOKE_MODAL_TITLE = 'Dev server smoke modal'

async function expectServedByDevServer(page: WebContentsPage, devServerUrl: string): Promise<void> {
  expect(await page.url()).toMatch(new RegExp(`^${devServerUrl.replace(/[.]/g, '\\.')}/`))
  expect(
    await page.exists('script[src="/@vite/client"]'),
    'page is wired to the Vite dev client, not the built bundle'
  ).toBe(true)
}

test.describe('Renderer from the electron-vite dev server', () => {
  test('the app renders and navigates when the renderer comes from the dev server @dev-server', async () => {
    const server = await startRendererDevServer()
    try {
      await test.step('the dev server disables editor launching', async () => {
        const response = await fetch(new URL('/__open-in-editor', server.url))
        expect(response.status).toBe(404)
      })

      const handle = await launchLauncherApp({
        rendererUrl: server.url,
        settings: { firstUseCompleted: true }
      })
      try {
        const { application } = handle

        await test.step('the main window is visible', async () => {
          await expect
            .poll(
              () =>
                evalWithRetry(() =>
                  application.evaluate(({ BrowserWindow }) =>
                    BrowserWindow.getAllWindows().some((win) => win.isVisible())
                  )
                ),
              DEV_LOAD
            )
            .toBe(true)
        })

        const panel = panelPage(application)
        await test.step('panel.html renders from the dev server', async () => {
          await waitForWebContents(application, 'panel.html', DEV_LOAD.timeout)
          await panel.waitForSelector('.panel-shell', DEV_LOAD)
          await expectServedByDevServer(panel, server.url)
          await panel.waitFor(
            () =>
              panel.evaluate<boolean>(
                `(document.querySelector('.panel-shell')?.children.length ?? 0) > 0`
              ),
            { message: '.panel-shell stayed empty' }
          )
        })

        await test.step('comfyTitleBar.html renders from the dev server', async () => {
          await waitForWebContents(application, 'comfyTitleBar.html', DEV_LOAD.timeout)
          const titleBar = titleBarPage(application)
          await titleBar.waitForSelector('.title-bar', DEV_LOAD)
          await expectServedByDevServer(titleBar, server.url)
        })

        await test.step('comfySystemModal.html mounts and renders a modal', async () => {
          await waitForWebContents(application, 'comfySystemModal.html', DEV_LOAD.timeout)
          const modal = systemModalPage(application)
          await modal.waitForSelector('#app', DEV_LOAD)
          await expectServedByDevServer(modal, server.url)
          const modalId = await findWebContentsId(application, 'comfySystemModal.html')
          expect(modalId).not.toBeNull()
          await modal.waitFor(async () => {
            await evalWithRetry(() =>
              application.evaluate(
                ({ webContents }, payload) => {
                  webContents.fromId(payload.id)?.send('comfy-systemmodal:set-modal', payload.spec)
                },
                {
                  id: modalId!,
                  spec: {
                    id: 'dev-server-smoke',
                    title: SMOKE_MODAL_TITLE,
                    message: 'Rendered by the dev server smoke test',
                    confirmLabel: 'OK',
                    cancelLabel: 'Cancel',
                    theme: { bg: '#202020', text: '#ffffff' }
                  }
                }
              )
            )
            return ((await modal.textOf('[role="alertdialog"]')) ?? '').includes(SMOKE_MODAL_TITLE)
          })
        })

        await test.step('a sidebar click changes the view', async () => {
          await panel.waitForVisible(HOME_VIEW, DEV_LOAD)
          expect(await panel.click(SIDEBAR_BUILDS), 'Builds picked in the sidebar').toBe(true)
          await panel.waitForVisible(BUILDS_VIEW)
          expect(await panel.isVisible(HOME_VIEW)).toBe(false)
        })

        await test.step('no renderer errors or failed loads', async () => {
          expect(handle.rendererErrors().map(({ message }) => message)).toEqual([])
        })
      } finally {
        await handle.cleanup()
      }
    } finally {
      await server.close()
    }
  })
})
