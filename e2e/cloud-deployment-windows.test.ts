import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import { launchApp, type AppContext } from './launchApp'
import { evalWithRetry } from './support/evalRetry'
import { CLOUD_HOST, DESKTOP_USER, FakeCloudWeb, MINTS_PER_HOUR } from './support/fakeCloudWeb'

const WORKSPACE = 'A'
const CLOUD_ID = 'inst-deployment-windows-cloud'
const OTHER_USER = 'fb-other-user'
const MARKER_KEY = '__comfyDesktopCloudViewSession'
const SIGN_IN_TIMEOUT_MS = 30_000
const HANDOFF_MS = 20_000

interface WindowSignIn {
  session: string | null
  firebase: string | null
  marker: string | null
}

const PROBE = `(async () => {
  const session = await fetch('/api/auth/session', { credentials: 'include', cache: 'no-store' })
    .then((r) => (r.ok ? r.json().then((b) => b.user.id) : null))
    .catch(() => null);
  const names = await indexedDB.databases();
  const firebase = !names.some((d) => d.name === 'firebaseLocalStorageDb') ? null : await new Promise((resolve) => {
    const req = indexedDB.open('firebaseLocalStorageDb');
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('firebaseLocalStorage')) { db.close(); resolve(null); return; }
      const all = db.transaction('firebaseLocalStorage', 'readonly').objectStore('firebaseLocalStorage').getAll();
      all.onerror = () => { db.close(); resolve(null); };
      all.onsuccess = () => {
        db.close();
        const found = all.result.find((r) => r && r.value && typeof r.value.uid === 'string');
        resolve(found ? found.value.uid : null);
      };
    };
  });
  return { session, firebase, marker: localStorage.getItem(${JSON.stringify(MARKER_KEY)}) };
})()`

let web: FakeCloudWeb
let ctx: AppContext | null = null
let userDataDir: string
let stopBrowser: () => Promise<void> = async () => {}
let inheritedBuilderUrl: string | undefined
let inheritedDeployUrl: string | undefined

function app(): ElectronApplication {
  if (!ctx) throw new Error('app is not running')
  return ctx.app
}

async function launch(): Promise<void> {
  ctx = await launchApp({
    userDataDir,
    settings: { firstUseCompleted: true, telemetryEnabled: false },
    installations: [{ id: CLOUD_ID, name: 'Comfy Cloud', sourceId: 'cloud', status: 'installed' }],
    extraArgs: web.electronArgs(),
    extraEnv: web.electronEnv(),
    requires: web.electronRequires(),
    invisibleWindows: true
  })
  stopBrowser = web.completeDesktopSignIns(ctx.app)
}

async function quit(): Promise<void> {
  const running = ctx
  const stopping = stopBrowser
  stopBrowser = async () => {}
  ctx = null
  try {
    await stopping()
  } finally {
    await running?.cleanup()
  }
}

function authWorkspace(): Promise<string | undefined> {
  if (!ctx) throw new Error('app is not running')
  return ctx.panel.evaluate<string | undefined>(
    'window.api.comfybuilder.getAuthStatus().then((status) => status.workspaceId)'
  )
}

async function signInToDesktop(): Promise<void> {
  if (!ctx) throw new Error('app is not running')
  await ctx.panel.evaluate<unknown>('window.api.comfybuilder.signIn().then(() => true)')
  await expect.poll(authWorkspace, { timeout: 15_000 }).toBe(WORKSPACE)
}

async function signOutOfDesktop(): Promise<void> {
  if (!ctx) throw new Error('app is not running')
  await ctx.panel.evaluate<unknown>('window.api.comfybuilder.signOut().then(() => true)')
  await expect.poll(authWorkspace, { timeout: 15_000 }).toBeUndefined()
}

function openDeployment(deploymentId: string): Promise<boolean> {
  return evalWithRetry(() =>
    app().evaluate(
      (_electron, { workspaceId, deploymentId: id }) => {
        const helpers = (
          globalThis as unknown as {
            __e2e?: { openCloudDeployment: (w: string, d: string, t: string) => Promise<boolean> }
          }
        ).__e2e
        if (!helpers) throw new Error('E2E helpers not registered')
        return helpers.openCloudDeployment(workspaceId, id, `Deployment ${id}`)
      },
      { workspaceId: WORKSPACE, deploymentId }
    )
  )
}

