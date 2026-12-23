import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import {
  isPopupVisible,
  systemModalPage,
  WebContentsPage,
  waitForWebContents
} from './support/cdpPages'
import { clickInstallTile, expectChooserVisible, pickFromTitleMenu } from './support/chooserHelpers'
import { getLiveDownloadsTrayState } from './support/devHooks'

test('Keep an export downloading after dismissing Close window and Quit Comfy @macos @windows @linux', async () => {
  let ctx: AppContext | undefined
  const filename = 'preview-images.zip'
  const bytes = Buffer.alloc(8192, 42)
  const finish = Promise.withResolvers<void>()
  let requested = false
  const server = createServer(async (request, response) => {
    if (request.url !== '/api/view?type=temp') {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<a id="download" href="/api/view?type=temp" download>Download</a>')
      return
    }
    requested = true
    response.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': bytes.length
    })
    response.write(bytes.subarray(0, 4096))
    await finish.promise
    response.end(bytes.subarray(4096))
  })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const remoteUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    const name = 'Download fixture'
    ctx = await launchApp({
      settings: {
        firstUseCompleted: true,
        confirmBeforeClosingWindow: false,
        openComfyInNewWindow: false,
        telemetryEnabled: false
      },
      installations: [
        {
          id: 'inst-download-fixture',
          name,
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
    const { app, panel, titleBar } = ctx
    const downloads = path.join(ctx.homeDir, 'Downloads')
    await mkdir(downloads, { recursive: true })
    const destination = path.join(downloads, filename)
    await expectChooserVisible(panel)
    await clickInstallTile(panel, name)
    await waitForWebContents(app, remoteUrl, 60_000)
    await app.evaluate(
      ({ app, dialog }, paths) => {
        app.setPath('downloads', paths.downloads)
        dialog.showSaveDialogSync = () => paths.destination
      },
      { downloads, destination }
    )
    const page = new WebContentsPage(app, remoteUrl)
    await page.waitForVisible('#download')
    expect(await page.click('#download')).toBe(true)
    await expect.poll(() => requested).toBe(true)
    await expect
      .poll(() => getLiveDownloadsTrayState(app))
      .toMatchObject({
        active: [{ filename }],
        recent: []
      })

    const modal = systemModalPage(app)
    const visible = () => isPopupVisible(app, 'comfySystemModal.html')
    for (const command of ['Close window', 'Quit Comfy']) {
      await pickFromTitleMenu(app, titleBar, command)
      await expect.poll(visible).toBe(true)
      expect(await modal.textOf('[role="alertdialog"]')).toContain(filename)
      const keep = '[data-testid="base-alert-secondary"]'
      expect(await modal.textOf(keep)).toBe('Keep downloading')
      expect(
        await modal.click(
          command === 'Close window' ? keep : '[data-testid="base-alert-close-icon"]'
        )
      ).toBe(true)
      await expect.poll(visible).toBe(false)
    }

    finish.resolve()
    await expect.poll(async () => (await getLiveDownloadsTrayState(app)).active).toEqual([])
    expect(await readFile(destination)).toEqual(bytes)
  } finally {
    finish.resolve()
    server.close()
    server.closeAllConnections()
    await ctx?.cleanup()
  }
})
