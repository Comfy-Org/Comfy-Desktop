import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { launchLauncherApp, type LauncherAppHandle } from './support/electronHarness'
import { WebContentsPage, panelPage } from './support/cdpPages'

const PORT = 3410
const URL = `http://127.0.0.1:${PORT}/workspace/`
const OUT_A = process.env['PRE_COMFYUI_OUT_A'] ?? ''
const OUT_B = process.env['PRE_COMFYUI_OUT_B'] ?? ''
const SHOTS = process.env['PRE_COMFYUI_SHOTS'] ?? ''
const WAIT = { timeout: 20_000 }
const NAMES = ['Hosted build A', 'Hosted build B']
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
let holder: net.Server | null = null
const held = new Set<net.Socket>()
let userDataDir = ''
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

async function hang(): Promise<void> {
  holder = net.createServer((socket) => {
    held.add(socket)
    socket.on('close', () => held.delete(socket))
  })
  await new Promise<void>((resolve) => holder!.listen(PORT, '127.0.0.1', resolve))
}

async function unhang(): Promise<void> {
  const current = holder
  holder = null
  for (const socket of held) socket.destroy()
  if (current) await new Promise((resolve) => current.close(resolve))
}

async function launch(): Promise<WebContentsPage> {
  await handle?.cleanup()
  handle = await launchLauncherApp({
    userDataDir,
    settings: { firstUseCompleted: true, telemetryEnabled: false },
    installations: NAMES.map((name) => ({ name }))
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

function deployOf(page: WebContentsPage): Promise<string | null> {
  return page
    .evaluate<string | null>('document.documentElement.dataset.preComfyuiDeploy ?? null')
    .catch(() => null)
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

function report(step: string, data: Record<string, unknown>): void {
  console.log(`[pre-comfyui] ${step} ${JSON.stringify(data)}`)
}

const homeWithBuilds = expect.objectContaining({
  host: 'desktop',
  names: expect.arrayContaining(NAMES)
})

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)
test.skip(!OUT_A, 'PRE_COMFYUI_OUT_A names a built public/workspace directory to serve')

test.beforeAll(async () => {
  process.env['COMFY_PRE_COMFYUI_URL'] = URL
  userDataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'comfy-pre-comfyui-')))
})

test.afterAll(async () => {
  await handle?.cleanup()
  await stopServing()
  await unhang()
  delete process.env['COMFY_PRE_COMFYUI_URL']
  if (userDataDir) await rm(userDataDir, { recursive: true, force: true })
})

test('online, the hosted panel shows local builds through the relay @macos', async () => {
  await serve(OUT_A)
  const started = Date.now()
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
  const partition = await stat(path.join(userDataDir, 'Partitions', 'pre-comfyui')).then(
    () => true,
    () => false
  )
  expect(partition).toBe(true)
  report('online', { ready: Date.now() - started, deploy: await deployOf(page) })
  await shot('01-hosted-home-online')
})

test('the hosted page reaches Desktop only through the relay @macos', async () => {
  const page = new WebContentsPage(handle!.application, '/workspace/')
  expect(
    await page.evaluate<Record<string, string>>(
      `({ electron: typeof window.electron, require: typeof window.require, host: Object.keys(window.comfyDesktopHost).sort().join(',') })`
    )
  ).toEqual({
    electron: 'undefined',
    require: 'undefined',
    host: 'call,connect,panelReady,subscribe,unsubscribe,version'
  })
  expect(await page.evaluate<string>('window.comfyDesktopHost.version()')).toMatch(/^\d+\.\d+/)
  expect(
    await page.evaluate<string>(
      `window.comfyDesktopHost.call('terminalWrite', ['x']).then(() => 'ran', (e) => e.message)`
    )
  ).toBe('refused: terminalWrite')
})

test('Builds, build details and New build stay in the hosted panel @macos', async () => {
  const app = handle!.application
  const page = new WebContentsPage(app, '/workspace/')
  await page.evaluate(`document.querySelector('[data-testid="app-sidebar-chooser"]').click()`)
  await page.waitForSelector('.chooser-view', { timeout: 10_000 })
  expect(await hostedVisible(app)).toBe(true)
  await shot('02-hosted-builds')
  await page.evaluate(`document.querySelector('[data-testid="app-sidebar-home"]').click()`)
  await page.waitForSelector('[data-testid="home-build-open"]', { timeout: 10_000 })
  await page.evaluate(
    `[...document.querySelectorAll('[data-testid="home-build-open"]')].find((b) => b.getAttribute('aria-label')?.includes(${JSON.stringify(NAMES[0])}))?.click()`
  )
  await page.waitForSelector('[data-testid="build-details"]', { timeout: 10_000 })
  expect(await hostedVisible(app)).toBe(true)
  await shot('03-hosted-build-details')
  await page.evaluate(`document.querySelector('[data-testid="app-sidebar-new-build"]')?.click()`)
  await page.waitForSelector('[data-testid="config-summary"]', { timeout: 10_000 })
  expect(await hostedVisible(app)).toBe(true)
  await shot('04-hosted-new-build')
})

test('server gone, relaunch renders the hosted panel from cache @macos', async () => {
  await stopServing()
  const started = Date.now()
  const page = await launch()
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  report('offline-refused', { ready: Date.now() - started })
  await shot('05-hosted-home-server-gone')
})

test('origin hangs, relaunch renders the hosted panel from cache @macos', async () => {
  await hang()
  const started = Date.now()
  const page = await launch()
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  report('offline-hanging', { ready: Date.now() - started })
  await shot('06-hosted-home-origin-hangs')
  await unhang()
})

test('no cache and no network keeps the native panel @macos', async () => {
  await handle?.cleanup()
  handle = null
  await rm(path.join(userDataDir, 'Partitions', 'pre-comfyui'), { recursive: true, force: true })
  await launch()
  const panel = panelPage(handle!.application)
  await panel.waitForSelector('[data-testid="home-view"]', { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  expect(await hostedVisible(handle!.application)).toBe(false)
  await shot('07-native-home-fallback')
})

test('a new deploy reaches Desktop on the next online launch @macos', async () => {
  test.skip(!OUT_B, 'PRE_COMFYUI_OUT_B names a second build')
  await serve(OUT_A)
  let page = await launch()
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  const first = await deployOf(page)
  await expect
    .poll(
      () => page.evaluate<boolean>('!!navigator.serviceWorker.controller').catch(() => false),
      WAIT
    )
    .toBe(true)
  await stopServing()
  await serve(OUT_B)
  page = await launch()
  await expect.poll(() => deployOf(page), WAIT).not.toBe(first)
  await expect.poll(() => hostedState(page), WAIT).toEqual(homeWithBuilds)
  report('update', { from: first, to: await deployOf(page) })
  await shot('08-hosted-home-new-deploy')
  await stopServing()
})
