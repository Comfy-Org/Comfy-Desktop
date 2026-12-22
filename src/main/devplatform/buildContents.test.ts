import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'
import { inspectLocalBuild, inspectShare } from './buildContents'

vi.mock('../lib/paths', () => ({ dataDir: () => os.tmpdir() }))
vi.mock('../settings', () => ({ get: () => undefined, defaults: {} }))

let install: InstallationRecord

async function fixture(relative: string, bytes = 1) {
  const target = path.join(install.installPath, relative)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, Buffer.alloc(bytes))
}

beforeEach(async () => {
  install = {
    id: 'fixture',
    sourceId: 'git',
    name: 'Synthetic',
    createdAt: '',
    installPath: await mkdtemp(path.join(os.tmpdir(), 'desktop-share-')),
    comfyVersion: { baseTag: 'v1.2.3', commit: 'deadbeef', commitsAhead: 0 }
  }
})

afterEach(async () => {
  await rm(install.installPath, { recursive: true, force: true })
})

it('reads enabled packs and distinct model destinations without guessing usage', async () => {
  await fixture('main.py', 12)
  await fixture('user/secrets.txt', 50)
  await fixture('custom_nodes/demo/__init__.py', 3)
  await fixture('custom_nodes/demo/weights.pt', 90)
  await fixture('custom_nodes/.disabled/skipped/__init__.py')
  await fixture('models/loras/sub/model.pt', 7)
  await fixture('models/vae/sub/model.pt', 8)
  expect(await inspectLocalBuild(install, [], null)).toEqual({
    comfyuiVersion: 'v1.2.3',
    baseSizeBytes: 12,
    nodes: [{ name: 'demo', type: 'git', sizeBytes: 3, lastUsedDaysAgo: null }],
    models: [
      { name: 'loras/sub/model.pt', type: 'loras', sizeBytes: 7, lastUsedDaysAgo: null },
      { name: 'vae/sub/model.pt', type: 'vae', sizeBytes: 8, lastUsedDaysAgo: null }
    ]
  })
})

it('marks the models the workspace refuses and says whether a name is why', async () => {
  await fixture('main.py')
  await fixture('models/loras/my best loras/détails v2.safetensors')
  await fixture('models/loras/détails/plain.safetensors')
  await fixture('models/loras/my_best-loras/détails v2.safetensors')
  await fixture('models/loras/_old/plain.safetensors')
  await fixture('models/loras/a..b.safetensors')
  await fixture('models/loras/_old/empty.safetensors', 0)
  const { models } = await inspectLocalBuild(install, [], null)
  expect(Object.fromEntries(models.map((model) => [model.name, model.unsupported]))).toStrictEqual({
    'loras/my best loras/détails v2.safetensors': 'folder-name',
    'loras/détails/plain.safetensors': 'folder-name',
    'loras/my_best-loras/détails v2.safetensors': undefined,
    'loras/_old/plain.safetensors': 'folder-name',
    'loras/a..b.safetensors': 'file-name',
    'loras/_old/empty.safetensors': 'other'
  })
})

it('keeps the flat checkout separate from the configured node directory', async () => {
  await fixture('main.py')
  await fixture('active/custom_nodes/test.py')
  const scan = await inspectShare(install, [], {
    cwd: install.installPath,
    args: ['--base-directory=active']
  })
  expect(scan.coreDir).toBe(install.installPath)
  expect(scan.customNodeRoot).toBe(path.join(install.installPath, 'active'))
  expect(scan.nodeIdentities.has('test.py')).toBe(true)
})

it('keeps a models-only build and respects the active launch directory', async () => {
  await fixture('ComfyUI/main.py')
  await fixture('ComfyUI/custom_nodes/wrong.py')
  await fixture('active/models/vae/only.pt', 8)
  const { contents: build, customNodeRoot } = await inspectShare(install, [], {
    cwd: install.installPath,
    args: ['--base-directory=active']
  })
  expect(customNodeRoot).toBe(path.join(install.installPath, 'active'))
  expect(build.nodes).toEqual([])
  expect(build.models.map((model) => model.name)).toEqual(['vae/only.pt'])
})

it('does not turn a broken pack directory or a partial model scan into an empty build', async () => {
  await fixture('main.py')
  await fixture('custom_nodes')
  await expect(inspectLocalBuild(install, [], null)).rejects.toThrow()
  await rm(path.join(install.installPath, 'custom_nodes'))
  await mkdir(path.join(install.installPath, 'extra_model_paths.yaml'))
  await expect(inspectLocalBuild(install, [], null)).rejects.toThrow('Incomplete')
})

it('uses the adopted base for packs and models without an available launch command', async () => {
  await fixture('ComfyUI/main.py')
  await fixture('ComfyUI/models/vae/wrong.pt')
  await fixture('active/custom_nodes/test.py')
  await fixture('active/models/vae/chosen.pt')
  const { contents: result, customNodeRoot } = await inspectShare(
    {
      ...install,
      adopted: true,
      adoptedBaseDir: path.join(install.installPath, 'active')
    },
    [],
    null
  )
  expect(customNodeRoot).toBe(path.join(install.installPath, 'active'))
  expect(result.nodes.map(({ name }) => name)).toEqual(['test.py'])
  expect(result.models.map(({ name }) => name)).toEqual(['vae/chosen.pt'])
})
