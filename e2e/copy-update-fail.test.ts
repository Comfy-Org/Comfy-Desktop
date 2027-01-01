import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { expectChooserVisible } from './support/chooserHelpers'
import { closeTitlePopupIfOpen, titlePopupPage, waitForWebContents } from './support/cdpPages'
import { evalWithRetry } from './support/evalRetry'
import { byTestId, TID } from './support/testIds'

let ctx: AppContext
let sourcePath: string
let destPath: string | undefined

const SOURCE_ID = 'inst-copy-update-fail-source'
const SOURCE_NAME = 'Copy-Update Fail Source'
const COPY_NAME = 'Copy-Update Fail Destination'
const MARKER_FILENAME = '.comfyui-desktop-2'

interface InstallationLike {
  id: string
  name: string
  installPath?: string
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  sourcePath = await mkdtemp(path.join(os.tmpdir(), 'comfyui-launcher-copy-update-fail-e2e-'))
  await mkdir(sourcePath, { recursive: true })
  await writeFile(path.join(sourcePath, MARKER_FILENAME), SOURCE_ID)
  const comfyuiDir = path.join(sourcePath, 'ComfyUI')
  await mkdir(comfyuiDir, { recursive: true })
  execFileSync('git', ['init', '--quiet', comfyuiDir], { stdio: 'ignore' })

  ctx = await launchApp({
    settings: { firstUseCompleted: true, telemetryEnabled: false },
    installations: [
      {
        id: SOURCE_ID,
        name: SOURCE_NAME,
        installPath: sourcePath,
        sourceId: 'standalone',
        status: 'installed',
        updateChannel: 'stable',
        comfyVersion: { commit: 'a'.repeat(40), baseTag: 'v0.1.0', commitsAhead: 0 },
        releaseTag: 'v0.1.0',
        variant: 'cpu',
        pythonVersion: '3.12'
      }
    ]
  })
  await expectChooserVisible(ctx.panel)
})

test.afterAll(async () => {
  try {
    await ctx?.cleanup()
  } finally {
    try {
      if (destPath) await rm(destPath, { recursive: true, force: true })
    } finally {
      if (sourcePath) await rm(sourcePath, { recursive: true, force: true })
    }
  }
})

test('copy-update keeps the new install when the chained update fails @real-comfy', async () => {
  test.setTimeout(120_000)

  await ctx.panel.evaluate<void>(
    `window.api.openInstancePicker({ installationId: ${JSON.stringify(SOURCE_ID)}, initialTab: 'update' })`
  )
  await waitForWebContents(ctx.app, 'comfyTitlePopup.html')
  const popup = titlePopupPage(ctx.app)

  const updateMenu = byTestId(TID.buildOverviewUpdateMenu)
  await popup.waitForVisible(updateMenu, { timeout: 30_000 })
  expect(await popup.click(updateMenu)).toBe(true)
  const copyUpdateButton = byTestId(TID.updateActionButton('copy-update'))
  await popup.waitForVisible(copyUpdateButton, { timeout: 30_000 })
  await popup.waitFor(
    () =>
      popup.evaluate<boolean>(
        `(() => { const el = document.querySelector(${JSON.stringify(copyUpdateButton)}); return !!el && !el.hasAttribute('data-disabled') })()`
      ),
    { timeout: 30_000, message: 'copy-update menu item never became enabled' }
  )
  expect(await popup.click(copyUpdateButton)).toBe(true)

  const promptInput = byTestId(TID.basePromptInput)
  await popup.waitForVisible(promptInput, { timeout: 10_000 })
  await popup.evaluate<void>(`(() => {
    const el = document.querySelector(${JSON.stringify(promptInput)})
    el.value = ${JSON.stringify(COPY_NAME)}
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  expect(await popup.click(byTestId(TID.basePromptAction))).toBe(true)

  const confirmSelector = `${byTestId(TID.modalConfirm)}, ${byTestId(TID.baseAlertAction)}`
  const copyRegistered = async (): Promise<boolean> => {
    const installs = await ctx.panel.evaluate<InstallationLike[]>('window.api.getInstallations()')
    return installs.some((i) => i.id !== SOURCE_ID && i.name === COPY_NAME)
  }
  const confirmDeadline = Date.now() + 30_000
  while (Date.now() < confirmDeadline) {
    if (await popup.isVisible(confirmSelector).catch(() => false)) {
      if (await popup.click(confirmSelector)) break
    } else if (await copyRegistered()) {
      break
    }
    await new Promise((r) => setTimeout(r, 250))
  }

  let installations: InstallationLike[] = []
  await expect
    .poll(
      async () => {
        installations = await ctx.panel.evaluate<InstallationLike[]>(
          'window.api.getInstallations()'
        )
        return installations.some((i) => i.id !== SOURCE_ID && i.name === COPY_NAME)
      },
      { timeout: 60_000, intervals: [250, 500, 1_000] }
    )
    .toBe(true)

  const newEntry = installations.find((i) => i.id !== SOURCE_ID && i.name === COPY_NAME)
  expect(newEntry, 'new install id missing from registry after copy-update failure').toBeDefined()
  expect(newEntry?.installPath, 'new install must carry an installPath').toBeTruthy()
  const newId = newEntry!.id

  destPath = newEntry!.installPath!
  expect(await pathExists(destPath), `destination dir ${destPath} missing after copy-update`).toBe(
    true
  )
  const destMarker = await readFile(path.join(destPath, MARKER_FILENAME), 'utf8')
  expect(destMarker, 'destination marker should carry the new install id').toBe(newId)

  expect(await pathExists(sourcePath)).toBe(true)
  const sourceMarker = await readFile(path.join(sourcePath, MARKER_FILENAME), 'utf8')
  expect(sourceMarker).toBe(SOURCE_ID)

  const logsDir = await evalWithRetry(() => ctx.app.evaluate(({ app }) => app.getPath('logs')))
  const appLogPath = path.join(logsDir, 'app.log')
  await expect
    .poll(
      async () => {
        try {
          return await readFile(appLogPath, 'utf8')
        } catch {
          return ''
        }
      },
      { timeout: 30_000, intervals: [250, 500, 1_000] }
    )
    .toContain('retry the update from the new installation')
  const logText = await readFile(appLogPath, 'utf8')
  expect(logText, `app.log never carried the update-failure marker`).toMatch(/Update/)

  await closeTitlePopupIfOpen(ctx.app)
})
