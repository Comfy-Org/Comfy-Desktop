import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import './comfyDownloadManager'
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

describe('empty app downloads', () => {
  const appModel = (filename: string) => ({
    url: `http://127.0.0.1:9000/${filename}`,
    filename,
    directory: 'checkpoints',
    installationId: 'installation',
    source: 'app' as const
  })

  it('leaves old placeholders off the tray without deleting them or starting a request', async () => {
    const dir = path.join(tmpDir, 'checkpoints')
    fs.mkdirSync(dir)
    const stage = (name: string, bytes: number, extra = {}) => {
      const { source: _source, ...model } = appModel(name)
      const file = path.join(dir, name)
      fs.writeFileSync(file + '.part', Buffer.alloc(bytes))
      fs.writeFileSync(
        stagingMetaPathFor(file),
        JSON.stringify({ version: 2, jobId: name, expectedSize: 0, ...model, ...extra })
      )
    }
    for (let i = 0; i < 15; i++) stage(`empty-${i}.safetensors`, 0)
    stage('partial.safetensors', 1, { restoreEmpty: false })
    stage('known.safetensors', 0, { expectedSize: 100 })
    stage('response.safetensors', 0, { etag: '"v1"' })
    stage('disk.safetensors', 0, { spacePauseExpiresAt: Date.now() + 60000 })
    stage('segmented.safetensors', 10, {
      version: 3,
      expectedSize: 10,
      segments: [{ start: 0, end: 9, done: 0 }]
    })

    const { mod } = await loadSession()
    await mod.initializeModelDownloads()
    const { active, recent } = mod.getDownloadsTrayState()
    expect(active.map((row) => row.filename).sort()).toEqual([
      'disk.safetensors',
      'known.safetensors',
      'partial.safetensors',
      'response.safetensors',
      'segmented.safetensors'
    ])
    expect(active.every((row) => row.status === 'paused')).toBe(true)
    expect(recent).toEqual([])
    expect(requests).toHaveLength(0)
    expect(fs.readdirSync(dir)).toHaveLength(40)
    mod.cancelModelDownload('disk.safetensors')
  })

  it('keeps a failure for retry and restores only the deliberate pause on restart', async () => {
    const { mod } = await loadSession()
    const failed = await mod.startManagedModelJob(appModel('failed.safetensors'))
    const sibling = await mod.startManagedModelJob(appModel('sibling.safetensors'))
    const { signal } = new AbortController()
    const shared = await mod.startManagedModelJob({
      ...appModel('sibling.safetensors'),
      cancelledBy: signal
    })
    const manual = await mod.startManagedModelJob(appModel('manual.safetensors'))
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    expect(mod.pauseModelDownload(manual.id)).toBe(true)
    manual.release('pause')
    expect(
      mod.interruptedDownloads({ quitsDesktop: true }),
      'active and paused models can resume'
    ).toEqual([])
    expect(mod.interruptedDownloads({ quitsDesktop: false, aborting: signal })).toEqual([
      { id: sibling.id, name: 'sibling.safetensors' }
    ])
    const request = requests.find((req) => req.__url === failed.url)!
    request.emit('response', { statusCode: 401, headers: {} })
    await expect(failed.completion).resolves.toMatchObject({ status: 'error' })
    failed.release()
    sibling.release('pause')
    expect(shared.id).toBe(sibling.id)
    expect(requests.find((req) => req.__url === sibling.url)!.abort).not.toHaveBeenCalled()
    shared.release('pause')
    await vi.waitFor(() => expect(mod.getDownloadsTrayState().active).toHaveLength(1))
    await expect(shared.completion).resolves.toEqual({ status: 'cancelled' })
    expect(mod.getDownloadsTrayState().recent).toMatchObject([{ id: failed.id, status: 'error' }])

    vi.resetModules()
    const { mod: restarted } = await loadSession()
    await restarted.initializeModelDownloads()
    expect(restarted.getDownloadsTrayState().active).toMatchObject([
      { id: manual.id, status: 'paused' }
    ])
    expect(requests).toHaveLength(3)
    const next = await restarted.startManagedModelJob(appModel('sibling.safetensors'))
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    expect(restarted.cancelModelDownload(next.id)).toBe(true)
    await expect(next.completion).resolves.toEqual({ status: 'cancelled' })

    const joined = await restarted.startManagedModelJob(appModel('manual.safetensors'))
    expect(joined.id).toBe(manual.id)
    await vi.waitFor(() => expect(requests).toHaveLength(5))
    joined.release('pause')
    await flush()
    expect(restarted.getDownloadsTrayState().active).toMatchObject([
      { id: manual.id, status: 'paused' }
    ])
    vi.resetModules()
    const { mod: reopened } = await loadSession()
    await reopened.initializeModelDownloads()
    expect(reopened.getDownloadsTrayState().active).toMatchObject([
      { id: manual.id, status: 'paused' }
    ])
    expect(requests).toHaveLength(5)
  })

  it('keeps a user pause through an app rejoin and wake until the user resumes', async () => {
    const { mod } = await loadSession()
    const model = appModel('manual.safetensors')
    const job = await mod.startManagedModelJob(model)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    expect(mod.pauseModelDownload(job.id)).toBe(true)
    job.release('pause')
    await flush()

    const joined = await mod.startManagedModelJob(model)
    expect(joined.id).toBe(job.id)
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    mod.suspendActiveModelDownloadsForSleep()
    await mod.resumeModelDownloadsAfterWake()
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    joined.release('pause')
    await flush()
    expect(mod.getDownloadsTrayState().active).toMatchObject([{ id: job.id, status: 'paused' }])

    const rejoined = await mod.startManagedModelJob(model)
    expect(rejoined.id).toBe(job.id)
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    expect(mod.resumeModelDownload(job.id)).toBe(true)
    rejoined.release('pause')
    await vi.waitFor(() => expect(mod.getDownloadsTrayState().active).toHaveLength(0))
    await expect(job.completion).resolves.toEqual({ status: 'cancelled' })
  })

  it('restores a user pause received while the last app request is closing', async () => {
    const { mod } = await loadSession()
    const job = await mod.startManagedModelJob(appModel('manual.safetensors'))
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    job.release('pause')
    expect(mod.pauseModelDownload(job.id)).toBe(true)
    await flush()
    expect(mod.getDownloadsTrayState().active).toMatchObject([{ id: job.id, status: 'paused' }])

    vi.resetModules()
    const { mod: restarted } = await loadSession()
    await restarted.initializeModelDownloads()
    expect(restarted.getDownloadsTrayState().active).toMatchObject([
      { id: job.id, status: 'paused' }
    ])
    expect(requests).toHaveLength(1)
  })

  it('keeps the bytes saved before an app gives up its last request', async () => {
    const { mod } = await loadSession()
    const job = await mod.startManagedModelJob(appModel('partial.safetensors'))
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    fs.writeFileSync(job.savePath + '.part', 'saved')
    job.release('pause')
    await flush()
    expect(mod.getDownloadsTrayState().active).toMatchObject([{ id: job.id, status: 'paused' }])
    expect(fs.readFileSync(job.savePath + '.part', 'utf8')).toBe('saved')
  })
})
