import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { closeTitlePopupIfOpen } from './support/cdpPages'
import {
  clickNewInstallTile,
  expectNewBuildModalOpen,
  openDesktopSettings,
  showBuildsPage
} from './support/chooserHelpers'

interface PostHogEvent {
  event: string
  distinct_id: string
  properties: Record<string, unknown>
}

const SIDEBAR_OPENED = 'comfy.desktop.sidebar.page_opened'
const FEEDBACK_OPENED = 'comfy.desktop.feedback.opened'
const INSTALL_OPENED = 'comfy.desktop.install.flow.opened'
const CONSENT_DECISION = 'comfy.desktop.first_use.consent_decision'
const TELEMETRY_SWITCH = '[data-field-id="telemetryEnabled"] [role="switch"]'
const FEEDBACK_WIDGET = '[data-testid="feedback-widget"]'
const FEEDBACK_CLOSE = '.feedback-modal-panel [data-testid="base-modal-close"]'
const EXPECTED_ACTIONS = [
  [SIDEBAR_OPENED, { from_page: 'home', page: 'apps' }],
  [SIDEBAR_OPENED, { from_page: 'apps', page: 'workflows' }],
  [SIDEBAR_OPENED, { from_page: 'workflows', page: 'home' }],
  [FEEDBACK_OPENED, { source: 'titlebar' }],
  [SIDEBAR_OPENED, { from_page: 'home', page: 'chooser' }],
  [INSTALL_OPENED, { flow: 'new_install', entrypoint: 'chooser' }],
  [SIDEBAR_OPENED, { from_page: 'chooser', page: 'home' }]
] as const

