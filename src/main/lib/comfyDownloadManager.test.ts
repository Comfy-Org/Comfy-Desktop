import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import os from 'os'
import fs from 'fs'
import path from 'path'
import * as settings from '../settings'
import { ALLOWED_EXTENSIONS } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import { areModelsPresent, buildExistenceCandidates } from './modelDownloadPaths'
import type * as ComfyDownloadManager from './comfyDownloadManager'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'home') return os.homedir()
      return path.join(os.tmpdir(), 'comfyui-desktop-2-test')
    }
  },
  BrowserWindow: Object.assign(class {}, { getAllWindows: () => [] }),
  dialog: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {}
}))

const resolveRedirectsMock = vi.hoisted(() =>
  vi.fn(async ({ url }: { url: string }) => ({ ok: true as const, url, sendCredentials: true }))
)
vi.mock('./redirectResolver', () => ({ resolveRedirects: resolveRedirectsMock }))

let hasValidExtension: (filename: string) => boolean
let isPathContained: (filePath: string, baseDir: string) => boolean
let sanitizeAssetFilename: (filename: string, outputDir: string) => string | null
let resolveAssetSavePath: (
  currentSavePath: string,
  serverName: string,
  outputDir: string
) => string | null
let parseContentDispositionFilename: (header: string | null) => string | null
let buildSaveDialogFilters: (suggestedName: string) => Electron.FileFilter[]
let mod: typeof ComfyDownloadManager

beforeAll(async () => {
  mod = await import('./comfyDownloadManager')
  hasValidExtension = mod.hasValidExtension
  isPathContained = mod.isPathContained
  sanitizeAssetFilename = mod.sanitizeAssetFilename
  resolveAssetSavePath = mod.resolveAssetSavePath
  parseContentDispositionFilename = mod.parseContentDispositionFilename
  buildSaveDialogFilters = mod.buildSaveDialogFilters
})

describe('buildExistenceCandidates', () => {
  it('uses only the destination when there is no install context', () => {
    const candidates = buildExistenceCandidates(null, '/shared', 'loras', 'x.safetensors')
    expect(candidates).toEqual([path.join('/shared', 'loras', 'x.safetensors')])
  })

  it('probes every model root for the folder type', () => {
    const ctx = {
      downloadBaseDir: '/install/models',
      modelRoots: ['/install/models', '/external'],
      extraPaths: []
    }
    const candidates = buildExistenceCandidates(ctx, '/install/models', 'loras', 'x.safetensors')
    expect(candidates).toContain(path.join('/install/models', 'loras', 'x.safetensors'))
    expect(candidates).toContain(path.join('/external', 'loras', 'x.safetensors'))
    expect(candidates).not.toContain(path.join('/shared', 'loras', 'x.safetensors'))
  })

  it('probes arbitrarily-mapped extra_model_paths dirs for the type', () => {
    const ctx = {
      downloadBaseDir: '/install/models',
      modelRoots: ['/install/models'],
      extraPaths: [
        {
          section: 's',
          basePath: null,
          type: 'loras',
          rawType: 'loras',
          dir: '/custom/somedir/myname',
          isDefault: false
        },
        {
          section: 's',
          basePath: null,
          type: 'checkpoints',
          rawType: 'checkpoints',
          dir: '/custom/cp',
          isDefault: false
        }
      ]
    }
    const candidates = buildExistenceCandidates(ctx, '/install/models', 'loras', 'x.safetensors')
    expect(candidates).toContain(path.join('/custom/somedir/myname', 'x.safetensors'))
    expect(candidates).not.toContain(path.join('/custom/cp', 'x.safetensors'))
  })

  it('probes a model root for both controlnet/ and its t2i_adapter/ alternate', () => {
    const ctx = {
      downloadBaseDir: '/install/models',
      modelRoots: ['/install/models'],
      extraPaths: []
    }
    const candidates = buildExistenceCandidates(
      ctx,
      '/install/models',
      'controlnet',
      'x.safetensors'
    )
    expect(candidates).toContain(path.join('/install/models', 'controlnet', 'x.safetensors'))
    expect(candidates).toContain(path.join('/install/models', 't2i_adapter', 'x.safetensors'))
  })

  it('matches legacy folder aliases (clip → text_encoders)', () => {
    const ctx = {
      downloadBaseDir: '/install/models',
      modelRoots: ['/install/models'],
      extraPaths: [
        {
          section: 's',
          basePath: null,
          type: 'text_encoders',
          rawType: 'clip',
          dir: '/custom/clip',
          isDefault: false
        }
      ]
    }
    const candidates = buildExistenceCandidates(ctx, '/install/models', 'clip', 'x.safetensors')
    expect(candidates).toContain(path.join('/custom/clip', 'x.safetensors'))
  })

  it('appends a nested directory remainder when probing extra dirs', () => {
    const ctx = {
      downloadBaseDir: '/install/models',
      modelRoots: ['/install/models'],
      extraPaths: [
        {
          section: 's',
          basePath: null,
          type: 'loras',
          rawType: 'loras',
          dir: '/custom/loras',
          isDefault: false
        }
      ]
    }
    const candidates = buildExistenceCandidates(
      ctx,
      '/install/models',
      'loras/sub',
      'x.safetensors'
    )
    expect(candidates).toContain(path.join('/custom/loras', 'sub', 'x.safetensors'))
  })
})

describe('ALLOWED_EXTENSIONS', () => {
  const requiredExtensions = ['.safetensors', '.sft', '.ckpt', '.pth', '.pt']

  it.each(requiredExtensions)('includes %s', (ext) => {
    expect(ALLOWED_EXTENSIONS).toContain(ext)
  })
})

describe('hasValidExtension', () => {
  it.each(['model.safetensors', 'model.sft', 'model.ckpt', 'model.pth', 'model.pt'])(
    'returns true for %s',
    (filename) => {
      expect(hasValidExtension(filename)).toBe(true)
    }
  )

  it('is case-insensitive', () => {
    expect(hasValidExtension('model.SafeTensors')).toBe(true)
  })

  it('returns false for disallowed extensions', () => {
    expect(hasValidExtension('script.py')).toBe(false)
    expect(hasValidExtension('archive.zip')).toBe(false)
  })
})

describe('isPathContained', () => {
  it('returns true when file is inside base directory', () => {
    expect(isPathContained('/models/stable-diffusion/model.sft', '/models')).toBe(true)
  })

  it('returns true when file is inside a filesystem root', () => {
    const root = path.parse(path.resolve('/output')).root
    expect(isPathContained(path.join(root, 'output', 'image.png'), root)).toBe(true)
  })

  it('returns false when file is outside base directory', () => {
    expect(isPathContained('/other/model.sft', '/models')).toBe(false)
  })

  it('returns false for the base directory itself and sibling prefixes', () => {
    expect(isPathContained('/models', '/models')).toBe(false)
    expect(isPathContained('/models-other/model.sft', '/models')).toBe(false)
  })
})

