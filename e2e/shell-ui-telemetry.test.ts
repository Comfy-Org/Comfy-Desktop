import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
import { expect, test } from '@playwright/test'
import { launchApp } from './launchApp'
import {
  clickNewInstallTile,
  expectNewBuildModalOpen,
  showBuildsPage
} from './support/chooserHelpers'

interface WireEvent {
  event: string
  distinct_id: string
  properties: Record<string, unknown>
}

const navigation = 'comfy.desktop.sidebar.page_opened'
const feedback = 'comfy.desktop.feedback.opened'
const install = 'comfy.desktop.install.flow.opened'
const decision = 'comfy.desktop.first_use.consent_decision'

for (const consent of [true, false]) {
  test(`shell-ui actions ${consent ? 'reach PostHog' : 'stay private'} with telemetry ${consent ? 'on' : 'off'} @windows @macos @linux`, async () => {
    const events: WireEvent[] = []
    const server = createServer(async (req, res) => {
      if (req.method === 'POST' && req.url === '/batch/') {
        const body = await buffer(req)
        const json = req.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body
        const batch = JSON.parse(json.toString()) as { api_key: string; batch: WireEvent[] }
        if (batch.api_key === 'phc_desktop_e2e') events.push(...batch.batch)
      }
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}')
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve)
    })
    try {
      const ctx = await launchApp(
        {
          posthogPort: (server.address() as AddressInfo).port,
          settings: { firstUseCompleted: true, telemetryEnabled: consent }
        },
        { stayOnHome: true }
      )
      try {
        for (const page of ['apps', 'workflows']) {
          const sidebarItem = `[data-testid="app-sidebar-${page}"]`
          expect(await ctx.panel.click(sidebarItem)).toBe(true)
          await ctx.panel.waitForSelector(`${sidebarItem}[aria-current="page"]`)
        }
        await ctx.app
          .context()
          .route('https://form.typeform.com/**', (route) =>
            route.fulfill({ contentType: 'text/html', body: '<html></html>' })
          )
        await ctx.titleBar.evaluate('window.__comfyTitleBar.clickFeedback()')
        await ctx.panel.waitForVisible('[data-testid="feedback-widget"]')
        expect(
          await ctx.panel.click('.feedback-modal-panel [data-testid="base-modal-close"]')
        ).toBe(true)
        await showBuildsPage(ctx.panel)
        await clickNewInstallTile(ctx.panel)
        await expectNewBuildModalOpen(ctx.panel)
        await ctx.panel.evaluate(
          `window.api.captureTelemetry('${decision}', { accepted: ${consent} })`
        )
        await expect
          .poll(() => events.some((e) => e.event === decision), { timeout: 20_000 })
          .toBe(true)
      } finally {
        await ctx.cleanup()
      }
      const actions = events.filter((e) =>
        consent ? [navigation, feedback, install].includes(e.event) : e.event !== decision
      )
      const expected = [
        [navigation, { from_page: 'home', page: 'apps' }],
        [navigation, { from_page: 'apps', page: 'workflows' }],
        [feedback, { source: 'titlebar' }],
        [navigation, { from_page: 'workflows', page: 'chooser' }],
        [install, { flow: 'new_install', entrypoint: 'chooser' }]
      ] as const
      expect(actions).toEqual(
        consent
          ? expected.map(([event, properties]) =>
              expect.objectContaining({
                event,
                distinct_id: expect.stringMatching(/.+/),
                properties: expect.objectContaining({
                  client: 'desktop',
                  platform: process.platform,
                  ...properties
                })
              })
            )
          : []
      )
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
}
