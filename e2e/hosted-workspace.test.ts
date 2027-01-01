import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'
import { createServer as createProxy, type Socket } from 'node:net'
import os from 'node:os'
import { FakeCloud, reply } from './support/fakeCloud'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { WebContentsPage, waitForWebContents } from './support/cdpPages'
import { getIpcInvocations, getShellOpenExternalCalls } from './support/devHooks'
import { buildTestLaunch, launchLauncherApp } from './support/electronHarness'
import { evalWithRetry } from './support/evalRetry'

async function serve(
  listener: RequestListener,
  port = 0
): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer(listener)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Fixture server did not bind a port')
  return {
    origin: 'http://127.0.0.1:' + address.port,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      })
  }
}

function launchHostedWorkspace(
  url: string,
  options: {
    enabled?: boolean
    openComfyInNewWindow?: boolean
    profileDir?: string
    resetHostedWorkspaceCache?: boolean
    cloud?: FakeCloud
  } = {}
) {
  const { enabled = true, profileDir, resetHostedWorkspaceCache, cloud } = options
  return launchLauncherApp({
    userDataDir: profileDir && path.join(profileDir, 'user-data'),
    profileDir,
    resetHostedWorkspaceCache,
    extraEnv: {
      ...cloud?.electronEnv(),
      COMFY_HOSTED_WORKSPACE: enabled ? '1' : '0',
      COMFY_WORKSPACE_URL: url
    },
    settings: {
      firstUseCompleted: true,
      startPage: 'home',
      openComfyInNewWindow: options.openComfyInNewWindow ?? true
    },
    installations: [
      { id: 'local-build', name: 'Local build', sourceId: 'standalone' },
      { id: 'remote-build', name: 'Remote build', sourceId: 'remote' }
    ]
  })
}

function visiblePanel(app: ElectronApplication, hostedUrl: string): Promise<string | undefined> {
  return evalWithRetry(() =>
    app.evaluate(
      ({ BrowserWindow, WebContentsView }, expectedUrl) =>
        BrowserWindow.getAllWindows()
          .flatMap((win) => win.contentView.children)
          .filter((view) => view instanceof WebContentsView)
          .find(
            (view) =>
              view.getVisible() &&
              (view.webContents.getURL() === expectedUrl ||
                /\/panel\.html/.test(view.webContents.getURL()))
          )
          ?.webContents.getURL(),
      hostedUrl
    )
  )
}

async function relaunchWithoutDebugger(
  executable: string,
  profile: string,
  url: string,
  { proxy, cloud }: { proxy?: string; cloud?: FakeCloud }
) {
  const result = path.join(profile, 'offline-home.json')
  const args = [
    '-r',
    path.resolve('e2e/support/observeOfflineHome.cjs'),
    '.',
    '--user-data-dir=' + path.join(profile, 'user-data')
  ]
  if (proxy) args.push('--proxy-server=' + proxy, '--proxy-bypass-list=<-loopback>')
  const { env, args: launchArgs } = buildTestLaunch(profile, args, test.info().project.name, {
    settings: { firstUseCompleted: true, startPage: 'home' },
    extraEnv: {
      ...cloud?.electronEnv(),
      COMFY_HOSTED_WORKSPACE: '1',
      COMFY_WORKSPACE_URL: url,
      E2E_HOME_RESULT: result
    }
  })
  await promisify(execFile)(executable, launchArgs, {
    env,
    timeout: 15000
  })
  const observed: unknown = JSON.parse(await readFile(result, 'utf8'))
  expect(observed).toMatchObject({ controlled: true, hasContent: true })
  return observed
}

