import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { reserveFreePort, writeFakeComfyInstall } from './support/fakeComfyInstall'
import { evalWithRetry } from './support/evalRetry'
import { titlePopupPage, waitForWebContents, WebContentsPage } from './support/cdpPages'
import { openPickerInWindow } from './support/chooserHelpers'
import { byTestId, TID } from './support/testIds'
import { ensureInstallPanelView, getRunningSessionSnapshot } from './support/devHooks'

const STOPPED_ID = 'inst-stop-window'
const RUNNING_ID = 'inst-keep-window'
const RESTARTED_ID = 'inst-restart-window'
const HOME = '[data-testid="home-view"]'
const DASHBOARD_PANEL = 'panel=chooser'

let ctx: AppContext
let fixturePath: string
let stoppedPort: number
let runningPort: number
let restartedPort: number

interface RestartCloseObservation {
  sessionRunning: boolean
  startingMarked: boolean
}

function card(id: string): string {
  return `[data-testid="home-build"][data-build-id="${id}"]`
}

async function revealStopMenuButton(selector: string): Promise<void> {
  function placement() {
    return ctx.panel.evaluate<{ offset: number; direction: 'previous' | 'next' | null }>(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)})
      const row = button?.closest('[data-testid="home-builds-row"]')
      if (!row) throw new Error('The Stop menu button is missing from the Builds carousel')
      const buttonBounds = button.getBoundingClientRect()
      const rowBounds = row.getBoundingClientRect()
      const center = buttonBounds.left + buttonBounds.width / 2
      const direction = center < rowBounds.left ? 'previous' : center > rowBounds.right ? 'next' : null
      return { offset: row.scrollLeft, direction }
    })()`)
  }

  let current = await placement()
  while (current.direction) {
    const { offset, direction } = current
    const arrow = `[data-testid="home-builds-${direction}"]:not(:disabled)`
    expect(await ctx.panel.click(arrow)).toBe(true)
    let lastOffset = offset
    await ctx.panel.waitFor(
      async () => {
        current = await placement()
        const settled = current.offset !== offset && current.offset === lastOffset
        lastOffset = current.offset
        return !current.direction || settled
      },
      { message: 'The Builds carousel did not reveal the Stop build or move to another page' }
    )
  }
}

async function openStopConfirmation(): Promise<void> {
  const target = card(STOPPED_ID)
  const button = `${target} [data-testid="home-build-more"]`
  if (await ctx.panel.exists('[data-testid="home-builds-row"]')) {
    await revealStopMenuButton(button)
  } else {
    await ctx.panel.evaluate(
      `document.querySelector('${target}')?.scrollIntoView({ block: 'nearest', inline: 'start', behavior: 'instant' })`
    )
  }
  expect(await ctx.panel.click(button)).toBe(true)
  await ctx.panel.waitForVisible('[data-testid="build-menu-stop"]')
  expect(await ctx.panel.click('[data-testid="build-menu-stop"]')).toBe(true)
  await ctx.panel.waitForVisible(byTestId(TID.baseAlertAction))
}

function windowState() {
  return evalWithRetry(() =>
    ctx.app.evaluate(
      ({ BrowserWindow, WebContentsView }, ports) => {
        const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
        const hostsPort = (win: Electron.BrowserWindow, port: number): boolean =>
          win.contentView.children.some(
            (view) =>
              view instanceof WebContentsView &&
              view.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`)
          )
        return {
          total: windows.length,
          stoppedBuild: windows.filter((win) => hostsPort(win, ports.stopped)).map((win) => win.id),
          runningBuild: windows.filter((win) => hostsPort(win, ports.running)).map((win) => win.id)
        }
      },
      { stopped: stoppedPort, running: runningPort }
    )
  )
}

function windowsHostingRestartedBuild() {
  return evalWithRetry(() =>
    ctx.app.evaluate(({ BrowserWindow, WebContentsView }, port) => {
      const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
      return {
        total: windows.length,
        restartedBuild: windows
          .filter((win) =>
            win.contentView.children.some(
              (view) =>
                view instanceof WebContentsView &&
                view.webContents.getURL().startsWith(`http://127.0.0.1:${port}/`)
            )
          )
          .map((win) => win.id)
      }
    }, restartedPort)
  )
}

