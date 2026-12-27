import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import {
  Unreachable,
  bundleKeyFor,
  createBundleStore,
  isBundlePath,
  isOfflineBundleError,
  orderedFileUrls,
  parseSearchBundleManifest,
  searchBundleUrl,
  type BundleDownload,
  type BundleManifestFile,
  type ManifestFetchOutcome
} from './bundles'

function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

const WEIGHTS_BYTES = Buffer.from('STEW2PK1-fake-weights-payload')
const TOKENIZER_BYTES = Buffer.from('fake-gemma-bpe-tokenizer')
const BANK_V1_BYTES = Buffer.from('fake-search-bank-rev1')
const BANK_V2_BYTES = Buffer.from('fake-search-bank-rev2-updated')

function makeManifestJson(
  snapshotId: string,
  bankBytes: Buffer = BANK_V1_BYTES,
  baseOrigin = 'https://catalog-assets.comfy.org',
  mirrorOrigin = 'https://cn-mirror.comfy.org'
) {
  const mkEntry = (filePath: string, payload: Buffer) => {
    const sha = sha256Hex(payload)
    return {
      path: filePath,
      url: `${baseOrigin}/search/${sha.slice(0, 16)}/${filePath}`,
      mirror_url: `${mirrorOrigin}/search/${sha.slice(0, 16)}/${filePath}`,
      sha256: sha,
      bytes: payload.byteLength
    }
  }
  return {
    snapshot_id: snapshotId,
    model_version: 'v1',
    files: [
      mkEntry('weights.bin', WEIGHTS_BYTES),
      mkEntry('tokenizer.model', TOKENIZER_BYTES),
      mkEntry('search_bank.npz', bankBytes)
    ]
  }
}

