import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { clickInstallTile, expectChooserVisible } from './support/chooserHelpers'
import { waitForWebContents } from './support/cdpPages'
import { returnFirstInstallHostToDashboard } from './support/devHooks'

const REMOTE_ID = 'inst-return-replaces-remote'
const REMOTE_NAME = 'Return Replaces Remote'

test.describe.configure({ mode: 'serial' })

let ctx: AppContext
let server: http.Server
let remoteUrl: string
const heldImages = new Set<http.ServerResponse>()
let holdImages = false

function releaseHeldImages(): void {
  holdImages = false
  for (const res of heldImages) res.end()
  heldImages.clear()
}

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/image') {
      if (holdImages) heldImages.add(res)
      else res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<!doctype html><title>remote</title><body>remote<img src="/image"></body>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  remoteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`

  ctx = await launchApp({
    settings: { firstUseCompleted: true, telemetryEnabled: false },
    installations: [
      {
        id: REMOTE_ID,
        name: REMOTE_NAME,
        sourceId: 'remote',
        remoteUrl,
        version: 'remote',
        status: 'installed',
        launchMode: 'window',
        browserPartition: 'shared',
        seen: true
      }
    ]
  })
  await expectChooserVisible(ctx.panel)
})

test.afterAll(async () => {
  releaseHeldImages()
  await ctx?.cleanup()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
})

const LEAVE_MESSAGE = 'Leave this workflow?'
const RETURN_DETAIL = "Some workflows have changes that haven't been saved. They will be lost."

let pageId: number

async function pageUrl(): Promise<string | null> {
  return ctx.app.evaluate(
    ({ webContents }, wcId) => webContents.fromId(wcId)?.getURL() ?? null,
    pageId
  )
}

interface LeavePrompt {
  message: string
  detail: string
}

async function answerLeavePromptsWith(button: 'leave' | 'stay'): Promise<void> {
  await ctx.app.evaluate(
    ({ dialog }, answer) => {
      const store = globalThis as unknown as { __leavePrompts?: LeavePrompt[] }
      store.__leavePrompts = []
      dialog.showMessageBoxSync = ((...args: unknown[]) => {
        const options = args.at(-1) as { message: string; detail?: string }
        store.__leavePrompts!.push({ message: options.message, detail: options.detail ?? '' })
        return answer
      }) as typeof dialog.showMessageBoxSync
    },
    button === 'leave' ? 0 : 1
  )
}

function leavePrompts(): Promise<LeavePrompt[]> {
  return ctx.app.evaluate(
    () => (globalThis as unknown as { __leavePrompts?: LeavePrompt[] }).__leavePrompts ?? []
  )
}

async function openRemotePage(): Promise<void> {
  await clickInstallTile(ctx.panel, REMOTE_NAME)
  pageId = await waitForWebContents(ctx.app, remoteUrl, 30_000)
  await expect
    .poll(() =>
      ctx.app.evaluate(({ webContents }, wcId) => {
        const wc = webContents.fromId(wcId)
        return !!wc && !wc.isLoading() && wc.getURL().startsWith('http')
      }, pageId)
    )
    .toBe(true)
}

async function addUnloadVeto(): Promise<void> {
  await ctx.app.evaluate(async ({ webContents }, wcId) => {
    await webContents
      .fromId(wcId)!
      .executeJavaScript(
        `window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = '' }); true`,
        true
      )
  }, pageId)
}

test.beforeAll(async () => {
  ctx.app.context().on('dialog', () => {})
  await openRemotePage()

  await ctx.app.evaluate(async ({ webContents }, wcId) => {
    const wc = webContents.fromId(wcId)!
    const flags = globalThis as unknown as { __unloadVetoes?: number }
    flags.__unloadVetoes = 0
    wc.on('will-prevent-unload', () => {
      flags.__unloadVetoes = (flags.__unloadVetoes ?? 0) + 1
    })
    await wc.executeJavaScript(
      `window.addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = '' }); true`,
      true
    )
  }, pageId)
})

function unloadVetoes(): Promise<number> {
  return ctx.app.evaluate(
    () => (globalThis as unknown as { __unloadVetoes?: number }).__unloadVetoes ?? 0
  )
}

function windowTitles(): Promise<string[]> {
  return ctx.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((win) => win.getTitle())
  )
}

test('picking Stay on the unsaved-changes prompt keeps the page @linux', async () => {
  await answerLeavePromptsWith('stay')
  const titlesBefore = await windowTitles()
  const started = Date.now()

  await returnFirstInstallHostToDashboard(ctx.app)

  expect(
    Date.now() - started,
    'Stay waited out the 5 s limit instead of returning at once'
  ).toBeLessThan(3_000)

  expect(await leavePrompts()).toEqual([{ message: LEAVE_MESSAGE, detail: RETURN_DETAIL }])
  expect(
    await windowTitles(),
    'the window went back to the dashboard although the person cancelled'
  ).toEqual(titlesBefore)
  expect(await pageUrl(), 'the page was replaced although the person cancelled').toBe(remoteUrl)
})

function buildPanelIsReady(): Promise<boolean> {
  return ctx.app.evaluate(async ({ BrowserWindow, WebContentsView }, wcId) => {
    for (const win of BrowserWindow.getAllWindows()) {
      const views = win.contentView.children.filter(
        (child): child is InstanceType<typeof WebContentsView> => child instanceof WebContentsView
      )
      if (!views.some((view) => view.webContents.id === wcId)) continue
      const panel = views.find((view) => view.webContents.getURL().includes('panel.html'))
      if (!panel || panel.webContents.isLoading()) return false
      return (await panel.webContents.executeJavaScript(
        "typeof window.api?.returnToDashboard === 'function'"
      )) as boolean
    }
    return false
  }, pageId)
}

function returnFromBuildPanel(): Promise<boolean> {
  return ctx.app.evaluate(async ({ BrowserWindow, WebContentsView }, wcId) => {
    for (const win of BrowserWindow.getAllWindows()) {
      const views = win.contentView.children.filter(
        (child): child is InstanceType<typeof WebContentsView> => child instanceof WebContentsView
      )
      if (!views.some((view) => view.webContents.id === wcId)) continue
      const panel = views.find((view) => view.webContents.getURL().includes('panel.html'))
      if (!panel) throw new Error('the build window has no panel')
      return (await panel.webContents.executeJavaScript(
        'window.api.returnToDashboard()'
      )) as boolean
    }
    throw new Error('no window shows the page')
  }, pageId)
}

test("the panel's Back to Home asks too, and Stay keeps the page @linux", async () => {
  await answerLeavePromptsWith('stay')

  expect(await returnFromBuildPanel(), 'the panel was told the window returned').toBe(false)
  expect(await leavePrompts()).toHaveLength(1)
  expect(await pageUrl(), 'the page was replaced although the person cancelled').toBe(remoteUrl)
})

test('return to dashboard replaces a page that asks to stay once the person picks Leave @linux', async () => {
  await answerLeavePromptsWith('leave')
  const vetoesBefore = await unloadVetoes()

  expect(await returnFirstInstallHostToDashboard(ctx.app)).not.toBeNull()
  expect(await leavePrompts()).toHaveLength(1)

  await expect
    .poll(pageUrl, { message: 'the remote page stayed loaded after return to dashboard' })
    .toBe('about:blank')

  expect(
    (await unloadVetoes()) - vetoesBefore,
    'the page should veto only the check, which the person answered with Leave'
  ).toBe(1)
})

test('a double-click on Back to Home asks once, and Leave returns the window @linux', async () => {
  await openRemotePage()
  await addUnloadVeto()
  await answerLeavePromptsWith('leave')
  await expect
    .poll(buildPanelIsReady, { message: 'the build panel never finished loading' })
    .toBe(true)

  const clickBackToHome = (): Promise<boolean | 'panel replaced'> =>
    returnFromBuildPanel().catch(() => 'panel replaced' as const)
  await Promise.all([clickBackToHome(), clickBackToHome()])

  expect(await leavePrompts(), 'the double-click asked more than once').toHaveLength(1)
  await expect.poll(pageUrl, { message: 'the page stayed loaded after Leave' }).toBe('about:blank')
})

test('a page with nothing unsaved returns to the dashboard without asking @linux', async () => {
  await answerLeavePromptsWith('stay')
  await openRemotePage()

  expect(await returnFirstInstallHostToDashboard(ctx.app)).not.toBeNull()

  await expect
    .poll(pageUrl, { message: 'the page stayed loaded after return to dashboard' })
    .toBe('about:blank')
  expect(await leavePrompts(), 'Desktop asked about a page with nothing unsaved').toEqual([])
})

test('returning while a refresh is still loading reaches the dashboard @linux', async () => {
  test.setTimeout(60_000)
  await answerLeavePromptsWith('stay')
  await openRemotePage()
  holdImages = true
  try {
    await ctx.app.evaluate(({ webContents }, wcId) => {
      const wc = webContents.fromId(wcId)!
      const flags = globalThis as unknown as { refreshCommitted?: boolean }
      flags.refreshCommitted = false
      wc.once('did-navigate', () => (flags.refreshCommitted = true))
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'F5' })
    }, pageId)
    await expect
      .poll(
        () =>
          ctx.app.evaluate(({ webContents }, wcId) => {
            const flags = globalThis as unknown as { refreshCommitted?: boolean }
            return !!flags.refreshCommitted && webContents.fromId(wcId)!.isLoading()
          }, pageId),
        { message: 'the refresh never committed a page that is still loading' }
      )
      .toBe(true)

    expect(await returnFirstInstallHostToDashboard(ctx.app)).toEqual(expect.any(Number))
    expect(
      await returnFirstInstallHostToDashboard(ctx.app),
      'the window was left on an empty page instead of the dashboard'
    ).toBeNull()
  } finally {
    releaseHeldImages()
  }
})

test('a frozen page with unsaved changes still returns to the dashboard @linux', async () => {
  test.setTimeout(60_000)
  await answerLeavePromptsWith('stay')
  await openRemotePage()
  await addUnloadVeto()
  await ctx.app.evaluate(({ webContents }, wcId) => {
    void webContents.fromId(wcId)!.executeJavaScript('setTimeout(() => { for (;;) {} }, 0); true')
  }, pageId)
  await expect
    .poll(
      () =>
        ctx.app.evaluate(
          ({ webContents }, wcId) =>
            Promise.race([
              webContents
                .fromId(wcId)!
                .executeJavaScript('true')
                .then(() => 'answering'),
              new Promise((resolve) => setTimeout(() => resolve('frozen'), 1_000))
            ]),
          pageId
        ),
      { message: 'the page never froze' }
    )
    .toBe('frozen')

  const started = Date.now()
  const returning = returnFirstInstallHostToDashboard(ctx.app)
  const gaveUp = new Promise<string>((resolve) =>
    setTimeout(() => resolve('still waiting on the page'), 20_000)
  )

  expect(
    await Promise.race([returning, gaveUp]),
    'Return to Dashboard did not reach the window hosting the page'
  ).toEqual(expect.any(Number))
  expect(
    await returnFirstInstallHostToDashboard(ctx.app),
    'the window still hosts the frozen page'
  ).toBeNull()
  expect(
    Date.now() - started,
    'the frozen page returned before the 5 s limit, so something else let it go'
  ).toBeGreaterThanOrEqual(4_500)
})
