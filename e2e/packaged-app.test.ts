import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { launchApp } from './launchApp'
import { installedDesktopExecutable } from './support/electronHarness'

async function expectedVersion() {
  const releaseTag = process.env['RELEASE_TAG']
  if (releaseTag) return releaseTag.replace(/^v/, '')
  return (JSON.parse(await readFile('package.json', 'utf8')) as { version: string }).version
}

test('the installed app opens Set up with the runtime it ships @packaged', async () => {
  const executable = installedDesktopExecutable()
  if (!executable) throw new Error('Set DESKTOP_EXECUTABLE to the installed Comfy Desktop')
  const version = await expectedVersion()
  const ctx = await launchApp(undefined, { stayOnHome: true })
  try {
    await test.step('The running process is the installed build of this version', async () => {
      const running = await ctx.app.evaluate(({ app }) => ({
        isPackaged: app.isPackaged,
        version: app.getVersion(),
        executable: app.getPath('exe')
      }))
      expect(running).toMatchObject({ isPackaged: true, version })
      expect(await realpath(running.executable)).toBe(await realpath(executable))
      expect(await ctx.panel.evaluate("window.api.getSetting('homeTourDone')")).toBe(true)
    })

    await test.step('Set up offers Install', async () => {
      await ctx.panel.waitForVisible('[data-testid="setup-screen"]')
      await ctx.panel.waitForVisible('[data-testid="setup-install"]')
    })

    await test.step('The bundled Python serves git operations', async () => {
      const logs = await ctx.app.evaluate(({ app }) => app.getPath('logs'))
      await expect
        .poll(() => readFile(path.join(logs, 'app.log'), 'utf8').catch(() => ''), {
          timeout: 60_000,
          message: 'Desktop configured the Python runtime inside the package'
        })
        .toContain('Using bootstrap pygit2 for git operations (default)')
    })
  } finally {
    await ctx.cleanup()
  }
})