describe('sanitizeAssetFilename', () => {
  const outputDir = process.platform === 'win32' ? 'C:\\output' : '/output'

  it('returns simple filenames unchanged', () => {
    expect(sanitizeAssetFilename('image.png', outputDir)).toBe('image.png')
  })

  it('allows subfolder paths', () => {
    expect(sanitizeAssetFilename('myimages/output.png', outputDir)).toBe('myimages/output.png')
  })

  it('allows paths inside a filesystem-root output directory', () => {
    const root = path.parse(path.resolve('/output')).root
    expect(sanitizeAssetFilename('output/image.png', root)).toBe('output/image.png')
  })

  it.each(['C:/outside.png', 'C:outside.png', '//?/C:/outside.png', '//./C:/outside.png'])(
    'rejects Windows drive-qualified and device path %s',
    (filename) => {
      const root = path.parse(path.resolve('/output')).root
      expect(sanitizeAssetFilename(filename, root)).toBeNull()
    }
  )

  it.each(['../../etc/passwd', '../secret.txt', 'a/../../b/file.png'])(
    'rejects path traversal in %s',
    (filename) => {
      expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
    }
  )

  it.each(['/absolute/path.png', '///triple.png', '\\root-relative.png', '\\\\server\\file.png'])(
    'rejects absolute path %s',
    (filename) => {
      expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
    }
  )

  it('rejects traversal with backslash separators', () => {
    expect(sanitizeAssetFilename('..\\..\\etc\\passwd', outputDir)).toBeNull()
  })

  it('strips dot segments', () => {
    expect(sanitizeAssetFilename('./file.png', outputDir)).toBe('file.png')
    expect(sanitizeAssetFilename('a/./b/file.png', outputDir)).toBe('a/b/file.png')
  })

  it('normalises backslashes', () => {
    expect(sanitizeAssetFilename('sub\\dir\\file.png', outputDir)).toBe('sub/dir/file.png')
  })

  it('returns null for empty or whitespace filenames', () => {
    expect(sanitizeAssetFilename('', outputDir)).toBeNull()
    expect(sanitizeAssetFilename('   ', outputDir)).toBeNull()
  })

  it('returns null for filenames that resolve to nothing after sanitisation', () => {
    expect(sanitizeAssetFilename('..', outputDir)).toBeNull()
    expect(sanitizeAssetFilename('../..', outputDir)).toBeNull()
    expect(sanitizeAssetFilename('.', outputDir)).toBeNull()
  })

  it.each(['file.png:evil', 'sub/file.png:evil', 'file.png:Zone.Identifier'])(
    'rejects NTFS alternate data stream %s',
    (filename) => {
      expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
    }
  )

  it.each(['CON', 'NUL.png', 'aux.txt', 'COM1.mp4', 'lpt9', 'sub/nul.png'])(
    'rejects Windows reserved device name %s',
    (filename) => {
      expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
    }
  )

  it.each(['name.png.', 'name.png ', 'trailing./file.png', 'trailing /file.png'])(
    'rejects trailing dot/space alias %s',
    (filename) => {
      expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
    }
  )

  it.each([
    'file<x>.png',
    'file|pipe.png',
    'file?.png',
    'file*.png',
    'file"quote.png',
    'file\u0001.png'
  ])('rejects Windows-invalid character in %s', (filename) => {
    expect(sanitizeAssetFilename(filename, outputDir)).toBeNull()
  })

  it('does not treat reserved-name prefixes as reserved', () => {
    expect(sanitizeAssetFilename('console.png', outputDir)).toBe('console.png')
    expect(sanitizeAssetFilename('nullable.txt', outputDir)).toBe('nullable.txt')
    expect(sanitizeAssetFilename('com10.mp4', outputDir)).toBe('com10.mp4')
  })
})

describe('resolveAssetSavePath', () => {
  const outputDir = path.resolve('/output')

  it('preserves the requested subfolder when the server supplies a basename', () => {
    expect(
      resolveAssetSavePath(
        path.join(outputDir, 'video', 'ltx', 'remote-name.mp4'),
        'display-name.mp4',
        outputDir
      )
    ).toBe(path.join(outputDir, 'video', 'ltx', 'display-name.mp4'))
  })

  it('does not duplicate a requested subfolder included in the server name', () => {
    expect(
      resolveAssetSavePath(
        path.join(outputDir, 'images', 'remote-name.png'),
        'images/display-name.png',
        outputDir
      )
    ).toBe(path.join(outputDir, 'images', 'display-name.png'))
  })

  it('preserves a server-provided subfolder when none was requested', () => {
    expect(
      resolveAssetSavePath(
        path.join(outputDir, 'remote-name.png'),
        'images/display-name.png',
        outputDir
      )
    ).toBe(path.join(outputDir, 'images', 'display-name.png'))
  })

  it.each([
    '../../../../outside.mp4',
    '/outside.mp4',
    '\\outside.mp4',
    'C:\\outside.mp4',
    'C:outside.mp4',
    '\\\\server\\share\\outside.mp4',
    '\\\\?\\C:\\outside.mp4',
    '\\\\.\\C:\\outside.mp4'
  ])('rejects unsafe nested server path %s', (serverName) => {
    expect(
      resolveAssetSavePath(
        path.join(outputDir, 'video', 'ltx', 'remote-name.mp4'),
        serverName,
        outputDir
      )
    ).toBeNull()
  })

  it('rejects a current save path outside the output directory', () => {
    expect(
      resolveAssetSavePath(
        path.resolve(outputDir, '..', 'outside', 'remote-name.mp4'),
        'display-name.mp4',
        outputDir
      )
    ).toBeNull()
  })

  it.each(['', '.', '..', '/', '\\'])(
    'rejects an invalid nested server basename %j',
    (serverName) => {
      expect(
        resolveAssetSavePath(
          path.join(outputDir, 'video', 'ltx', 'remote-name.mp4'),
          serverName,
          outputDir
        )
      ).toBeNull()
    }
  )

  it('resolves a nested path inside a filesystem-root output directory', () => {
    const root = path.parse(outputDir).root
    expect(
      resolveAssetSavePath(
        path.join(root, 'video', 'ltx', 'remote-name.mp4'),
        'display-name.mp4',
        root
      )
    ).toBe(path.join(root, 'video', 'ltx', 'display-name.mp4'))
  })

  it('rejects a drive-qualified server path at the output root', () => {
    const root = path.parse(outputDir).root
    expect(
      resolveAssetSavePath(path.join(root, 'remote-name.mp4'), 'C:\\outside.mp4', root)
    ).toBeNull()
  })
})

