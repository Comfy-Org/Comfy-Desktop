import { afterAll, describe, expect, it } from 'vitest'
import { launchPreviewBrowser, listScenarios, openPreviewPage, showScenario } from './browser.mjs'
import { startPreviewServer } from './server.mjs'

const PLATFORMS = ['darwin', 'win32', 'linux']

const server = await startPreviewServer()
const browser = await launchPreviewBrowser()
const index = await openPreviewPage(browser)
const scenarios = await listScenarios(index.page, server.url)
await index.close()

afterAll(async () => {
  await browser.close()
  await server.close()
})

it.each([
  ['en', 'Return to Comfy Desktop'],
  ['zh', '返回 Comfy Desktop']
])('shows the %s authorization page in one response without JavaScript', async (locale, title) => {
  const page = await browser.newPage({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 480 }
  })
  const url = `${server.origin}/authorization-complete?locale=${locale}`
  const requests = []
  page.on('request', (request) => requests.push(request.url()))
  try {
    await page.goto(url)
    expect(await page.locator('html').getAttribute('lang')).toBe(locale)
    expect(await page.getByRole('heading').innerText()).toBe(title)
    expect(await page.locator('main svg').isVisible()).toBe(true)
    expect(await page.locator('html').evaluate((root) => root.scrollWidth)).toBe(320)
    expect(requests).toEqual([url])
  } finally {
    await page.close()
  }
})

describe('the renderer preview', () => {
  it('lists its scenarios on the index page', () => {
    expect(scenarios).toContain('first-use')
    expect(scenarios).toContain('home')
  })

  describe.each(scenarios)('scenario %s', (scenario) => {
    it.each(PLATFORMS)('draws on %s with no page error', { timeout: 60_000 }, async (platform) => {
      const { page, problems, close } = await openPreviewPage(browser)
      try {
        await showScenario(page, server.url, scenario, platform)
        expect(problems).toEqual([])
      } finally {
        await close()
      }
    })
  })
})
