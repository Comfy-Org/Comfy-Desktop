import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import {
  HARDWARE_DROPDOWN,
  pickFromSetupDropdownByText,
  setupDropdownValue
} from './support/chooserHelpers'

const width = 96
const height = 64
const color = 0x3366cc

function imageWorkflow(prefix: string) {
  return {
    version: 0.4,
    last_node_id: 2,
    last_link_id: 1,
    nodes: [
      {
        id: 1,
        type: 'EmptyImage',
        pos: [100, 180],
        size: [270, 160],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }],
        properties: {},
        widgets_values: [width, height, 1, color]
      },
      {
        id: 2,
        type: 'SaveImage',
        pos: [440, 180],
        size: [320, 320],
        flags: {},
        order: 1,
        mode: 0,
        inputs: [{ name: 'images', type: 'IMAGE', link: 1 }],
        outputs: [],
        properties: {},
        widgets_values: [prefix]
      }
    ],
    links: [[1, 1, 0, 2, 0, 'IMAGE']],
    groups: [],
    config: {},
    extra: {}
  }
}

async function installComfyUI({ panel }: AppContext) {
  const consent = '[data-testid="setup-consent-tos"] [role="checkbox"]'
  await panel.waitForVisible(consent)
  expect(await panel.click(consent)).toBe(true)
  if (process.platform === 'win32') {
    expect(await panel.click('[data-testid="setup-change"]')).toBe(true)
    await panel.waitForVisible(`${HARDWARE_DROPDOWN}:not([aria-busy="true"]):enabled`, {
      timeout: 60_000
    })
    expect(await pickFromSetupDropdownByText(panel, HARDWARE_DROPDOWN, 'CPU')).toBe(true)
    await expect.poll(() => setupDropdownValue(panel, HARDWARE_DROPDOWN)).toContain('CPU')
    const save = '[data-testid="config-save-changes"]:enabled'
    await panel.waitForVisible(save, { timeout: 60_000 })
    expect(await panel.click(save)).toBe(true)
  }
  const install =
    '[data-testid="setup-install"]:not([aria-disabled="true"]):not([aria-busy="true"])'
  await panel.waitForVisible(install, { timeout: 60_000 })
  expect(await panel.click(install)).toBe(true)
  await panel.waitForVisible('[data-testid="home-build-installing"]')
}

async function startOnCpuBecauseMacRunnersHaveNoMetal({ panel }: AppContext) {
  const launchArgs = await panel.evaluate<string>(`(async () => {
    const localBuild = async () =>
      (await window.api.getInstallations()).find((build) => build.sourceId !== 'cloud')
    const build = await localBuild()
    await window.api.updateInstallation(build.id, { launchArgs: build.launchArgs + ' --cpu' })
    return (await localBuild()).launchArgs
  })()`)
  expect(launchArgs).toContain('--cpu')
}

async function waitForEditor({ app }: AppContext) {
  const editor = () =>
    app
      .context()
      .pages()
      .find((page) => /^http:\/\/(127\.0\.0\.1|localhost):/.test(page.url()))
  await expect
    .poll(editor, { timeout: 600_000, message: 'ComfyUI opens after installation' })
    .toBeDefined()
  const page = editor()!
  await expect(page.getByTestId('queue-button')).toBeVisible({ timeout: 90_000 })
  return page
}

async function verifySavedImage({ app }: AppContext, filename: string) {
  const image = await app.evaluate(({ nativeImage }, file) => {
    const png = nativeImage.createFromPath(file)
    const bitmap = png.toBitmap()
    const bgra = Buffer.from([0xcc, 0x66, 0x33, 0xff])
    return { ...png.getSize(), expectedPixels: bitmap.equals(Buffer.alloc(bitmap.length, bgra)) }
  }, filename)
  expect(image).toEqual({ width, height, expectedPixels: true })
}

test('a first install can run a workflow and preview the saved image @real-comfy @packaged @sec-editor', async () => {
  test.skip(!!process.env.REAL_COMFY_REUSE_DIR, 'First install requires a fresh profile')
  test.setTimeout(900_000)
  const ctx = await launchApp(undefined, { stayOnHome: true })
  const prefix = `desktop-${randomUUID()}`
  try {
    const editor =
      await test.step('Install ComfyUI from Set up and wait for the editor', async () => {
        await installComfyUI(ctx)
        if (process.platform === 'darwin') await startOnCpuBecauseMacRunnersHaveNoMetal(ctx)
        return waitForEditor(ctx)
      })

    await test.step('Open an Empty Image → Save Image workflow', async () => {
      const templates = editor.locator('[data-dialog-key="global-workflow-template-selector"]')
      const openFile = editor
        .getByTestId('new-tab-start-chips')
        .getByRole('button', { name: 'Open a file' })
      await expect(templates.or(openFile).first()).toBeVisible({ timeout: 30_000 })
      const hasTemplates = await templates.isVisible()
      if (hasTemplates) {
        await templates.getByRole('button', { name: 'Close dialog' }).click()
        await expect(templates).toBeHidden()
      }
      const [chooser] = await Promise.all([
        editor.waitForEvent('filechooser', { timeout: 15_000 }),
        hasTemplates ? editor.keyboard.press('ControlOrMeta+o') : openFile.click()
      ])
      await chooser.setFiles({
        name: 'desktop-image.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(imageWorkflow(prefix)))
      })
      await expect(editor).toHaveTitle(/desktop-image/, { timeout: 15_000 })
      await expect(editor.getByText('Save Image', { exact: true })).toBeVisible()
    })

    const filename =
      await test.step('Click Run and see the preview in completed jobs', async () => {
        const preview = editor.getByRole('img', { name: new RegExp(`^${prefix}_[0-9]+_\\.png$`) })
        await expect(preview).toHaveCount(0)
        await editor.getByTestId('queue-button').click({ timeout: 15_000 })
        await editor.getByTestId('queue-overlay-toggle').click({ timeout: 15_000 })
        await editor
          .getByRole('button', { name: 'Completed', exact: true })
          .click({ timeout: 15_000 })
        await expect(preview).toBeVisible({ timeout: 60_000 })
        await expect(preview).toHaveJSProperty('naturalWidth', width)
        await expect(preview).toHaveJSProperty('naturalHeight', height)
        return (await preview.getAttribute('alt'))!
      })

    await test.step('Decode the same PNG on disk and check its size and color', async () => {
      const outputDir = await ctx.panel.evaluate<string>("window.api.getSetting('outputDir')")
      await verifySavedImage(ctx, path.join(outputDir, filename))
    })
  } finally {
    await ctx.cleanup()
  }
})
