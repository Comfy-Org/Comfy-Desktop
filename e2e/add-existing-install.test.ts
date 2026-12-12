import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtempDisposable, writeFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import type { Installation } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { launchApp } from './launchApp'
import { expectChooserVisible } from './support/chooserHelpers'
import { evalWithRetry } from './support/evalRetry'
import { byTestId, TID } from './support/testIds'

const TRACKED_NAME = 'Pre-Staged Install'
const COMFY_REF = 'v0.3.10'
const TRACK_MODAL = byTestId('track-modal')

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(cwd, '..', 'empty.gitconfig'),
      GIT_AUTHOR_NAME: 'E2E Test',
      GIT_AUTHOR_EMAIL: 'e2e@example.com',
      GIT_COMMITTER_NAME: 'E2E Test',
      GIT_COMMITTER_EMAIL: 'e2e@example.com'
    },
    encoding: 'utf8'
  }).trim()
}

async function stageStandaloneInstall(installPath: string): Promise<string> {
  const comfyuiDir = path.join(installPath, 'ComfyUI')
  await mkdir(comfyuiDir, { recursive: true })
  await mkdir(path.join(installPath, 'standalone-env'))
  await writeFile(path.join(comfyuiDir, 'main.py'), '')
  await writeFile(
    path.join(installPath, 'manifest.json'),
    JSON.stringify({
      comfyui_ref: COMFY_REF,
      version: 'win-cpu-1',
      id: 'win-cpu',
      python_version: '3.12'
    })
  )

  await writeFile(path.join(installPath, 'empty.gitconfig'), '')
  gitIn(comfyuiDir, ['init', '--quiet', '--initial-branch=main'])
  gitIn(comfyuiDir, ['add', 'main.py'])
  gitIn(comfyuiDir, ['commit', '--quiet', '-m', 'staged commit'])
  return gitIn(comfyuiDir, ['rev-parse', 'HEAD'])
}

for (const { selection, subdir } of [
  { selection: 'the install root', subdir: '' },
  { selection: 'the nested ComfyUI folder', subdir: 'ComfyUI' }
]) {
  test(`Add Existing registers the standalone build from ${selection} @windows @macos @linux`, async () => {
    await using root = await mkdtempDisposable(path.join(os.tmpdir(), 'comfy-add-existing-'))
    const installPath = path.join(root.path, 'standalone')
    const pickedPath = path.join(installPath, subdir)
    const commit = await stageStandaloneInstall(installPath)
    const { app, panel, cleanup } = await launchApp({
      profileDir: path.join(root.path, 'profile'),
      settings: { firstUseCompleted: true, telemetryEnabled: false }
    })
    try {
      await evalWithRetry(() =>
        app.evaluate(({ dialog }, dirPath) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dirPath] })
        }, pickedPath)
      )

      await expectChooserVisible(panel)
      expect(await panel.click(byTestId('build-actions-menu-trigger'))).toBe(true)
      await panel.waitForVisible(byTestId('build-actions-add-existing'))
      expect(await panel.click(byTestId('build-actions-add-existing'))).toBe(true)
      await panel.waitForVisible(TRACK_MODAL)
      expect(await panel.exists('.track-save:disabled')).toBe(true)

      expect(await panel.click(byTestId(TID.trackBrowse))).toBe(true)
      await expect.poll(() => panel.textOf('.track-location .config-path-open')).toBe(pickedPath)
      await expect
        .poll(() => panel.allText('.track-summary-value'), { timeout: 15_000 })
        .toContain(COMFY_REF)
      expect(await panel.textOf(`${TRACK_MODAL} .ui-select-label`)).toBe('Standalone')

      await panel.fill('#track-name', TRACKED_NAME)
      await panel.waitForVisible('.track-save:enabled')
      expect(await panel.click('.track-save')).toBe(true)
      await expect.poll(() => panel.exists(TRACK_MODAL)).toBe(false)
      await expectChooserVisible(panel)

      const installs = await panel.evaluate<Installation[]>('window.api.getInstallations()')
      const tracked = installs.filter((install) => install.installPath === installPath)
      expect(tracked).toMatchObject([
        {
          name: TRACKED_NAME,
          sourceId: 'standalone',
          status: 'installed',
          comfyVersion: { commit },
          version: `${COMFY_REF} (${commit.slice(0, 7)})`
        }
      ])

      const tile = byTestId(TID.dashboardTile(tracked[0]!.id))
      await panel.waitForVisible(tile)
      expect(await panel.textOf(`${tile} .chooser-tile-name`)).toBe(TRACKED_NAME)
    } finally {
      await cleanup()
    }
  })
}
