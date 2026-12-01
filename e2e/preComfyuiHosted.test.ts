import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { launchLauncherApp, type LauncherAppHandle } from './support/electronHarness'
import { WebContentsPage, panelPage } from './support/cdpPages'
import { reserveFreePort, writeFakeComfyInstall } from './support/fakeComfyInstall'

const PORT = 3410
const URL = `http://127.0.0.1:${PORT}/workspace/`
const OUT = process.env['PRE_COMFYUI_OUT_A'] ?? ''
const SHOTS = process.env['PRE_COMFYUI_SHOTS'] ?? ''
const WAIT = { timeout: 20_000 }
const BUILD_ID = 'inst-hosted-a'
const NAMES = ['Hosted build A', 'Hosted build B']
const DEAD_PROXY_FOR_EVERY_SESSION = ['--proxy-server=http://127.0.0.1:9']
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf'
}

let server: http.Server | null = null
let userDataDir = ''
let installPath = ''
let comfyPort = 0
let handle: LauncherAppHandle | null = null

async function serve(outDir: string): Promise<void> {
  server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new globalThis.URL(req.url ?? '/', URL).pathname)
    const rel = pathname.replace(/^\/workspace\/?/, '') || 'index.html'
    const file = path.join(outDir, path.normalize(rel))
    if (!file.startsWith(outDir)) return void res.writeHead(403).end()
    readFile(file)
      .catch(() => readFile(path.join(outDir, 'index.html')))
      .then((body) => {
        res.writeHead(200, {
          'Content-Type': TYPES[path.extname(file)] ?? 'text/html; charset=utf-8',
          'Cache-Control': rel === 'sw.js' || rel === 'index.html' ? 'no-cache' : 'max-age=60'
        })
        res.end(body)
      })
  })
  await new Promise<void>((resolve) => server!.listen(PORT, '127.0.0.1', resolve))
}

async function stopServing(): Promise<void> {
  const current = server
  server = null
  if (current) {
    current.closeAllConnections()
    await new Promise((resolve) => current.close(resolve))
  }
}

async function launch(extraArgs: string[] = []): Promise<WebContentsPage> {
  await handle?.cleanup()
  handle = await launchLauncherApp({
    userDataDir,
    extraArgs,
    settings: { firstUseCompleted: true, telemetryEnabled: false, openComfyInNewWindow: false },
    installations: [
      {
        id: BUILD_ID,
        name: NAMES[0],
        sourceId: 'comfybuilder',
        sourceLabel: 'ComfyBuilder',
        installPath,
        status: 'installed',
        launchArgs: `--port ${comfyPort}`,
        launchMode: 'window',
        browserPartition: 'unique',
        seen: true
      },
      { name: NAMES[1] }
    ]
  })
  return new WebContentsPage(handle.application, '/workspace/')
}

function hostedVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(({ BrowserWindow, WebContentsView }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      for (const child of win.contentView.children) {
        if (child instanceof WebContentsView && child.webContents.getURL().includes('/workspace/'))
          return child.getVisible()
      }
    }
    return false
  })
}

function comfyShown(app: ElectronApplication, port: number): Promise<boolean> {
  return app
    .evaluate(({ BrowserWindow, WebContentsView }, p) => {
      return BrowserWindow.getAllWindows().some((w) =>
        w.contentView.children.some(
          (v) =>
            v instanceof WebContentsView &&
            v.getVisible() &&
            v.webContents.getURL().includes(`:${p}`)
        )
      )
    }, port)
    .catch(() => false)
}

async function hostedState(
  page: WebContentsPage
): Promise<{ host: string | null; names: string[] }> {
  return page
    .evaluate<{ host: string | null; names: string[] }>(
      `({ host: document.documentElement.dataset.preComfyuiHost ?? null,
          names: [...document.querySelectorAll('[data-testid="home-build-name"]')].map((e) => e.textContent.trim()) })`
    )
    .catch(() => ({ host: null, names: [] }))
}

