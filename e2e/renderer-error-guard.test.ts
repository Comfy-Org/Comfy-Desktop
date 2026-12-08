import { expect, test } from '@playwright/test'
import { launchLauncherApp, type LauncherAppHandle } from './support/electronHarness'
import { panelPage, waitForWebContents } from './support/cdpPages'

const PROBE = 'renderer-guard-probe'

async function breakThePanel(handle: LauncherAppHandle): Promise<void> {
  await waitForWebContents(handle.application, 'panel.html')
  const panel = panelPage(handle.application)
  await panel.waitForSelector('.panel-shell', { timeout: 30_000 })
  await panel.evaluate(`(() => {
    setTimeout(() => { throw new Error('${PROBE}: thrown by the test') })
    const script = document.createElement('script')
    script.type = 'module'
    script.src = new URL('./${PROBE}-missing-module.js', location.href).href
    document.head.append(script)
  })()`)
}

async function expectBothProbesRecorded(handle: LauncherAppHandle): Promise<void> {
  await expect
    .poll(() => handle.rendererErrors().map(({ message }) => message), { timeout: 15_000 })
    .toEqual(
      expect.arrayContaining([
        expect.stringMatching(new RegExp(`^uncaught error in .*panel\\.html: .*${PROBE}: thrown`)),
        expect.stringMatching(new RegExp(`^script .*${PROBE}-missing-module\\.js$`))
      ])
    )
}

test.describe('Renderer error guard', () => {
  test('records an uncaught panel error and a missing panel module @macos @windows @linux', async () => {
    const reason = 'this test breaks the panel on purpose to prove the guard sees it'
    const handle = await launchLauncherApp({
      rendererErrorExemptions: [{ match: new RegExp(PROBE), reason }]
    })
    try {
      await breakThePanel(handle)
      await expectBothProbesRecorded(handle)
      expect(handle.rendererErrors().every((entry) => entry.exemptedBecause === reason)).toBe(true)
    } finally {
      await handle.cleanup()
    }
  })

  test('fails the test when the panel breaks @macos @windows @linux', async () => {
    const handle = await launchLauncherApp()
    try {
      await breakThePanel(handle)
      await expectBothProbesRecorded(handle)
    } finally {
      await handle.cleanup()
    }
    expect(test.info().errors.map(({ message }) => message)).toEqual([
      expect.stringContaining("The app's renderer broke during this test (2)")
    ])
    test.fail(true, 'the guard reported both renderer errors at cleanup')
  })
})
