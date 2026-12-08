import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readStagedMeta, stagingMetaPathFor } from './modelDownloadStaging'
import type * as ComfyDownloadManager from './comfyDownloadManager'
import type * as DownloadUrlPolicy from './downloadUrlPolicy'
import type * as Installations from '../installations'
import type * as Settings from '../settings'

interface FakeRequest extends EventEmitter {
  setHeader: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  followRedirect: ReturnType<typeof vi.fn>
  __url: string
}

const requests: FakeRequest[] = []
const settingsState = vi.hoisted(() => ({ modelsDirs: [] as string[] }))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'home') return os.homedir()
      return path.join(os.tmpdir(), 'comfyui-desktop-2-test')
    }
  },
  BrowserWindow: Object.assign(class {}, {
    getAllWindows: () => [],
    fromWebContents: () => null
  }),
  dialog: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {},
  nativeImage: {},
  net: {
    isOnline: () => true,
    request: vi.fn((options: { url: string }) => {
      const req = Object.assign(new EventEmitter(), {
        setHeader: vi.fn(),
        end: vi.fn(),
        abort: vi.fn(),
        followRedirect: vi.fn(),
        __url: options.url
      }) as FakeRequest
      requests.push(req)
      return req
    })
  },
  session: { defaultSession: {}, fromPartition: vi.fn(() => ({})) }
}))

vi.mock('../settings', async (importOriginal) => {
  const actual = await importOriginal<typeof Settings>()
  return {
    ...actual,
    get: (key: string) => {
      if (key === 'modelsDirs') return settingsState.modelsDirs
      if (key === 'useChineseMirrors') return false
      return actual.get(key)
    }
  }
})

vi.mock('../installations', async (importOriginal) => {
  const actual = await importOriginal<typeof Installations>()
  return {
    ...actual,
    list: async () => [],
    get: async () => null
  }
})

const LOOPBACK = 'http://127.0.0.1:9000/model.safetensors'
const PUBLIC_HTTP = 'http://models.example/model.safetensors'
const REFUSED = 'Download failed: redirected to a URL that is not allowed'

async function loadSession(): Promise<{
  mod: typeof ComfyDownloadManager
  policy: typeof DownloadUrlPolicy
}> {
  const [mod, policy] = await Promise.all([
    import('./comfyDownloadManager'),
    import('./downloadUrlPolicy')
  ])
  return { mod, policy }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve()
  await new Promise((r) => setImmediate(r))
}

let tmpDir: string

beforeEach(() => {
  requests.length = 0
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdm-policy-restart-'))
  settingsState.modelsDirs = [tmpDir]
  vi.resetModules()
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

async function pauseStagedJob(validateUrl: ((url: string) => boolean) | undefined): Promise<{
  mod: typeof ComfyDownloadManager
  id: string
  savePath: string
}> {
  const { mod, policy } = await loadSession()
  const handle = await mod.startManagedModelJob({
    url: LOOPBACK,
    filename: 'model.safetensors',
    directory: 'checkpoints',
    ...(validateUrl ? { validateUrl } : { validateUrl: policy.isPermittedDownloadUrl })
  })
  await vi.waitFor(() => expect(requests.length).toBe(1))
  expect(requests[0]!.__url).toBe(LOOPBACK)
  expect(mod.pauseModelDownload(handle.id)).toBe(true)
  await flush()
  expect(mod.getDownloadsTrayState().active.find((row) => row.id === handle.id)?.status).toBe(
    'paused'
  )
  return { mod, id: handle.id, savePath: handle.savePath }
}

async function restartAndResume(): Promise<{
  mod: typeof ComfyDownloadManager
  id: string
  request: FakeRequest
}> {
  vi.resetModules()
  const { mod } = await loadSession()
  await mod.initializeModelDownloads()
  const restored = mod
    .getDownloadsTrayState()
    .active.find((row) => row.filename === 'model.safetensors')
  expect(restored?.status).toBe('paused')
  const before = requests.length
  expect(mod.resumeModelDownload(restored!.id!)).toBe(true)
  await vi.waitFor(() => expect(requests.length).toBe(before + 1))
  const request = requests[requests.length - 1]!
  expect(request.__url).toBe(LOOPBACK)
  return { mod, id: restored!.id!, request }
}

describe('URL policy restored after an app restart', () => {
  it('rejects a non-loopback HTTP redirect after a secure-public download is paused and restarted', async () => {
    const { policy } = await loadSession()
    const started = await pauseStagedJob(policy.isSecurePublicDownloadUrl)
    expect(readStagedMeta(stagingMetaPathFor(started.savePath))?.urlPolicy).toBe('secure-public')

    const { mod, id, request } = await restartAndResume()
    request.emit('redirect', 302, 'GET', PUBLIC_HTTP)
    await vi.waitFor(() => {
      const recent = mod.getDownloadsTrayState().recent.find((row) => row.id === id)
      expect(recent).toMatchObject({ status: 'error', error: REFUSED })
    })
    expect(request.followRedirect).not.toHaveBeenCalled()

    const beforeRetry = requests.length
    expect(mod.retryDownload(id)).toBe(true)
    await vi.waitFor(() => expect(requests.length).toBe(beforeRetry + 1))
    const retried = requests[requests.length - 1]!
    expect(retried.__url).toBe(LOOPBACK)
    retried.emit('redirect', 302, 'GET', PUBLIC_HTTP)
    await vi.waitFor(() => {
      const recent = mod
        .getDownloadsTrayState()
        .recent.find((row) => row.filename === 'model.safetensors')
      expect(recent).toMatchObject({ status: 'error', error: REFUSED })
    })
    expect(retried.followRedirect).not.toHaveBeenCalled()
  })

  it('keeps the baseline policy when a trusted caller selected it', async () => {
    const started = await pauseStagedJob(undefined)
    expect(readStagedMeta(stagingMetaPathFor(started.savePath))?.urlPolicy).toBeUndefined()

    const { mod, id, request } = await restartAndResume()
    request.emit('redirect', 302, 'GET', PUBLIC_HTTP)
    await flush()
    expect(request.followRedirect).toHaveBeenCalledTimes(1)
    expect(mod.getDownloadsTrayState().recent.find((row) => row.id === id)).toBeUndefined()
    expect(mod.cancelModelDownload(id)).toBe(true)
    await flush()
  })
})