function closeWindowOnceRestartStartsStopping(windowId: number): Promise<void> {
  return evalWithRetry(() =>
    ctx.app.evaluate(
      ({ BrowserWindow }, target) => {
        const win = BrowserWindow.fromId(target.windowId)
        if (!win || win.isDestroyed()) throw new Error(`window ${target.windowId} is gone`)
        const state = globalThis as unknown as {
          __e2e: {
            getRunningSessionSnapshot: (id: string) => unknown
            isLaunching: (id: string) => boolean
          }
          restartCloseObservation?: RestartCloseObservation
        }
        delete state.restartCloseObservation
        const contents = win.webContents
        const send = contents.send.bind(contents)
        contents.send = (channel: string, ...args: unknown[]): void => {
          send(channel, ...args)
          const payload = args[0] as { installationId?: string } | undefined
          if (channel !== 'instance-stopping') return
          if (payload?.installationId !== target.installationId) return
          contents.send = send
          win.once('closed', () => {
            state.restartCloseObservation = {
              sessionRunning: state.__e2e.getRunningSessionSnapshot(target.installationId) !== null,
              startingMarked: state.__e2e.isLaunching(target.installationId)
            }
          })
          win.close()
        }
      },
      { windowId, installationId: RESTARTED_ID }
    )
  )
}

function restartCloseObservation(): Promise<RestartCloseObservation | null> {
  return evalWithRetry(() =>
    ctx.app.evaluate(
      () =>
        (globalThis as unknown as { restartCloseObservation?: RestartCloseObservation })
          .restartCloseObservation ?? null
    )
  )
}

async function restartedBuildAnswers(): Promise<boolean> {
  try {
    return (await fetch(`http://127.0.0.1:${restartedPort}/queue`)).ok
  } catch {
    return false
  }
}

test.beforeAll(async () => {
  fixturePath = await mkdtemp(path.join(os.tmpdir(), 'comfyui-stop-window-'))
  stoppedPort = await reserveFreePort()
  runningPort = await reserveFreePort()
  restartedPort = await reserveFreePort()
  const builds = [
    { id: STOPPED_ID, name: 'Stop this build', port: stoppedPort },
    { id: RUNNING_ID, name: 'Keep this build', port: runningPort },
    { id: RESTARTED_ID, name: 'Restart this build', port: restartedPort }
  ]
  for (const build of builds) {
    await writeFakeComfyInstall({ installPath: path.join(fixturePath, build.id), port: build.port })
  }
  ctx = await launchApp(
    {
      settings: {
        firstUseCompleted: true,
        telemetryEnabled: false,
        hideCloudFromPicker: true,
        warnBeforeRunningMultipleInstances: false,
        confirmBeforeClosingWindow: true
      },
      installations: builds.map((build) => ({
        id: build.id,
        name: build.name,
        sourceId: 'comfybuilder',
        installPath: path.join(fixturePath, build.id),
        status: 'installed',
        launchArgs: `--port ${build.port}`,
        launchMode: 'window',
        browserPartition: 'unique',
        seen: true
      }))
    },
    { stayOnHome: true }
  )
})

test.afterAll(async () => {
  await ctx?.cleanup()
  if (fixturePath) await rm(fixturePath, { recursive: true, force: true })
})