async function startPostHogCollector() {
  const events: PostHogEvent[] = []
  const errors: unknown[] = []
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    try {
      if (request.method === 'POST' && request.url === '/batch/') {
        const body = await buffer(request)
        const json = request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body
        const { api_key, batch } = JSON.parse(json.toString()) as {
          api_key: string
          batch: PostHogEvent[]
        }
        expect(api_key).toBe('phc_desktop_e2e')
        events.push(...batch)
      }
      response.end('{}')
    } catch (error) {
      errors.push(error)
      response.writeHead(400).end('{}')
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('PostHog collector has no TCP port')
  return {
    port: address.port,
    events,
    errors,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

async function launchWithCollector(settings: Parameters<typeof launchApp>[0]): Promise<AppContext> {
  const ctx = await launchApp(settings, { stayOnHome: true })
  await ctx.app
    .context()
    .route('https://form.typeform.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    )
  return ctx
}

async function exerciseShellActions({ panel, titleBar }: AppContext): Promise<void> {
  const activePage = (page: string) => `[data-testid="app-sidebar-${page}"][aria-current="page"]`
  const openPage = async (page: string) => {
    expect(await panel.click(`[data-testid="app-sidebar-${page}"]`)).toBe(true)
    await panel.waitForVisible(activePage(page))
  }
  await panel.waitForVisible(activePage('home'))
  for (const page of ['apps', 'apps', 'workflows', 'home']) await openPage(page)

  await titleBar.evaluate('window.__comfyTitleBar.clickFeedback()')
  await panel.waitForVisible(FEEDBACK_WIDGET)
  expect(await panel.click(FEEDBACK_CLOSE)).toBe(true)
  await expect.poll(() => panel.isVisible(FEEDBACK_WIDGET)).toBe(false)
  await showBuildsPage(panel)
  await clickNewInstallTile(panel)
  await expectNewBuildModalOpen(panel)
  const closeBuildSetup = '.setup-modal-close'
  await panel.waitForVisible(closeBuildSetup)
  expect(await panel.click(closeBuildSetup)).toBe(true)
  await expect.poll(() => panel.isVisible('[data-testid="new-build-modal"]')).toBe(false)
  await openPage('home')
}

async function checkOptOut(
  ctx: AppContext,
  events: PostHogEvent[],
  checkpoint: string
): Promise<void> {
  await exerciseShellActions(ctx)
  await ctx.panel.evaluate(`(() => {
    const properties = { e2e_checkpoint: ${JSON.stringify(checkpoint)} }
    window.api.captureTelemetry(${JSON.stringify(SIDEBAR_OPENED)}, {
      ...properties,
      from_page: 'home',
      page: 'apps'
    })
    window.api.captureTelemetry(${JSON.stringify(CONSENT_DECISION)}, properties)
  })()`)
  await expect
    .poll(
      () =>
        events.filter(
          ({ event, properties }) =>
            event === CONSENT_DECISION && properties.e2e_checkpoint === checkpoint
        ),
      { timeout: 15_000 }
    )
    .toHaveLength(1)
}

function productEvents(events: PostHogEvent[]): PostHogEvent[] {
  return events.filter(
    ({ event }) => event === SIDEBAR_OPENED || event === FEEDBACK_OPENED || event === INSTALL_OPENED
  )
}

test('shell-ui actions stay private when Desktop starts with telemetry denied @windows @macos @linux', async () => {
  const collector = await startPostHogCollector()
  try {
    const ctx = await launchWithCollector({
      posthogPort: collector.port,
      settings: { firstUseCompleted: true, telemetryEnabled: false }
    })
    try {
      await checkOptOut(ctx, collector.events, 'denied-at-startup')
    } finally {
      await ctx.cleanup()
    }
    expect(collector.events.map(({ event }) => event)).toEqual([CONSENT_DECISION])
    expect(collector.errors).toEqual([])
  } finally {
    await collector.close()
  }
})

test('shell-ui preserves legacy PostHog events and honors withdrawal across restart @windows @macos @linux', async () => {
  test.setTimeout(75_000)
  const profileDir = await mkdtemp(join(tmpdir(), 'comfy-telemetry-e2e-'))
  const collector = await startPostHogCollector()
  try {
    const profileOptions = { profileDir, posthogPort: collector.port }
    const first = await launchWithCollector({
      ...profileOptions,
      settings: { firstUseCompleted: true, telemetryEnabled: true }
    })
    try {
      await test.step('Capture the legacy events from real shell actions', async () => {
        await exerciseShellActions(first)
        await expect
          .poll(() => productEvents(collector.events), { timeout: 15_000 })
          .toEqual(
            EXPECTED_ACTIONS.map(([event, properties]) =>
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
          )
      })

      await test.step('Withdraw consent in Desktop Settings and flush the next action batch', async () => {
        const settings = await openDesktopSettings(first.app, first.panel)
        await settings.waitForVisible(`${TELEMETRY_SWITCH}[aria-checked="true"]`)
        expect(await settings.click(TELEMETRY_SWITCH)).toBe(true)
        await settings.waitForVisible(`${TELEMETRY_SWITCH}[aria-checked="false"]`)
        await expect
          .poll(() => first.panel.evaluate('window.api.getSetting("telemetryEnabled")'))
          .toBe(false)
        await closeTitlePopupIfOpen(first.app)

        await checkOptOut(first, collector.events, 'after-withdrawal')
        expect(productEvents(collector.events)).toHaveLength(EXPECTED_ACTIONS.length)
      })
    } finally {
      await first.cleanup()
    }

    await test.step('Relaunch with the saved consent and flush the same actions again', async () => {
      const restarted = await launchWithCollector({ ...profileOptions, usePersistedSettings: true })
      try {
        const settings = await openDesktopSettings(restarted.app, restarted.panel)
        await settings.waitForVisible(`${TELEMETRY_SWITCH}[aria-checked="false"]`)
        await closeTitlePopupIfOpen(restarted.app)
        await checkOptOut(restarted, collector.events, 'after-restart')
      } finally {
        await restarted.cleanup()
      }
    })
    expect(productEvents(collector.events)).toHaveLength(EXPECTED_ACTIONS.length)
    expect(collector.errors).toEqual([])
  } finally {
    await collector.close()
    await rm(profileDir, { recursive: true, force: true })
  }
})
