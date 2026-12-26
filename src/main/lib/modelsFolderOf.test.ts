import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ get: vi.fn(), settings: {} as Record<string, unknown> }))

vi.mock('electron', () => ({ app: { getPath: () => '/nonexistent' } }))
vi.mock('../installations', () => ({ get: mocks.get, list: vi.fn() }))
vi.mock('../settings', () => ({
  get: (key: string) => mocks.settings[key],
  defaults: { modelsDirs: [path.resolve('/default/models')] }
}))

import { modelsFolderOf } from './modelDownloadPaths'

const SHARED = path.resolve('/shared/models')
const EXTRA = path.resolve('/extra/models')
const BUILD = path.resolve('/builds/lab')

describe('the folder a build saves new models to', () => {
  beforeEach(() => {
    mocks.settings = { modelsDirs: [SHARED] }
  })

  it.each([
    ['the shared downloads folder', {}, { path: SHARED, shared: true }],
    [
      'the folder picked just for the build',
      { modelDirs: [EXTRA], modelDirsPrimary: EXTRA },
      { path: EXTRA, shared: false }
    ],
    [
      'the build’s own folder when it does not share',
      { useSharedModels: false },
      { path: path.join(BUILD, 'ComfyUI', 'models'), shared: false }
    ]
  ])('is %s', async (_name, inst, folder) => {
    mocks.get.mockResolvedValue({ id: 'lab', installPath: BUILD, ...inst })
    expect(await modelsFolderOf('lab')).toEqual(folder)
  })

  it('is unknown for a build that is not installed here', async () => {
    mocks.get.mockResolvedValue(null)
    expect(await modelsFolderOf('gone')).toBeNull()
  })
})
