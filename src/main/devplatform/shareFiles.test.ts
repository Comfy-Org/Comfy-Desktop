import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'
import { scanShareModels } from './shareFiles'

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