test('Home Stop closes only the confirmed build window after stopping ComfyUI @macos @linux', async () => {
  test.setTimeout(180_000)
  for (const id of [STOPPED_ID, RUNNING_ID]) {
    await ctx.panel.waitForVisible(card(id))
    expect(await ctx.panel.click(card(id))).toBe(true)
    await expect
      .poll(() => ctx.panel.textOf(`${card(id)} [data-testid="home-build-status"]`), {
        timeout: 90_000
      })
      .toContain('Running')
  }
  await expect.poll(windowState, { timeout: 30_000 }).toMatchObject({
    total: 3,
    stoppedBuild: [expect.any(Number)],
    runningBuild: [expect.any(Number)]
  })
  const before = await windowState()

  await test.step('Cancel preserves both running builds and their windows', async () => {
    await openStopConfirmation()
    expect(await ctx.panel.textOf('.base-alert-message-text')).toBe(
      'This will stop ComfyUI. Any unsaved work will be lost.'
    )
    expect(await ctx.panel.click(byTestId(TID.baseAlertCloseIcon))).toBe(true)
    await ctx.panel.waitFor(async () => !(await ctx.panel.isVisible(byTestId(TID.baseAlertAction))))
    expect(await windowState()).toEqual(before)
    expect((await fetch(`http://127.0.0.1:${stoppedPort}/queue`)).ok).toBe(true)
    expect((await fetch(`http://127.0.0.1:${runningPort}/queue`)).ok).toBe(true)
  })

  await test.step('Confirm stops the selected server and closes its window without another prompt', async () => {
    await openStopConfirmation()
    expect(await ctx.panel.click(byTestId(TID.baseAlertAction))).toBe(true)
    await expect.poll(windowState, { timeout: 30_000 }).toEqual({
      total: 2,
      stoppedBuild: [],
      runningBuild: before.runningBuild
    })
    await expect
      .poll(async () => {
        try {
          await fetch(`http://127.0.0.1:${stoppedPort}/queue`)
          return true
        } catch {
          return false
        }
      })
      .toBe(false)
    expect((await fetch(`http://127.0.0.1:${runningPort}/queue`)).ok).toBe(true)
    expect(await ctx.panel.isVisible(HOME)).toBe(true)
    await expect
      .poll(() => ctx.panel.textOf(`${card(STOPPED_ID)} [data-testid="home-build-status"]`))
      .toMatch(/^Used /)
    expect(
      await ctx.panel.textOf(`${card(RUNNING_ID)} [data-testid="home-build-status"]`)
    ).toContain('Running')
  })

  await test.step('The build-settings popup also stops and closes its selected build', async () => {
    await ctx.panel.evaluate(
      `window.api.openInstancePicker({ installationId: '${RUNNING_ID}', initialTab: 'settings' })`
    )
    await waitForWebContents(ctx.app, 'comfyTitlePopup.html')
    const popup = titlePopupPage(ctx.app)
    await popup.waitForVisible(byTestId(TID.pickerMoreTrigger))
    await popup.clickUntilVisible(
      byTestId(TID.pickerMoreTrigger),
      byTestId(TID.pinBottomAction('stop'))
    )
    expect(await popup.click(byTestId(TID.pinBottomAction('stop')))).toBe(true)
    await popup.waitForVisible(byTestId(TID.baseAlertAction))
    expect(await popup.click(byTestId(TID.baseAlertAction))).toBe(true)

    await expect.poll(windowState, { timeout: 30_000 }).toEqual({
      total: 1,
      stoppedBuild: [],
      runningBuild: []
    })
    expect(await ctx.panel.isVisible(HOME)).toBe(true)
    await expect
      .poll(() => ctx.panel.textOf(`${card(RUNNING_ID)} [data-testid="home-build-status"]`))
      .toMatch(/^Used /)
  })
})

