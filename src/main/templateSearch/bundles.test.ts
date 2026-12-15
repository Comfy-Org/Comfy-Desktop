import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import {
  Unreachable,
  createBundleStore,
  isBundlePath,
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
    expect(searchBundleUrl('http://100.64.0.42:18495/extra?ignored=1')).toBe(
      'http://100.64.0.42:18495/api/v1/catalog/search-bundle'
    )

    const httpsManifest = makeManifestJson('snap-1')
    expect(parseSearchBundleManifest(httpsManifest)?.files).toHaveLength(3)

    const httpManifest = makeManifestJson(
      'snap-dev',
      BANK_V1_BYTES,
      'http://100.64.0.42:18495',
      'http://100.64.0.42:18495'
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

    await store.discard('v1-snap-cn')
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
      version: 'v1-snap-deferred',
      snapshotId: 'snap-deferred'
    })
  })

  it('downloads blobs immediately without supports() and preserves active running bundle dir across background update_check until prune()', async () => {
    const payloadsBySha = new Map<string, Buffer>([
      [sha256Hex(WEIGHTS_BYTES), WEIGHTS_BYTES],
      [sha256Hex(TOKENIZER_BYTES), TOKENIZER_BYTES],
      [sha256Hex(BANK_V1_BYTES), BANK_V1_BYTES],
      [sha256Hex(BANK_V2_BYTES), BANK_V2_BYTES]
    ])

    let activeVersion: string | null = null
    const promoted: string[] = []
    let currentManifest = makeManifestJson('snap-win-1', BANK_V1_BYTES)

    const store = createBundleStore({
      root: tempRoot,
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: JSON.stringify(currentManifest),
        etag: `"${currentManifest.snapshot_id}"`,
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

    await store.download({ trigger: 'launch' })
    expect((await store.newest())?.version).toBe('v1-snap-win-1')

    activeVersion = 'v1-snap-win-1'
    currentManifest = makeManifestJson('snap-win-2', BANK_V2_BYTES)
    await store.download({ quietly: true, trigger: 'update_check' })

    expect(promoted).toEqual(['v1-snap-win-1', 'v1-snap-win-2'])
    expect((await store.newest())?.version).toBe('v1-snap-win-2')
    expect(fs.existsSync(path.join(tempRoot, 'bundles', 'v1-snap-win-1', 'weights.bin'))).toBe(true)
    expect(fs.existsSync(path.join(tempRoot, 'blobs', sha256Hex(BANK_V1_BYTES)))).toBe(true)

    activeVersion = null
    await store.prune()
    expect(fs.existsSync(path.join(tempRoot, 'bundles', 'v1-snap-win-1'))).toBe(false)
    expect(fs.existsSync(path.join(tempRoot, 'blobs', sha256Hex(BANK_V1_BYTES)))).toBe(false)
    expect(fs.existsSync(path.join(tempRoot, 'bundles', 'v1-snap-win-2', 'weights.bin'))).toBe(true)
  })
})
