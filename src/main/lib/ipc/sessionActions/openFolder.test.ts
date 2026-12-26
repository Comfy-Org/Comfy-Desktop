import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../../../installations'

const mocks = vi.hoisted(() => ({
  openPath: vi.fn(),
  sessions: new Map<string, unknown>(),
  settings: {} as Record<string, unknown>
}))

vi.mock('electron', () => ({ app: { getPath: () => '/nonexistent' } }))
vi.mock('../../../settings', () => ({
  get: (key: string) => mocks.settings[key],
  defaults: { modelsDirs: [], inputDir: '', outputDir: '' }
}))
vi.mock('../../../installations', () => ({ get: vi.fn(), list: vi.fn() }))
vi.mock('../shared', async () => ({
  _runningSessions: mocks.sessions,
  fs: await import('node:fs'),
  installations: {},
  i18n: { t: (key: string, values: Record<string, string>) => `${key} ${values.path}` },
  keepsComfyRunningWhenWindowCloses: () => false,
  openPath: mocks.openPath,
  stopRunning: vi.fn()
}))

import { handleOpenFolder } from './basic'

let root: string

function folder(...parts: string[]): string {
  const dir = path.join(root, ...parts)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

async function open(inst: Record<string, unknown>, wanted?: string) {
  return handleOpenFolder({
    event: {} as never,
    installationId: 'lab',
    inst: { id: 'lab', sourceId: 'standalone', installPath: root, ...inst } as InstallationRecord,
    actionData: wanted ? { folder: wanted } : undefined
  })
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-folder-'))
  folder('ComfyUI')
  mocks.openPath.mockReset().mockResolvedValue('')
  mocks.sessions.clear()
  mocks.settings = {
    modelsDirs: [folder('shared', 'models')],
    inputDir: folder('shared', 'input'),
    outputDir: folder('shared', 'output')
  }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('opening a folder of a build', () => {
  it('opens the build itself when no folder is named', async () => {
    expect(await open({})).toEqual({ ok: true })
    expect(mocks.openPath).toHaveBeenCalledWith(root)
  })

  it.each(['models', 'input', 'output'])(
    'opens the shared %s folder the build uses',
    async (kind) => {
      expect(await open({}, kind)).toEqual({ ok: true })
      expect(mocks.openPath).toHaveBeenCalledWith(path.join(root, 'shared', kind))
    }
  )

  it.each([
    ['models', { useSharedModels: false }],
    ['input', { useSharedInput: false }],
    ['output', { useSharedOutput: false }]
  ])('opens the build’s own %s folder when it does not share', async (kind, inst) => {
    const own = folder('ComfyUI', kind)
    await open(inst, kind)
    expect(mocks.openPath).toHaveBeenCalledWith(own)
  })

  it('opens the output folder a running build started with', async () => {
    const started = folder('started-with')
    mocks.sessions.set('lab', { launchFolders: { input: started, output: started } })
    await open({}, 'output')
    expect(mocks.openPath).toHaveBeenCalledWith(started)
  })

  it('opens the custom nodes the build loads, also from another base directory', async () => {
    const own = folder('ComfyUI', 'custom_nodes')
    const adopted = folder('legacy', 'custom_nodes')
    const fromArgs = folder('elsewhere', 'custom_nodes')
    const adoptedBuild = { adopted: true, adoptedBaseDir: path.dirname(adopted) }

    await open({}, 'custom-nodes')
    await open(adoptedBuild, 'custom-nodes')
    await open(
      { ...adoptedBuild, launchArgs: `--base-directory "${path.dirname(fromArgs)}"` },
      'custom-nodes'
    )

    expect(mocks.openPath.mock.calls.flat()).toEqual([own, adopted, fromArgs])
  })

  it.each([
    ['models', 'modelsDirs'],
    ['input', 'inputDir'],
    ['output', 'outputDir']
  ])('creates a missing %s folder where its parent exists, then opens it', async (kind, key) => {
    const missing = path.join(root, 'shared', `new-${kind}`)
    mocks.settings[key] = key === 'modelsDirs' ? [missing] : missing

    expect(await open({}, kind)).toEqual({ ok: true })

    expect(fs.statSync(missing).isDirectory()).toBe(true)
    expect(mocks.openPath).toHaveBeenCalledExactlyOnceWith(missing)
  })

  it.each([
    ['models', 'modelsDirs'],
    ['input', 'inputDir'],
    ['output', 'outputDir']
  ])('creates nothing for a %s folder on a drive that is not there', async (kind, key) => {
    const drive = path.join(root, 'unplugged-drive')
    const missing = path.join(drive, kind)
    mocks.settings[key] = key === 'modelsDirs' ? [missing] : missing

    const result = await open({}, kind)

    expect(result.ok).toBe(false)
    expect(result.message).toContain(missing)
    expect(fs.existsSync(drive)).toBe(false)
    expect(mocks.openPath).not.toHaveBeenCalled()
  })

  it('says which folder is missing instead of opening nothing', async () => {
    const result = await open({}, 'custom-nodes')
    expect(result.ok).toBe(false)
    expect(result.message).toContain(path.join(root, 'ComfyUI', 'custom_nodes'))
    expect(fs.existsSync(path.join(root, 'ComfyUI', 'custom_nodes'))).toBe(false)
    expect(mocks.openPath).not.toHaveBeenCalled()
  })
})