function deploymentWindowCount(deploymentId: string): Promise<number> {
  return evalWithRetry(() =>
    app().evaluate(
      ({ BrowserWindow }, { host, id }) =>
        BrowserWindow.getAllWindows().filter(
          (win) =>
            !win.isDestroyed() &&
            win.contentView.children.some((view) => {
              const contents = (view as { webContents?: Electron.WebContents }).webContents
              if (!contents || contents.isDestroyed()) return false
              try {
                const url = new URL(contents.getURL())
                return url.hostname === host && url.searchParams.get('deployment') === id
              } catch {
                return false
              }
            })
        ).length,
      { host: CLOUD_HOST, id: deploymentId }
    )
  )
}

async function closeDeployment(deploymentId: string): Promise<void> {
  await expect
    .poll(
      () =>
        evalWithRetry(() =>
          app().evaluate(
            ({ BrowserWindow, webContents }, { host, id }) => {
              const showsDeployment = (contents: Electron.WebContents | undefined): boolean => {
                if (!contents || contents.isDestroyed()) return false
                try {
                  const url = new URL(contents.getURL())
                  return url.hostname === host && url.searchParams.get('deployment') === id
                } catch {
                  return false
                }
              }
              const windows = new Set<Electron.BrowserWindow>()
              const pages = webContents.getAllWebContents().filter(showsDeployment)
              for (const contents of pages) {
                const owner = BrowserWindow.fromWebContents(contents)
                if (owner) windows.add(owner)
              }
              for (const win of BrowserWindow.getAllWindows()) {
                const views = win.contentView.children as { webContents?: Electron.WebContents }[]
                for (const view of views) {
                  if (!showsDeployment(view.webContents)) continue
                  windows.add(win)
                  if (view.webContents && !pages.includes(view.webContents))
                    pages.push(view.webContents)
                }
              }
              for (const win of windows) if (!win.isDestroyed()) win.destroy()
              for (const contents of pages) if (!contents.isDestroyed()) contents.close()
              return pages.length
            },
            { host: CLOUD_HOST, id: deploymentId }
          )
        ),
      { timeout: 10_000, intervals: [250, 500] }
    )
    .toBe(0)
}

function signInOf(deploymentId: string): Promise<WindowSignIn | null> {
  return app()
    .evaluate(
      async ({ webContents }, { host, id, probe }) => {
        const page = webContents.getAllWebContents().find((contents) => {
          if (contents.isDestroyed()) return false
          try {
            const url = new URL(contents.getURL())
            return url.hostname === host && url.searchParams.get('deployment') === id
          } catch {
            return false
          }
        })
        if (!page || page.isLoading()) return null
        return (await page.executeJavaScript(probe, true)) as WindowSignIn
      },
      { host: CLOUD_HOST, id: deploymentId, probe: PROBE }
    )
    .catch(() => null)
}

async function expectSignedInAs(deploymentId: string, uid: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const state = await signInOf(deploymentId)
        return state && { session: state.session, firebase: state.firebase }
      },
      { timeout: SIGN_IN_TIMEOUT_MS, intervals: [250, 500, 1000] }
    )
    .toEqual({ session: uid, firebase: uid })
}

async function expectSignedOut(deploymentId: string): Promise<void> {
  await expect
    .poll(() => signInOf(deploymentId), {
      timeout: SIGN_IN_TIMEOUT_MS,
      intervals: [250, 500, 1000]
    })
    .toEqual({ session: null, firebase: null, marker: null })
}

