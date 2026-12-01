import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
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
const SHOWN = [...NAMES, 'Comfy Cloud']

let server: ChildProcess | null = null
let holder: net.Server | null = null
const held = new Set<net.Socket>()
let userDataDir = ''
let handle: LauncherAppHandle | null = null

async function serve(outDir: string): Promise<void> {
  server = spawn(process.execPath, [path.join(outDir, 'server/index.mjs')], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' },
    stdio: 'ignore'
  })
  await expect.poll(async () => (await fetch(URL).catch(() => null))?.status ?? 0, WAIT).toBe(200)
}

async function stopServing(): Promise<void> {
  const child = server
  server = null
  if (!child) return
  await new Promise((resolve) => {
    child.once('exit', resolve)
    child.kill('SIGTERM')
  })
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

async function rows(page: WebContentsPage): Promise<{ source: string | null; names: string[] }> {
  const source = await page.textOf('[data-testid="workspace-source"]').catch(() => null)
  const names = await page
    .evaluate<string[]>(
      `[...document.querySelectorAll('[data-testid="workspace-build-name"]')].map((e) => e.textContent.trim())`
    )
    .catch(() => [])
  return { source, names }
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

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)
test.skip(!OUT_A, 'PRE_COMFYUI_OUT_A names a platform build to serve')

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

test('online, the hosted Home lists local builds through the bridge @macos', async () => {
  await serve(OUT_A)
  const started = Date.now()
  const page = await launch()
  await expect.poll(() => rows(page), WAIT).toEqual({ source: 'desktop', names: SHOWN })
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
  report('online', {
    ready: Date.now() - started,
    mark: await page.textOf('[data-testid="workspace-mark"]')
  })
  await shot('01-hosted-home-online')
})

test('the hosted page gets only the narrow bridge @macos', async () => {
  const page = new WebContentsPage(handle!.application, '/workspace/')
  expect(
    await page.evaluate<Record<string, string>>(
      `({ api: typeof window.api, electron: typeof window.electron, host: Object.keys(window.comfyDesktopHost).sort().join(',') })`
    )
  ).toEqual({ api: 'undefined', electron: 'undefined', host: 'builds,openPage,panelReady,version' })
  expect(await page.evaluate<string>('window.comfyDesktopHost.version()')).toMatch(/^\d+\.\d+/)
})

test('the hosted sidebar opens native pages and Home comes back @macos', async () => {
  const app = handle!.application
  const page = new WebContentsPage(app, '/workspace/')
  await page.evaluate('document.querySelector(\'[data-testid="workspace-nav-apps"]\').click()')
  await expect.poll(() => hostedVisible(app), WAIT).toBe(false)
  const panel = panelPage(app)
  await panel.waitForSelector('[data-testid="apps-view"]', { timeout: 10_000 })
  await shot('02-native-apps-from-hosted-sidebar')
  await panel.evaluate('document.querySelector(\'[data-testid="app-sidebar-home"]\').click()')
  await expect.poll(() => hostedVisible(app), WAIT).toBe(true)
})

test('server gone, relaunch renders the same rows from cache @macos', async () => {
  await stopServing()
  const started = Date.now()
  const page = await launch()
  await expect.poll(() => rows(page), WAIT).toEqual({ source: 'desktop', names: SHOWN })
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  report('offline-refused', { ready: Date.now() - started })
  await shot('03-hosted-home-server-gone')
})

test('origin hangs, relaunch renders the same rows from cache @macos', async () => {
  await hang()
  const started = Date.now()
  const page = await launch()
  await expect.poll(() => rows(page), WAIT).toEqual({ source: 'desktop', names: SHOWN })
  await expect.poll(() => hostedVisible(handle!.application), WAIT).toBe(true)
  report('offline-hanging', { ready: Date.now() - started })
  await shot('04-hosted-home-origin-hangs')
  await unhang()
})

test('no cache and no network keeps the native Home @macos', async () => {
  await handle?.cleanup()
  handle = null
  await rm(path.join(userDataDir, 'Partitions', 'pre-comfyui'), { recursive: true, force: true })
  const started = Date.now()
  await launch()
  const panel = panelPage(handle!.application)
  await panel.waitForSelector('[data-testid="home-view"]', { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  expect(await hostedVisible(handle!.application)).toBe(false)
  report('fallback', { ready: Date.now() - started })
  await shot('05-native-home-fallback')
})

test('no cache and a hanging origin keeps the native Home past the deadline @macos', async () => {
  await handle?.cleanup()
  handle = null
  await rm(path.join(userDataDir, 'Partitions', 'pre-comfyui'), { recursive: true, force: true })
  await hang()
  await launch()
  const panel = panelPage(handle!.application)
  await panel.waitForSelector('[data-testid="home-view"]', { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 4_000))
  expect(await hostedVisible(handle!.application)).toBe(false)
  await shot('06-native-home-hang-fallback')
  await unhang()
})

test('a new deploy reaches Desktop on the next online launch @macos', async () => {
  test.skip(!OUT_B, 'PRE_COMFYUI_OUT_B names a second platform build')
  await serve(OUT_A)
  let page = await launch()
  await expect
    .poll(() => page.textOf('[data-testid="workspace-mark"]').catch(() => null), WAIT)
    .toBe('proof-1')
  await expect
    .poll(
      () => page.evaluate<boolean>('!!navigator.serviceWorker.controller').catch(() => false),
      WAIT
    )
    .toBe(true)
  await stopServing()
  await serve(OUT_B)
  page = await launch()
  await expect
    .poll(() => page.textOf('[data-testid="workspace-mark"]').catch(() => null), WAIT)
    .toBe('proof-2')
  await expect.poll(() => rows(page), WAIT).toEqual({ source: 'desktop', names: SHOWN })
  report('update', { mark: 'proof-2' })
  await shot('07-hosted-home-new-deploy')
  await stopServing()
})