async function shot(name: string): Promise<void> {
  if (!SHOTS || !handle) return
  await new Promise((resolve) => setTimeout(resolve, 500))
  const png = await handle.application.evaluate(async ({ BrowserWindow, WebContentsView }) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return null
    const shown = win.contentView.children.filter(
      (child): child is Electron.WebContentsView =>
        child instanceof WebContentsView && child.getVisible() && child.getBounds().height > 100
    )
    const view = shown.at(-1)
    return view ? (await view.webContents.capturePage()).toPNG().toString('base64') : null
  })
  if (!png) return
  await mkdir(SHOTS, { recursive: true })
  await writeFile(path.join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'))
}

async function startBuildFromHostedHome(page: WebContentsPage): Promise<void> {
  const card = `[data-testid="home-build"][data-build-id="${BUILD_ID}"]`
  await page.waitForSelector(card, { timeout: 10_000 })
  await page.evaluate(`document.querySelector('${card}').click()`)
  await expect
    .poll(() => comfyShown(handle!.application, comfyPort), {
      timeout: 90_000,
      intervals: [250, 500, 1_000]
    })
    .toBe(true)
  expect(await hostedVisible(handle!.application)).toBe(false)
}

const homeWithBuilds = expect.objectContaining({
  host: 'desktop',
  names: expect.arrayContaining(NAMES)
})

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)
test.skip(!OUT, 'PRE_COMFYUI_OUT_A names a built public/workspace directory to serve')

test.beforeAll(async () => {
  process.env['COMFY_PRE_COMFYUI_URL'] = URL
  userDataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'comfy-pre-comfyui-')))
  installPath = await mkdtemp(path.join(os.tmpdir(), 'comfy-pre-comfyui-build-'))
  comfyPort = await reserveFreePort()
  await writeFakeComfyInstall({ installPath, port: comfyPort })
})

test.afterAll(async () => {
  await handle?.cleanup()
  await stopServing()
  delete process.env['COMFY_PRE_COMFYUI_URL']
  for (const dir of [userDataDir, installPath]) {
    if (dir) await rm(dir, { recursive: true, force: true })
  }
})

test('online, the hosted shell lists local builds and starts one @macos', async () => {
  await serve(OUT)
  const page = await launch()
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  await expect
    .poll(
      () =>
        page
          .evaluate<string | null>('navigator.serviceWorker.controller?.scriptURL ?? null')
          .catch(() => null),
      WAIT
    )
    .toBe(`http://127.0.0.1:${PORT}/workspace/sw.js`)
  await shot('01-online-hosted-home')
  await startBuildFromHostedHome(page)
  await shot('02-online-comfyui-started')
})

test('offline, the cached shell still lists local builds and starts one @macos', async () => {
  await stopServing()
  const page = await launch(DEAD_PROXY_FOR_EVERY_SESSION)
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  await shot('03-offline-hosted-home')
  await startBuildFromHostedHome(page)
  await shot('04-offline-comfyui-started')
})

test('offline with no cache, the native panel still shows @macos', async () => {
  await handle?.cleanup()
  handle = null
  await rm(path.join(userDataDir, 'Partitions', 'pre-comfyui'), { recursive: true, force: true })
  await launch(DEAD_PROXY_FOR_EVERY_SESSION)
  const panel = panelPage(handle!.application)
  await panel.waitForSelector('[data-testid="home-view"]', { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  expect(await hostedVisible(handle!.application)).toBe(false)
  await shot('05-offline-native-fallback')
})

test('a hosted page that needs a newer API leaves the built-in shell in place @macos', async () => {
  await handle?.cleanup()
  handle = null
  await rm(path.join(userDataDir, 'Partitions', 'pre-comfyui'), { recursive: true, force: true })
  const tooNew = await mkdtemp(path.join(os.tmpdir(), 'comfy-pre-comfyui-too-new-'))
  await writeFile(
    path.join(tooNew, 'index.html'),
    `<!doctype html><title>too new</title><script>window.comfyDesktopHost.panelReady(99)</script>`
  )
  await serve(tooNew)
  await launch()
  const panel = panelPage(handle!.application)
  await panel.waitForSelector('[data-testid="home-view"]', { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  expect(await hostedVisible(handle!.application)).toBe(false)
  await shot('06-api-too-new-built-in-shell')
  await stopServing()
  await rm(tooNew, { recursive: true, force: true })
})
