import { test, expect } from '@playwright/test'
import { panelPage } from './support/cdpPages'
import {
  openDesktopSettings,
  showBuildsPage,
  pickFromBuildsTileMenu
} from './support/chooserHelpers'
import { checkDelivery } from './support/livePostHog'

test('first use opens and cancels installation in the packaged app', async () => {
  await checkDelivery(
    'setup',
    async (app) => {
      const panel = panelPage(app)
      await panel.waitForVisible('[data-testid="setup-change"]')
      expect(await panel.click('[data-testid="setup-change"]')).toBe(true)
      await panel.waitForVisible('[data-testid="config-change-form"]')
      await panel.waitForVisible('[data-testid="config-start-from-existing"]')
      expect(await panel.click('[data-testid="config-start-from-existing"]')).toBe(true)
      await panel.waitForVisible('[data-testid="config-use-existing"]')
      expect(await panel.click('[data-testid="config-discard-changes"]')).toBe(true)
      await panel.waitForVisible('[data-testid="setup-screen"]')
    },
    [
      ['comfy.platform.first_use.setup_action', { action: 'change' }],
      ['comfy.platform.first_use.completed', { exit_path: 'local-configure' }],
      ['comfy.platform.install.flow.opened', { entrypoint: 'first_use' }],
      ['comfy.platform.install.method.selected', { source_id: 'remote' }],
      ['comfy.platform.install.not_started', { reason: 'back_to_setup' }],
      ['comfy.platform.first_use.step_viewed', { step: 'setup' }]
    ]
  )
})

test('changing pages and opening settings sends one event per transition', async () => {
  await checkDelivery(
    'home',
    async (app) => {
      const panel = panelPage(app)
      await panel.waitForVisible('[data-testid="home-view"]')
      for (const page of ['apps', 'apps', 'workflows', 'assets', 'home']) {
        const button = `[data-testid="app-sidebar-${page}"]`
        expect(await panel.click(button)).toBe(true)
        await panel.waitForVisible(`${button}[aria-current="page"]`)
      }
      await openDesktopSettings(app, panel)
    },
    [
      ['comfy.platform.session.system_info'],
      ['comfy.platform.session.installs_inventory'],
      ['comfy.platform.sidebar.page_opened', { from_page: 'home', page: 'apps' }],
      ['comfy.platform.sidebar.page_opened', { from_page: 'apps', page: 'workflows' }],
      ['comfy.platform.sidebar.page_opened', { from_page: 'workflows', page: 'assets' }],
      ['comfy.platform.sidebar.page_opened', { from_page: 'assets', page: 'home' }],
      ['comfy.platform.sidebar.settings_opened', { from_page: 'home' }]
    ]
  )
})

test('a local CPU build reaches the canvas and completes its first workflow', async () => {
  const installPath = process.env.COMFYUI_SMOKE_DIR
  if (!installPath) throw new Error('Provide a disposable ComfyUI checkout with an installed .venv')
  test.setTimeout(540_000)
  await checkDelivery(
    { installPath },
    async (app) => {
      const panel = panelPage(app)
      await panel.waitForVisible('[data-testid="home-view"]')
      await showBuildsPage(panel)
      await pickFromBuildsTileMenu(panel, 'telemetry-cpu', 'launch')
      const canvas = () =>
        app
          .context()
          .pages()
          .find((page) => page.url().startsWith('http://127.0.0.1:'))
      await expect.poll(() => Boolean(canvas()), { timeout: 120_000 }).toBe(true)
      const page = canvas()
      if (!page) throw new Error('No local ComfyUI canvas')
      const input = page.locator('#comfy-file-input')
      await input.waitFor({ state: 'attached', timeout: 45000 })
      await page.waitForFunction('window.app?.isGraphReady === true', null, { timeout: 60_000 })
      await page.keyboard.press('Escape')
      const graph = {
        '1': {
          class_type: 'EmptyImage',
          inputs: { width: 64, height: 64, batch_size: 1, color: 0 }
        },
        '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } }
      }
      await input.setInputFiles({
        name: 'TelemetryQA.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(graph))
      })
      await expect(page.getByText('TelemetryQA', { exact: true }).first()).toBeVisible()
      await page.waitForFunction("window.app.graph.findNodesByType('PreviewImage').length === 1")
      const submitted = page.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/prompt')
      )
      await page.getByRole('button', { name: 'Run', exact: true }).click()
      const response = await submitted
      expect(response.ok()).toBe(true)
      const { prompt_id } = await response.json()
      await expect
        .poll(
          async () => {
            const history = await page.request.get(
              new URL(`/history/${prompt_id}`, page.url()).href
            )
            return (await history.json())[prompt_id]?.status.status_str
          },
          { timeout: 30000 }
        )
        .toBe('success')
      await pickFromBuildsTileMenu(panel, 'telemetry-cpu', 'stop')
      await panel.waitForVisible('[data-testid="base-alert-action"]')
      expect(await panel.click('[data-testid="base-alert-action"]')).toBe(true)
      await panel.waitFor(
        async () => !(await panel.isVisible('[data-testid="app-sidebar-dot-live"]'))
      )
    },
    [
      ['comfy.platform.comfyui.boot_started'],
      ['comfy.platform.comfyui.boot_completed'],
      ['comfy.platform.comfyui.canvas_rendered'],
      ['comfy.platform.session.instance_started'],
      ['comfy.platform.session.installation_started'],
      ['comfy.platform.execution.first_completed'],
      ['comfy.platform.execution.session_summary'],
      ['comfy.platform.comfyui.exited']
    ]
  )
})
