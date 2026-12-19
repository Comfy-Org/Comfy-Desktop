import {
  startPostHogCollector,
  type Collector,
  type PostHogEvent
} from './support/postHogCollector'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext, type SeedOptions } from './launchApp'
import { closeTitlePopupIfOpen } from './support/cdpPages'
import {
  clickNewInstallTile,
  expectNewBuildModalOpen,
  openDesktopSettings,
  showBuildsPage,
  uninstallFromBuildsTileMenu
} from './support/chooserHelpers'
import { getIpcInvocations } from './support/devHooks'
import { waitForAppExit } from './support/electronHarness'
import { RedirectServer } from './support/redirectServer'
import { byTestId, TID } from './support/testIds'

type ExpectedEvent = readonly [event: string, properties: Record<string, unknown>]

const SESSION_STARTED = 'comfy.platform.session.started'
const SESSION_ENDED = 'comfy.platform.session.ended'
const INSTALLS_INVENTORY = 'comfy.platform.session.installs_inventory'
const SYSTEM_INFO = 'comfy.platform.session.system_info'
const SIDEBAR_OPENED = 'comfy.platform.sidebar.page_opened'
const SETTINGS_OPENED = 'comfy.platform.sidebar.settings_opened'
const INSTALL_OPENED = 'comfy.platform.install.flow.opened'
const INSTALL_METHOD_SELECTED = 'comfy.platform.install.method.selected'
const INSTALL_NOT_STARTED = 'comfy.platform.install.not_started'
const OP_RESULT = 'comfy.platform.op.result'
const CONSENT_DECISION = 'comfy.platform.first_use.consent_decision'
const FIRST_USE_SETUP_ACTION = 'comfy.platform.first_use.setup_action'
const FIRST_USE_COMPLETED = 'comfy.platform.first_use.completed'
const FIRST_USE_STEP_VIEWED = 'comfy.platform.first_use.step_viewed'

const BUILD_ID = 'inst-telemetry-wire'
const BUILD_MARKER = '.comfyui-desktop-2'
const TELEMETRY_SWITCH = '[data-field-id="telemetryEnabled"] [role="switch"]'
const SETUP_SCREEN = '[data-testid="setup-screen"]'
const SETUP_TELEMETRY_CONSENT = '[data-testid="setup-consent-telemetry"] [role="checkbox"]'
const SETUP_TOS_CONSENT = '[data-testid="setup-consent-tos"] [role="checkbox"]'

const SHELL_ACTIONS: readonly ExpectedEvent[] = [
  [SIDEBAR_OPENED, { from_page: 'home', page: 'apps' }],
  [SIDEBAR_OPENED, { from_page: 'apps', page: 'workflows' }],
  [SIDEBAR_OPENED, { from_page: 'workflows', page: 'assets' }],
  [SIDEBAR_OPENED, { from_page: 'assets', page: 'home' }],
  [SIDEBAR_OPENED, { from_page: 'home', page: 'chooser' }],
  [INSTALL_OPENED, { flow: 'new_install', entrypoint: 'chooser' }],
  [INSTALL_NOT_STARTED, { entrypoint: 'chooser', reason: 'wizard_cancelled' }],
  [SIDEBAR_OPENED, { from_page: 'chooser', page: 'home' }]
]
const BUILD_DELETION: readonly ExpectedEvent[] = [
  [SIDEBAR_OPENED, { from_page: 'home', page: 'chooser' }],
  [OP_RESULT, { action_id: 'delete', result: 'success', installation_id: BUILD_ID }],
  [SIDEBAR_OPENED, { from_page: 'chooser', page: 'home' }]
]
const SETTINGS_VISIT: readonly ExpectedEvent[] = [[SETTINGS_OPENED, { from_page: 'home' }]]
const FIRST_USE_FUNNEL: readonly ExpectedEvent[] = [
  [CONSENT_DECISION, { decision: 'accept', telemetry_enabled: true }],
  [FIRST_USE_SETUP_ACTION, { action: 'change' }],
  [FIRST_USE_COMPLETED, { exit_path: 'local-configure' }],
  [INSTALL_OPENED, { flow: 'new_install', entrypoint: 'first_use' }],
  [INSTALL_NOT_STARTED, { entrypoint: 'first_use', reason: 'back_to_setup' }],
  [FIRST_USE_STEP_VIEWED, { step: 'setup' }]
]

