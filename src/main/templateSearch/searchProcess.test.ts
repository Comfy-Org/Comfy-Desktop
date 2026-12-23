import crypto from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronNetMock = vi.hoisted(() => ({
  request: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getLocale: () => 'en'
  },
  net: {
    request: electronNetMock.request,
    fetch: vi.fn(),
    isOnline: () => true
  }
}))

import { changesBuildEnv, streamTransferToTemp } from './searchProcess'

type FakeResponse = EventEmitter & {
  statusCode: number
  headers?: Record<string, string | string[] | undefined>
  pause?: ReturnType<typeof vi.fn>
  resume?: ReturnType<typeof vi.fn>
}
type FakeRequest = EventEmitter & {
  abort: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  followRedirect: ReturnType<typeof vi.fn>
}

function makeFakeElectronRequest(
  statusCode: number,
  chunks: Buffer[],
  onEndEmit?: (req: FakeRequest, res: FakeResponse) => void,
  headers?: Record<string, string | string[] | undefined>
): FakeRequest {
  const req = new EventEmitter() as FakeRequest
  req.abort = vi.fn()
  req.followRedirect = vi.fn()
  req.end = vi.fn(() => {
    queueMicrotask(() => {
      const res = new EventEmitter() as FakeResponse
      res.statusCode = statusCode
      res.headers = headers ?? {}
      res.pause = vi.fn()
      res.resume = vi.fn()
      req.emit('response', res)
      if (onEndEmit) {
        onEndEmit(req, res)
        return
      }
      if (statusCode === 200) {
        for (const chunk of chunks) {
          res.emit('data', chunk)
        }
        res.emit('end')
      }
    })
  })
  return req
}

