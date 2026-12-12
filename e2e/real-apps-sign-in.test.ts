import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { waitForWebContents, WebContentsPage } from './support/cdpPages'
import { getShellOpenExternalCalls, resetShellOpenExternalCalls } from './support/devHooks'
import { APP_PAGE, PROFILE_DIR } from './support/realStudio'

const SIDEBAR_APPS = '[data-testid="app-sidebar-apps"]'
const CARD = '[data-testid="app-card-prompt-to-image"]'
const CONSENT_PREFIX = 'https://cloud.comfy.org/oauth/authorize'
const APPROVE_WAIT_MS = Number(process.env['REAL_APPS_APPROVE_WAIT_MS'] ?? 15 * 60_000)

let ctx: AppContext
let inheritedAppsUrl: string | undefined

function appPage(): WebContentsPage {
  return new WebContentsPage(ctx.app, APP_PAGE)
}

function signedInStatus(): Promise<string> {
  return appPage().evaluate<string>(`window.comfyDesktopAuth.getState().then((s) => s.status)`)
}

function openInOwnBrowser(url: string): void {
  if (process.platform === 'win32') {
    spawn('rundll32', ['url.dll,FileProtocolHandler', url], {
      detached: true,
      stdio: 'ignore'
    }).unref()
  } else {
    spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], {
      detached: true,
      stdio: 'ignore'
    }).unref()
  }
}

test.skip(process.env['REAL_APPS_SIGN_IN'] !== '1', 'by-hand sign-in; set REAL_APPS_SIGN_IN=1')
test.setTimeout(APPROVE_WAIT_MS + 120_000)

test.beforeAll(async () => {
  inheritedAppsUrl = process.env['COMFY_APPS_URL']
  delete process.env['COMFY_APPS_URL']
  await mkdir(PROFILE_DIR, { recursive: true })
  ctx = await launchApp(
    {
      profileDir: PROFILE_DIR,
      settings: { firstUseCompleted: true, telemetryEnabled: false, language: 'en' }
    },
    { stayOnHome: true }
  )
})

test.afterAll(async () => {
  await ctx?.cleanup()
  if (inheritedAppsUrl !== undefined) process.env['COMFY_APPS_URL'] = inheritedAppsUrl
})

test('A person approves Comfy Cloud sign-in once, and the test profile keeps the session @real-apps', async () => {
  await ctx.panel.waitForVisible(SIDEBAR_APPS)
  expect(await ctx.panel.click(SIDEBAR_APPS)).toBe(true)
  await ctx.panel.waitForVisible(CARD, { timeout: 30_000 })
  expect(await ctx.panel.click(CARD)).toBe(true)
  await waitForWebContents(ctx.app, APP_PAGE)
  await appPage().waitForVisible('#run', { timeout: 30_000 })

  if ((await signedInStatus()) === 'signed_in') {
    console.log('[real-apps-sign-in] already signed in; nothing to approve')
    return
  }

  await resetShellOpenExternalCalls(ctx.app)
  await appPage().evaluate(
    `(() => { void window.comfyDesktopAuth.requestSignIn(); return true })()`
  )

  let consentUrl = ''
  await expect
    .poll(
      async () => {
        const calls = await getShellOpenExternalCalls(ctx.app)
        consentUrl = calls.find((url) => url.startsWith(CONSENT_PREFIX)) ?? ''
        return consentUrl !== ''
      },
      { timeout: 30_000 }
    )
    .toBe(true)

  openInOwnBrowser(consentUrl)
  console.log('[real-apps-sign-in] consent page opened in the browser; waiting for approval')

  await expect
    .poll(signedInStatus, { timeout: APPROVE_WAIT_MS, intervals: [2000] })
    .toBe('signed_in')
  console.log('[real-apps-sign-in] signed in; session saved in the test profile')
})
