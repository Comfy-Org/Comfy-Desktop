import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import { WebContentsPage, waitForWebContents } from './support/cdpPages'
import { getShellOpenExternalCalls } from './support/devHooks'
import { launchLauncherApp } from './support/electronHarness'
import { evalWithRetry } from './support/evalRetry'

async function serve(
  listener: RequestListener
): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer(listener)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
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

async function launchHostedWorkspace(url: string, enabled = true) {
  const previous = process.env['COMFY_WORKSPACE_URL']
  const previousOptIn = process.env['COMFY_HOSTED_WORKSPACE']
  process.env['COMFY_HOSTED_WORKSPACE'] = enabled ? '1' : '0'
  process.env['COMFY_WORKSPACE_URL'] = url
  try {
    return await launchLauncherApp({
      settings: { firstUseCompleted: true, startPage: 'home' },
      installations: [
        { id: 'local-build', name: 'Local build', sourceId: 'standalone' },
        { id: 'remote-build', name: 'Remote build', sourceId: 'remote' }
      ]
    })
  } finally {
    if (previousOptIn === undefined) delete process.env['COMFY_HOSTED_WORKSPACE']
    else process.env['COMFY_HOSTED_WORKSPACE'] = previousOptIn
    if (previous === undefined) delete process.env['COMFY_WORKSPACE_URL']
    else process.env['COMFY_WORKSPACE_URL'] = previous
  }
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

test('Home stays bundled and makes no Workspace request when disabled @macos @windows', async () => {
  let requests = 0
  const server = await serve((_req, res) => {
    requests++
    res.end()
  })
  try {
    const url = server.origin + '/'
    const { application, cleanup } = await launchHostedWorkspace(url, false)
    try {
      const native = new WebContentsPage(application, 'panel.html')
      await native.waitForVisible('[data-testid="home-view"]')
      await native.click('[data-testid="home-all-builds"]')
      await native.waitForVisible('.chooser-view')
      await native.click('[data-testid="app-sidebar-home"]')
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
        'builds',
        'panelReady',
        'version'
      ])
      expect(await page.evaluate('[typeof window.api, typeof require, typeof process]')).toEqual([
        'undefined',
        'undefined',
        'undefined'
      ])
      expect(await page.evaluate('window.comfyDesktopHost.version()')).toMatch(/^\d+\.\d+\.\d+/)
      expect(await page.evaluate('window.comfyDesktopHost.builds.list()')).toEqual([
        { id: 'local-build', name: 'Local build' }
      ])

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
      for (const invocation of ['version()', 'builds.list()', 'panelReady()']) {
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
    await native.waitForVisible('[data-testid="home-view"]')
    await expect.poll(() => visiblePanel(application, url)).toMatch(/^file:.*\/panel\.html/)
    const failRequest = await failure.promise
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
    expect(await native.evaluate('typeof window.api')).toBe('object')
    expect(await native.evaluate('typeof window.comfyDesktopHost')).toBe('undefined')
  } finally {
    await cleanup()
    await allowed.close()
  }
})

test('losing the hosted network before reload returns to the native panel @macos @windows', async () => {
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
      await expect.poll(() => page.evaluate('navigator.onLine')).toBe(false)
      const loadError = await application.evaluate(({ webContents }, id) => {
        const hosted = webContents.fromId(id)!
        return new Promise<string>((resolve) => {
          hosted.once('did-fail-load', (_event, _code, description) => resolve(description))
          hosted.reloadIgnoringCache()
        })
      }, id)
      expect(loadError).toBe('ERR_INTERNET_DISCONNECTED')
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