const emptyStandaloneCatalog = new RedirectServer('{}')

test.beforeAll(() => emptyStandaloneCatalog.start())
test.afterAll(() => emptyStandaloneCatalog.stop())

function launchWithCollector(options: SeedOptions): Promise<AppContext> {
  return launchApp(
    {
      ...options,
      extraEnv: { ...options.extraEnv, COMFY_STANDALONE_BASE_URL: emptyStandaloneCatalog.base() }
    },
    { stayOnHome: true }
  )
}

function sidebarItem(page: string): string {
  return `[data-testid="app-sidebar-${page}"]`
}

async function openPage(panel: AppContext['panel'], page: string): Promise<void> {
  expect(await panel.click(sidebarItem(page))).toBe(true)
  await panel.waitForVisible(`${sidebarItem(page)}[aria-current="page"]`)
}

async function exerciseShellActions({ panel }: AppContext): Promise<void> {
  await panel.waitForVisible(`${sidebarItem('home')}[aria-current="page"]`)
  for (const page of ['apps', 'apps', 'workflows', 'assets', 'home']) await openPage(panel, page)

  await showBuildsPage(panel)
  await clickNewInstallTile(panel)
  await expectNewBuildModalOpen(panel)
  const closeBuildSetup = '.setup-modal-close'
  await panel.waitForVisible(closeBuildSetup)
  expect(await panel.click(closeBuildSetup)).toBe(true)
  await expect.poll(() => panel.isVisible('[data-testid="new-build-modal"]')).toBe(false)
  await openPage(panel, 'home')
}

async function capturedInMain(ctx: AppContext, event: string): Promise<number> {
  return (await getIpcInvocations(ctx.app, `telemetry:${event}`)).length
}

async function deleteSeededBuild(ctx: AppContext): Promise<void> {
  await showBuildsPage(ctx.panel)
  await uninstallFromBuildsTileMenu(ctx.panel, BUILD_ID)
  await expect
    .poll(() => ctx.panel.exists(byTestId(TID.dashboardTile(BUILD_ID))), { timeout: 30_000 })
    .toBe(false)
  await expect.poll(() => capturedInMain(ctx, OP_RESULT), { timeout: 30_000 }).toBe(1)
  await openPage(ctx.panel, 'home')
}

