import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'
import { deployModelDraft } from './deployModels'
import { scanShareModels } from './shareFiles'
import { stagingModelUpload } from './shareUpload'

vi.mock('../lib/paths', () => ({ dataDir: () => os.tmpdir() }))
vi.mock('../settings', () => ({ get: () => undefined, defaults: {} }))

let root: string
let target: string
let install: InstallationRecord

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'share-files-'))
  const installPath = path.join(root, 'install')
  target = path.join(installPath, 'ComfyUI', 'models', 'vae', 'one.safetensors')
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, 'first')
  install = { id: 'test', name: 'Synthetic', sourceId: 'git', createdAt: '', installPath }
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

async function bytes(read: AsyncIterable<Uint8Array>) {
  const parts: Uint8Array[] = []
  for await (const part of read) parts.push(part)
  return Buffer.concat(parts).toString()
}

it('uses the sorted scan for shared folders and never serializes paths', async () => {
  const shared = path.join(root, 'shared')
  await mkdir(path.join(shared, 'loras', 'nested'), { recursive: true })
  await writeFile(path.join(shared, 'loras', 'nested', 'two.safetensors'), 'second')
  const { read, inventory } = await scanShareModels(install, [shared], () => null)
  expect(inventory.models.map((m) => m.name)).toEqual(['nested/two.safetensors', 'one.safetensors'])
  expect(JSON.stringify(inventory)).not.toContain(root)
  const { signal } = new AbortController()
  expect(await bytes(read('0', signal))).toBe('second')
  expect(await bytes(read('1', signal))).toBe('first')
  await expect(bytes(read(target, signal))).rejects.toThrow('Invalid model selection')
})

it('rejects a same-size replacement between matching and upload', async () => {
  const { read } = await scanShareModels(install, [], () => null)
  const { signal } = new AbortController()
  expect(await bytes(read('0', signal))).toBe('first')
  await rename(target, target + '.old')
  await writeFile(target, 'other')
  await expect(bytes(read('0', signal))).rejects.toThrow('Review the build')
})

it('detects changes during a read', async () => {
  await writeFile(target, Buffer.alloc(2 * 1024 * 1024))
  const { read } = await scanShareModels(install, [], () => null)
  const chunks = read('0', new AbortController().signal)
  expect((await chunks.next()).done).toBe(false)
  await writeFile(target, 'other')
  await expect(bytes(chunks)).rejects.toThrow('Review the build')
})

it('reads only the bytes that were asked for', async () => {
  const { read } = await scanShareModels(install, [], () => null)
  const { signal } = new AbortController()
  expect(await bytes(read('0', signal, { start: 1, end: 4 }))).toBe('irs')
})

it('notices a moved file while most of it is still unread', async () => {
  const size = 8 * 1024 * 1024
  await writeFile(target, Buffer.alloc(size))
  const { read } = await scanShareModels(install, [], () => null)
  const now = vi.spyOn(Date, 'now').mockReturnValue(0)
  let received = 0
  async function consume() {
    for await (const chunk of read('0', new AbortController().signal)) {
      received += chunk.byteLength
      if (received === chunk.byteLength) await rename(target, target + '.moved')
      now.mockReturnValue(2000)
    }
  }
  await expect(consume().finally(() => now.mockRestore())).rejects.toThrow('Review the build')
  expect(received).toBeLessThan(size / 2)
})

it('stops a stream on cancellation', async () => {
  await writeFile(target, Buffer.alloc(2 * 1024 * 1024))
  const { read } = await scanShareModels(install, [], () => null)
  const stop = new AbortController()
  const chunks = read('0', stop.signal)
  expect((await chunks.next()).done).toBe(false)
  stop.abort(new Error('Cancelled share'))
  await expect(chunks.next()).rejects.toThrow('Cancelled share')
})

it.skipIf(process.platform === 'win32')('refuses a substituted link to the same file', async () => {
  const { read } = await scanShareModels(install, [], () => null)
  await rename(target, target + '.old')
  await symlink(target + '.old', target)
  await expect(bytes(read('0', new AbortController().signal))).rejects.toThrow('Review the build')
})

