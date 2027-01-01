import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'
import { configurePygit2, isPygit2Configured, resetPygit2State } from '../lib/git'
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
  await fixture('models/loras/SDXL 1.0/v2 - final/plain.safetensors')
  await fixture('models/loras/détails/plain.safetensors')
  await fixture('models/loras/my_best-loras/détails v2.safetensors')
  await fixture('models/loras/_old/plain.safetensors')
  await fixture('models/loras/a..b.safetensors')
  await fixture('models/loras/_old/empty.safetensors', 0)
  const { models } = await inspectLocalBuild(install, [], null)
  expect(Object.fromEntries(models.map((model) => [model.name, model.unsupported]))).toStrictEqual({
    'loras/my best loras/détails v2.safetensors': undefined,
    'loras/SDXL 1.0/v2 - final/plain.safetensors': undefined,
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

function git(cwd: string, ...args: string[]) {
  execFileSync(
    'git',
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'init.defaultBranch=main']
      .concat('-c', 'commit.gpgsign=false')
      .concat(args),
    { cwd, stdio: 'ignore' }
  )
}

async function clonedPack(name: string) {
  const online = path.join(install.installPath, 'online', name)
  await fixture(`online/${name}/nodes.py`)
  git(online, 'init')
  git(online, 'add', '.')
  git(online, 'commit', '-m', 'first')
  await mkdir(path.join(install.installPath, 'custom_nodes'), { recursive: true })
  const pack = path.join(install.installPath, 'custom_nodes', name)
  git(install.installPath, 'clone', online, pack)
  return pack
}

it('marks the packs whose edits or commits are not online', async () => {
  await fixture('main.py')
  await clonedPack('clean')
  const edited = await clonedPack('edited')
  await writeFile(path.join(edited, 'nodes.py'), 'edited')
  const committed = await clonedPack('committed')
  git(committed, 'commit', '--allow-empty', '-m', 'local')
  await writeFile(path.join(await clonedPack('untracked'), 'cache.txt'), 'generated')
  await fixture('custom_nodes/no_repository/__init__.py')
  const { nodes } = await inspectLocalBuild(install, [], null)
  expect(Object.fromEntries(nodes.map((node) => [node.name, node.localChanges]))).toEqual({
    clean: undefined,
    edited: true,
    committed: true,
    untracked: undefined,
    no_repository: undefined
  })
})

it('does not run the file watcher or index hook of a pack while checking it', async () => {
  await fixture('main.py')
  const pack = await clonedPack('configured')
  const marker = path.join(install.installPath, 'ran')
  const program = path.join(install.installPath, 'program.sh')
  await writeFile(program, `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  await writeFile(path.join(pack, 'nodes.py'), 'edited')
  await mkdir(path.join(pack, '.git', 'hooks'), { recursive: true })
  await copyFile(program, path.join(pack, '.git', 'hooks', 'post-index-change'))
  git(pack, 'config', 'core.fsmonitor', program)
  const { nodes } = await inspectLocalBuild(install, [], null)
  expect(nodes).toMatchObject([{ name: 'configured', localChanges: true }])
  expect(existsSync(marker)).toBe(false)
})

it('keeps the bundled git usable for other builds when pack checks fail', async () => {
  await fixture('main.py')
  for (const name of ['one', 'two', 'three', 'four']) await clonedPack(name)
  configurePygit2(path.join(install.installPath, 'missing-python'), 'git_operations.py')
  try {
    await inspectLocalBuild(install, [], null)
    expect(isPygit2Configured()).toBe(true)
  } finally {
    resetPygit2State()
  }
})