test('Home stays bundled and makes no Workspace request when disabled @macos @windows', async () => {
  let requests = 0
  const server = await serve((_req, res) => {
    requests++
    res.end()
  })
  try {
    const url = server.origin + '/'
    const { application, cleanup } = await launchHostedWorkspace(url, { enabled: false })
    try {
      const native = new WebContentsPage(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      expect(await native.click('[data-testid="home-all-builds"]')).toBe(true)
      await native.waitForVisible('.chooser-view')
      expect(await native.click('[data-testid="app-sidebar-home"]')).toBe(true)
      await native.waitForVisible('[data-testid="home-view"]')
      expect(await visiblePanel(application, url)).toContain('panel.html')
      expect(requests).toBe(0)
    } finally {
      await cleanup()
    }
  } finally {
    await server.close()
  }
})

test('hosted Assets opens or returns to built-in Home @macos @windows', async () => {
  const server = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<button id="assets">Assets</button><output id="accepted"></output>
      <script>
        document.querySelector('#assets').onclick = async () => {
          const accepted = await window.comfyDesktopHost.showDesktop({page: 'assets'})
          document.querySelector('#accepted').textContent = String(accepted)
        }
        window.comfyDesktopHost.panelReady()
      </script>`)
  })
  const url = server.origin + '/'
  try {
    const { application, cleanup } = await launchHostedWorkspace(url)
    try {
      const page = new WebContentsPage(application, url)
      const native = new WebContentsPage(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      expect(await page.click('#assets')).toBe(true)
      await expect.poll(() => page.textOf('#accepted')).toMatch(/^(true|false)$/)
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
      if ((await page.textOf('#accepted')) === 'false') {
        expect(await native.click('[data-testid="app-sidebar-assets"]')).toBe(true)
      }
      await native.waitForVisible('[data-testid="assets-view"]')
    } finally {
      await cleanup()
    }
  } finally {
    await server.close()
  }
})

test('hosted Home opens a local build through the Desktop picker @macos @windows', async () => {
  const server = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<button id="open">Open local build</button>
      <script>
        document.querySelector('#open').onclick = () => window.comfyDesktopHost.builds.open('local-build')
        window.comfyDesktopHost.panelReady()
      </script>`)
  })
  const url = server.origin + '/'
  try {
    const { application, cleanup } = await launchHostedWorkspace(url, {
      openComfyInNewWindow: false
    })
    try {
      const page = new WebContentsPage(application, url)
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      expect(await page.click('#open')).toBe(true)
      await expect
        .poll(() => getIpcInvocations(application, 'open-build'))
        .toEqual([{ installationId: 'local-build', route: 'start-from' }])
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
    } finally {
      await cleanup()
    }
  } finally {
    await server.close()
  }
})