describe('streamTransferToTemp via Electron net.request', () => {
  let tempRoot: string

  beforeEach(async () => {
    electronNetMock.request.mockReset()
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'd1-search-process-test-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tempRoot, { recursive: true, force: true })
  })

  it('writes all streamed chunks to tempPath and verifies exact size and sha256', async () => {
    const partA = Buffer.from('STEW2PK1-header-')
    const partB = Buffer.from('binary-weights-payload-1234567890')
    const fullPayload = Buffer.concat([partA, partB])
    const expectedSha = crypto.createHash('sha256').update(fullPayload).digest('hex')
    const tempPath = path.join(tempRoot, 'weights.bin.part')
    const progress: number[] = []

    electronNetMock.request.mockImplementation(() => makeFakeElectronRequest(200, [partA, partB]))

    const result = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      tempPath,
      bytes: fullPayload.byteLength,
      sha256: expectedSha,
      onProgress: (received) => progress.push(received)
    })

    expect(result).toEqual({ ok: true })
    expect(electronNetMock.request).toHaveBeenCalledWith({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      method: 'GET',
      redirect: 'manual'
    })
    expect(progress).toEqual([partA.byteLength, fullPayload.byteLength])
    const written = await fs.promises.readFile(tempPath)
    expect(written.equals(fullPayload)).toBe(true)
  })

  it('removes tempPath and aborts when streamed bytes exceed expectedBytes', async () => {
    const payload = Buffer.from('way-more-bytes-than-manifest-declared')
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex')
    const tempPath = path.join(tempRoot, 'oversized.part')
    let fakeReq: FakeRequest | null = null

    electronNetMock.request.mockImplementation(() => {
      fakeReq = makeFakeElectronRequest(200, [payload])
      return fakeReq
    })

    const result = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/oversized.bin',
      tempPath,
      bytes: 4,
      sha256: expectedSha,
      onProgress: () => {}
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('exceeded expected 4 bytes')
    }
    expect(fakeReq!.abort).toHaveBeenCalled()
    expect(fs.existsSync(tempPath)).toBe(false)
  })

  it('removes tempPath on sha256 mismatch and fails cleanly on non-200 HTTP responses', async () => {
    const payload = Buffer.from('corrupted-payload')
    const tempPath = path.join(tempRoot, 'bad-sha.part')

    electronNetMock.request.mockImplementationOnce(() => makeFakeElectronRequest(200, [payload]))

    const badShaResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/bad.bin',
      tempPath,
      bytes: payload.byteLength,
      sha256: '0'.repeat(64),
      onProgress: () => {}
    })

    expect(badShaResult.ok).toBe(false)
    if (!badShaResult.ok) {
      expect(badShaResult.error).toContain('sha256 mismatch')
    }
    expect(fs.existsSync(tempPath)).toBe(false)

    electronNetMock.request.mockImplementationOnce(() => makeFakeElectronRequest(503, []))

    const statusResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/unavailable.bin',
      tempPath,
      bytes: payload.byteLength,
      sha256: '0'.repeat(64),
      onProgress: () => {}
    })

    expect(statusResult).toEqual({ ok: false, error: 'HTTP 503' })
  })

  it('follows valid HTTPS redirects via Electron redirect event and refuses downgrades, non-HTTP(S) schemes, and redirect loops', async () => {
    const payload = Buffer.from('redirected-bundle-blob')
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex')
    const okTempPath = path.join(tempRoot, 'redirect-ok.part')

    let okReq: FakeRequest | null = null
    electronNetMock.request.mockImplementationOnce(() => {
      const req = new EventEmitter() as FakeRequest
      req.abort = vi.fn()
      req.followRedirect = vi.fn(() => {
        queueMicrotask(() => {
          const res = new EventEmitter() as FakeResponse
          res.statusCode = 200
          res.headers = {}
          res.pause = vi.fn()
          res.resume = vi.fn()
          req.emit('response', res)
          res.emit('data', payload)
          res.emit('end')
        })
      })
      req.end = vi.fn(() => {
        queueMicrotask(() => {
          req.emit('redirect', 302, 'GET', 'https://cdn.comfy.org/blobs/weights.bin', {})
        })
      })
      okReq = req
      return req
    })

    const okResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      tempPath: okTempPath,
      bytes: payload.byteLength,
      sha256: expectedSha,
      onProgress: () => {}
    })
    expect(okResult).toEqual({ ok: true })
    expect(okReq!.followRedirect).toHaveBeenCalledOnce()
    expect(okReq!.abort).not.toHaveBeenCalled()
    expect(await fs.promises.readFile(okTempPath)).toEqual(payload)

    const downgradeTempPath = path.join(tempRoot, 'redirect-downgrade.part')
    let downgradeReq: FakeRequest | null = null
    electronNetMock.request.mockImplementationOnce(() => {
      const req = new EventEmitter() as FakeRequest
      req.abort = vi.fn()
      req.followRedirect = vi.fn()
      req.end = vi.fn(() => {
        queueMicrotask(() => {
          req.emit('redirect', 302, 'GET', 'http://insecure.example.com/weights.bin', {})
        })
      })
      downgradeReq = req
      return req
    })

    const downgradeResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      tempPath: downgradeTempPath,
      bytes: payload.byteLength,
      sha256: expectedSha,
      onProgress: () => {}
    })
    expect(downgradeResult).toEqual({ ok: false, error: 'refused downgrade redirect' })
    expect(downgradeReq!.followRedirect).not.toHaveBeenCalled()
    expect(downgradeReq!.abort).toHaveBeenCalledOnce()

    const badSchemeTempPath = path.join(tempRoot, 'redirect-file-scheme.part')
    let badSchemeReq: FakeRequest | null = null
    electronNetMock.request.mockImplementationOnce(() => {
      const req = new EventEmitter() as FakeRequest
      req.abort = vi.fn()
      req.followRedirect = vi.fn()
      req.end = vi.fn(() => {
        queueMicrotask(() => {
          req.emit('redirect', 302, 'GET', 'file:///etc/passwd', {})
        })
      })
      badSchemeReq = req
      return req
    })

    const badSchemeResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      tempPath: badSchemeTempPath,
      bytes: payload.byteLength,
      sha256: expectedSha,
      onProgress: () => {}
    })
    expect(badSchemeResult).toEqual({ ok: false, error: 'invalid redirect URL' })
    expect(badSchemeReq!.followRedirect).not.toHaveBeenCalled()
    expect(badSchemeReq!.abort).toHaveBeenCalledOnce()

    const loopTempPath = path.join(tempRoot, 'redirect-loop.part')
    let loopReq: FakeRequest | null = null
    let hopCount = 0
    electronNetMock.request.mockImplementationOnce(() => {
      const req = new EventEmitter() as FakeRequest
      req.abort = vi.fn()
      req.followRedirect = vi.fn(() => {
        hopCount += 1
        queueMicrotask(() => {
          req.emit('redirect', 302, 'GET', `https://cdn.comfy.org/hop/${hopCount}`, {})
        })
      })
      req.end = vi.fn(() => {
        queueMicrotask(() => {
          req.emit('redirect', 302, 'GET', 'https://cdn.comfy.org/hop/0', {})
        })
      })
      loopReq = req
      return req
    })

    const loopResult = await streamTransferToTemp({
      url: 'https://catalog-assets.comfy.org/search/weights.bin',
      tempPath: loopTempPath,
      bytes: payload.byteLength,
      sha256: expectedSha,
      onProgress: () => {}
    })
    expect(loopResult).toEqual({ ok: false, error: 'too many redirects' })
    expect(loopReq!.followRedirect).toHaveBeenCalledTimes(5)
    expect(loopReq!.abort).toHaveBeenCalledOnce()
  })

  it('defers promoting a bundle in createSearchProcess when the build becomes busy before check runs', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const { _operationAborts } = await import('../lib/ipc/shared')
    const blobBytes = Buffer.from('verified-blob-payload')
    const blobSha = crypto.createHash('sha256').update(blobBytes).digest('hex')
    const manifestBody = JSON.stringify({
      snapshot_id: 'snap-busy-check',
      model_version: 'v1',
      files: ['weights.bin', 'tokenizer.model', 'search_bank.npz'].map((filePath) => ({
        path: filePath,
        url: `https://catalog-assets.comfy.org/search/${filePath}`,
        mirror_url: null,
        sha256: blobSha,
        bytes: blobBytes.byteLength
      }))
    })

    const fakePyz = path.join(tempRoot, 'fake-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    const storeRoot = path.join(tempRoot, 'store')
    let markBusyOnBlob = true
    const spawnHelper = vi.fn((_python: string, args: string[]) => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter
        stderr: EventEmitter
        kill: ReturnType<typeof vi.fn>
      }
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = vi.fn()
      queueMicrotask(() => {
        if (args.includes('--supports')) {
          child.stdout.emit(
            'data',
            Buffer.from(JSON.stringify({ sidecar: '0.4.1', accepts: { major: 2, min_minor: 0 } }))
          )
        }
        child.emit('close', 0)
      })
      return child as never
    })

    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      catalogBaseUrl: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"e1"',
        snapshotId: 'snap-busy-check'
      }),
      transferFile: async (file) => {
        await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
        await fs.promises.writeFile(file.tempPath, blobBytes)
        if (markBusyOnBlob) _operationAborts.set('inst-1', new AbortController())
        return { ok: true }
      },
      spawnHelper,
      extraPythons: () => [{ installationId: 'inst-1', python: '/fake/python' }],
      storeRoot,
      cacheRoot: path.join(tempRoot, 'cache'),
      isOnline: () => true
    })

    try {
      const doneWhileBusy = await proc.downloadInBackground('launch')
      expect(doneWhileBusy).toBe(false)
      const bundlesBefore = await fs.promises
        .readdir(path.join(storeRoot, 'bundles'))
        .catch(() => [] as string[])
      expect(bundlesBefore).toEqual([])
      expect(fs.existsSync(path.join(storeRoot, 'blobs', blobSha))).toBe(true)

      markBusyOnBlob = false
      _operationAborts.delete('inst-1')
      const doneAfterIdle = await proc.downloadInBackground('build_ready')
      expect(doneAfterIdle).toBe(true)
      const bundlesAfter = await fs.promises.readdir(path.join(storeRoot, 'bundles'))
      expect(bundlesAfter).toEqual([expect.stringMatching(/^v1-snap-busy-check-[0-9a-f]{8}$/)])
    } finally {
      _operationAborts.delete('inst-1')
      await proc.stopAll()
    }
  })

  it('starts downloading and caching SHA-256 verified blobs at launch even with 0 Python runtimes, then promotes with 0 re-transfers once Python is ready', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const bundlePayloads = new Map<string, Buffer>(
      ['weights.bin', 'tokenizer.model', 'search_bank.npz', 'GEMMA_TERMS_OF_USE.txt', 'NOTICE'].map(
        (name) => [name, Buffer.from(`early-launch-${name}-payload`)]
      )
    )
    const shasByUrl = new Map<string, { sha: string; data: Buffer }>()
    const manifestFiles = [...bundlePayloads.entries()].map(([filePath, data]) => {
      const sha = crypto.createHash('sha256').update(data).digest('hex')
      const url = `https://catalog-assets.comfy.org/search/${filePath}`
      shasByUrl.set(url, { sha, data })
      return {
        path: filePath,
        url,
        mirror_url: null,
        sha256: sha,
        bytes: data.byteLength
      }
    })
    const manifestBody = JSON.stringify({
      snapshot_id: 'snap-zero-python-launch',
      model_version: 'v1',
      files: manifestFiles
    })

    const fakePyz = path.join(tempRoot, 'fake-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    const storeRoot = path.join(tempRoot, 'early-store')
    const transferred: string[] = []
    let pythonReady = false

    const spawnHelper = vi.fn(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter
        stderr: EventEmitter
        kill: ReturnType<typeof vi.fn>
      }
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = vi.fn()
      queueMicrotask(() => child.emit('close', 0))
      return child as never
    })

    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      catalogBaseUrl: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"e-zero-py"',
        snapshotId: 'snap-zero-python-launch'
      }),
      transferFile: async (file) => {
        transferred.push(file.url)
        await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
        await fs.promises.writeFile(file.tempPath, shasByUrl.get(file.url)!.data)
        return { ok: true }
      },
      spawnHelper,
      extraPythons: () =>
        pythonReady ? [{ installationId: 'inst-ready', python: '/fake/python' }] : [],
      storeRoot,
      cacheRoot: path.join(tempRoot, 'early-cache'),
      isOnline: () => true
    })

    try {
      const promotedWithoutPython = await proc.downloadInBackground('launch')
      expect(promotedWithoutPython).toBe(false)
      expect(transferred).toHaveLength(5)
      for (const { sha } of shasByUrl.values()) {
        expect(fs.existsSync(path.join(storeRoot, 'blobs', sha))).toBe(true)
      }
      expect(spawnHelper).not.toHaveBeenCalled()

      transferred.length = 0
      pythonReady = true
      const promotedOnceReady = await proc.downloadInBackground('build_ready')
      expect(promotedOnceReady).toBe(true)
      expect(transferred).toEqual([])
      expect(await fs.promises.readdir(path.join(storeRoot, 'bundles'))).toEqual([
        expect.stringMatching(/^v1-snap-zero-python-launch-[0-9a-f]{8}$/)
      ])
    } finally {
      await proc.stopAll()
    }
  })

  it('starts ensureSearchVenv in parallel with blob downloads during prepare()', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const blobBytes = Buffer.from('parallel-venv-blob-payload')
    const blobSha = crypto.createHash('sha256').update(blobBytes).digest('hex')
    const manifestBody = JSON.stringify({
      snapshot_id: 'snap-parallel-venv',
      model_version: 'v1',
      files: ['weights.bin', 'tokenizer.model', 'search_bank.npz'].map((filePath) => ({
        path: filePath,
        url: `https://catalog-assets.comfy.org/search/${filePath}`,
        mirror_url: null,
        sha256: blobSha,
        bytes: blobBytes.byteLength
      }))
    })

    const fakePyz = path.join(tempRoot, 'parallel-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    let venvStarted = false
    let venvWasStartedBeforeTransferFinished = false
    let releaseTransfer!: () => void
    const transferGate = new Promise<void>((resolve) => {
      releaseTransfer = resolve
    })
    let venvPromise: Promise<string | null> | null = null
    let venvRunCount = 0

    const ensureVenv = vi.fn(() => {
      venvStarted = true
      if (!venvPromise) {
        venvRunCount++
        venvPromise = Promise.resolve('/fake/search-venv/bin/python3')
      }
      return venvPromise
    })

    const spawnHelper = vi.fn(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter
        stderr: EventEmitter
        kill: ReturnType<typeof vi.fn>
      }
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = vi.fn()
      queueMicrotask(() => child.emit('close', 0))
      return child as never
    })

    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      catalogBaseUrl: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"pv-1"',
        snapshotId: 'snap-parallel-venv'
      }),
      transferFile: async (file) => {
        venvWasStartedBeforeTransferFinished = venvStarted
        await transferGate
        await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
        await fs.promises.writeFile(file.tempPath, blobBytes)
        return { ok: true }
      },
      spawnHelper,
      ensureVenv,
      storeRoot: path.join(tempRoot, 'parallel-store'),
      cacheRoot: path.join(tempRoot, 'parallel-cache'),
      isOnline: () => true
    })

    try {
      const prep = await proc.prepare()
      expect(prep.kind).toBe('downloading')
      expect(venvStarted).toBe(true)
      expect(venvWasStartedBeforeTransferFinished).toBe(true)
      expect(venvRunCount).toBe(1)
      releaseTransfer()
      await vi.waitFor(async () => {
        const bundles = await fs.promises
          .readdir(path.join(tempRoot, 'parallel-store', 'bundles'))
          .catch(() => [] as string[])
        expect(bundles.some((name) => name.startsWith('v1-snap-parallel-venv-'))).toBe(true)
      })
    } finally {
      releaseTransfer()
      await proc.stopAll()
    }
  })

  it('clears cooldowns and refreshes catalog overlays/apps during explicit download() retry (QA-OF1)', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const blobBytes = Buffer.from('retry-refresh-blob')
    const blobSha = crypto.createHash('sha256').update(blobBytes).digest('hex')
    const manifestBody = JSON.stringify({
      snapshot_id: 'snap-of1-retry',
      model_version: 'v1',
      files: ['weights.bin', 'tokenizer.model', 'search_bank.npz'].map((filePath) => ({
        path: filePath,
        url: `https://catalog-assets.comfy.org/search/${filePath}`,
        mirror_url: null,
        sha256: blobSha,
        bytes: blobBytes.byteLength
      }))
    })

    const fakePyz = path.join(tempRoot, 'of1-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    let catalogRefreshed = false
    const refreshCatalog = vi.fn(async () => {
      catalogRefreshed = true
    })
    const spawnHelper = vi.fn(() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter
        stderr: EventEmitter
        kill: ReturnType<typeof vi.fn>
      }
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = vi.fn()
      queueMicrotask(() => child.emit('close', 0))
      return child as never
    })

    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      catalogBaseUrl: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"of1-1"',
        snapshotId: 'snap-of1-retry'
      }),
      transferFile: async (file) => {
        await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
        await fs.promises.writeFile(file.tempPath, blobBytes)
        return { ok: true }
      },
      spawnHelper,
      extraPythons: () => [{ installationId: 'inst-of1', python: '/fake/python' }],
      refreshCatalog,
      storeRoot: path.join(tempRoot, 'of1-store'),
      cacheRoot: path.join(tempRoot, 'of1-cache'),
      isOnline: () => true
    })

    try {
      await proc.download()
      expect(refreshCatalog).toHaveBeenCalledOnce()
      expect(catalogRefreshed).toBe(true)
    } finally {
      await proc.stopAll()
    }
  })

  it('boots cold search immediately on an existing usable runtime without blocking on hanging ensureVenv provisioning', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const fakePyz = path.join(tempRoot, 'nonblocking-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    const storeRoot = path.join(tempRoot, 'nonblocking-store')
    const bundleDir = path.join(storeRoot, 'bundles', 'v1-snap-cached-12345678')
    await fs.promises.mkdir(bundleDir, { recursive: true })
    const bankBytes = Buffer.from('cached-search-bank')
    const bankSha = crypto.createHash('sha256').update(bankBytes).digest('hex')
    await fs.promises.writeFile(path.join(bundleDir, 'search_bank.npz'), bankBytes)
    await fs.promises.writeFile(
      path.join(bundleDir, 'manifest.json'),
      JSON.stringify({
        snapshot_id: 'snap-cached',
        model_version: 'v1',
        files: [{ path: 'search_bank.npz', sha256: bankSha, bytes: bankBytes.byteLength }]
      })
    )

    let resolveHangingVenv = (_value: string | null): void => {}
    const ensureVenv = vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          resolveHangingVenv = resolve
        })
    )
    const startedWith: string[] = []
    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      extraPythons: () => [{ installationId: 'local-build-1', python: '/existing/build/python' }],
      ensureVenv,
      start: async (launch) => {
        startedWith.push(launch.python)
        return {
          ok: true,
          sidecar: {
            ready: {
              port: 43210,
              token: 'tok',
              partner: true,
              catalogSnapshotId: 'snap-cached',
              bundleVersion: 'v1-snap-cached-12345678'
            },
            exited: new Promise<void>(() => {}),
            stop: async () => {}
          }
        }
      },
      post: async () => ({ answer: 'templates', results: [] }),
      storeRoot,
      cacheRoot: path.join(tempRoot, 'nonblocking-cache'),
      venvRoot: path.join(tempRoot, 'nonblocking-venv'),
      isOnline: () => true
    })

    try {
      const outcome = await Promise.race([
        proc.search(() => ({ query: 'portrait' })),
        new Promise<'timed_out'>((resolve) => setTimeout(() => resolve('timed_out'), 500))
      ])
      expect(outcome).not.toBe('timed_out')
      if (outcome === 'timed_out') return
      expect(outcome.kind).toBe('answer')
      expect(startedWith).toEqual(['/existing/build/python'])
      expect(ensureVenv).toHaveBeenCalledOnce()
    } finally {
      resolveHangingVenv(null)
      await proc.stopAll()
    }
  })

  it('returns unavailable immediately without blocking on ensureVenv when offline with no local runtimes or cached search venv', async () => {
    const { createSearchProcess } = await import('./searchProcess')
    const fakePyz = path.join(tempRoot, 'offline-sidecar.pyz')
    await fs.promises.writeFile(fakePyz, 'sidecar')

    const storeRoot = path.join(tempRoot, 'offline-store')
    const bundleDir = path.join(storeRoot, 'bundles', 'v1-snap-offline-12345678')
    await fs.promises.mkdir(bundleDir, { recursive: true })
    const bankBytes = Buffer.from('offline-search-bank')
    const bankSha = crypto.createHash('sha256').update(bankBytes).digest('hex')
    await fs.promises.writeFile(path.join(bundleDir, 'search_bank.npz'), bankBytes)
    await fs.promises.writeFile(
      path.join(bundleDir, 'manifest.json'),
      JSON.stringify({
        snapshot_id: 'snap-offline',
        model_version: 'v1',
        files: [{ path: 'search_bank.npz', sha256: bankSha, bytes: bankBytes.byteLength }]
      })
    )

    const ensureVenv = vi.fn(() => new Promise<string | null>(() => {}))
    const proc = createSearchProcess({
      isLocalInstallation: () => false,
      terminalEnvOf: () => null,
      broadcast: () => {},
      isFlagEnabled: async () => true,
      resolvePyz: () => fakePyz,
      extraPythons: () => [],
      ensureVenv,
      storeRoot,
      cacheRoot: path.join(tempRoot, 'offline-cache'),
      venvRoot: path.join(tempRoot, 'offline-missing-venv'),
      isOnline: () => false
    })

    try {
      const outcome = await Promise.race([
        proc.search(() => ({ query: 'portrait' })),
        new Promise<'timed_out'>((resolve) => setTimeout(() => resolve('timed_out'), 500))
      ])
      expect(outcome).not.toBe('timed_out')
      if (outcome === 'timed_out') return
      expect(outcome).toEqual({
        kind: 'unavailable',
        availability: { kind: 'no_local_build' }
      })
      expect(ensureVenv).not.toHaveBeenCalled()
    } finally {
      await proc.stopAll()
    }
  })

  it('treats launch, rename, and open-folder as non-mutating while flagging env-mutating build actions', () => {
    expect(changesBuildEnv('launch')).toBe(false)
    expect(changesBuildEnv('rename')).toBe(false)
    expect(changesBuildEnv('open-folder')).toBe(false)
    expect(changesBuildEnv('update-comfyui')).toBe(true)
    expect(changesBuildEnv('reinstall')).toBe(true)
    expect(changesBuildEnv('delete')).toBe(true)
  })
})