async function signInByHandAs(deploymentId: string, uid: string): Promise<void> {
  const { idToken, refreshToken } = web.signInFor(uid)
  const script = `(async () => {
    await fetch('/api/auth/session', { method: 'DELETE', credentials: 'include' });
    localStorage.removeItem(${JSON.stringify(MARKER_KEY)});
    await new Promise((resolve, reject) => {
      const req = indexedDB.open('firebaseLocalStorageDb');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('firebaseLocalStorage', 'readwrite');
        const store = tx.objectStore('firebaseLocalStorage');
        const all = store.getAll();
        all.onsuccess = () => {
          for (const record of all.result) {
            store.put({ fbase_key: record.fbase_key, value: { ...record.value, uid: ${JSON.stringify(uid)}, stsTokenManager: { refreshToken: ${JSON.stringify(refreshToken)}, accessToken: ${JSON.stringify(idToken)}, expirationTime: Date.now() + 3600000 } } });
          }
        };
        tx.oncomplete = () => { db.close(); resolve(true); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
    await fetch('/api/auth/session', { method: 'POST', credentials: 'include', headers: { Authorization: 'Bearer ' + ${JSON.stringify(idToken)} } });
    location.reload();
    return true;
  })()`
  await app().evaluate(
    async ({ webContents }, { host, id, source }) => {
      const page = webContents.getAllWebContents().find((contents) => {
        try {
          const url = new URL(contents.getURL())
          return url.hostname === host && url.searchParams.get('deployment') === id
        } catch {
          return false
        }
      })
      if (!page) throw new Error(`no window for ${id}`)
      await page.executeJavaScript(source, true)
    },
    { host: CLOUD_HOST, id: deploymentId, source: script }
  )
}

function expectWithinCloudLimits(): void {
  expect(web.refusals, 'Cloud never refused a mint or a web session').toEqual([])
}

test.setTimeout(180_000)

test.beforeAll(() => {
  inheritedBuilderUrl = process.env['COMFY_BUILDER_BASE_URL']
  inheritedDeployUrl = process.env['COMFY_DEPLOY_BASE_URL']
})

test.afterAll(() => {
  if (inheritedBuilderUrl === undefined) delete process.env['COMFY_BUILDER_BASE_URL']
  else process.env['COMFY_BUILDER_BASE_URL'] = inheritedBuilderUrl
  if (inheritedDeployUrl === undefined) delete process.env['COMFY_DEPLOY_BASE_URL']
  else process.env['COMFY_DEPLOY_BASE_URL'] = inheritedDeployUrl
})

test.beforeEach(async () => {
  web = new FakeCloudWeb()
  await web.start()
  process.env['COMFY_BUILDER_BASE_URL'] = web.api.url
  process.env['COMFY_DEPLOY_BASE_URL'] = web.api.url
  userDataDir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'comfy-deployment-windows-')))
})

test.afterEach(async () => {
  try {
    await quit()
  } finally {
    await web.stop()
    await rm(userDataDir, { recursive: true, force: true })
  }
})

test('two deployment windows open signed in on one Cloud sign-in and one web session @macos', async () => {
  await launch()
  await signInToDesktop()

  expect(await openDeployment('dep-one')).toBe(true)
  await expectSignedInAs('dep-one', DESKTOP_USER)
  expect(await openDeployment('dep-two')).toBe(true)
  await expectSignedInAs('dep-two', DESKTOP_USER)

  expect(await openDeployment('dep-one'), 'opening it again focuses the open window').toBe(true)
  expect(await deploymentWindowCount('dep-one')).toBe(1)
  await expectSignedInAs('dep-one', DESKTOP_USER)

  expect(web.mints, 'one Desktop web-session mint for both windows').toHaveLength(1)
  expect(web.sessionCreations, 'one Cloud web session shared by both windows').toHaveLength(1)
  expect(web.liveSessions()).toBe(1)
  expectWithinCloudLimits()
})

test('a slow Cloud sign-in opens the window after the wait, then signs it in @macos', async () => {
  await launch()
  await signInToDesktop()
  web.signInPageDelayMs = HANDOFF_MS + 5_000

  const startedAt = Date.now()
  expect(await openDeployment('dep-slow')).toBe(true)
  const openedAfterMs = Date.now() - startedAt
  expect(openedAfterMs, 'the window opens once the 20 s wait runs out').toBeGreaterThanOrEqual(
    HANDOFF_MS - 1_000
  )
  expect(openedAfterMs).toBeLessThan(HANDOFF_MS + 5_000)
  await expect.poll(() => deploymentWindowCount('dep-slow'), { timeout: 10_000 }).toBe(1)

  await expectSignedInAs('dep-slow', DESKTOP_USER)
  expect(web.mints).toHaveLength(1)
  expectWithinCloudLimits()
})