describe('lean C2 flat files[] bundle downloader', () => {
  let tempRoot: string

  beforeEach(async () => {
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'd1-bundles-test-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tempRoot, { recursive: true, force: true })
  })

  it('validates clean POSIX paths, flat C2 manifests, and HTTPS enforcement', () => {
    expect(isBundlePath('weights.bin')).toBe(true)
    expect(isBundlePath('sub/weights.bin')).toBe(true)
    expect(isBundlePath('../weights.bin')).toBe(false)
    expect(isBundlePath('/abs/weights.bin')).toBe(false)
    expect(isBundlePath('back\\slash.bin')).toBe(false)

    expect(searchBundleUrl('https://cloud.comfy.org')).toBe(
      'https://cloud.comfy.org/api/v1/catalog/search-bundle'
    )
    expect(searchBundleUrl('http://catalog.example.com:18495/extra?ignored=1')).toBe(
      'http://catalog.example.com:18495/api/v1/catalog/search-bundle'
    )

    const httpsManifest = makeManifestJson('snap-1')
    expect(parseSearchBundleManifest(httpsManifest)?.files).toHaveLength(3)

    const httpManifest = makeManifestJson(
      'snap-dev',
      BANK_V1_BYTES,
      'http://catalog.example.com:18495',
      'http://cdn.example.com:18495'
    )
    expect(parseSearchBundleManifest(httpManifest, { allowHttp: false })).toBeNull()
    expect(parseSearchBundleManifest(httpManifest, { allowHttp: true })?.snapshotId).toBe(
      'snap-dev'
    )

    expect(
      parseSearchBundleManifest({
        snapshot_id: 'snap-missing-bank',
        model_version: 'v1',
        files: httpsManifest.files.slice(0, 2)
      })
    ).toBeNull()
  })

  it('orders primary vs China mirror_url according to useChineseMirrors', () => {
    const file: Pick<BundleManifestFile, 'url' | 'mirrorUrl'> = {
      url: 'https://catalog-assets.comfy.org/a',
      mirrorUrl: 'https://cn-mirror.comfy.org/a'
    }
    expect(orderedFileUrls(file, false)).toEqual([
      'https://catalog-assets.comfy.org/a',
      'https://cn-mirror.comfy.org/a'
    ])
    expect(orderedFileUrls(file, true)).toEqual([
      'https://cn-mirror.comfy.org/a',
      'https://catalog-assets.comfy.org/a'
    ])
  })

  it('downloads content-addressed blobs atomically, skips unchanged weights on bank update, and handles ETag 304', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES],
      [sha256Hex(BANK_V2_BYTES), BANK_V2_BYTES]
    ])

    const availabilities: TemplateSearchAvailability[] = []
    const downloads: BundleDownload[] = []
    const transferredUrls: string[] = []
    const seenIfNoneMatch: (string | null)[] = []

    let serverEtag = '"etag-snap-1"'
    let serverManifest = makeManifestJson('snap-1', BANK_V1_BYTES)
    let return304 = false

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async (_url, ifNoneMatch): Promise<ManifestFetchOutcome> => {
        seenIfNoneMatch.push(ifNoneMatch)
        if (return304 && ifNoneMatch === serverEtag) {
          return { kind: 'not_modified', etag: serverEtag, snapshotId: serverManifest.snapshot_id }
        }
        return {
          kind: 'ok',
          body: JSON.stringify(serverManifest),
          etag: serverEtag,
          snapshotId: serverManifest.snapshot_id
        }
      },
      transfer: async (file) => {
        transferredUrls.push(file.url)
        const payload = payloadsBySha.get(file.sha256)
        if (!payload) return { ok: false, error: 'missing test payload' }
        await fs.promises.writeFile(file.tempPath, payload)
        file.onProgress(payload.byteLength)
        return { ok: true }
      },
      supports: async () => ({ sidecar: '0.4.1', major: 2, minMinor: 0 }),
      check: async () => 'ok',
      onAvailability: (a) => availabilities.push(a),
      onDownloaded: (d) => downloads.push(d)
    })

    await store.download({ trigger: 'launch' })
    expect(transferredUrls).toHaveLength(3)
    expect(downloads.at(-1)).toMatchObject({
      result: 'completed',
      snapshotId: 'snap-1',
      usedMirror: false
    })
    const firstBundle = await store.newest()
    expect(firstBundle?.snapshotId).toBe('snap-1')

    return304 = true
    transferredUrls.length = 0
    await store.download({ trigger: 'update_check' })
    expect(seenIfNoneMatch.at(-1)).toBe('"etag-snap-1"')
    expect(transferredUrls).toHaveLength(0)
    expect(downloads.at(-1)?.result).toBe('up_to_date')

    return304 = false
    serverEtag = '"etag-snap-2"'
    serverManifest = makeManifestJson('snap-2', BANK_V2_BYTES)
    await store.download({ trigger: 'update_check' })
    expect(transferredUrls).toHaveLength(1)
    expect(transferredUrls[0]).toContain('search_bank.npz')
    expect((await store.newest())?.snapshotId).toBe('snap-2')
  })

  it('fails over to China mirror_url when primary fails and honors useChineseMirrors primary preference', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])
    const downloads: BundleDownload[] = []
    const attempted: string[] = []
    let chineseMirrors = false

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      useChineseMirrors: () => chineseMirrors,
      fetchManifest: async () => ({
        kind: 'ok',
        body: JSON.stringify(makeManifestJson('snap-cn')),
        etag: '"cn-1"',
        snapshotId: 'snap-cn'
      }),
      transfer: async (file) => {
        attempted.push(file.url)
        if (file.url.startsWith('https://catalog-assets.comfy.org')) {
          return { ok: false, error: 'TCP reset' }
        }
        const payload = payloadsBySha.get(file.sha256)!
        await fs.promises.writeFile(file.tempPath, payload)
        return { ok: true }
      },
      supports: async () => ({ sidecar: '0.4.1', major: 2, minMinor: 0 }),
      check: async () => 'ok',
      onAvailability: () => {},
      onDownloaded: (d) => downloads.push(d)
    })

    await store.download({ trigger: 'bar' })
    expect(downloads.at(-1)).toMatchObject({
      result: 'completed',
      usedMirror: true
    })
    expect(attempted.some((u) => u.startsWith('https://catalog-assets.comfy.org'))).toBe(true)
    expect(attempted.some((u) => u.startsWith('https://cn-mirror.comfy.org'))).toBe(true)

    const cnNewest = await store.newest()
    expect(cnNewest?.version).toMatch(/^v1-snap-cn-[0-9a-f]{8}$/)
    await store.discard(cnNewest!.version)
    attempted.length = 0
    chineseMirrors = true
    await store.download({ trigger: 'retry' })
    expect(attempted).toEqual([])
  })

  it('handles DSA-12 cold first-offline, corrupted transfers, and incompatible bundle pairs cleanly', async () => {
    const availabilities: TemplateSearchAvailability[] = []
    let mode: 'offline' | 'corrupt_bytes' | 'incompatible_pair' = 'offline'

    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => {
        if (mode === 'offline') throw new Unreachable('ENOTFOUND')
        return {
          kind: 'ok',
          body: JSON.stringify(makeManifestJson('snap-err')),
          etag: '"err-1"',
          snapshotId: 'snap-err'
        }
      },
      transfer: async (file) => {
        if (mode === 'corrupt_bytes') {
          await fs.promises.writeFile(file.tempPath, Buffer.from('corrupted-partial-bytes'))
          return { ok: true }
        }
        await fs.promises.writeFile(file.tempPath, payloadsBySha.get(file.sha256)!)
        return { ok: true }
      },
      supports: async () => ({ sidecar: '0.4.1', major: 2, minMinor: 0 }),
      check: async () => (mode === 'incompatible_pair' ? 'invalid' : 'ok'),
      onAvailability: (a) => availabilities.push(a)
    })

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await store.download({ trigger: 'bar' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(warn).toHaveBeenCalledWith('[template-search] bundle download failed:', 'ENOTFOUND')
    expect(await store.newest()).toBeNull()

    mode = 'corrupt_bytes'
    await store.download({ trigger: 'retry' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'download_failed' })
    expect(await store.newest()).toBeNull()

    const leftoverParts = (
      await fs.promises.readdir(path.join(tempRoot, 'blobs')).catch(() => [] as string[])
    ).filter((name) => name.endsWith('.part'))
    expect(leftoverParts).toEqual([])

    mode = 'incompatible_pair'
    await store.download({ trigger: 'retry' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'bundle_corrupt' })
    expect(await store.newest()).toBeNull()
    warn.mockRestore()
  })

  it('does not promote an unverified bundle when sidecar check is deferred while builds are busy, and promotes with zero re-transfers once ready', async () => {
    const availabilities: TemplateSearchAvailability[] = []
    const transferred: string[] = []
    let checkReady = false

    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: JSON.stringify(makeManifestJson('snap-deferred')),
        etag: '"def-1"',
        snapshotId: 'snap-deferred'
      }),
      transfer: async (file) => {
        transferred.push(file.url)
        await fs.promises.writeFile(file.tempPath, payloadsBySha.get(file.sha256)!)
        return { ok: true }
      },
      supports: async () => ({ sidecar: '0.4.1', major: 2, minMinor: 0 }),
      check: async () => (checkReady ? 'ok' : 'deferred'),
      onAvailability: (a) => availabilities.push(a)
    })

    await store.download({ trigger: 'launch' })
    expect(await store.newest()).toBeNull()
    expect(availabilities.at(-1)).toEqual({ kind: 'waiting_for_build' })
    expect(transferred.length).toBeGreaterThan(0)

    transferred.length = 0
    checkReady = true
    await store.download({ quietly: true, trigger: 'build_ready' })
    expect(transferred).toEqual([])
    expect(await store.newest()).toMatchObject({
      version: expect.stringMatching(/^v1-snap-deferred-[0-9a-f]{8}$/),
      snapshotId: 'snap-deferred'
    })
  })

  it('assembles immutable digest-keyed dirs without touching an active bundle even on same snapshot_id, retains 1 rollback bundle, and prunes older retired dirs after stop', async () => {
    const bankV3Bytes = Buffer.from('fake-search-bank-rev3-latest')
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES],
      [sha256Hex(BANK_V2_BYTES), BANK_V2_BYTES],
      [sha256Hex(bankV3Bytes), bankV3Bytes]
    ])

    let activeVersion: string | null = null
    const promoted: string[] = []
    let currentManifest = makeManifestJson('snap-win', BANK_V1_BYTES)
    let etagCounter = 1

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: JSON.stringify(currentManifest),
        etag: `"etag-${etagCounter}"`,
        snapshotId: currentManifest.snapshot_id
      }),
      transfer: async (file) => {
        await fs.promises.writeFile(file.tempPath, payloadsBySha.get(file.sha256)!)
        return { ok: true }
      },
      check: async () => 'ok',
      activeBundleVersion: () => activeVersion,
      onBundlePromoted: (v) => promoted.push(v),
      onAvailability: () => {}
    })

    const key1 = bundleKeyFor('v1', 'snap-win', currentManifest.files)
    await store.download({ trigger: 'launch' })
    expect((await store.newest())?.version).toBe(key1)
    const writtenManifest = JSON.parse(
      fs.readFileSync(path.join(tempRoot, 'bundles', key1, 'manifest.json'), 'utf8')
    ) as { version?: string }
    expect(writtenManifest.version).toBe('0.1.0')

    activeVersion = key1
    etagCounter = 2
    currentManifest = makeManifestJson('snap-win', BANK_V2_BYTES)
    const key2 = bundleKeyFor('v1', 'snap-win', currentManifest.files)
    expect(key2).not.toBe(key1)
    await store.download({ quietly: true, trigger: 'update_check' })

    expect(promoted).toEqual([key1, key2])
    expect((await store.newest())?.version).toBe(key2)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key1, 'weights.bin'))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key2, 'weights.bin'))).toBe(true)

    etagCounter = 3
    currentManifest = makeManifestJson('snap-win-3', bankV3Bytes)
    const key3 = bundleKeyFor('v1', 'snap-win-3', currentManifest.files)
    await store.download({ quietly: true, trigger: 'update_check' })

    expect((await store.newest())?.version).toBe(key3)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key1, 'weights.bin'))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key2, 'weights.bin'))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key3, 'weights.bin'))).toBe(true)

    activeVersion = null
    await store.prune()
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key1))).toBe(false)
    expect(fs.existsSync(path.join(tempRoot, 'blobs', sha256Hex(BANK_V1_BYTES)))).toBe(false)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key2, 'weights.bin'))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'blobs', sha256Hex(BANK_V2_BYTES)))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', key3, 'weights.bin'))).toBe(true)

    await store.discard(key3)
    expect((await store.newest())?.version).toBe(key2)
  })

  it('requires catalog.json alongside split-format vecs.npz manifests', () => {
    const baseFiles = [
      {
        path: 'weights.bin',
        url: 'https://cdn.example.com/weights.bin',
        sha256: sha256Hex(WEIGHTS_BYTES),
        bytes: WEIGHTS_BYTES.byteLength
      },
      {
        path: 'tokenizer.model',
        url: 'https://cdn.example.com/tokenizer.model',
        sha256: sha256Hex(TOKENIZER_BYTES),
        bytes: TOKENIZER_BYTES.byteLength
      },
      {
        path: 'vecs.npz',
        url: 'https://cdn.example.com/vecs.npz',
        sha256: sha256Hex(BANK_V1_BYTES),
        bytes: BANK_V1_BYTES.byteLength
      }
    ]

    const missingCatalog = parseSearchBundleManifest({
      model_version: 'v1',
      snapshot_id: 'snap-split',
      files: baseFiles
    })
    expect(missingCatalog).toBeNull()

    const catalogBytes = Buffer.from('{"templates":[]}')
    const withCatalog = parseSearchBundleManifest({
      model_version: 'v1',
      snapshot_id: 'snap-split',
      files: [
        ...baseFiles,
        {
          path: 'catalog.json',
          url: 'https://cdn.example.com/catalog.json',
          sha256: sha256Hex(catalogBytes),
          bytes: catalogBytes.byteLength
        }
      ]
    })
    expect(withCatalog).not.toBeNull()
    expect(withCatalog?.snapshotId).toBe('snap-split')
  })

  it('keeps cached ready bundle uninterrupted when background refresh fails offline (BUG-4)', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])
    const availabilities: TemplateSearchAvailability[] = []
    const downloads: BundleDownload[] = []
    let failOffline = false

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => {
        if (failOffline) throw new Unreachable('Error: net::ERR_CONNECTION_REFUSED')
        return {
          kind: 'ok',
          body: JSON.stringify(makeManifestJson('snap-cached')),
          etag: '"cached-1"',
          snapshotId: 'snap-cached'
        }
      },
      transfer: async (file) => {
        await fs.promises.writeFile(file.tempPath, payloadsBySha.get(file.sha256)!)
        return { ok: true }
      },
      check: async () => 'ok',
      onAvailability: (a) => availabilities.push(a),
      onDownloaded: (d) => downloads.push(d)
    })

    await store.download({ trigger: 'launch' })
    expect(await store.newest()).not.toBeNull()

    availabilities.length = 0
    downloads.length = 0
    failOffline = true

    await store.download({ quietly: true, trigger: 'launch' })
    await store.download({ quietly: true, trigger: 'update_check' })
    await store.download({ trigger: 'retry' })

    expect(availabilities).toEqual([])
    expect(downloads).toEqual([
      expect.objectContaining({
        result: 'failed',
        trigger: 'launch',
        hasCachedBundle: true,
        failureReason: 'offline'
      }),
      expect.objectContaining({
        result: 'failed',
        trigger: 'update_check',
        hasCachedBundle: true,
        failureReason: 'offline'
      }),
      expect.objectContaining({
        result: 'failed',
        trigger: 'retry',
        hasCachedBundle: true,
        failureReason: 'offline'
      })
    ])
    expect(await store.prepare()).toMatchObject({
      kind: 'ready',
      snapshotId: 'snap-cached'
    })
  })

  it('classifies cold-start network errors as offline and preserves offline across prepare(), while HTTP 500 stays download_failed (BUG-9)', async () => {
    expect(isOfflineBundleError(new Error('net::ERR_CONNECTION_REFUSED'))).toBe(true)
    expect(isOfflineBundleError(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe(true)
    expect(isOfflineBundleError(new Error('net::ERR_NAME_NOT_RESOLVED'))).toBe(true)
    expect(isOfflineBundleError(new Error('Failed to download weights.bin: ECONNREFUSED'))).toBe(
      true
    )
    expect(isOfflineBundleError(new Error('ENOTFOUND catalog.comfy.org'))).toBe(true)
    expect(isOfflineBundleError(new Error('ETIMEDOUT'))).toBe(true)
    expect(isOfflineBundleError(new Error('anything'), false)).toBe(true)
    expect(isOfflineBundleError(new Error('https://cloud.comfy.org answered 500'))).toBe(false)
    expect(isOfflineBundleError(new Error('Failed to download weights.bin: HTTP 503'))).toBe(false)

    const availabilities: TemplateSearchAvailability[] = []
    let mode: 'refused' | 'transfer_refused' | 'http_500' = 'refused'
    let online = true

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      isOnline: () => online,
      fetchManifest: async () => {
        if (mode === 'refused') throw new Error('net::ERR_CONNECTION_REFUSED')
        if (mode === 'http_500')
          throw new Error('https://cloud.comfy.org/api/v1/catalog/search-bundle answered 500')
        return {
          kind: 'ok',
          body: JSON.stringify(makeManifestJson('snap-net')),
          etag: '"net-1"',
          snapshotId: 'snap-net'
        }
      },
      transfer: async () => ({
        ok: false,
        error: 'ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:443'
      }),
      check: async () => 'ok',
      onAvailability: (a) => availabilities.push(a)
    })

    await store.download({ trigger: 'bar' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'offline' })

    mode = 'transfer_refused'
    await store.download({ trigger: 'retry' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'offline' })

    mode = 'http_500'
    await store.download({ trigger: 'retry' })
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'download_failed' })
    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'download_failed' })

    online = false
    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'offline' })
  })

  it('fails fast on cold-start ECONNREFUSED without sticking on downloading 0/0, avoids re-downloading on subsequent prepare(), and recovers on explicit retry (QA-D5)', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])
    const availabilities: TemplateSearchAvailability[] = []
    let fetchCalls = 0
    let serverOnline = false
    let netOnline = true

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      isOnline: () => netOnline,
      fetchManifest: async () => {
        fetchCalls++
        if (!serverOnline) throw new Unreachable('Error: connect ECONNREFUSED 127.0.0.1:18495')
        return {
          kind: 'ok',
          body: JSON.stringify(makeManifestJson('snap-recovered')),
          etag: '"rec-1"',
          snapshotId: 'snap-recovered'
        }
      },
      transfer: async (file) => {
        await fs.promises.writeFile(file.tempPath, payloadsBySha.get(file.sha256)!)
        return { ok: true }
      },
      check: async () => 'ok',
      onAvailability: (a) => availabilities.push(a)
    })

    const first = await store.prepare()
    expect(first).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(fetchCalls).toBe(1)

    const second = await store.prepare()
    const third = await store.prepare()
    expect(second).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(third).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(fetchCalls).toBe(1)
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })

    serverOnline = true
    await store.download({ trigger: 'retry' })
    expect(fetchCalls).toBe(2)
    expect(await store.newest()).toMatchObject({ snapshotId: 'snap-recovered' })
    expect(await store.prepare()).toMatchObject({ kind: 'ready', snapshotId: 'snap-recovered' })

    await store.discard((await store.newest())!.version)
    fetchCalls = 0
    netOnline = false
    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'offline' })
    await store.download({ trigger: 'retry' })
    expect(fetchCalls).toBe(0)
  })

  it('marks waitingForRetry and emits offline availability when quiet cold-start launch download fails (QA-D5)', async () => {
    const availabilities: TemplateSearchAvailability[] = []
    let fetchCalls = 0

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => {
        fetchCalls++
        throw new Unreachable('Error: net::ERR_CONNECTION_REFUSED')
      },
      transfer: async () => ({ ok: false, error: 'unreachable' }),
      check: async () => 'ok',
      onAvailability: (a) => availabilities.push(a)
    })

    await store.download({ quietly: true, trigger: 'launch' })
    expect(fetchCalls).toBe(1)
    expect(availabilities.at(-1)).toEqual({ kind: 'unavailable', reason: 'offline' })

    expect(await store.prepare()).toEqual({ kind: 'unavailable', reason: 'offline' })
    expect(fetchCalls).toBe(1)
  })

  it('emits starting availability between 100% blob completion and bundle integrity check', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES]
    ])
    const events: string[] = []

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: JSON.stringify(makeManifestJson('snap-starting')),
        etag: '"start-1"',
        snapshotId: 'snap-starting'
      }),
      transfer: async (file) => {
        const payload = payloadsBySha.get(file.sha256)!
        await fs.promises.writeFile(file.tempPath, payload)
        file.onProgress(payload.byteLength)
        return { ok: true }
      },
      check: async () => {
        events.push('check')
        return 'ok'
      },
      onAvailability: (a) => {
        if (a.kind === 'downloading') events.push(`downloading:${a.received}/${a.total}`)
        else events.push(a.kind)
      }
    })

    await store.download({ trigger: 'bar' })

    const total = WEIGHTS_BYTES.byteLength + TOKENIZER_BYTES.byteLength + BANK_V1_BYTES.byteLength
    const fullDownloadIdx = events.lastIndexOf(`downloading:${total}/${total}`)
    const startingIdx = events.indexOf('starting')
    const checkIdx = events.indexOf('check')
    expect(fullDownloadIdx).toBeGreaterThanOrEqual(0)
    expect(startingIdx).toBeGreaterThan(fullDownloadIdx)
    expect(checkIdx).toBeGreaterThan(startingIdx)
  })
})
