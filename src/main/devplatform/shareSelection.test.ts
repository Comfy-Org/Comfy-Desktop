import { expect, it, vi } from 'vitest'
import os from 'node:os'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import { prepareLocalShare } from './shareSelection'

vi.mock('../lib/paths', () => ({ dataDir: () => os.tmpdir() }))
vi.mock('../settings', () => ({ get: () => undefined, defaults: {} }))

function setup() {
  const models = ['vae', 'loras'].map((folder) => ({ folder, name: 'one.pt', size: 3 }))
  const snapshot: SnapshotUploadEnvelope = {
    type: 'comfyui-desktop-2-snapshot',
    version: 3,
    installationName: 'Original',
    exportedAt: '',
    models,
    modelsTruncated: false,
    snapshots: [
      {
        version: 2,
        createdAt: '',
        trigger: 'manual',
        label: null,
        comfyui: { ref: 'v1', commit: null, releaseTag: 'v1', variant: '' },
        pythonVersion: '3.12',
        pipPackages: { wheel: '0.44' },
        customNodes: ['kept', 'removed', 'disabled'].map((dirName) => ({
          id: dirName,
          type: 'git',
          dirName,
          enabled: dirName !== 'disabled'
        }))
      }
    ]
  }
  const item = (name: string) => ({ name, type: 'model', sizeBytes: 3, lastUsedDaysAgo: null })
  const preview = {
    installationId: 'install',
    contents: {
      comfyuiVersion: 'v1',
      baseSizeBytes: 10,
      nodes: ['kept', 'removed'].map(item),
      models: ['loras/one.pt', 'vae/one.pt'].map(item)
    }
  }
  const request = {
    kind: 'share' as const,
    installationId: 'install',
    name: 'Edited',
    runsOnCloud: false,
    targetOs: ['windows'],
    removedModels: ['vae/one.pt'],
    removedNodes: ['removed']
  }
  const jobs = {
    matchNames: vi.fn(async () => []),
    matchHashes: vi.fn(async () => []),
    progress: vi.fn(),
    onNode: vi.fn(),
    onCheck: vi.fn(),
    read: vi.fn(async function* () {
      yield Uint8Array.of(0, 1, 2)
    }),
    approve: vi.fn(async () => ({
      action: 'continue' as const,
      uploadIds: ['1'],
      searchRemaining: false
    })),
    createBlob: vi.fn(async () => ({ blobId: 'reuse', deduplicated: true })),
    upload: vi.fn(),
    search: vi.fn(),
    saveDraft: vi.fn(async (_snapshot: SnapshotUploadEnvelope, _models: unknown[]) => ({
      workspaceId: 'workspace',
      buildId: 'draft',
      editUrl: ''
    }))
  }
  const run = () =>
    prepareLocalShare(preview, snapshot, request, jobs, new AbortController().signal)
  return { request, snapshot, jobs, run, preview }
}

it('honors folder-qualified exclusions, saved packages and a share without a Cloud deployment', async () => {
  const { run, jobs } = setup()
  await run()
  expect(jobs.read).toHaveBeenCalledExactlyOnceWith('1', expect.any(AbortSignal))
  expect(jobs.upload).not.toHaveBeenCalled()
  const [saved, models] = jobs.saveDraft.mock.calls[0]!
  expect(saved.installationName).toBe('Edited')
  expect(saved.snapshots[0]).toMatchObject({
    pythonVersion: '3.12',
    pipPackages: { wheel: '0.44' },
    customNodes: [{ dirName: 'kept' }]
  })
  expect(models).toEqual([{ type: 'loras', filename: 'one.pt', blobId: 'reuse' }])
})

it('stops before lookup when the installation, reviewed list or size changes', async () => {
  const { run, jobs, snapshot, request } = setup()
  request.installationId = 'different'
  await expect(run()).rejects.toThrow()
  request.installationId = 'install'
  snapshot.models[0]!.size++
  await expect(run()).rejects.toThrow()
  snapshot.models.push({ folder: 'vae', name: 'new.pt', size: 3 })
  await expect(run()).rejects.toThrow()
  expect(jobs.matchNames).not.toHaveBeenCalled()
  expect(jobs.saveDraft).not.toHaveBeenCalled()
})

it('shows only enabled, selected packs and verified model outcomes', async () => {
  const { jobs, run } = setup()
  await run()
  expect(jobs.onNode.mock.calls).toEqual([['kept', 'git']])
  expect(jobs.onCheck.mock.calls).toEqual([
    [{ pass: 'catalog', name: 'loras/one.pt', result: 'unknown' }],
    [{ pass: 'fingerprint', name: 'loras/one.pt', result: 'unknown' }]
  ])
})

it.each([
  [[], [], 0],
  [['other.pt'], [], 0],
  [['one.pt'], [], 1],
  [[], ['one.pt'], 1],
  [['one.pt'], ['one.pt'], 1]
] as const)(
  'uses only names allowed for this search and never repeats them',
  async (early, later, count) => {
    const { jobs, request, snapshot, preview } = setup()
    await prepareLocalShare(
      preview,
      snapshot,
      { ...request, searchLargeNames: [...early] },
      {
        ...jobs,
        largeModelBytes: 3,
        searchAvailable: () => true,
        approve: async () => ({
          action: 'continue',
          uploadIds: [],
          searchRemaining: true,
          searchNames: [...later]
        })
      },
      new AbortController().signal
    )
    expect(jobs.search).toHaveBeenCalledTimes(count)
    expect(jobs.createBlob).not.toHaveBeenCalled()
  }
)