test('the hosted workspace admits only its configured origin and reveals on readiness @macos @windows', async () => {
  const refused = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<main>Refused origin</main>')
  })
  const externalUrl = refused.origin + '/'
  const allowed = await serve((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { location: externalUrl }).end()
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(
      '<main>Workspace fixture</main>' +
        '<button id="list-builds">List local builds</button><output id="local-builds"></output>' +
        '<script>document.querySelector("#list-builds").onclick = async () => {' +
        'const builds = await window.comfyDesktopHost.builds.list();' +
        'document.querySelector("#local-builds").textContent = builds.map(({ name }) => name).join(", ");' +
        '};</script>' +
        '<a id="external" href="' +
        externalUrl +
        '">External</a>' +
        '<a id="popup" href="' +
        externalUrl +
        '" target="_blank">Popup</a>'
    )
  })
  const url = allowed.origin + '/'

  try {
    const { application, cleanup } = await launchHostedWorkspace(url)
    try {
      const id = await waitForWebContents(application, url)
      const page = new WebContentsPage(application, url)
      const native = new WebContentsPage(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      await expect.poll(() => visiblePanel(application, url)).toMatch(/^file:.*\/panel\.html/)
      expect(await native.evaluate('typeof window.comfyDesktopHost')).toBe('undefined')
      expect(await page.evaluate('Object.keys(window.comfyDesktopHost).sort()')).toEqual([
        'account',
        'builds',
        'openBilling',
        'panelReady',
        'sessionToken',
        'showDesktop',
        'version'
      ])
      expect(await page.evaluate('[typeof window.api, typeof require, typeof process]')).toEqual([
        'undefined',
        'undefined',
        'undefined'
      ])
      expect(await page.evaluate('window.comfyDesktopHost.version()')).toMatch(/^\d+\.\d+\.\d+/)
      expect(await page.evaluate('window.comfyDesktopHost.builds.list()')).toEqual([
        { id: 'local-build', name: 'Local build', state: 'ready', workspaceId: undefined }
      ])

      expect(await page.evaluate("window.comfyDesktopHost.showDesktop({page:'assets'})")).toBe(
        false
      )

      const partitionPath = await application.evaluate(
        ({ app, webContents, session }, contentsId) => {
          const page = webContents.fromId(contentsId)!
          if (page.session !== session.fromPartition('persist:pre-comfyui')) {
            throw new Error('Hosted workspace is using the wrong session')
          }
          return app.getPath('userData')
        },
        id
      )
      expect(
        (await stat(path.join(partitionPath, 'Partitions', 'pre-comfyui'))).isDirectory()
      ).toBe(true)

      expect(await native.click('[data-testid="home-all-builds"]')).toBe(true)
      await native.waitForVisible('.chooser-view')
      await page.evaluate('window.comfyDesktopHost.panelReady()')
      expect(await visiblePanel(application, url)).toContain('panel.html')

      await native.click('[data-testid="app-sidebar-assets"]')
      await native.waitForVisible('[data-testid="assets-view"]')
      expect(await visiblePanel(application, url)).toContain('panel.html')
      await native.click('[data-testid="app-sidebar-home"]')
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      expect(await page.click('#list-builds')).toBe(true)
      await expect.poll(() => page.textOf('#local-builds')).toBe('Local build')
      await application.evaluate(({ webContents }) => {
        const panel = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().includes('/panel.html'))!
        panel.send('app-update:prompt-restart', { version: '99.0.0' })
      })
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
      await native.waitForVisible('[role="alertdialog"]')
      expect(await native.click('[data-testid="base-alert-close-icon"]')).toBe(true)
      await expect.poll(() => visiblePanel(application, url)).toBe(url)

      await application.evaluate(({ webContents }) => {
        const panel = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().includes('/panel.html'))!
        panel.send('app-update:user-action-failed', {
          message: 'Hosted workspace update fixture error'
        })
      })
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
      await native.waitForVisible('[role="alertdialog"]')
      expect(await native.textOf('[role="alertdialog"]')).toContain(
        'Hosted workspace update fixture error'
      )
      await native.click('[data-testid="base-alert-action"]')
      await expect.poll(() => visiblePanel(application, url)).toBe(url)

      await application.evaluate(({ BrowserWindow, WebContentsView }) => {
        for (const win of BrowserWindow.getAllWindows()) {
          const panel = win.contentView.children.find(
            (child) =>
              child instanceof WebContentsView && child.webContents.getURL().includes('/panel.html')
          )
          if (!(panel instanceof WebContentsView)) continue
          panel.webContents.send('apps:runs-changed', [
            { appId: 'fixture-a', running: true, finished: false },
            { appId: 'fixture-b', running: true, finished: false }
          ])
          win.close()
          return
        }
      })
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
      await native.waitForVisible('[role="alertdialog"]')
      expect(await native.click('[data-testid="base-alert-close-icon"]')).toBe(true)
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      await application.evaluate(({ webContents }) => {
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().includes('/panel.html'))!
          .send('apps:runs-changed', [])
      })

      for (const selector of ['#external', '#popup']) {
        await page.evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()')
      }
      await expect
        .poll(() => getShellOpenExternalCalls(application))
        .toEqual([externalUrl, externalUrl])
      expect(await page.url()).toBe(url)

      await application.evaluate(
        async ({ webContents }, { id, redirect }) => {
          await webContents
            .fromId(id)!
            .loadURL(redirect)
            .catch(() => {})
        },
        { id, redirect: allowed.origin + '/redirect' }
      )
      expect(await page.url()).toBe(url)
      expect(await visiblePanel(application, url)).toBe(url)

      await application.evaluate(
        async ({ webContents }, { id, externalUrl }) => {
          await webContents.fromId(id)!.loadURL(externalUrl)
        },
        { id, externalUrl }
      )
      const untrusted = new WebContentsPage(application, externalUrl)
      for (const invocation of [
        'version()',
        'builds.list()',
        'panelReady()',
        'sessionToken()',
        "openBilling('billing', 'ws1')"
      ]) {
        expect(
          await untrusted.evaluate(
            'window.comfyDesktopHost.' +
              invocation +
              '.then(() => "answered", (error) => error.message)'
          )
        ).toContain('Refused hosted workspace sender')
      }
      expect(await untrusted.evaluate('Notification.requestPermission()')).toBe('denied')
      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
    } finally {
      await cleanup()
    }
  } finally {
    await Promise.all([allowed.close(), refused.close()])
  }
})

