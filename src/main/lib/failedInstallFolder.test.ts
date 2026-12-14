import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FolderNotOwnedError,
  discardFailedInstall,
  findSetAsideFailedInstalls,
  ownsInstallFolder,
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

  it('keeps both attempts when two retries start within the same millisecond', async () => {
    ownedFolder(installPath)
    const first = await setAsideFailedInstall(installPath, 'build-1', () => 42)
    ownedFolder(installPath, 'build-1', 'second attempt')
    const second = await setAsideFailedInstall(installPath, 'build-1', () => 42)
    expect(mainPy(first!)).toBe('first attempt\n')
    expect(mainPy(second!)).toBe('second attempt')
  })

  it('has nothing to move when the failed install never created its folder', async () => {
    expect(await setAsideFailedInstall(installPath, 'build-1')).toBeNull()
  })

  it('leaves an empty folder where it is for the next install to use', async () => {
    fs.mkdirSync(installPath)

    expect(await setAsideFailedInstall(installPath, 'build-1')).toBeNull()
    expect(fs.readdirSync(root)).toEqual(['ComfyUI Build'])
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

  it('removes everything it can past a locked entry, and keeps the marker so the folder is still found', async () => {
    const folder = path.join(root, 'ComfyUI Build.failed-1')
    ownedFolder(folder)
    writeFile(path.join(folder, 'python', 'python.exe'), 'interpreter\n')
    writeFile(path.join(folder, 'venv', 'pyvenv.cfg'), 'home = python\n')
    const rm = fs.promises.rm.bind(fs.promises)
    vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
      if (path.basename(String(target)) === 'python') throw busy()
      return rm(target, options)
    })

    await expect(discardFailedInstall(folder)).rejects.toBeInstanceOf(AggregateError)

    expect(fs.readdirSync(folder).sort()).toEqual([INSTALL_MARKER_FILE, 'python'].sort())
    expect(await findSetAsideFailedInstalls(installPath, 'build-1')).toEqual([folder])
  })
})

describe('findSetAsideFailedInstalls', () => {
  it('finds nothing for a build Try again never touched', async () => {
    ownedFolder(installPath)
    expect(await findSetAsideFailedInstalls(installPath, 'build-1')).toEqual([])
  })

  it('finds every earlier attempt moved aside for the build, and never the build folder', async () => {
    ownedFolder(installPath)
    ownedFolder(path.join(root, 'ComfyUI Build.failed-5'))
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'))

    expect((await findSetAsideFailedInstalls(installPath, 'build-1')).sort()).toEqual([
      path.join(root, 'ComfyUI Build.failed-5'),
      path.join(root, 'ComfyUI Build.failed-9')
    ])
  })

  it('still finds an earlier attempt that was only partly deleted', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'))
    fs.rmSync(path.join(root, 'ComfyUI Build.failed-9', 'ComfyUI'), { recursive: true })

    expect(await findSetAsideFailedInstalls(installPath, 'build-1')).toEqual([
      path.join(root, 'ComfyUI Build.failed-9')
    ])
  })

  it('ignores folders it does not own and names that only look alike', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-9'), 'someone-else')
    ownedFolder(path.join(root, 'ComfyUI Build.failed-backup'))
    ownedFolder(path.join(root, 'Other Build.failed-3'))

    expect(await findSetAsideFailedInstalls(installPath, 'build-1')).toEqual([])
  })

  it('never treats a link to the current build as an old attempt', async () => {
    ownedFolder(installPath)
    fs.symlinkSync(installPath, setAsidePathFor(installPath, 1), 'junction')

    expect(await findSetAsideFailedInstalls(installPath, 'build-1')).toEqual([])
  })

  it('finds nothing for a build with no folder of its own', async () => {
    expect(await findSetAsideFailedInstalls('', 'build-1')).toEqual([])
    expect(await findSetAsideFailedInstalls(undefined, 'build-1')).toEqual([])
  })
})

describe('setAsidePathFor', () => {
  it('names the moved folder after the build folder and the time', () => {
    expect(setAsidePathFor(path.join(root, 'Builds', 'ComfyUI'), 7)).toBe(
      path.join(root, 'Builds', 'ComfyUI.failed-7')
    )
  })
})