describe('asset download retries', () => {
  it('preserves a deduplicated nested path resolved from Content-Disposition', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=hash.mp4'
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const webContents = {
      session,
      send: vi.fn(),
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow

    function createItem(contentDisposition: string | null) {
      let done:
        ((event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void) | undefined
      const setSavePath = vi.fn<(savePath: string) => void>()
      const item = {
        getURLChain: () => [url],
        getURL: () => url,
        getContentDisposition: () => contentDisposition,
        setSavePath,
        on: vi.fn(),
        once: vi.fn((event: string, handler: typeof done) => {
          if (event === 'done') done = handler
        }),
        getTotalBytes: () => 1,
        getReceivedBytes: () => 1,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      return { item, setSavePath, getDone: () => done }
    }

    try {
      const nestedDir = path.join(outputDir, 'video', 'ltx')
      await fs.promises.mkdir(nestedDir, { recursive: true })
      await fs.promises.writeFile(path.join(nestedDir, 'display.mp4'), 'existing')

      await mod.startAssetDownload(win, url, 'video/ltx/hash.mp4', outputDir)
      expect(willDownload).toBeTypeOf('function')

      const first = createItem('attachment; filename="display.mp4"')
      willDownload!({}, first.item, null)
      const firstTempPath = first.setSavePath.mock.calls[0]?.[0]
      expect(firstTempPath).toBeTypeOf('string')
      if (!firstTempPath) throw new Error('First download did not receive a temporary path')
      await fs.promises.writeFile(firstTempPath, 'partial')

      await expect(mod.startAssetDownload(win, url, 'duplicate/hash.mp4', outputDir)).resolves.toBe(
        true
      )
      expect(session.downloadURL).toHaveBeenCalledTimes(1)
      first.getDone()!({}, 'interrupted')

      expect(mod.retryDownload(url)).toBe(true)
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledTimes(2))

      const retry = createItem(null)
      willDownload!({}, retry.item, null)
      const retryTempPath = retry.setSavePath.mock.calls[0]?.[0]
      expect(retryTempPath).toBeTypeOf('string')
      if (!retryTempPath) throw new Error('Retry did not receive a temporary path')
      await fs.promises.writeFile(retryTempPath, 'complete')
      retry.getDone()!({}, 'completed')

      await expect(
        fs.promises.readFile(path.join(nestedDir, 'display (1).mp4'), 'utf8')
      ).resolves.toBe('complete')
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('starts a single download when the same URL is requested twice in the same tick', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=same-tick.png'
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const webContents = {
      session,
      send: vi.fn(),
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow

    try {
      const results = await Promise.all([
        mod.startAssetDownload(win, url, 'same-tick.png', outputDir),
        mod.startAssetDownload(win, url, 'same-tick.png', outputDir)
      ])
      expect(results).toEqual([true, true])
      expect(session.downloadURL).toHaveBeenCalledTimes(1)

      let done:
        ((event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void) | undefined
      const setSavePath = vi.fn<(savePath: string) => void>()
      const item = {
        getURLChain: () => [url],
        getURL: () => url,
        getContentDisposition: () => null,
        setSavePath,
        on: vi.fn(),
        once: vi.fn((event: string, handler: typeof done) => {
          if (event === 'done') done = handler
        }),
        getTotalBytes: () => 1,
        getReceivedBytes: () => 1,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      willDownload!({}, item, null)
      const tempPath = setSavePath.mock.calls[0]?.[0]
      expect(tempPath).toBeTypeOf('string')
      await fs.promises.writeFile(tempPath!, 'content')
      done!({}, 'completed')

      const saved = await fs.promises.readdir(outputDir)
      expect(saved).toEqual(['same-tick.png'])
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('resolves false with an error entry when the save directory cannot be created', async () => {
    const base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=blocked.png'
    const session = {
      on: vi.fn(),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const send = vi.fn()
    const webContents = {
      session,
      send,
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow

    try {
      const blocker = path.join(base, 'blocker')
      await fs.promises.writeFile(blocker, 'file, not a directory')
      const outputDir = path.join(blocker, 'output')

      await expect(mod.startAssetDownload(win, url, 'sub/blocked.png', outputDir)).resolves.toBe(
        false
      )
      expect(session.downloadURL).not.toHaveBeenCalled()

      const errorEvents = send.mock.calls.filter(
        ([channel, progress]) =>
          channel === 'desktop2-download-progress' &&
          (progress as { status?: string }).status === 'error'
      )
      expect(errorEvents).toHaveLength(1)
      expect((errorEvents[0]?.[1] as { error?: string }).error).toMatch(
        /Failed to create download directory/
      )

      expect(mod.getActiveDownloads().some((d) => d.url === url)).toBe(false)
    } finally {
      mod.dismissRecentDownload(url)
      await fs.promises.rm(base, { recursive: true, force: true })
    }
  })

  it('re-downloads a URL that completed earlier and keeps a single copy when identical', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=repeat.png'
    const h = makeAssetHarness()

    try {
      await expect(mod.startAssetDownload(h.win, url, 'repeat.png', outputDir)).resolves.toBe(true)
      expect(h.session.downloadURL).toHaveBeenCalledTimes(1)
      const first = h.createItem(url)
      h.getWillDownload()!({}, first.item, null)
      const tempPath = first.setSavePath.mock.calls[0]?.[0]
      expect(tempPath).toBeTypeOf('string')
      await fs.promises.writeFile(tempPath!, 'content')
      first.getDone()!({}, 'completed')
      await expect(fs.promises.readdir(outputDir)).resolves.toEqual(['repeat.png'])

      await expect(mod.startAssetDownload(h.win, url, 'repeat.png', outputDir)).resolves.toBe(true)
      expect(h.session.downloadURL).toHaveBeenCalledTimes(2)
      const second = h.createItem(url)
      h.getWillDownload()!({}, second.item, null)
      const tempPath2 = second.setSavePath.mock.calls[0]?.[0]
      expect(tempPath2).toBeTypeOf('string')
      await fs.promises.writeFile(tempPath2!, 'content')
      second.getDone()!({}, 'completed')
      await expect(fs.promises.readdir(outputDir)).resolves.toEqual(['repeat.png'])
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  function makeAssetHarness() {
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const send = vi.fn()
    const webContents = {
      session,
      send,
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow

    function createItem(itemUrl: string, contentDisposition: string | null = null) {
      let done:
        ((event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void) | undefined
      const setSavePath = vi.fn<(savePath: string) => void>()
      const item = {
        getURLChain: () => [itemUrl],
        getURL: () => itemUrl,
        getContentDisposition: () => contentDisposition,
        setSavePath,
        on: vi.fn(),
        once: vi.fn((event: string, handler: typeof done) => {
          if (event === 'done') done = handler
        }),
        getTotalBytes: () => 1,
        getReceivedBytes: () => 1,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      return { item, setSavePath, getDone: () => done }
    }

    return { win, session, send, getWillDownload: () => willDownload, createItem }
  }

  function startExactAssetDownload(
    harness: ReturnType<typeof makeAssetHarness>,
    url: string,
    outputDir: string,
    templateInput?: { templateId: string; assetId: string }
  ) {
    return mod.startManagedAssetDownload(
      harness.win,
      url,
      'sample.png',
      outputDir,
      undefined,
      undefined,
      { existingFilePolicy: 'skip', templateInput }
    )
  }

  function bindAssetItem(
    harness: ReturnType<typeof makeAssetHarness>,
    url: string,
    contentDisposition: string | null = null
  ) {
    const item = harness.createItem(url, contentDisposition)
    harness.getWillDownload()!({}, item.item, null)
    const tempPath = item.setSavePath.mock.calls[0]?.[0]
    expect(tempPath).toBeTypeOf('string')
    return { ...item, tempPath: tempPath! }
  }

  it('joins only the same URL and exact destination under one download identity', async () => {
    const firstDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-first-'))
    const secondDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-second-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      const first = await startExactAssetDownload(h, url, firstDir)
      const joined = await startExactAssetDownload(h, url, firstDir)
      const otherDestination = await startExactAssetDownload(h, url, secondDir)

      expect(first).toMatchObject({ status: 'accepted' })
      expect(joined).toEqual({
        status: 'joined',
        downloadId: first.status === 'accepted' ? first.downloadId : 'missing-download-id'
      })
      expect(otherDestination).toMatchObject({ status: 'accepted' })
      if (first.status !== 'accepted' || otherDestination.status !== 'accepted') {
        throw new Error('Expected two accepted asset downloads')
      }
      expect(otherDestination.downloadId).not.toBe(first.downloadId)
      expect(h.session.downloadURL).toHaveBeenCalledTimes(2)

      const downloads = [firstDir, secondDir].map((outputDir) => {
        return { item: bindAssetItem(h, url), outputDir }
      })
      for (const { item, outputDir } of downloads) {
        await fs.promises.writeFile(item.tempPath, outputDir)
      }
      for (const { item } of downloads) {
        item.getDone()!({}, 'completed')
      }
      await expect(
        Promise.all(
          [firstDir, secondDir].map((outputDir) =>
            fs.promises.readFile(path.join(outputDir, 'sample.png'), 'utf8')
          )
        )
      ).resolves.toEqual([firstDir, secondDir])
    } finally {
      await fs.promises.rm(firstDir, { recursive: true, force: true })
      await fs.promises.rm(secondDir, { recursive: true, force: true })
    }
  })

  it('does not join an exact request to a deduplicating job at the same destination', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      const deduplicating = await mod.startManagedAssetDownload(h.win, url, 'sample.png', outputDir)
      const exact = await startExactAssetDownload(h, url, outputDir)

      expect(deduplicating).toMatchObject({ status: 'accepted' })
      expect(exact).toMatchObject({ status: 'accepted' })
      if (deduplicating.status !== 'accepted' || exact.status !== 'accepted') {
        throw new Error('Expected two accepted asset downloads')
      }
      expect(exact.downloadId).not.toBe(deduplicating.downloadId)
      expect(h.session.downloadURL).toHaveBeenCalledTimes(2)

      const first = bindAssetItem(h, url)
      const second = bindAssetItem(h, url)
      await fs.promises.writeFile(first.tempPath, 'deduplicating')
      await fs.promises.writeFile(second.tempPath, 'exact')
      first.getDone()!({}, 'completed')
      second.getDone()!({}, 'completed')
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('warns for an unfinished asset only on quit or when its own server stops', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const server = 'http://127.0.0.1:8188'
    const url = server + '/api/view?filename=sample.png'
    const h = makeAssetHarness()
    try {
      const job = await startExactAssetDownload(h, url, outputDir)
      if (job.status !== 'accepted') throw new Error('Expected an asset download')
      const work = { id: job.downloadId, name: 'sample.png' }
      expect(mod.interruptedDownloads({ quitsDesktop: false })).not.toContainEqual(work)
      expect(
        mod.interruptedDownloads({ quitsDesktop: false, stoppingServer: 'http://127.0.0.1:8189' })
      ).not.toContainEqual(work)
      expect(
        mod.interruptedDownloads({ quitsDesktop: false, stoppingServer: server })
      ).toContainEqual(work)
      const item = bindAssetItem(h, url)
      mod.detachWindowDownloads(h.win)
      expect(mod.interruptedDownloads({ quitsDesktop: true })).toContainEqual(work)
      await fs.promises.writeFile(item.tempPath, 'image')
      item.getDone()!({}, 'completed')
      expect(mod.interruptedDownloads({ quitsDesktop: true })).not.toContainEqual(work)
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('protects an in-progress file save until it is cancelled, regardless of its extension', async () => {
    const h = makeAssetHarness()
    const finish = Promise.withResolvers<void>()
    const name = 'clip.mp4'
    const id = mod.startFileSave({
      window: h.win,
      savePath: path.join(os.tmpdir(), name),
      transfer: () => finish.promise
    })
    try {
      expect(mod.interruptedDownloads({ quitsDesktop: true })).toContainEqual({ id, name })
      expect(
        mod.interruptedDownloads({ quitsDesktop: false, stoppingServer: 'http://127.0.0.1:8188' })
      ).not.toContainEqual({
        id,
        name
      })
      mod.cancelModelDownload(id)
      expect(mod.interruptedDownloads({ quitsDesktop: true })).not.toContainEqual({ id, name })
    } finally {
      finish.resolve()
    }
  })

  it('snapshots only the active download for the exact destination', async () => {
    const firstDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-first-'))
    const secondDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-second-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      const admission = await startExactAssetDownload(h, url, firstDir)
      if (admission.status !== 'accepted') {
        throw new Error('Expected an accepted asset download')
      }

      expect(mod.getActiveAssetDownload(url, 'sample.png', firstDir)).toMatchObject({
        id: admission.downloadId,
        status: 'pending'
      })
      expect(mod.getActiveAssetDownload(url, 'sample.png', secondDir)).toBeUndefined()

      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'content')
      item.getDone()!({}, 'completed')

      expect(mod.getActiveAssetDownload(url, 'sample.png', firstDir)).toBeUndefined()
    } finally {
      await fs.promises.rm(firstDir, { recursive: true, force: true })
      await fs.promises.rm(secondDir, { recursive: true, force: true })
    }
  })

  it('skips an exact destination that is already present', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      await fs.promises.writeFile(path.join(outputDir, 'sample.png'), 'existing')

      await expect(startExactAssetDownload(h, url, outputDir)).resolves.toEqual({
        status: 'already-present'
      })
      expect(h.session.downloadURL).not.toHaveBeenCalled()
      await expect(fs.promises.readdir(outputDir)).resolves.toEqual(['sample.png'])
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('preserves the requested filename instead of accepting Content-Disposition', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      await expect(startExactAssetDownload(h, url, outputDir)).resolves.toMatchObject({
        status: 'accepted'
      })

      const item = bindAssetItem(h, url, 'attachment; filename="renamed-by-server.png"')
      await fs.promises.writeFile(item.tempPath, 'content')
      item.getDone()!({}, 'completed')

      await expect(fs.promises.readdir(outputDir)).resolves.toEqual(['sample.png'])
      await expect(fs.promises.readFile(path.join(outputDir, 'sample.png'), 'utf8')).resolves.toBe(
        'content'
      )
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('saves an exact destination that is still free when the transfer lands', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const destination = path.join(outputDir, 'sample.png')

    try {
      await startExactAssetDownload(h, url, outputDir)
      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'downloaded')
      item.getDone()!({}, 'completed')

      await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe('downloaded')
      await expect(fs.promises.stat(item.tempPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('still saves when the destination cannot be hard-linked', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const destination = path.join(outputDir, 'sample.png')
    const link = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    })

    try {
      await startExactAssetDownload(h, url, outputDir)
      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'downloaded')
      item.getDone()!({}, 'completed')

      await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe('downloaded')
    } finally {
      link.mockRestore()
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('does not overwrite a destination that appears while the hard link is failing', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const destination = path.join(outputDir, 'sample.png')
    const link = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    })

    try {
      await startExactAssetDownload(h, url, outputDir)
      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'downloaded')
      await fs.promises.writeFile(destination, 'created-during-download')
      item.getDone()!({}, 'completed')

      await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe(
        'created-during-download'
      )
      await expect(fs.promises.stat(item.tempPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      link.mockRestore()
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('does not fall back to rename when the copy fails for any other reason', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const destination = path.join(outputDir, 'sample.png')
    const link = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    })
    const copy = vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
    })
    const rename = vi.spyOn(fs, 'renameSync')

    try {
      await startExactAssetDownload(h, url, outputDir)
      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'downloaded')
      await fs.promises.writeFile(destination, 'created-during-download')
      item.getDone()!({}, 'completed')

      expect(rename).not.toHaveBeenCalled()
      await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe(
        'created-during-download'
      )
      await expect(fs.promises.stat(item.tempPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      rename.mockRestore()
      copy.mockRestore()
      link.mockRestore()
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('does not overwrite an exact destination created while the download is in flight', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const destination = path.join(outputDir, 'sample.png')

    try {
      await expect(startExactAssetDownload(h, url, outputDir)).resolves.toMatchObject({
        status: 'accepted'
      })

      const item = bindAssetItem(h, url)
      await fs.promises.writeFile(item.tempPath, 'downloaded')
      await fs.promises.writeFile(destination, 'created-during-download')
      item.getDone()!({}, 'completed')

      await expect(fs.promises.readFile(destination, 'utf8')).resolves.toBe(
        'created-during-download'
      )
      await expect(fs.promises.stat(item.tempPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('keeps naming the template input a retried download serves', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()
    const templateInput = { templateId: 'template-a', assetId: 'asset-a' }

    try {
      const admission = await startExactAssetDownload(h, url, outputDir, templateInput)
      if (admission.status !== 'accepted') {
        throw new Error('Expected an accepted asset download')
      }

      const first = bindAssetItem(h, url)
      await fs.promises.writeFile(first.tempPath, 'partial')
      first.getDone()!({}, 'interrupted')

      expect(mod.retryDownload(admission.downloadId)).toBe(true)
      await vi.waitFor(() => expect(h.session.downloadURL).toHaveBeenCalledTimes(2))

      const retry = bindAssetItem(h, url)
      await fs.promises.writeFile(retry.tempPath, 'complete')
      retry.getDone()!({}, 'completed')

      const named = h.send.mock.calls
        .filter((call) => call[0] === 'desktop2-download-progress')
        .map((call) => call[1] as { id?: string; templateInputs?: unknown })
        .filter((progress) => progress.id !== admission.downloadId)
      expect(named.length).toBeGreaterThan(0)
      for (const progress of named) {
        expect(progress.templateInputs).toEqual([templateInput])
      }
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('preserves exact-destination semantics when a failed download is retried', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      const admission = await startExactAssetDownload(h, url, outputDir)
      if (admission.status !== 'accepted') {
        throw new Error('Expected an accepted asset download')
      }

      const first = bindAssetItem(h, url)
      await fs.promises.writeFile(first.tempPath, 'partial')
      first.getDone()!({}, 'interrupted')

      expect(mod.retryDownload(admission.downloadId)).toBe(true)
      await vi.waitFor(() => expect(h.session.downloadURL).toHaveBeenCalledTimes(2))

      const retry = bindAssetItem(h, url, 'attachment; filename="renamed-by-server.png"')
      await fs.promises.writeFile(retry.tempPath, 'complete')
      retry.getDone()!({}, 'completed')

      await expect(fs.promises.readdir(outputDir)).resolves.toEqual(['sample.png'])
      await expect(fs.promises.readFile(path.join(outputDir, 'sample.png'), 'utf8')).resolves.toBe(
        'complete'
      )
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('allows retry while the same URL is active for a different exact destination', async () => {
    const firstDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-first-'))
    const secondDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-input-second-'))
    const url = 'https://remote.example/input/sample.png'
    const h = makeAssetHarness()

    try {
      const failedAdmission = await startExactAssetDownload(h, url, firstDir)
      if (failedAdmission.status !== 'accepted') {
        throw new Error('Expected an accepted asset download')
      }

      const failed = bindAssetItem(h, url)
      await fs.promises.writeFile(failed.tempPath, 'partial')
      failed.getDone()!({}, 'interrupted')

      await expect(startExactAssetDownload(h, url, secondDir)).resolves.toMatchObject({
        status: 'accepted'
      })

      expect(mod.retryDownload(failedAdmission.downloadId)).toBe(true)
      await vi.waitFor(() => expect(h.session.downloadURL).toHaveBeenCalledTimes(3))

      const downloads = [secondDir, firstDir].map((outputDir) => {
        return { item: bindAssetItem(h, url), outputDir }
      })
      for (const { item, outputDir } of downloads) {
        await fs.promises.writeFile(item.tempPath, outputDir)
      }
      for (const { item } of downloads) {
        item.getDone()!({}, 'completed')
      }
    } finally {
      await fs.promises.rm(firstDir, { recursive: true, force: true })
      await fs.promises.rm(secondDir, { recursive: true, force: true })
    }
  })

  it('discards the download when an identical file already sits at the requested path', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=served.png&subfolder=subdir'
    const h = makeAssetHarness()

    try {
      await fs.promises.mkdir(path.join(outputDir, 'subdir'), { recursive: true })
      await fs.promises.writeFile(path.join(outputDir, 'subdir', 'served.png'), 'identical-bytes')

      await expect(
        mod.startAssetDownload(h.win, url, 'subdir/served.png', outputDir)
      ).resolves.toBe(true)
      const dl = h.createItem(url)
      h.getWillDownload()!({}, dl.item, null)
      const tempPath = dl.setSavePath.mock.calls[0]?.[0]
      expect(tempPath).toBeTypeOf('string')
      await fs.promises.writeFile(tempPath!, 'identical-bytes')
      dl.getDone()!({}, 'completed')

      await expect(fs.promises.readdir(path.join(outputDir, 'subdir'))).resolves.toEqual([
        'served.png'
      ])
      const completed = h.send.mock.calls
        .map((c) => c[1] as { status?: string; savePath?: string; filename?: string })
        .filter((p) => p?.status === 'completed')
      expect(completed).toHaveLength(1)
      expect(completed[0]!.savePath).toBe(path.join(outputDir, 'subdir', 'served.png'))
      expect(completed[0]!.filename).toBe('served.png')
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('keeps the deduplicated copy when the existing file has different content', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://remote.example/api/view?filename=changed.png'
    const h = makeAssetHarness()

    try {
      await fs.promises.writeFile(path.join(outputDir, 'changed.png'), 'old-bytes')

      await expect(mod.startAssetDownload(h.win, url, 'changed.png', outputDir)).resolves.toBe(true)
      const dl = h.createItem(url)
      h.getWillDownload()!({}, dl.item, null)
      const tempPath = dl.setSavePath.mock.calls[0]?.[0]
      expect(tempPath).toBeTypeOf('string')
      await fs.promises.writeFile(tempPath!, 'new-bytes')
      dl.getDone()!({}, 'completed')

      const saved = (await fs.promises.readdir(outputDir)).sort()
      expect(saved).toEqual(['changed (1).png', 'changed.png'])
      await expect(fs.promises.readFile(path.join(outputDir, 'changed.png'), 'utf8')).resolves.toBe(
        'old-bytes'
      )
      await expect(
        fs.promises.readFile(path.join(outputDir, 'changed (1).png'), 'utf8')
      ).resolves.toBe('new-bytes')
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('allocates distinct temp paths for same-named downloads started in the same millisecond', async () => {
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const urlA = 'https://remote.example/api/view?filename=a-video.mp4'
    const urlB = 'https://remote.example/api/view?filename=b-video.mp4'
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const webContents = {
      session,
      send: vi.fn(),
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow

    function createItem(url: string) {
      let done:
        ((event: unknown, state: 'completed' | 'cancelled' | 'interrupted') => void) | undefined
      const setSavePath = vi.fn<(savePath: string) => void>()
      const item = {
        getURLChain: () => [url],
        getURL: () => url,
        getContentDisposition: () => null,
        setSavePath,
        on: vi.fn(),
        once: vi.fn((event: string, handler: typeof done) => {
          if (event === 'done') done = handler
        }),
        getTotalBytes: () => 1,
        getReceivedBytes: () => 1,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      return { item, setSavePath, getDone: () => done }
    }

    try {
      await mod.startAssetDownload(win, urlA, 'a/video.mp4', outputDir)
      await mod.startAssetDownload(win, urlB, 'b/video.mp4', outputDir)
      expect(willDownload).toBeTypeOf('function')

      const a = createItem(urlA)
      const b = createItem(urlB)
      willDownload!({}, a.item, null)
      willDownload!({}, b.item, null)

      const tempA = a.setSavePath.mock.calls[0]?.[0]
      const tempB = b.setSavePath.mock.calls[0]?.[0]
      expect(tempA).toBeTypeOf('string')
      expect(tempB).toBeTypeOf('string')
      expect(tempA).not.toBe(tempB)

      await fs.promises.writeFile(tempA!, 'content-a')
      await fs.promises.writeFile(tempB!, 'content-b')
      a.getDone()!({}, 'completed')
      b.getDone()!({}, 'completed')
      await expect(
        fs.promises.readFile(path.join(outputDir, 'a', 'video.mp4'), 'utf8')
      ).resolves.toBe('content-a')
      await expect(
        fs.promises.readFile(path.join(outputDir, 'b', 'video.mp4'), 'utf8')
      ).resolves.toBe('content-b')
    } finally {
      nowSpy.mockRestore()
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })
})

describe('parseContentDispositionFilename', () => {
  it('returns null for null/empty input', () => {
    expect(parseContentDispositionFilename(null)).toBeNull()
    expect(parseContentDispositionFilename('')).toBeNull()
  })

  it('parses quoted filename', () => {
    expect(parseContentDispositionFilename('attachment; filename="photo.png"')).toBe('photo.png')
  })

  it('parses unquoted filename', () => {
    expect(parseContentDispositionFilename('attachment; filename=photo.png')).toBe('photo.png')
  })

  it('parses RFC 5987 encoded filename*', () => {
    expect(
      parseContentDispositionFilename("attachment; filename*=UTF-8''NetaYume_%E7%A7%98.png")
    ).toBe('NetaYume_秘.png')
  })

  it('prefers filename* over filename', () => {
    expect(
      parseContentDispositionFilename(
        'attachment; filename="fallback.png"; filename*=UTF-8\'\'preferred.png'
      )
    ).toBe('preferred.png')
  })

  it('parses GCS response-content-disposition format', () => {
    expect(
      parseContentDispositionFilename('attachment; filename="NetaYume_Lumina_3.5_00187_.png"')
    ).toBe('NetaYume_Lumina_3.5_00187_.png')
  })

  it('returns null for header without filename', () => {
    expect(parseContentDispositionFilename('inline')).toBeNull()
    expect(parseContentDispositionFilename('attachment')).toBeNull()
  })
})

describe('buildSaveDialogFilters (#989 save-image extension filters)', () => {
  it('picks PNG as the primary filter for a .png filename', () => {
    const filters = buildSaveDialogFilters('ComfyUI_00001_.png')
    expect(filters[0]).toEqual({ name: 'PNG Image', extensions: ['png'] })
    expect(filters.at(-1)).toEqual({ name: 'All Files', extensions: ['*'] })
  })

  it('groups jpg and jpeg under the same JPEG family filter', () => {
    expect(buildSaveDialogFilters('photo.jpg')[0]).toEqual({
      name: 'JPEG Image',
      extensions: ['jpg', 'jpeg']
    })
    expect(buildSaveDialogFilters('photo.jpeg')[0]).toEqual({
      name: 'JPEG Image',
      extensions: ['jpg', 'jpeg']
    })
  })

  it.each([
    ['out.webp', 'WebP Image', 'webp'],
    ['anim.gif', 'GIF Image', 'gif'],
    ['clip.mp4', 'MP4 Video', 'mp4'],
    ['clip.webm', 'WebM Video', 'webm'],
    ['clip.mov', 'QuickTime Video', 'mov'],
    ['voice.wav', 'WAV Audio', 'wav'],
    ['voice.mp3', 'MP3 Audio', 'mp3'],
    ['voice.flac', 'FLAC Audio', 'flac'],
    ['voice.ogg', 'OGG Audio', 'ogg']
  ] as const)('maps %s to %s', (filename, expectedName, expectedExt) => {
    const filters = buildSaveDialogFilters(filename)
    expect(filters[0]).toEqual({ name: expectedName, extensions: [expectedExt] })
    expect(filters.at(-1)).toEqual({ name: 'All Files', extensions: ['*'] })
  })

  it('is case-insensitive on the input extension', () => {
    expect(buildSaveDialogFilters('CAPS.PNG')[0]).toEqual({
      name: 'PNG Image',
      extensions: ['png']
    })
  })

  it('falls back to a literal-extension filter for unknown types', () => {
    const filters = buildSaveDialogFilters('weird.xyz')
    expect(filters[0]).toEqual({ name: 'XYZ File', extensions: ['xyz'] })
    expect(filters.at(-1)).toEqual({ name: 'All Files', extensions: ['*'] })
  })

  it('returns only All Files when there is no extension at all', () => {
    expect(buildSaveDialogFilters('justname')).toEqual([{ name: 'All Files', extensions: ['*'] }])
  })
})

describe('areModelsPresent', () => {
  let base: string

  beforeAll(async () => {
    base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'amp-'))
    await fs.promises.mkdir(path.join(base, 'checkpoints'), { recursive: true })
    await fs.promises.mkdir(path.join(base, 'vae'), { recursive: true })
    await fs.promises.writeFile(path.join(base, 'checkpoints', 'a.safetensors'), 'x')
    await fs.promises.writeFile(path.join(base, 'vae', 'b.safetensors'), 'x')
    vi.spyOn(settings, 'get').mockImplementation((key) =>
      key === 'modelsDirs' ? [base] : (settings.defaults as Record<string, unknown>)[key]
    )
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    await fs.promises.rm(base, { recursive: true, force: true })
  })

  it('returns false for an empty model list', async () => {
    expect(await areModelsPresent(null, [])).toBe(false)
  })

  it('returns true only when every model is on disk (shared dir, no install)', async () => {
    const present = await areModelsPresent(null, [
      { directory: 'checkpoints', filename: 'a.safetensors' },
      { directory: 'vae', filename: 'b.safetensors' }
    ])
    expect(present).toBe(true)
  })

  it('returns false when any single model is missing', async () => {
    const present = await areModelsPresent(null, [
      { directory: 'checkpoints', filename: 'a.safetensors' },
      { directory: 'vae', filename: 'missing.safetensors' }
    ])
    expect(present).toBe(false)
  })
})

describe('download URL policy', () => {
  function assetHarness() {
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const send = vi.fn()
    const webContents = {
      session,
      send,
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow
    const progress = () =>
      send.mock.calls
        .filter(([channel]) => channel === 'desktop2-download-progress')
        .map(([, p]) => p as { status: string; error?: string })
    return { session, win, progress, getWillDownload: () => willDownload }
  }

  it('does not start an asset download for a disallowed URL', async () => {
    const { session, win } = assetHarness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    try {
      await expect(
        mod.startAssetDownload(win, 'http://169.254.169.254/latest/meta-data/', 'a.png', outputDir)
      ).resolves.toBe(false)
      await expect(
        mod.startAssetDownload(
          win,
          'https://a.example/x.png',
          'a.png',
          outputDir,
          undefined,
          undefined,
          {
            validateUrl: () => false
          }
        )
      ).resolves.toBe(false)
      expect(resolveRedirectsMock).not.toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://169.254.169.254/latest/meta-data/' })
      )
      expect(session.downloadURL).not.toHaveBeenCalled()
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('hands Chromium the pre-resolved URL and validates hops with the baseline policy', async () => {
    const { session, win } = assetHarness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://cloud.comfy.org/api/view?filename=a.png'
    const signed = 'https://storage.example/bucket/a.png?sig=1'
    resolveRedirectsMock.mockResolvedValueOnce({ ok: true, url: signed, sendCredentials: false })
    const validateUrl = vi.fn((u: string) => u.startsWith('https://cloud.comfy.org/'))
    try {
      await expect(
        mod.startAssetDownload(win, url, 'a.png', outputDir, 'tok', undefined, { validateUrl })
      ).resolves.toBe(true)
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledTimes(1))
      expect(session.downloadURL).toHaveBeenCalledWith(signed, undefined)
      const resolveCall = resolveRedirectsMock.mock.calls.at(-1)![0] as unknown as {
        url: string
        validateUrl: (u: string) => boolean
        validateHop: (u: string) => boolean
      }
      expect(resolveCall.url).toBe(url)
      expect(resolveCall.validateUrl).toBe(validateUrl)
      expect(resolveCall.validateHop(signed)).toBe(true)
      expect(resolveCall.validateHop('http://169.254.169.254/')).toBe(false)
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('reports an error and never calls downloadURL when a redirect hop is refused', async () => {
    const { session, win, progress } = assetHarness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    resolveRedirectsMock.mockResolvedValueOnce({
      ok: false,
      error: 'Download failed: redirected to a URL that is not allowed'
    } as never)
    try {
      await expect(
        mod.startAssetDownload(
          win,
          'http://127.0.0.1:8188/api/view?filename=b.png',
          'b.png',
          outputDir
        )
      ).resolves.toBe(true)
      await vi.waitFor(() =>
        expect(progress().at(-1)).toMatchObject({
          status: 'error',
          error: 'Download failed: redirected to a URL that is not allowed'
        })
      )
      expect(session.downloadURL).not.toHaveBeenCalled()
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('cancels the item when the chain Chromium followed contains a disallowed hop', async () => {
    const { session, win, progress, getWillDownload } = assetHarness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'http://127.0.0.1:8188/api/view?filename=c.png'
    try {
      await mod.startAssetDownload(win, url, 'c.png', outputDir)
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledWith(url, undefined))
      const cancel = vi.fn()
      const setSavePath = vi.fn()
      const item = {
        getURLChain: () => [url, 'http://169.254.169.254/latest/meta-data/'],
        getURL: () => 'http://169.254.169.254/latest/meta-data/',
        getContentDisposition: () => null,
        cancel,
        setSavePath,
        on: vi.fn(),
        once: vi.fn()
      } as unknown as Electron.DownloadItem
      getWillDownload()!({}, item, null)
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(setSavePath).not.toHaveBeenCalled()
      expect(progress().at(-1)).toMatchObject({
        status: 'error',
        error: 'Download failed: redirected to a URL that is not allowed'
      })
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('rejects a model job whose URL fails the policy before touching disk', async () => {
    const baseDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-models-'))
    try {
      const handle = await mod.startManagedModelJob({
        url: 'http://huggingface.co/m.safetensors',
        filename: 'm.safetensors',
        directory: 'checkpoints',
        destinationBaseDir: baseDir,
        validateUrl: () => false
      })
      await expect(handle.completion).resolves.toMatchObject({
        status: 'error',
        error: 'The download URL is not allowed'
      })
      expect(fs.existsSync(path.join(baseDir, 'checkpoints'))).toBe(false)
    } finally {
      await fs.promises.rm(baseDir, { recursive: true, force: true })
    }
  })

  it('applies the baseline policy to model jobs by default', async () => {
    const baseDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-models-'))
    try {
      const handle = await mod.startManagedModelJob({
        url: 'file:///etc/passwd',
        filename: 'm.safetensors',
        directory: 'checkpoints',
        destinationBaseDir: baseDir
      })
      await expect(handle.completion).resolves.toMatchObject({
        status: 'error',
        error: 'The download URL is not allowed'
      })
    } finally {
      await fs.promises.rm(baseDir, { recursive: true, force: true })
    }
  })
})

describe('asset download item ownership', () => {
  it('gives an item to the job that requested its URL, not a job whose original URL matches', async () => {
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const webContents = {
      session,
      send: vi.fn(),
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const first = 'http://127.0.0.1:8188/api/view?filename=first.png'
    const shared = 'http://127.0.0.1:8188/view/shared.png'
    resolveRedirectsMock.mockResolvedValueOnce({ ok: true, url: shared, sendCredentials: true })
    resolveRedirectsMock.mockImplementationOnce(() => new Promise(() => {}))
    try {
      await mod.startAssetDownload(win, first, 'first.png', outputDir)
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledWith(shared, undefined))
      await mod.startAssetDownload(win, shared, 'second.png', outputDir)
      const setSavePath = vi.fn()
      const item = {
        getURLChain: () => [shared],
        getURL: () => shared,
        getContentDisposition: () => null,
        setSavePath,
        on: vi.fn(),
        once: vi.fn(),
        getTotalBytes: () => 0,
        getReceivedBytes: () => 0,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      willDownload!({}, item, null)
      expect(setSavePath).toHaveBeenCalledTimes(1)
      expect(path.basename(setSavePath.mock.calls[0]![0] as string)).toContain('first')
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })
})

describe('page-initiated download URL policy', () => {
  it('cancels a page download whose redirect chain leaves the policy, before any dialog', () => {
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      })
    } as unknown as Electron.Session
    mod.attachSessionDownloadHandler(session)
    const cancel = vi.fn()
    const setSavePath = vi.fn()
    const item = {
      getURLChain: () => [
        'https://page.example/save.png',
        'http://169.254.169.254/latest/meta-data/'
      ],
      getURL: () => 'http://169.254.169.254/latest/meta-data/',
      getFilename: () => 'save.png',
      cancel,
      setSavePath
    } as unknown as Electron.DownloadItem
    willDownload!({}, item, null)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(setSavePath).not.toHaveBeenCalled()
  })
})

describe('asset download credentials across redirects', () => {
  function harness() {
    let willDownload:
      ((event: unknown, item: Electron.DownloadItem, webContents: null) => void) | undefined
    const session = {
      on: vi.fn((event: string, handler: typeof willDownload) => {
        if (event === 'will-download') willDownload = handler
      }),
      downloadURL: vi.fn()
    } as unknown as Electron.Session
    const send = vi.fn()
    const webContents = {
      session,
      send,
      isDestroyed: () => false
    } as unknown as Electron.WebContents
    const win = {
      isDestroyed: () => false,
      setProgressBar: vi.fn(),
      webContents
    } as unknown as Electron.BrowserWindow
    const progress = () =>
      send.mock.calls
        .filter(([channel]) => channel === 'desktop2-download-progress')
        .map(([, p]) => p as { status: string; error?: string })
    return { session, win, progress, getWillDownload: () => willDownload }
  }

  it('gives the resolver the bearer token and keeps it on a same-origin final URL', async () => {
    const { session, win } = harness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://cloud.comfy.org/api/view?filename=s.png'
    const final = 'https://cloud.comfy.org/api/view/final/s.png'
    resolveRedirectsMock.mockResolvedValueOnce({ ok: true, url: final, sendCredentials: true })
    try {
      await mod.startAssetDownload(win, url, 's.png', outputDir, 'tok')
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledTimes(1))
      expect(resolveRedirectsMock.mock.calls.at(-1)![0]).toMatchObject({
        url,
        headers: { Authorization: 'Bearer tok' }
      })
      expect(session.downloadURL).toHaveBeenCalledWith(final, {
        headers: { Authorization: 'Bearer tok' }
      })
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('drops the bearer token when the resolver left the original origin', async () => {
    const { session, win } = harness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://cloud.comfy.org/api/view?filename=x.png'
    const final = 'https://cloud.comfy.org/back/x.png'
    resolveRedirectsMock.mockResolvedValueOnce({ ok: true, url: final, sendCredentials: false })
    try {
      await mod.startAssetDownload(win, url, 'x.png', outputDir, 'tok')
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledWith(final, undefined))
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('cancels an authenticated download that Chromium redirected to another origin', async () => {
    const { session, win, progress, getWillDownload } = harness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'https://cloud.comfy.org/api/view?filename=y.png'
    try {
      await mod.startAssetDownload(win, url, 'y.png', outputDir, 'tok')
      await vi.waitFor(() =>
        expect(session.downloadURL).toHaveBeenCalledWith(url, {
          headers: { Authorization: 'Bearer tok' }
        })
      )
      const cancel = vi.fn()
      const setSavePath = vi.fn()
      const item = {
        getURLChain: () => [url, 'https://elsewhere.example/y.png'],
        getURL: () => 'https://elsewhere.example/y.png',
        getContentDisposition: () => null,
        cancel,
        setSavePath,
        on: vi.fn(),
        once: vi.fn()
      } as unknown as Electron.DownloadItem
      getWillDownload()!({}, item, null)
      expect(cancel).toHaveBeenCalledTimes(1)
      expect(setSavePath).not.toHaveBeenCalled()
      expect(progress().at(-1)).toMatchObject({
        status: 'error',
        error: 'Download failed: an authenticated download was redirected to another origin'
      })
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })

  it('lets an unauthenticated download follow a cross-origin redirect', async () => {
    const { session, win, getWillDownload } = harness()
    const outputDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-output-'))
    const url = 'http://127.0.0.1:8188/api/view?filename=z.png'
    try {
      await mod.startAssetDownload(win, url, 'z.png', outputDir)
      await vi.waitFor(() => expect(session.downloadURL).toHaveBeenCalledWith(url, undefined))
      const cancel = vi.fn()
      const setSavePath = vi.fn()
      const item = {
        getURLChain: () => [url, 'http://localhost:8188/z.png'],
        getURL: () => 'http://localhost:8188/z.png',
        getContentDisposition: () => null,
        cancel,
        setSavePath,
        on: vi.fn(),
        once: vi.fn(),
        getTotalBytes: () => 0,
        getReceivedBytes: () => 0,
        isPaused: () => false
      } as unknown as Electron.DownloadItem
      getWillDownload()!({}, item, null)
      expect(cancel).not.toHaveBeenCalled()
      expect(setSavePath).toHaveBeenCalledTimes(1)
    } finally {
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })
})