test('a background build update can cancel a hosted Home close @macos @windows', async () => {
  const server = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<main>Hosted workspace</main>')
  })
  const url = server.origin + '/'

  try {
    const { application, cleanup } = await launchHostedWorkspace(url)
    try {
      const page = new WebContentsPage(application, url)
      const native = new WebContentsPage(application, 'panel.html')
      const panelId = await waitForWebContents(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      await waitForWebContents(application, url)
      await page.evaluate('window.comfyDesktopHost.panelReady()')
      await expect.poll(() => visiblePanel(application, url)).toBe(url)

      await native.evaluate(`window.__e2eRenderer.startInFlightOp({
        installationId: 'local-build',
        title: 'Updating Local build',
        opKind: 'update',
        cancellable: true
      })`)
      expect(
        await native.evaluate(
          "window.__e2eRenderer.getLaunchDiagnostics('local-build').progressOperation.finished"
        )
      ).toBe(false)
      expect(await visiblePanel(application, url)).toBe(url)

      await application.evaluate(({ BrowserWindow, WebContentsView }, panelId) => {
        const win = BrowserWindow.getAllWindows().find((win) =>
          win.contentView.children.some(
            (child) => child instanceof WebContentsView && child.webContents.id === panelId
          )
        )
        if (!win) throw new Error('No host window for the native panel')
        win.close()
      }, panelId)

      await expect.poll(() => visiblePanel(application, url)).toContain('panel.html')
      await native.waitForVisible('[role="alertdialog"]')
      expect(await native.textOf('[role="alertdialog"]')).toContain('Local build')
      expect(await native.click('[data-testid="base-alert-close-icon"]')).toBe(true)
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      expect(
        await native.evaluate(`window.__e2eRenderer.settleInFlightOp({
          installationId: 'local-build',
          result: { ok: true }
        })`)
      ).toBe(true)
      await expect
        .poll(() =>
          native.evaluate(
            "window.__e2eRenderer.getLaunchDiagnostics('local-build').progressOperation?.finished"
          )
        )
        .toBe(true)
    } finally {
      await cleanup()
    }
  } finally {
    await server.close()
  }
})

test('an unavailable hosted workspace leaves the native panel usable @macos @windows', async () => {
  const failure = Promise.withResolvers<() => void>()
  let failing = false
  const allowed = await serve((req) => {
    if (failing) {
      req.socket.destroy()
      return
    }
    failure.resolve(() => {
      failing = true
      req.socket.destroy()
    })
  })
  const url = allowed.origin + '/'
  const { application, cleanup } = await launchHostedWorkspace(url)
  try {
    const native = new WebContentsPage(application, 'panel.html')
    await expect.poll(() => visiblePanel(application, url)).toMatch(/^file:.*\/panel\.html/)
    const failRequest = await test.step('Desktop requests hosted Home', () => failure.promise, {
      timeout: 15000
    })
    const hostedId = await application.evaluate(({ session, webContents }) => {
      const partition = session.fromPartition('persist:pre-comfyui')
      return webContents.getAllWebContents().find((contents) => contents.session === partition)?.id
    })
    expect(hostedId).toBeDefined()
    failRequest()
    await expect
      .poll(() =>
        application.evaluate(({ webContents }, id) => webContents.fromId(id!) == null, hostedId)
      )
      .toBe(true)
    await expect.poll(() => visiblePanel(application, url)).toMatch(/^file:.*\/panel\.html/)
    await native.waitForVisible('[data-testid="home-view"]')
    expect(await native.evaluate('typeof window.api')).toBe('object')
    expect(await native.evaluate('typeof window.comfyDesktopHost')).toBe('undefined')
  } finally {
    await cleanup()
    await allowed.close()
  }
})