test('Stop in the only Desktop window shows the dashboard there and keeps Desktop open @macos @linux', async () => {
  test.setTimeout(180_000)
  await ctx.panel.waitForVisible(card(STOPPED_ID))
  expect(await ctx.panel.click(card(STOPPED_ID))).toBe(true)
  await expect
    .poll(windowState, { timeout: 90_000 })
    .toMatchObject({ total: 2, stoppedBuild: [expect.any(Number)], runningBuild: [] })
  const [buildWindowId] = (await windowState()).stoppedBuild

  await test.step('Closing Home leaves the build window as the only Desktop window', async () => {
    await evalWithRetry(() =>
      ctx.app.evaluate(({ BrowserWindow }, keepId) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed() && win.id !== keepId) win.close()
        }
      }, buildWindowId)
    )
    await expect
      .poll(windowState, { timeout: 30_000 })
      .toEqual({ total: 1, stoppedBuild: [buildWindowId], runningBuild: [] })
  })

  await test.step('Confirming Stop in the build settings stops ComfyUI and shows the dashboard in the same window', async () => {
    const popup = await openPickerInWindow(ctx.app, ctx.titleBar)
    await popup.waitForVisible(byTestId(TID.pickerMoreTrigger))
    await popup.clickUntilVisible(
      byTestId(TID.pickerMoreTrigger),
      byTestId(TID.pinBottomAction('stop'))
    )
    expect(await popup.click(byTestId(TID.pinBottomAction('stop')))).toBe(true)
    await popup.waitForVisible(byTestId(TID.baseAlertAction))
    expect(await popup.click(byTestId(TID.baseAlertAction))).toBe(true)

    await expect
      .poll(windowState, { timeout: 30_000 })
      .toEqual({ total: 1, stoppedBuild: [], runningBuild: [] })
    await waitForWebContents(ctx.app, DASHBOARD_PANEL)
    const dashboard = new WebContentsPage(ctx.app, DASHBOARD_PANEL)
    await dashboard.waitFor(
      async () => (await dashboard.isVisible(HOME)) || (await dashboard.isVisible('.chooser-view'))
    )
    const openWindowIds = await evalWithRetry(() =>
      ctx.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .filter((win) => !win.isDestroyed())
          .map((win) => win.id)
      )
    )
    expect(openWindowIds, 'Desktop keeps the window the build was in').toEqual([buildWindowId])
    await expect
      .poll(async () => {
        try {
          await fetch(`http://127.0.0.1:${stoppedPort}/queue`)
          return true
        } catch {
          return false
        }
      })
      .toBe(false)
  })
})

test('Closing the last build window while its build restarts keeps Desktop and the build running in the background @macos', async () => {
  test.setTimeout(180_000)
  await ctx.panel.evaluate(
    `(window.api.runAction(${JSON.stringify(RESTARTED_ID)}, 'launch'), true)`
  )
  await expect
    .poll(windowsHostingRestartedBuild, { timeout: 90_000 })
    .toMatchObject({ restartedBuild: [expect.any(Number)] })
  const [buildWindowId] = (await windowsHostingRestartedBuild()).restartedBuild
  if (buildWindowId === undefined) throw new Error('The restarted build opened no window')

  await test.step('Closing every other window leaves the build window as the only Desktop window', async () => {
    await evalWithRetry(() =>
      ctx.app.evaluate(({ BrowserWindow }, keepId) => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed() && win.id !== keepId) win.close()
        }
      }, buildWindowId)
    )
    await expect
      .poll(windowsHostingRestartedBuild, { timeout: 30_000 })
      .toEqual({ total: 1, restartedBuild: [buildWindowId] })
  })

  const before = await getRunningSessionSnapshot(ctx.app, RESTARTED_ID)
  expect(before, 'the build runs before the restart').not.toBeNull()

  await test.step('Restarting the build closes its window natively while the old ComfyUI stops', async () => {
    expect(await ensureInstallPanelView(ctx.app, RESTARTED_ID)).toBe(true)
    await closeWindowOnceRestartStartsStopping(buildWindowId)
    await ctx.panel.evaluate(
      `(window.api.runAction(${JSON.stringify(RESTARTED_ID)}, 'restart'), true)`
    )
    await expect
      .poll(restartCloseObservation, { timeout: 30_000 })
      .toEqual({ sessionRunning: false, startingMarked: true })
    expect(await windowsHostingRestartedBuild()).toEqual({ total: 0, restartedBuild: [] })
  })

  await test.step('Desktop stays open and the restart starts a new ComfyUI in the background', async () => {
    await expect
      .poll(async () => (await getRunningSessionSnapshot(ctx.app, RESTARTED_ID))?.startedAt ?? 0, {
        timeout: 90_000
      })
      .toBeGreaterThan(before?.startedAt ?? 0)
    await expect.poll(restartedBuildAnswers, { timeout: 30_000 }).toBe(true)
    expect(
      await windowsHostingRestartedBuild(),
      'the restarted build does not reopen a window'
    ).toEqual({ total: 0, restartedBuild: [] })
  })
})
