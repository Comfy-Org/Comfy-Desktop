import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { getIpcInvocations, resetIpcInvocations } from './support/devHooks'
import { listings, startCatalog } from './support/firstPartyCatalog'
import { WebContentsPage, titlePopupPage, waitForWebContents } from './support/cdpPages'

let ctx: AppContext
let site: Awaited<ReturnType<typeof startCatalog>>

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  site = await startCatalog()
  ctx = await launchApp({ extraEnv: { COMFY_APPS_URL: `${site.url}/apps/` } }, { stayOnHome: true })
})

test.afterAll(async () => {
  try {
    await ctx?.cleanup()
  } finally {
    site?.stop()
  }
})

test('cold start lands on Set up with the waffle menu hidden @real-comfy', async () => {
  await ctx.panel.waitForVisible('[data-testid="setup-screen"]', { timeout: 15_000 })
  await ctx.panel.waitForVisible('[data-testid="setup-install"]')

  expect(await ctx.titleBar.exists('.title-menu-button[aria-haspopup="menu"]')).toBe(false)
})

test('ToS + Change surfaces the waffle menu; Skip Onboarding reveals Home @real-comfy', async () => {
  expect(await ctx.panel.click('[data-testid="setup-consent-tos"] [role="checkbox"]')).toBe(true)

  await resetIpcInvocations(ctx.app, 'set-setting')

  expect(await ctx.panel.click('[data-testid="setup-change"]')).toBe(true)

  await ctx.titleBar.waitForVisible('.title-menu-button[aria-haspopup="menu"]', { timeout: 15_000 })
  await resetIpcInvocations(ctx.app, 'comfy-window:set-first-use-mode')

  expect(await ctx.titleBar.click('.title-menu-button[aria-haspopup="menu"]')).toBe(true)
  await waitForWebContents(ctx.app, 'comfyTitlePopup.html')
  const popup = titlePopupPage(ctx.app)
  await popup.waitForVisible('li.item', { timeout: 10_000 })
  expect(await popup.clickByText('li.item', 'Skip onboarding')).toBe(true)

  await ctx.panel.waitForVisible('[data-testid="home-view"]', { timeout: 10_000 })

  await expect
    .poll(
      async () => {
        const calls = (await getIpcInvocations(ctx.app, 'set-setting')) as Array<{
          key: string
          value: unknown
        }>
        return calls.filter((c) => c.key === 'firstUseCompleted' && c.value === true).length
      },
      { timeout: 5_000, intervals: [100, 250] }
    )
    .toBe(1)

  const modeCalls = (await getIpcInvocations(ctx.app, 'comfy-window:set-first-use-mode')) as Array<{
    mode: string
  }>
  expect(modeCalls.length).toBeGreaterThan(0)
  expect(modeCalls[modeCalls.length - 1]!.mode).toBe('none')
})

test('Home offers apps before launching a graph and the catalog opens each first-party destination @real-comfy', async () => {
  const { panel, app } = ctx
  await panel.waitForVisible('[data-testid="home-apps"] [data-testid="home-row-card"]')
  expect(await getIpcInvocations(app, 'run-action')).toEqual([])
  expect(await panel.allText('[data-testid="home-apps"] [data-testid="home-row-title"]')).toEqual(
    expect.arrayContaining(listings.map(({ title }) => title))
  )
  expect(await panel.click('[data-testid="home-all-apps"]')).toBe(true)
  await panel.waitForVisible('[data-testid="apps-grid"]')
  const cards = await panel.evaluate<unknown>('window.api.listApps()')
  for (const { id, title, description, cover, still, page } of listings) {
    await test.step(title, async () => {
      expect(cards).toContainEqual(
        expect.objectContaining({
          id,
          title,
          description,
          covers: expect.arrayContaining([
            expect.objectContaining({
              url: new URL(cover, site.url).href,
              stillUrl: new URL(still, site.url).href
            })
          ])
        })
      )
      const card = `[data-testid="app-card-${id}"]`
      expect(await panel.textOf(`${card} [data-testid="app-card-name"]`)).toBe(title)
      expect(await panel.click(card)).toBe(true)
      await waitForWebContents(app, page)
      const opened = new WebContentsPage(app, page)
      await opened.waitForVisible('#back')
      expect(await opened.click('#back')).toBe(true)
      await panel.waitForVisible('[data-testid="apps-grid"]')
    })
  }
})