test('losing the hosted network returns to the native panel without reloading @macos @windows', async () => {
  const allowed = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.setHeader('cache-control', 'no-store')
    res.end('<main>Hosted workspace</main>')
  })
  const url = allowed.origin + '/'
  try {
    const { application, cleanup } = await launchHostedWorkspace(url)
    try {
      const id = await waitForWebContents(application, url)
      const page = new WebContentsPage(application, url)
      const native = new WebContentsPage(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      await page.evaluate('window.comfyDesktopHost.panelReady()')
      await expect.poll(() => visiblePanel(application, url)).toBe(url)
      expect(await page.evaluate('navigator.onLine')).toBe(true)

      await application.evaluate(async ({ webContents }, id) => {
        const hosted = webContents.fromId(id)!
        hosted.debugger.attach('1.3')
        await hosted.debugger.sendCommand('Network.enable')
        await hosted.debugger.sendCommand('Network.emulateNetworkConditions', {
          offline: true,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1
        })
      }, id)
      await expect.poll(() => visiblePanel(application, url)).toMatch(/^file:.*\/panel\.html/)
      expect(await native.click('[data-testid="app-sidebar-assets"]')).toBe(true)
      await native.waitForVisible('[data-testid="assets-view"]')
    } finally {
      await cleanup()
    }
  } finally {
    await allowed.close()
  }
})