async function linkModel() {
  const original = path.join(root, 'library.safetensors')
  await rename(target, original)
  await symlink(original, target)
  return original
}

it.skipIf(process.platform === 'win32')(
  'saves a draft with a catalog match and an uploaded model from symlinks',
  async () => {
    await linkModel()
    const second = path.join(root, 'second.safetensors')
    await writeFile(second, 'second')
    await symlink(second, path.join(path.dirname(target), 'two.safetensors'))
    const { inventory, read, checkFile } = await scanShareModels(install, [], () => null)
    expect(JSON.stringify(inventory)).not.toContain(root)
    const sha256 = createHash('sha256').update('first').digest('hex')
    const sourceUri = 'https://example.invalid/model'
    const saveDraft = vi.fn(async () => ({ workspaceId: 'ws', buildId: 'draft', editUrl: '' }))
    const bucket = 'comfy-builder-fixture-stg'
    vi.stubGlobal('__STAGING_SHARE_BUCKET__', bucket)
    const uploads: string[] = []
    const joinPieces = vi.fn(async () => {})
    vi.stubGlobal('fetch', async (_url: URL, init: RequestInit) => {
      uploads.push(await new Response(init.body).text())
      return new Response(null)
    })
    await deployModelDraft(
      {
        type: 'comfyui-desktop-2-snapshot',
        version: 3,
        exportedAt: '',
        installationName: 'Synthetic',
        snapshots: [],
        models: inventory.models,
        modelsTruncated: false
      },
      { ids: ['0', '1'] },
      {
        read,
        checkFile,
        matchNames: async () => [{ id: '0', sourceUri, sha256, sizeBytes: 5 }],
        matchHashes: async () => [],
        search: vi.fn(),
        progress: vi.fn(),
        approve: async () => ({ action: 'continue', uploadIds: ['1'] }),
        createBlob: async () => ({
          blobId: 'blob',
          deduplicated: false,
          parts: [
            {
              partNumber: 1,
              offsetBytes: 0,
              sizeBytes: 6,
              uploadUrl: `https://storage.googleapis.com/${bucket}/ws/blobs/blob/parts/1?X-Goog-Signature=synthetic`
            }
          ]
        }),
        upload: stagingModelUpload(
          'ws',
          read,
          { missingPieces: async () => [], joinPieces },
          (attempt) => attempt()
        ),
        saveDraft
      },
      new AbortController().signal
    )
    expect(uploads).toEqual(['second'])
    expect(joinPieces).toHaveBeenCalledExactlyOnceWith('blob')
    expect(saveDraft).toHaveBeenCalledExactlyOnceWith(expect.anything(), [
      { type: 'vae', filename: 'one.safetensors', sourceUri, sha256 },
      { type: 'vae', filename: 'two.safetensors', blobId: 'blob' }
    ])
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects a new link even when it resolves to the reviewed file',
  async () => {
    const original = await linkModel()
    const { read, checkFile } = await scanShareModels(install, [], () => null)
    await rename(target, target + '.old')
    await symlink(original, target)
    const { signal } = new AbortController()
    await expect(checkFile('0', signal)).rejects.toThrow('Review the build')
    await expect(bytes(read('0', signal))).rejects.toThrow('Review the build')
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects a same-size replacement at the canonical path',
  async () => {
    const original = await linkModel()
    const { read, checkFile } = await scanShareModels(install, [], () => null)
    await rename(original, original + '.old')
    await writeFile(original, 'other')
    const { signal } = new AbortController()
    await expect(checkFile('0', signal)).rejects.toThrow('Review the build')
    await expect(bytes(read('0', signal))).rejects.toThrow('Review the build')
  }
)

it.skipIf(process.platform === 'win32')(
  'rejects a link retargeted while reading the original file',
  async () => {
    await linkModel()
    const { read } = await scanShareModels(install, [], () => null)
    const chunks = read('0', new AbortController().signal)
    expect((await chunks.next()).done).toBe(false)
    const other = path.join(root, 'other.safetensors')
    await writeFile(other, 'other')
    await rm(target)
    await symlink(other, target)
    await expect(bytes(chunks)).rejects.toThrow('Review the build')
  }
)