async function sendCheckpoint(
  ctx: AppContext,
  events: PostHogEvent[],
  checkpoint: string
): Promise<void> {
  await ctx.panel.evaluate(`(() => {
    const properties = { e2e_checkpoint: ${JSON.stringify(checkpoint)} }
    window.api.captureTelemetry('comfy.platform.sidebar.page_opened', {
      ...properties,
      from_page: 'home',
      page: 'apps'
    })
    window.api.captureTelemetry('comfy.platform.first_use.consent_decision', properties)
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

async function checkOptOut(
  ctx: AppContext,
  events: PostHogEvent[],
  checkpoint: string
): Promise<void> {
  await exerciseShellActions(ctx)
  await sendCheckpoint(ctx, events, checkpoint)
}

function isCheckpoint({ event, properties }: PostHogEvent): boolean {
  return event === CONSENT_DECISION && properties.e2e_checkpoint !== undefined
}

function eventsNamed(events: PostHogEvent[], ...names: string[]): PostHogEvent[] {
  return events.filter((event) => names.includes(event.event) && !isCheckpoint(event))
}

function onTheWire(expected: readonly ExpectedEvent[]): unknown[] {
  return expected.map(([event, properties]) =>
    expect.objectContaining({
      event,
      properties: expect.objectContaining(properties)
    })
  )
}

function containsLocalPath(value: unknown, normalizedPath: string): boolean {
  if (typeof value === 'string') {
    if (value.replaceAll('\\', '/').includes(normalizedPath)) return true
    if (!/^\s*[[{]/.test(value)) return false
    let decoded: unknown
    try {
      decoded = JSON.parse(value)
    } catch {
      return false
    }
    return containsLocalPath(decoded, normalizedPath)
  }
  if (Array.isArray(value)) return value.some((entry) => containsLocalPath(entry, normalizedPath))
  if (value === null || typeof value !== 'object') return false
  return Object.entries(value).some(
    ([key, entry]) =>
      key.replaceAll('\\', '/').includes(normalizedPath) || containsLocalPath(entry, normalizedPath)
  )
}

function expectWireInvariants(collector: Collector, localPaths: string[]): void {
  expect(collector.errors).toEqual([])
  const { events } = collector
  expect(new Set(events.map(({ distinct_id }) => distinct_id)).size).toBe(1)
  expect(events[0]?.distinct_id).toMatch(/.+/)
  expect(new Set(events.map(({ uuid }) => uuid)).size).toBe(events.length)
  for (const { event, properties, uuid } of events) {
    expect(event).not.toMatch(/^comfy\.desktop\./)
    expect(uuid, `${event} carries a valid UUID`).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
    expect(properties, `${event} carries the Desktop default properties`).toEqual(
      expect.objectContaining({
        client: 'desktop',
        platform: process.platform,
        arch: process.arch,
        is_packaged: false,
        app_version: expect.stringMatching(/.+/),
        app_env: 'dev',
        env: 'test'
      })
    )
  }
  for (const localPath of localPaths) {
    expect(
      containsLocalPath(collector.payloads, localPath.replaceAll('\\', '/')),
      `${localPath} stays off the wire`
    ).toBe(false)
  }
}

test('product actions stay off the PostHog wire when Desktop starts with telemetry denied @windows @macos @linux', async () => {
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
    expectWireInvariants(collector, [ctx.homeDir])
  } finally {
    await collector.close()
  }
})

test('product actions reach PostHog exactly once and stop after withdrawal across a restart @windows @macos @linux', async () => {
  test.setTimeout(120_000)
  const profileDir = await mkdtemp(join(tmpdir(), 'comfy-telemetry-e2e-'))
  const buildDir = await mkdtemp(join(tmpdir(), 'comfy-telemetry-build-'))
  await writeFile(join(buildDir, BUILD_MARKER), BUILD_ID)
  const collector = await startPostHogCollector()
  const grantedActions = [...SHELL_ACTIONS, ...BUILD_DELETION, ...SETTINGS_VISIT]
  const productEvents = () =>
    eventsNamed(
      collector.events,
      SIDEBAR_OPENED,
      SETTINGS_OPENED,
      INSTALL_OPENED,
      INSTALL_NOT_STARTED,
      OP_RESULT
    )
  try {
    const profileOptions = { profileDir, posthogPort: collector.port }
    const first = await launchWithCollector({
      ...profileOptions,
      settings: { firstUseCompleted: true, telemetryEnabled: true },
      installations: [
        {
          id: BUILD_ID,
          name: 'Telemetry wire build',
          installPath: buildDir,
          sourceId: 'standalone',
          status: 'installed'
        }
      ]
    })
    try {
      await test.step('Real actions arrive in order, once each', async () => {
        await exerciseShellActions(first)
        await deleteSeededBuild(first)
        await expect
          .poll(() => productEvents(), { timeout: 15_000 })
          .toEqual(onTheWire([...SHELL_ACTIONS, ...BUILD_DELETION]))
      })

      await test.step('The session, machine and build inventory arrive once', async () => {
        for (const event of [INSTALLS_INVENTORY, SYSTEM_INFO, INSTALL_METHOD_SELECTED]) {
          await expect
            .poll(() => capturedInMain(first, event), {
              timeout: 30_000,
              message: `${event} reaches the main process`
            })
            .toBe(1)
        }
        await expect
          .poll(
            () =>
              eventsNamed(
                collector.events,
                SESSION_STARTED,
                INSTALLS_INVENTORY,
                SYSTEM_INFO,
                INSTALL_METHOD_SELECTED
              )
                .map(({ event }) => event)
                .sort(),
            { timeout: 15_000 }
          )
          .toEqual(
            [INSTALL_METHOD_SELECTED, INSTALLS_INVENTORY, SESSION_STARTED, SYSTEM_INFO].sort()
          )
        expect(eventsNamed(collector.events, INSTALLS_INVENTORY)).toEqual(
          onTheWire([
            [
              INSTALLS_INVENTORY,
              { total_install_count: expect.any(Number), installs_json: expect.any(String) }
            ]
          ])
        )
        expect(eventsNamed(collector.events, SYSTEM_INFO)).toEqual(
          onTheWire([[SYSTEM_INFO, { cpu_cores: expect.any(Number) }]])
        )
        expect(eventsNamed(collector.events, INSTALL_METHOD_SELECTED)).toEqual(
          onTheWire([[INSTALL_METHOD_SELECTED, { source_id: 'standalone', flow: 'wizard' }]])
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
        expect(productEvents()).toEqual(onTheWire(grantedActions))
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
    expect(productEvents()).toEqual(onTheWire(grantedActions))
    expect(
      eventsNamed(collector.events, SESSION_STARTED, SESSION_ENDED, INSTALLS_INVENTORY, SYSTEM_INFO)
    ).toHaveLength(3)
    expectWireInvariants(collector, [first.homeDir, buildDir])
  } finally {
    await collector.close()
    await rm(profileDir, { recursive: true, force: true })
    await rm(buildDir, { recursive: true, force: true })
  }
})

test('first use sends nothing before consent, then the decision, the setup funnel and the session @windows @macos @linux', async () => {
  test.setTimeout(75_000)
  const collector = await startPostHogCollector()
  try {
    const ctx = await launchWithCollector({
      posthogPort: collector.port,
      settings: { telemetryEnabled: undefined }
    })
    try {
      await ctx.panel.waitForVisible(SETUP_SCREEN, { timeout: 15_000 })

      await test.step('Only an allowlisted probe leaves before the person decides', async () => {
        await sendCheckpoint(ctx, collector.events, 'before-consent')
        expect(collector.events.map(({ event }) => event)).toEqual([CONSENT_DECISION])
      })

      await test.step('Accept usage data, open Change and go back to Set up', async () => {
        await ctx.panel.waitForVisible(`${SETUP_TELEMETRY_CONSENT}[aria-checked="true"]`)
        expect(await ctx.panel.click(SETUP_TOS_CONSENT)).toBe(true)
        expect(await ctx.panel.click('[data-testid="setup-change"]')).toBe(true)
        await ctx.panel.waitForVisible('[data-testid="config-change-form"]', { timeout: 10_000 })
        expect(await ctx.panel.click('[data-testid="config-discard-changes"]')).toBe(true)
        await ctx.panel.waitForVisible(SETUP_SCREEN, { timeout: 10_000 })
        await expect
          .poll(() => eventsNamed(collector.events, FIRST_USE_STEP_VIEWED), { timeout: 15_000 })
          .toHaveLength(1)
      })

      await test.step('Quit Desktop and let the session drain before harness cleanup', async () => {
        await ctx.app.evaluate(({ app }) => app.quit())
        await waitForAppExit(ctx.app)
      })
    } finally {
      await ctx.cleanup()
    }

    await expect
      .poll(() => eventsNamed(collector.events, SESSION_ENDED), { timeout: 5_000 })
      .toEqual(onTheWire([[SESSION_ENDED, { reason: 'quit' }]]))
    expect(eventsNamed(collector.events, ...FIRST_USE_FUNNEL.map(([event]) => event))).toEqual(
      onTheWire(FIRST_USE_FUNNEL)
    )
    expect(eventsNamed(collector.events, SESSION_STARTED)).toHaveLength(1)
    expectWireInvariants(collector, [ctx.homeDir])
  } finally {
    await collector.close()
  }
})

test('Datadog reports a native crash on the next launch @macos', async () => {
  const profileDir = await mkdtemp(join(tmpdir(), 'comfy-crash-e2e-'))
  const posthog = await startPostHogCollector()
  const events: {
    session: { id: string }
    action?: { type: string; target?: { name: string } }
    error?: { is_crash?: boolean; message: string }
  }[] = []
  const errors: unknown[] = []
  const server = createServer(async (request, response) => {
    try {
      expect(request.headers['dd-api-key']).toBe('desktop-e2e')
      expect(request.headers['dd-evp-origin']).toBe('electron')
      expect(request.headers['content-type']).toBe('application/json')
      events.push(...JSON.parse(await text(request)))
      response.writeHead(202).end()
    } catch (error) {
      errors.push(error)
      response.writeHead(400).end()
    }
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject).listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a local Datadog port')
    const launch = (telemetryEnabled: boolean) =>
      launchWithCollector({
        profileDir,
        posthogPort: posthog.port,
        requires: [resolve('e2e/support/datadogSessionTimer.cjs')],
        settings: { firstUseCompleted: true, telemetryEnabled },
        extraEnv: { E2E_DATADOG_PORT: String(address.port) }
      })
    const passInactivityLimit = (ctx: AppContext) =>
      ctx.app.evaluate(() => {
        const clock = globalThis as unknown as { fireDatadogInactivityTimer(): void }
        clock.fireDatadogInactivityTimer()
      })
    const crashes = () => events.filter((event) => event.error?.is_crash)
    for (const granted of [false, true]) {
      await test.step(
        granted
          ? 'Crash after 15 minutes with a visible window and no shell clicks'
          : 'Crash with telemetry off',
        async () => {
          const ctx = await launch(granted)
          try {
            if (granted) await passInactivityLimit(ctx)
            const closed = ctx.app.waitForEvent('close')
            await ctx.app.evaluate(() => {
              setTimeout(() => process.crash(), 100)
            })
            await closed
            expect(crashes()).toHaveLength(0)
          } finally {
            await ctx.cleanup()
          }
        }
      )
    }
    const rejections = () =>
      events.filter((event) => event.error?.message.includes('desktop-e2e-rejection'))
    const restarted = await launch(true)
    try {
      await expect.poll(crashes, { timeout: 20_000 }).toHaveLength(1)
      await passInactivityLimit(restarted)
      await exerciseShellActions(restarted)
      await restarted.app.evaluate(() => {
        setTimeout(() => {
          void Promise.reject(new Error('desktop-e2e-rejection token=redact-me'))
        }, 0)
      })
      await expect.poll(rejections, { timeout: 15_000 }).toHaveLength(1)
    } finally {
      await restarted.cleanup()
    }
    expect(errors).toEqual([])
    expect(rejections()).toHaveLength(1)
    const sessionId = rejections()[0]!.session.id
    expect(sessionId).toEqual(expect.any(String))
    expect(
      events.filter(
        (event) => event.session?.id === sessionId && event.action?.target?.name === SESSION_STARTED
      )
    ).toHaveLength(1)
    expect(
      events.filter(
        (event) =>
          event.session?.id === sessionId && event.action?.target?.name === INSTALL_NOT_STARTED
      )
    ).toHaveLength(1)
    expect(events.some((event) => event.action?.type === 'click')).toBe(false)
    expect(rejections()[0]).toMatchObject({
      error: {
        message: 'desktop-e2e-rejection token=[REDACTED]',
        handling: 'unhandled',
        source_type: 'nodejs'
      }
    })
    expect(JSON.stringify(events)).not.toContain('redact-me')
    expect(crashes()).toHaveLength(1)
    expect(crashes()[0]).toMatchObject({
      type: 'error',
      service: expect.stringMatching(/-main$/),
      version: expect.any(String),
      context: {
        telemetry_origin: 'desktop_main',
        product_version: expect.any(String),
        desktop_release: expect.any(String)
      },
      usr: { id: expect.any(String) },
      error: { is_crash: true, threads: expect.any(Array) }
    })
    expect(containsLocalPath(events, profileDir.replaceAll('\\', '/'))).toBe(false)
  } finally {
    await posthog.close()
    server.closeAllConnections()
    server.close()
    await rm(profileDir, { recursive: true, force: true })
  }
})
