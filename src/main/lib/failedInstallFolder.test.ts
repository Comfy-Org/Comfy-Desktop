import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FolderNotOwnedError,
  discardFailedInstall,
  findInterruptedRetry,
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

function ownedFolder(folder: string, owner = 'build-1', content = 'first attempt\n'): void {
  writeFile(path.join(folder, INSTALL_MARKER_FILE), owner)
  writeFile(path.join(folder, 'ComfyUI', 'main.py'), content)
}

function mainPy(folder: string): string {
  return fs.readFileSync(path.join(folder, 'ComfyUI', 'main.py'), 'utf-8')
}

function busy(): NodeJS.ErrnoException {
  return Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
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
    ownedFolder(installPath)
    expect(ownsInstallFolder(installPath, 'build-1')).toBe(true)
  })

  it('does not own a folder whose marker names another build, or that has no marker', () => {
    ownedFolder(installPath, 'build-2')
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
    ownedFolder(installPath)

    const setAside = await setAsideFailedInstall(installPath, 'build-1', () => 42)

    expect(setAside).toBe(path.join(root, 'ComfyUI Build.failed-42'))
    expect(fs.existsSync(installPath)).toBe(false)
    expect(mainPy(setAside!)).toBe('first attempt\n')
  })

  it('has nothing to move when the failed install never created its folder', async () => {
    expect(await setAsideFailedInstall(installPath, 'build-1')).toBeNull()
  })

  it('moves an empty folder the install created before it could write its marker', async () => {
    fs.mkdirSync(installPath)

    expect(await setAsideFailedInstall(installPath, 'build-1')).not.toBeNull()
  })

  it('refuses to move a folder another build or the user made', async () => {
    ownedFolder(installPath, 'someone-else')

    await expect(setAsideFailedInstall(installPath, 'build-1')).rejects.toBeInstanceOf(
      FolderNotOwnedError
    )
    expect(mainPy(installPath)).toBe('first attempt\n')
  })

  it('waits out a file that is briefly locked', async () => {
    ownedFolder(installPath)
    const rename = fs.promises.rename.bind(fs.promises)
    vi.spyOn(fs.promises, 'rename')
      .mockRejectedValueOnce(busy())
      .mockImplementation((from, to) => rename(from, to))

    const setAside = await setAsideFailedInstall(installPath, 'build-1')

    expect(mainPy(setAside!)).toBe('first attempt\n')
  })

  it('leaves everything in place when the folder cannot be moved', async () => {
    ownedFolder(installPath)
    vi.spyOn(fs.promises, 'rename').mockRejectedValue(
      Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
    )

    await expect(setAsideFailedInstall(installPath, 'build-1')).rejects.toThrow('EXDEV')
    expect(mainPy(installPath)).toBe('first attempt\n')
  })
})

describe('restoreFailedInstall', () => {
  it('moves what the retry left aside and puts the earlier attempt back, deleting nothing', async () => {
    ownedFolder(installPath)
    const setAside = (await setAsideFailedInstall(installPath, 'build-1', () => 1))!
    ownedFolder(installPath, 'build-1', 'retry\n')

    const leftovers = await restoreFailedInstall(installPath, setAside, () => 2)

    expect(mainPy(installPath)).toBe('first attempt\n')
    expect(fs.existsSync(setAside)).toBe(false)
    expect(leftovers).toBe(path.join(root, 'ComfyUI Build.retry-2'))
    expect(mainPy(leftovers!)).toBe('retry\n')
  })

  it('puts the earlier attempt back when the retry never created the folder', async () => {
    ownedFolder(installPath)
    const setAside = (await setAsideFailedInstall(installPath, 'build-1'))!

    expect(await restoreFailedInstall(installPath, setAside)).toBeNull()
    expect(ownsInstallFolder(installPath, 'build-1')).toBe(true)
  })

  it('keeps both attempts when the retry folder cannot be moved', async () => {
    ownedFolder(installPath)
    const setAside = (await setAsideFailedInstall(installPath, 'build-1'))!
    ownedFolder(installPath, 'build-1', 'retry\n')
    vi.spyOn(fs.promises, 'rename').mockRejectedValue(
      Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
    )

    await expect(restoreFailedInstall(installPath, setAside)).rejects.toThrow('EXDEV')
    expect(mainPy(installPath)).toBe('retry\n')
    expect(mainPy(setAside)).toBe('first attempt\n')
  })
})

describe('discardFailedInstall', () => {
  it('removes the folder, its marker last', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'))
    const removed: string[] = []
    const rm = fs.promises.rm.bind(fs.promises)
    vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
      removed.push(path.basename(String(target)))
      return rm(target, options)
    })

    await discardFailedInstall(path.join(root, 'ComfyUI Build.failed-1'))

    expect(fs.existsSync(path.join(root, 'ComfyUI Build.failed-1'))).toBe(false)
    expect(removed).toEqual(['ComfyUI', 'ComfyUI Build.failed-1'])
  })

  it('does nothing for a folder that is already gone', async () => {
    await expect(discardFailedInstall(path.join(root, 'gone'))).resolves.toBeUndefined()
  })
})

describe('findInterruptedRetry', () => {
  it('finds nothing for a build Try again never touched', () => {
    ownedFolder(installPath)
    expect(findInterruptedRetry(installPath, 'build-1', false)).toEqual({
      restore: null,
      discard: []
    })
  })

  it('puts the newest earlier attempt back and clears the rest when the build is not working', () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-5'))
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'))
    ownedFolder(path.join(root, 'ComfyUI Build.retry-7'))

    expect(findInterruptedRetry(installPath, 'build-1', false)).toEqual({
      restore: path.join(root, 'ComfyUI Build.failed-9'),
      discard: [path.join(root, 'ComfyUI Build.failed-5'), path.join(root, 'ComfyUI Build.retry-7')]
    })
  })

  it('clears every earlier attempt once the build works', () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'))

    expect(findInterruptedRetry(installPath, 'build-1', true)).toEqual({
      restore: null,
      discard: [path.join(root, 'ComfyUI Build.failed-9')]
    })
  })

  it('ignores folders it does not own and names that only look alike', () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'), 'someone-else')
    ownedFolder(path.join(root, 'ComfyUI Build.failed-backup'))
    ownedFolder(path.join(root, 'Other Build.failed-3'))

    expect(findInterruptedRetry(installPath, 'build-1', false)).toEqual({
      restore: null,
      discard: []
    })
  })
})

describe('setAsidePathFor', () => {
  it('names the moved folder after the build folder and the time', () => {
    expect(setAsidePathFor(path.join(root, 'Builds', 'ComfyUI'), 7)).toBe(
      path.join(root, 'Builds', 'ComfyUI.failed-7')
    )
  })
})