test('an account signed in by hand stays, and the next window still gets the Desktop account @macos', async () => {
  await launch()
  await signInToDesktop()
  expect(await openDeployment('dep-mine')).toBe(true)
  await expectSignedInAs('dep-mine', DESKTOP_USER)

  await signInByHandAs('dep-mine', OTHER_USER)
  await expectSignedInAs('dep-mine', OTHER_USER)

  expect(await openDeployment('dep-next')).toBe(true)
  await expectSignedInAs('dep-next', DESKTOP_USER)

  await new Promise((resolve) => setTimeout(resolve, 3_000))
  await expectSignedInAs('dep-mine', OTHER_USER)
  const kept = await signInOf('dep-mine')
  expect(kept?.marker ?? '', 'Desktop leaves the hand-picked account alone').not.toContain(
    '"state":"active"'
  )

  await closeDeployment('dep-mine')
  expect(await openDeployment('dep-mine')).toBe(true)
  await expectSignedInAs('dep-mine', OTHER_USER)
  await expectSignedInAs('dep-next', DESKTOP_USER)
  expect(web.mints, 'the Desktop sign-in is reused, not minted again').toHaveLength(1)
  expectWithinCloudLimits()
})

test('signing out of Desktop signs every deployment window out @macos', async () => {
  await launch()
  await signInToDesktop()
  expect(await openDeployment('dep-one')).toBe(true)
  await expectSignedInAs('dep-one', DESKTOP_USER)
  expect(await openDeployment('dep-two')).toBe(true)
  await expectSignedInAs('dep-two', DESKTOP_USER)

  await signOutOfDesktop()
  await expectSignedOut('dep-one')
  await expectSignedOut('dep-two')
  expect(web.liveSessions(DESKTOP_USER)).toBe(0)

  expect(await openDeployment('dep-three')).toBe(true)
  await expect.poll(() => signInOf('dep-three'), { timeout: 15_000 }).not.toBeNull()
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  expect(await signInOf('dep-three')).toEqual({ session: null, firebase: null, marker: null })
  expect(web.mints, 'no mint while Desktop is signed out').toHaveLength(1)

  await signInToDesktop()
  await expectSignedInAs('dep-three', DESKTOP_USER)
  expectWithinCloudLimits()
})

test('repeated opens across restarts and a rotated session stay within Cloud limits @macos', async () => {
  const deployments = ['dep-a', 'dep-b', 'dep-c']
  const rounds = 2
  await launch()
  await signInToDesktop()

  for (let launchIndex = 0; launchIndex < 2; launchIndex += 1) {
    if (launchIndex > 0) {
      await quit()
      await launch()
      await expect.poll(authWorkspace, { timeout: 15_000 }).toBe(WORKSPACE)
    }
    for (let round = 0; round < rounds; round += 1) {
      for (const id of deployments) {
        expect(await openDeployment(id)).toBe(true)
        await expectSignedInAs(id, DESKTOP_USER)
        await closeDeployment(id)
      }
    }
  }

  expect(
    web.sessionCreations,
    'one Cloud web session across every open and the restart'
  ).toHaveLength(1)
  expect(web.mints.length, 'one mint per app launch at most').toBeLessThanOrEqual(2)

  web.endAllSessions()
  expect(await openDeployment('dep-new')).toBe(true)
  await expectSignedInAs('dep-new', DESKTOP_USER)
  expect(await openDeployment('dep-newer')).toBe(true)
  await expectSignedInAs('dep-newer', DESKTOP_USER)
  expect(
    web.sessionCreations,
    'once Cloud ends the held session, Desktop holds one new one'
  ).toHaveLength(2)

  expect(web.mints.length).toBeLessThan(MINTS_PER_HOUR)
  expect(web.liveSessions()).toBe(1)
  expectWithinCloudLimits()
})