function serveOfflineHome() {
  return serve((req, res) => {
    res.setHeader('cache-control', 'no-store')
    if (req.url === '/worker.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(`
        self.oninstall = e => e.waitUntil(caches.open('home').then(c => c.add('/')));
        self.onactivate = e => e.waitUntil(self.clients.claim());
        self.onfetch = e => { if (e.request.mode === 'navigate') e.respondWith(caches.match('/')); };
      `)
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end(`<main>Cached Home</main>
      <script>
        comfyDesktopHost.account().then(() => comfyDesktopHost.panelReady())
        navigator.serviceWorker.register('/worker.js')
      </script>`)
  })
}

test('signed-in Home restores its worker cache across launches and resets to bundled Home @macos @windows', async () => {
  test.setTimeout(120_000)
  const profile = await mkdtemp(path.join(os.tmpdir(), 'desktop-hosted-profile-'))
  const cloud = new FakeCloud((req, res, url) => {
    if (url.pathname === '/different-origin') {
      res.end('<main>Other origin</main>')
      return true
    }
    if (url.pathname !== '/api/auth/desktop-web-session') return false
    expect(req.headers.authorization).toMatch(/^Bearer /)
    mintCalls++
    reply(res, 200, { custom_token: customToken })
    return true
  })
  const issued = Math.floor(Date.now() / 1000)
  const payload = Buffer.from(JSON.stringify({ iat: issued, exp: issued + 3600 })).toString(
    'base64url'
  )
  const customToken = 'fixture.' + payload + '.signature'
  let mintCalls = 0
  const server = await serveOfflineHome()
  const url = server.origin + '/'
  await cloud.start()
  const launchOptions = { profileDir: profile, cloud }
  let running: Awaited<ReturnType<typeof launchHostedWorkspace>> | undefined
  let stopBrowser: (() => Promise<void>) | undefined
  async function quit() {
    await stopBrowser?.()
    stopBrowser = undefined
    await running?.cleanup()
    running = undefined
  }
  try {
    running = await launchHostedWorkspace(url, launchOptions)
    const app = running.application
    const page = new WebContentsPage(app, url)
    const native = new WebContentsPage(app, 'panel.html')
    await expect.poll(() => visiblePanel(app, url), { timeout: 20000 }).toBe(url)
    await expect
      .poll(() => page.evaluate('!!navigator.serviceWorker.controller'), { timeout: 20000 })
      .toBe(true)
    stopBrowser = cloud.completeSignInsLikeABrowser(app)
    expect(await page.evaluate('comfyDesktopHost.sessionToken()')).toBeNull()
    expect(await native.evaluate('window.api.comfybuilder.signIn().then(s => s.signedIn)')).toBe(
      true
    )
    expect(await page.evaluate('comfyDesktopHost.sessionToken()')).toBe(customToken)
    expect(mintCalls).toBe(1)
    const refusedUrl = cloud.url + '/different-origin'
    const id = await waitForWebContents(app, url)
    await app.evaluate(
      async ({ webContents }, { id, refusedUrl }) => {
        await webContents.fromId(id)!.loadURL(refusedUrl)
      },
      { id, refusedUrl }
    )
    const refused = new WebContentsPage(app, refusedUrl)
    expect(
      await refused.evaluate('comfyDesktopHost.sessionToken().catch(e => e.message)')
    ).toContain('Refused hosted workspace sender')
    expect(mintCalls).toBe(1)
    const executable = await app.evaluate(({ app: electronApp }) => electronApp.getPath('exe'))
    await quit()
    await server.close()

    const cached = await relaunchWithoutDebugger(executable, profile, url, { cloud })
    expect(cached).toMatchObject({ cachedHome: true })

    running = await launchHostedWorkspace(url, {
      ...launchOptions,
      resetHostedWorkspaceCache: true
    })
    const fallback = new WebContentsPage(running.application, 'panel.html')
    await fallback.waitForVisible('[data-testid="home-view"]')
    expect(
      await fallback.evaluate('window.api.comfybuilder.getAuthStatus().then(s => s.signedIn)')
    ).toBe(true)
    expect(await fallback.evaluate('typeof window.comfyDesktopHost')).toBe('undefined')
    await expect
      .poll(() =>
        running!.application.evaluate(({ session, webContents }) =>
          webContents
            .getAllWebContents()
            .some((c) => c.session === session.fromPartition('persist:pre-comfyui'))
        )
      )
      .toBe(false)
    expect(mintCalls).toBe(1)
    await quit()
    const inspect = await serve(
      (_req, res) => {
        res.setHeader('content-type', 'text/html')
        res.end('<main>Fresh Home</main><script>comfyDesktopHost.panelReady()</script>')
      },
      Number(new URL(url).port)
    )
    try {
      running = await launchHostedWorkspace(url, launchOptions)
      const fresh = new WebContentsPage(running.application, url)
      await expect.poll(() => visiblePanel(running!.application, url), { timeout: 20000 }).toBe(url)
      expect(await fresh.textOf('main')).toBe('Fresh Home')
      expect(
        await fresh.evaluate('navigator.serviceWorker.getRegistrations().then(r => r.length)')
      ).toBe(0)
      expect(await fresh.evaluate('caches.keys()')).toEqual([])
    } finally {
      await inspect.close()
    }
  } finally {
    await quit()
    await server.close().catch(() => {})
    await cloud.stop()
    await rm(profile, { recursive: true, force: true })
  }
})

test('deploy restores hosted Home through a hanging proxy @macos @windows', async () => {
  const deploy = process.env['E2E_HOSTED_DEPLOY_URL']
  const fixture = deploy ? undefined : await serveOfflineHome()
  const url = new URL(deploy ?? fixture!.origin).href
  const profile = await mkdtemp(path.join(os.tmpdir(), 'desktop-deploy-profile-'))
  const sockets = new Set<Socket>()
  const proxy = createProxy((socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  let running: Awaited<ReturnType<typeof launchHostedWorkspace>> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      proxy.once('error', reject)
      proxy.listen(0, '127.0.0.1', resolve)
    })
    const address = proxy.address()
    if (!address || typeof address === 'string') throw new Error('Proxy failed to bind')
    running = await launchHostedWorkspace(url, { profileDir: profile })
    await expect
      .poll(() => visiblePanel(running!.application, url), {
        message: 'Hosted page signals readiness online',
        timeout: 20000
      })
      .toBe(url)
    const online = new WebContentsPage(running.application, url)
    await expect
      .poll(
        () =>
          online.evaluate(
            'navigator.serviceWorker.getRegistration(location.href).then(r => r?.active?.state === "activated")'
          ),
        {
          message: 'Deploy activates a worker covering the hosted root',
          timeout: 20000
        }
      )
      .toBe(true)
    const id = await waitForWebContents(running.application, url)
    await running.application.evaluate(
      async ({ webContents }, { id, url }) => {
        await webContents.fromId(id)!.loadURL(url)
      },
      { id, url }
    )
    await expect.poll(() => visiblePanel(running!.application, url), { timeout: 20000 }).toBe(url)
    expect(await online.evaluate('!!navigator.serviceWorker.controller')).toBe(true)
    const executable = await running.application.evaluate(({ app: electronApp }) =>
      electronApp.getPath('exe')
    )
    await running.cleanup()
    running = undefined
    const proxyAddress = '127.0.0.1:' + address.port
    const offline = await relaunchWithoutDebugger(executable, profile, url, { proxy: proxyAddress })
    expect(offline).toMatchObject({ proxy: 'PROXY ' + proxyAddress })
  } finally {
    await running?.cleanup()
    for (const socket of sockets) socket.destroy()
    proxy.close()
    await fixture?.close()
    await rm(profile, { recursive: true, force: true })
  }
})

function visibleHomeViews(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow, WebContentsView, session }) => {
    const views = BrowserWindow.getAllWindows()
      .filter((win) => win.isVisible())
      .flatMap((win) => win.contentView.children)
      .filter((view) => view instanceof WebContentsView)
      .filter((view) => {
        const { width, height } = view.getBounds()
        return view.getVisible() && width > 0 && height > 0
      })
    const hostedSession = session.fromPartition('persist:pre-comfyui')
    const hosted = views.find((view) => view.webContents.session === hostedSession)
    return {
      native: views.some((view) => view.webContents.getURL().includes('/panel.html')),
      hosted: hosted?.webContents.getURL() ?? null
    }
  })
}

test('a slow first response still opens hosted Home @macos @windows', async () => {
  const { promise: requestSeen, resolve: requested } = Promise.withResolvers<void>()
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  const server = await serve((_req, res) => {
    requested()
    void released.then(() => {
      res.setHeader('content-type', 'text/html')
      res.end('<main>Workspace</main><script>comfyDesktopHost.panelReady()</script>')
    })
  })
  const url = server.origin + '/'
  try {
    const { application, cleanup } = await launchHostedWorkspace(url)
    try {
      const allBuilds = () =>
        application
          .windows()
          .find((page) => page.url().includes('/panel.html'))
          ?.getByTestId('home-all-builds')
      const pendingHome = async () => {
        const { native, hosted } = await visibleHomeViews(application)
        if (hosted !== null) throw new Error('Hosted Home appeared before the server responded')
        if (!native) return 'No visible built-in Home window'
        const visible = await allBuilds()?.evaluateAll(([button]) =>
          button?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
        return visible ? 'All Builds visible' : 'All Builds missing or hidden'
      }
      await test.step('Desktop requests hosted Home', () => requestSeen, { timeout: 15000 })
      await expect.poll(pendingHome, { timeout: 12000 }).toBe('All Builds visible')
      await allBuilds()!.click({ trial: true, timeout: 5000 })
      expect(await visibleHomeViews(application)).toEqual({ native: true, hosted: null })
      release()
      await expect
        .poll(() => visibleHomeViews(application), { timeout: 15000 })
        .toEqual({ native: false, hosted: url })
    } finally {
      release()
      await cleanup()
    }
  } finally {
    await server.close()
  }
})

for (const failure of ['readiness timeout', 'crashed'] as const) {
  test(`hosted Home recovers from ${failure} @macos @windows`, async () => {
    const server = await serve((_req, res) => {
      res.setHeader('content-type', 'text/html')
      const ready = failure === 'crashed' ? '<script>comfyDesktopHost.panelReady()</script>' : ''
      res.end(`<main>Workspace</main>${ready}`)
    })
    const url = server.origin + '/'
    try {
      const { application, cleanup } = await launchHostedWorkspace(url)
      try {
        const id = await waitForWebContents(application, url)
        if (failure === 'crashed') {
          await expect.poll(() => visiblePanel(application, url), { timeout: 20000 }).toBe(url)
          await application.evaluate(
            ({ webContents }, id) => webContents.fromId(id)!.forcefullyCrashRenderer(),
            id
          )
        }
        await expect
          .poll(
            () =>
              application.evaluate(
                ({ BrowserWindow, webContents }, id) =>
                  !BrowserWindow.getAllWindows().some((win) =>
                    win.contentView.children.some(
                      (view) =>
                        'webContents' in view &&
                        (view.webContents as Electron.WebContents).id === id
                    )
                  ) || !webContents.fromId(id),
                id
              ),
            { timeout: 20000 }
          )
          .toBe(true)
        await expect
          .poll(async () => (await visiblePanel(application, url)) ?? '', { timeout: 20000 })
          .toContain('panel.html')
      } finally {
        await cleanup()
      }
    } finally {
      await server.close()
    }
  })
}
