import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FolderNotOwnedError,
  discardFailedInstall,
  ownsInstallFolder,
  restoreFailedInstall,
  setAsideFailedInstall,
  setAsidePathFor
} from './failedInstallFolder'
import { INSTALL_MARKER_FILE } from './installMarker'

let root: string
let installPath: string

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

function failedInstall(owner = 'build-1'): void {
  writeFile(path.join(installPath, INSTALL_MARKER_FILE), owner)
  writeFile(path.join(installPath, 'ComfyUI', 'main.py'), 'first attempt\n')
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'failed-install-')))
  installPath = path.join(root, 'ComfyUI Build')
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('ownsInstallFolder', () => {
  it('owns a folder whose marker names the build', () => {
    failedInstall('build-1')
    expect(ownsInstallFolder(installPath, 'build-1')).toBe(true)
  })

  it('does not own a folder whose marker names another build, or that has no marker', () => {
    failedInstall('build-2')
    expect(ownsInstallFolder(installPath, 'build-1')).toBe(false)
    fs.rmSync(path.join(installPath, INSTALL_MARKER_FILE))
    expect(ownsInstallFolder(installPath, 'build-2')).toBe(false)
  })

  it('does not own a missing or empty path', () => {
    expect(ownsInstallFolder(installPath, 'build-1')).toBe(false)
    expect(ownsInstallFolder('', 'build-1')).toBe(false)
    expect(ownsInstallFolder(undefined, 'build-1')).toBe(false)
  })
})

describe('setAsideFailedInstall', () => {
  it('moves the failed install next to itself and leaves the build path free', async () => {
    failedInstall()

    const setAside = await setAsideFailedInstall(installPath, 'build-1', () => 42)

    expect(setAside).toBe(path.join(root, 'ComfyUI Build.failed-42'))
    expect(fs.existsSync(installPath)).toBe(false)
    expect(fs.readFileSync(path.join(setAside!, 'ComfyUI', 'main.py'), 'utf-8')).toBe(
      'first attempt\n'
    )
  })

  it('has nothing to move when the failed install never created its folder', async () => {
    expect(await setAsideFailedInstall(installPath, 'build-1')).toBeNull()
  })

  it('refuses to move a folder another build or the user made', async () => {
    failedInstall('someone-else')

    await expect(setAsideFailedInstall(installPath, 'build-1')).rejects.toBeInstanceOf(
      FolderNotOwnedError
    )
    expect(fs.existsSync(path.join(installPath, 'ComfyUI', 'main.py'))).toBe(true)
  })

  it('leaves everything in place when the folder cannot be moved', async () => {
    failedInstall()
    vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(
      Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    )

    await expect(setAsideFailedInstall(installPath, 'build-1')).rejects.toThrow('EBUSY')
    expect(fs.existsSync(path.join(installPath, 'ComfyUI', 'main.py'))).toBe(true)
  })
})

describe('restoreFailedInstall', () => {
  it('replaces what the retry left with the earlier attempt', async () => {
    failedInstall()
    const setAside = (await setAsideFailedInstall(installPath, 'build-1'))!
    writeFile(path.join(installPath, 'half-done.txt'), 'retry\n')

    await restoreFailedInstall(installPath, setAside)

    expect(fs.existsSync(setAside)).toBe(false)
    expect(fs.existsSync(path.join(installPath, 'half-done.txt'))).toBe(false)
    expect(fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf-8')).toBe(
      'first attempt\n'
    )
  })

  it('puts the earlier attempt back when the retry never created the folder', async () => {
    failedInstall()
    const setAside = (await setAsideFailedInstall(installPath, 'build-1'))!

    await restoreFailedInstall(installPath, setAside)

    expect(ownsInstallFolder(installPath, 'build-1')).toBe(true)
  })
})

describe('discardFailedInstall', () => {
  it('removes the earlier attempt once it is no longer needed', async () => {
    failedInstall()
    const setAside = (await setAsideFailedInstall(installPath, 'build-1'))!

    await discardFailedInstall(setAside)

    expect(fs.existsSync(setAside)).toBe(false)
  })
})

describe('setAsidePathFor', () => {
  it('names the moved folder after the build folder and the time', () => {
    expect(setAsidePathFor(path.join(root, 'Builds', 'ComfyUI'), 7)).toBe(
      path.join(root, 'Builds', 'ComfyUI.failed-7')
    )
  })
})
