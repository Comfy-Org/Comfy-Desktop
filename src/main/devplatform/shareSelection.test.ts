import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import os from 'node:os'
import type { LocalPublication } from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { ComfyBuilderApiError, type ComfyBuilderClient } from '../comfybuilder/client'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import { nodeIdentity } from './buildContents'
import { localShareJob } from './shareJob'
import { prepareLocalShare } from './shareSelection'

vi.mock('../lib/paths', () => ({ dataDir: () => os.tmpdir() }))
vi.mock('../settings', () => ({ get: () => undefined, defaults: {} }))
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }))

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
  const item = (name: string, type: string) => ({ name, type, sizeBytes: 3, lastUsedDaysAgo: null })
  const preview = {
    installationId: 'install',
    nodeIdentities: new Map(
      snapshot.snapshots[0]!.customNodes.map((node) => [node.dirName, nodeIdentity(node)])
    ),
    contents: {
      comfyuiVersion: 'v1',
      baseSizeBytes: 10,
      nodes: ['kept', 'removed'].map((name) => item(name, 'git')),
      models: [item('loras/one.pt', 'loras'), item('vae/one.pt', 'vae')]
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
    matchHashes: vi.fn(async (): Promise<{ id: string; sourceUri: string }[]> => []),
    progress: vi.fn(),
    onNode: vi.fn(),
    onCheck: vi.fn(),
    checkFile: vi.fn(async () => {}),
    read: vi.fn(async function* () {
      yield Uint8Array.of(0, 1, 2)
    }),
    approve: vi.fn(async () => ({
      action: 'continue' as const,
      uploadIds: ['1']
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

it.each([
  { type: 'cnr' },
  { id: 'other' },
  { version: '2.0' },
  { commit: 'abcd' },
  { url: 'https://example.org/other' }
])('rejects a node changed under the reviewed directory name (%j)', async (change) => {
  const { run, jobs, snapshot } = setup()
  Object.assign(snapshot.snapshots[0]!.customNodes[0]!, change)
  await expect(run()).rejects.toThrow('The build changed. Review it again.')
  expect(jobs.matchNames).not.toHaveBeenCalled()
  expect(jobs.saveDraft).not.toHaveBeenCalled()
})

it('saves the selected nodes when an excluded node changes commit', async () => {
  const { run, jobs, snapshot } = setup()
  snapshot.snapshots[0]!.customNodes[1]!.commit = 'abcd'
  await run()
  const [saved] = jobs.saveDraft.mock.calls[0]!
  expect(saved.snapshots[0]!.customNodes.map((node) => node.dirName)).toEqual(['kept'])
})

it('shows only enabled, selected packs and verified model outcomes', async () => {
  const { jobs, run } = setup()
  await run()
  expect(jobs.onNode.mock.calls).toEqual([['kept', 'git']])
  expect(jobs.onCheck.mock.calls).toEqual([
    [{ pass: 'catalog', name: 'loras/one.pt', result: 'unknown', settled: false }],
    [{ pass: 'fingerprint', name: 'loras/one.pt', result: 'unknown', settled: true }]
  ])
})

function searchingRun(
  search: (signal: AbortSignal) => Promise<void>,
  skip = new AbortController()
) {
  const { jobs, request, snapshot, preview } = setup()
  jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
  jobs.search.mockImplementation(async (_names: string[], signal: AbortSignal) => search(signal))
  const running = prepareLocalShare(
    preview,
    snapshot,
    request,
    { ...jobs, searchAvailable: () => true, skipSearch: skip.signal },
    new AbortController().signal
  )
  return { jobs, running, skip }
}

it('settles a miss only after the online search has checked it', async () => {
  const { jobs, running } = searchingRun(async () => {})
  jobs.matchHashes
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: '1', sourceUri: 'hf://found' }])
  await running
  expect(jobs.onCheck.mock.calls).toEqual([
    [{ pass: 'catalog', name: 'loras/one.pt', result: 'unknown', settled: false }],
    [{ pass: 'fingerprint', name: 'loras/one.pt', result: 'unknown', settled: false }],
    [{ pass: 'web', name: 'loras/one.pt', result: 'verified', settled: true }]
  ])
})

it('settles the misses as unmatched when the person skips the online search', async () => {
  const skip = new AbortController()
  const { jobs, running } = searchingRun(
    (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        skip.abort()
      }),
    skip
  )
  await running
  expect(jobs.onCheck.mock.calls.at(-1)).toEqual([
    { pass: 'web', name: 'loras/one.pt', result: 'unknown', settled: true }
  ])
  expect(jobs.approve).toHaveBeenCalledOnce()
})

it('settles a miss at the fingerprint pass when its name cannot be searched online', async () => {
  const { jobs, request, snapshot, preview } = setup()
  snapshot.models[1]!.name = 'one (copy).pt'
  preview.contents.models[0]!.name = 'loras/one (copy).pt'
  await prepareLocalShare(
    preview,
    snapshot,
    request,
    { ...jobs, searchAvailable: () => true },
    new AbortController().signal
  )
  expect(jobs.search).not.toHaveBeenCalled()
  expect(jobs.onCheck.mock.calls.at(-1)).toEqual([
    { pass: 'fingerprint', name: 'loras/one (copy).pt', result: 'unknown', settled: true }
  ])
})

it('automatically checks only the selected filenames before the upload decision', async () => {
  const { jobs, request, snapshot, preview } = setup()
  jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
  await prepareLocalShare(
    preview,
    snapshot,
    request,
    { ...jobs, searchAvailable: () => true },
    new AbortController().signal
  )
  expect(jobs.search).toHaveBeenCalledExactlyOnceWith(['one.pt'], expect.any(AbortSignal))
  expect(jobs.search).toHaveBeenCalledBefore(jobs.approve)
  expect(jobs.createBlob).not.toHaveBeenCalled()
})

it('stops before saving when a file changes during reuse', async () => {
  const { run, jobs } = setup()
  jobs.checkFile.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('file changed'))
  await expect(run()).rejects.toThrow('file changed')
  expect(jobs.createBlob).toHaveBeenCalledOnce()
  expect(jobs.saveDraft).not.toHaveBeenCalled()
})

afterEach(() => vi.unstubAllGlobals())

const existingBuild = {
  buildId: 'selected',
  workspaceId: 'workspace',
  name: 'Edited',
  updatedAt: '2026-12-10T10:00:00.123456Z',
  targets: ['linux' as const]
}

type PublishSnapshot = Awaited<ReturnType<ComfyBuilderClient['modelLookups']>>['publishSnapshot']

function startSharing(publication?: LocalPublication, publishSnapshot?: PublishSnapshot) {
  const waits: boolean[] = []
  const { request, preview, jobs, snapshot } = setup()
  const ready = Promise.withResolvers<void>()
  const current = vi.fn(async () => {})
  const sessionCurrent = vi.fn(() => true)
  const versionGone = vi.fn()
  const abandoned = vi.fn()
  const job = localShareJob(
    {
      ...request,
      reviewId: 'review',
      ...(publication && { publication }),
      ...(publishSnapshot && { existingBuild })
    },
    {
      contents: preview.contents,
      nodeIdentities: preview.nodeIdentities,
      coreDir: '/install/ComfyUI',
      customNodeRoot: '/install/ComfyUI',
      inventory: { models: snapshot.models, truncated: false },
      read: jobs.read,
      checkFile: jobs.checkFile
    },
    'workspace',
    current,
    () => {
      const waiting = !!job.state().waitingForConnection
      if (waiting !== !!waits.at(-1)) waits.push(waiting)
      if (job.state().phase === 'ask') ready.resolve()
    },
    sessionCurrent,
    versionGone,
    abandoned
  )
  const running = job.run(
    {
      modelLookups: async () => ({
        ...jobs,
        publishSnapshot,
        findUploaded: async () => [],
        missingPieces: async () => [],
        joinPieces: async () => {},
        currentToken: async () => 'test',
        maxModels: 512,
        searchAvailable: () => false
      })
    },
    async () => snapshot
  )
  return {
    jobs,
    job,
    current,
    sessionCurrent,
    versionGone,
    abandoned,
    running,
    waits,
    ready: ready.promise
  }
}

it('saves the reviewed draft only after approval, reusing the matching workspace upload', async () => {
  const { jobs, job, running, ready } = startSharing()
  await ready
  expect(job.state().missingModels.map((m) => m.name)).toEqual(['loras/one.pt'])
  expect(jobs.createBlob).not.toHaveBeenCalled()
  expect(() => job.approve(['vae/one.pt'])).toThrow()
  job.approve(['loras/one.pt'])
  await running
  expect(job.state()).toMatchObject({ phase: 'done', buildId: 'draft' })
  expect(jobs.createBlob).toHaveBeenCalledOnce()
  expect(jobs.saveDraft).toHaveBeenCalledOnce()
})

it.each(['cancel', 'workspace change'])('stops on %s during review', async (action) => {
  const { jobs, job, running, ready, current } = startSharing()
  await ready
  if (action === 'cancel') job.cancel()
  else {
    current.mockRejectedValueOnce(new Error('Workspace changed'))
    job.approve(['loras/one.pt'])
  }
  await running
  expect(jobs.createBlob).not.toHaveBeenCalled()
  expect(jobs.saveDraft).not.toHaveBeenCalled()
  expect(() => job.approve([])).toThrow()
})

const refusal = (code: string) => new ComfyBuilderApiError('server', 'Refused', 409, code)

it('keeps the reviewed files after a build limit and saves the same draft once there is room', async () => {
  const { jobs, job, running, ready } = startSharing()
  jobs.saveDraft.mockRejectedValueOnce(refusal('BUILD_LIMIT'))
  await ready
  job.approve(['loras/one.pt'])
  await vi.waitFor(() =>
    expect(job.state()).toMatchObject({ phase: 'failed', limit: 'builds', buildId: null })
  )
  job.resume()
  await running
  expect(job.state()).toMatchObject({ phase: 'done', buildId: 'draft' })
  expect(job.state().limit).toBeUndefined()
  expect(jobs.saveDraft).toHaveBeenCalledTimes(2)
  expect(jobs.saveDraft.mock.calls[1]).toEqual(jobs.saveDraft.mock.calls[0])
  expect(jobs.createBlob).toHaveBeenCalledOnce()
})

it('ends a share that is waiting for room when it is canceled', async () => {
  const { jobs, job, running, ready } = startSharing()
  jobs.saveDraft.mockRejectedValueOnce(refusal('BUILD_LIMIT'))
  await ready
  job.approve([])
  await vi.waitFor(() => expect(job.state().limit).toBe('builds'))
  job.cancel()
  await running
  expect(() => job.resume()).toThrow('not waiting for room')
  expect(jobs.saveDraft).toHaveBeenCalledOnce()
})

it.each(['cancel', 'workspace change'])(
  'does not wait for room when a %s lands before the refusal',
  async (action) => {
    const { jobs, job, sessionCurrent, running, ready } = startSharing()
    jobs.saveDraft.mockImplementationOnce(async () => {
      if (action === 'cancel') job.cancel()
      else sessionCurrent.mockReturnValue(false)
      throw refusal('BUILD_LIMIT')
    })
    await ready
    job.approve([])
    await running
    expect(job.state().limit).toBeUndefined()
    expect(() => job.resume()).toThrow('not waiting for room')
  }
)

it('fails without a limit when saving fails for another reason', async () => {
  const { jobs, job, running, ready } = startSharing()
  jobs.saveDraft.mockRejectedValueOnce(refusal('INVALID_DEFINITION'))
  await ready
  job.approve([])
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().limit).toBeUndefined()
  expect(() => job.resume()).toThrow('not waiting for room')
})

const cloud = {
  gpuClass: 'h100',
  region: 'anywhere',
  min: 0,
  max: 1,
  keepWarmSeconds: 180,
  startupArgs: []
}
const release = {
  id: 'release',
  buildId: 'draft',
  status: 'complete',
  deployable: true,
  artifacts: [{ os: 'linux', gpu: 'nvidia', status: 'ready' }]
}
const refused = (error: string, status: number) => Response.json({ error }, { status })

function stubPublication(
  replies: (Response | Error | Promise<Response>)[],
  labels = [{ releaseId: 'release' }]
) {
  const calls = vi.fn(async (_url: string, _init: RequestInit) => {
    const reply = replies.shift()!
    if (reply instanceof Error) throw reply
    return reply
  })
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    url.endsWith('/builder/v1/release-labels?id=release')
      ? Response.json({ labels })
      : calls(url, init)
  )
  return () => calls.mock.calls.map(([url, init]) => `${init.method} ${new URL(url).pathname}`)
}

async function publishing(
  replies: (Response | Error | Promise<Response>)[],
  labels?: { releaseId: string }[]
) {
  const requests = stubPublication(replies, labels)
  const sharing = startSharing({ kind: 'run', windows: false, cloud })
  await sharing.ready
  sharing.job.approve([])
  return { ...sharing, requests }
}

it('publishes a version of the same draft once there is room for one', async () => {
  const { job, jobs, running, requests } = await publishing([
    refused('RELEASE_LIMIT', 409),
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    Response.json({ id: 'instance' }),
    Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
  ])
  await vi.waitFor(() =>
    expect(job.state()).toMatchObject({ phase: 'failed', limit: 'versions', buildId: 'draft' })
  )
  job.resume()
  await running
  expect(job.state()).toMatchObject({ phase: 'done', deploymentId: 'instance' })
  expect(jobs.saveDraft).toHaveBeenCalledOnce()
  expect(requests().slice(0, 2)).toEqual([
    'POST /builder/v1/builds/draft/releases',
    'POST /builder/v1/builds/draft/releases'
  ])
})

it('says about how long is left while the version is built', async () => {
  const { job } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json({ ...release, status: 'building', deployable: false, artifacts: [] }),
    new Promise<Response>(() => {})
  ])
  await vi.waitFor(() => expect(job.state()).toMatchObject({ phase: 'after', minutesLeft: 8 }))
  job.cancel()
})

it('deploys the finished version, without building it again, once there is room', async () => {
  const { job, running, requests } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    refused('CONCURRENCY_LIMIT', 429),
    Response.json({ maxActiveDeployments: 2, used: { activeDeployments: 2 } }),
    Response.json({ id: 'instance' }),
    Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
  ])
  await vi.waitFor(() =>
    expect(job.state()).toMatchObject({ limit: 'deployments', releaseId: 'release' })
  )
  job.resume()
  await running
  expect(job.state()).toMatchObject({ phase: 'done', deploymentId: 'instance' })
  expect(requests()).toEqual([
    'POST /builder/v1/builds/draft/releases',
    'GET /builder/v1/releases/release',
    'POST /deploy/v1/deployments',
    'GET /deploy/v1/limits',
    'POST /deploy/v1/deployments',
    'GET /deploy/v1/deployments/instance'
  ])
})

it('does not ask for room when the refusal is about workers, not deployments', async () => {
  const { job, running } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    refused('CONCURRENCY_LIMIT', 429),
    Response.json({ maxActiveDeployments: 2, used: { activeDeployments: 1 } })
  ])
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().limit).toBeUndefined()
})

it('does not ask for room when it cannot tell what the refusal is about', async () => {
  const { job, running } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    refused('CONCURRENCY_LIMIT', 429),
    refused('NOT_FOUND', 404)
  ])
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().limit).toBeUndefined()
})

it('ends a share, instead of failing it, when its version is deleted', async () => {
  const { job, versionGone, abandoned, running } = await publishing(
    [Response.json({ releaseId: 'release' }), Response.json({ ...release, deployable: false })],
    []
  )
  await running
  expect(versionGone).toHaveBeenCalledOnce()
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', false)
  expect(job.state().phase).toBe('after')
})

it('ends a share whose version is deleted while it waits for a deployment', async () => {
  const labels = [{ releaseId: 'release' }]
  const { job, versionGone, running } = await publishing(
    [
      Response.json({ releaseId: 'release' }),
      Response.json(release),
      refused('CONCURRENCY_LIMIT', 429),
      Response.json({ maxActiveDeployments: 2, used: { activeDeployments: 2 } }),
      refused('NOT_FOUND', 404)
    ],
    labels
  )
  await vi.waitFor(() => expect(job.state().limit).toBe('deployments'))
  labels.pop()
  job.resume()
  await running
  expect(versionGone).toHaveBeenCalledOnce()
  expect(job.state().phase).toBe('after')
})

it('fails a share that cannot be deployed while its version is still there', async () => {
  const { job, versionGone, running } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    refused('NOT_FOUND', 404)
  ])
  await running
  expect(versionGone).not.toHaveBeenCalled()
  expect(job.state()).toMatchObject({ phase: 'failed', releaseId: 'release' })
})

it('hands over the build of a share canceled while it waits for a version', async () => {
  const { job, running, abandoned } = await publishing([refused('RELEASE_LIMIT', 409)])
  await vi.waitFor(() => expect(job.state().limit).toBe('versions'))
  expect(abandoned).not.toHaveBeenCalled()
  job.cancel()
  await running
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', true)
})

it('reports that the build got a version when the share is canceled after it', async () => {
  const { job, running, abandoned } = await publishing([
    Response.json({ releaseId: 'release' }),
    Response.json(release),
    refused('CONCURRENCY_LIMIT', 429),
    Response.json({ maxActiveDeployments: 2, used: { activeDeployments: 2 } })
  ])
  await vi.waitFor(() => expect(job.state().limit).toBe('deployments'))
  job.cancel()
  await running
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', false)
})

it.each([
  { answer: 'refused', status: 400, tries: 1, versionRefused: true },
  { answer: 'wants a new sign-in', status: 401, tries: 1, versionRefused: false },
  { answer: 'is busy', status: 429, tries: 4, versionRefused: false },
  { answer: 'timed out', status: 408, tries: 1, versionRefused: false },
  { answer: 'failed', status: 500, tries: 4, versionRefused: false }
])('reports a refused version as $versionRefused when the server $answer', async (row) => {
  const { running, abandoned, requests } = await publishing(
    Array.from({ length: row.tries }, () => refused('OTHER', row.status))
  )
  await running
  expect(requests()).toHaveLength(row.tries)
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', row.versionRefused)
})

it('leaves no build to clean up when the share ends before saving or finishes', async () => {
  const canceled = startSharing()
  await canceled.ready
  canceled.job.cancel()
  await canceled.running
  expect(canceled.abandoned).not.toHaveBeenCalled()

  const finished = startSharing()
  await finished.ready
  finished.job.approve([])
  await finished.running
  expect(finished.job.state().phase).toBe('done')
  expect(finished.abandoned).not.toHaveBeenCalled()
})

it('offers to upload a model whose matched link is gone', async () => {
  const requests = vi.fn(async () => new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', requests)
  const { jobs, job, ready, running } = startSharing()
  jobs.matchHashes.mockResolvedValue([{ id: '1', sourceUri: 'https://models.example/one.pt' }])
  await ready
  expect(requests).toHaveBeenCalledOnce()
  expect(job.state().missingModels.map((m) => m.name)).toEqual(['loras/one.pt'])
  job.approve(['loras/one.pt'])
  await running
  expect(jobs.saveDraft.mock.calls[0]![1]).toEqual([
    { type: 'loras', filename: 'one.pt', blobId: 'reuse' }
  ])
})

const invalid = (field: string, reason: string) =>
  Response.json({ error: 'INVALID_DEFINITION', invalid: [{ field, reason }] }, { status: 400 })

it.each([
  ['models[0].sourceUri', 'its host answered 404'],
  ['blob:reuse', 'not uploaded']
])('names the model behind %s and keeps the uploaded count', async (field, reason) => {
  stubPublication([invalid(field, reason)])
  const { job, running, ready } = startSharing({ kind: 'run', windows: false, cloud })
  await ready
  job.approve(['loras/one.pt'])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    failure: { kind: 'refused', models: ['one.pt'] }
  })
  expect(job.state().missingModels).toHaveLength(1)
})

it.each([
  [
    'a refused field with an instruction',
    [invalid('baseComfyVersion', 'is required: pin the ComfyUI version to build')],
    { kind: 'refused', detail: 'Pin the ComfyUI version to build.' }
  ],
  [
    'a refused ComfyUI version',
    [invalid('baseComfyVersion', 'must be v0.3.0 or newer')],
    { kind: 'refused', detail: 'The ComfyUI version must be v0.3.0 or newer.' }
  ],
  [
    'a refusal that is already a sentence',
    [invalid('pipDependencies', 'package "x" does not exist on PyPI')],
    { kind: 'refused', detail: 'Package "x" does not exist on PyPI.' }
  ],
  [
    'a refusal that only makes sense with its field name',
    [invalid('targets[0].os', 'must be linux, windows, or mac')],
    { kind: 'refused' }
  ],
  [
    'a refusal with an empty reason',
    [invalid('baseComfyVersion', 'is required: ')],
    { kind: 'refused' }
  ],
  [
    'a refusal in words',
    [Response.json({ error: 'FORBIDDEN', message: 'Ask an owner.' }, { status: 403 })],
    { kind: 'refused', detail: 'Ask an owner.' }
  ],
  ['a refusal with only a code', [refused('NOT_FOUND', 404)], { kind: 'refused' }],
  [
    'a failed build',
    [
      Response.json({ releaseId: 'release' }),
      Response.json({
        ...release,
        status: 'failed',
        artifacts: [{ ...release.artifacts[0], status: 'failed' }]
      })
    ],
    { kind: 'build' }
  ],
  [
    'a refused deployment of a finished version',
    [
      Response.json({ releaseId: 'release' }),
      Response.json(release),
      Response.json({ error: 'INVALID_REQUEST', message: 'That GPU is gone.' }, { status: 400 })
    ],
    { kind: 'deployment', detail: 'That GPU is gone.' }
  ]
])('says what went wrong after %s', async (_label, replies, failure) => {
  const { job, running } = await publishing(replies)
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().failure).toEqual(failure)
})

it.each([
  ['the server breaks while publishing', [refused('INTERNAL', 500)]],
  ['the publish request times out', [refused('TIMEOUT', 408)]],
  [
    'the build can no longer be read',
    [Response.json({ releaseId: 'release' }), refused('UNAUTHORIZED', 401)]
  ]
])('does not claim to know what happened when %s', async (_label, replies) => {
  const { job, running } = await publishing(replies)
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().failure).toBeUndefined()
})

const dropped = () => new TypeError('fetch failed')

it('says it is waiting while the connection is down, then finishes the same share', async () => {
  const { job, jobs, running, waits, requests } = await publishing([
    dropped(),
    Response.json({ releaseId: 'release' }),
    ...Array.from({ length: 10 }, dropped),
    Response.json(release),
    dropped(),
    Response.json({ id: 'instance' }),
    Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
  ])
  await running
  expect(job.state()).toMatchObject({ phase: 'done', deploymentId: 'instance' })
  expect(job.state().waitingForConnection).toBeUndefined()
  expect(waits).toEqual([true, false, true, false, true, false])
  expect(jobs.saveDraft).toHaveBeenCalledOnce()
  expect(new Set(requests()).size).toBe(4)
})

it('stops waiting for the connection once the workspace changes', async () => {
  const held = Promise.withResolvers<void>()
  vi.mocked(delay).mockImplementationOnce(() => held.promise)
  const { job, running, sessionCurrent, requests } = await publishing([
    dropped(),
    Response.json({ releaseId: 'release' })
  ])
  await vi.waitFor(() => expect(job.state().waitingForConnection).toBe(true))
  sessionCurrent.mockReturnValue(false)
  held.resolve()
  await running
  expect(requests()).toHaveLength(1)
  expect(job.state().phase).toBe('failed')
  expect(job.state().waitingForConnection).toBeUndefined()
})

function unsent() {
  const cause = Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })
  return new ComfyBuilderApiError('network', 'Offline', undefined, undefined, {
    cause: new TypeError('fetch failed', { cause })
  })
}

it('saves the draft once when the first try never left this computer', async () => {
  const { jobs, job, running, ready, waits } = startSharing()
  jobs.saveDraft.mockRejectedValueOnce(unsent())
  await ready
  job.approve([])
  await running
  expect(job.state().phase).toBe('done')
  expect(waits).toEqual([true, false])
})

it('does not save a second draft when the first may have arrived', async () => {
  const { jobs, job, running, ready } = startSharing()
  jobs.saveDraft.mockRejectedValueOnce(new ComfyBuilderApiError('network', 'Cut off'))
  await ready
  job.approve([])
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().failure).toBeUndefined()
  expect(jobs.saveDraft).toHaveBeenCalledOnce()
})

it('replays a lost publish reply with the same attempt and watches only the returned release', async () => {
  const requests = stubPublication([Response.json({ ...release, buildId: 'selected' })])
  const attempts: Parameters<NonNullable<PublishSnapshot>>[] = []
  const publish: PublishSnapshot = async (...args) => {
    attempts.push(structuredClone(args))
    if (attempts.length === 1) throw new ComfyBuilderApiError('network', 'lost')
    return 'release'
  }
  const { ready, job, running, jobs, abandoned } = startSharing(undefined, publish)
  await ready
  job.approve(['loras/one.pt'])
  await running
  const { snapshot } = setup()
  snapshot.installationName = 'Edited'
  const install = snapshot.snapshots[0]!
  install.customNodes = install.customNodes.filter((node) => node.dirName === 'kept')
  const expected = [
    existingBuild,
    job.state().id,
    snapshot,
    [{ type: 'loras', filename: 'one.pt', blobId: 'reuse' }]
  ]
  expect(attempts).toEqual([expected, expected])
  expect(job.state()).toMatchObject({ phase: 'done', buildId: 'selected', releaseId: 'release' })
  expect(requests()).toEqual(['GET /builder/v1/releases/release'])
  expect(jobs.saveDraft).not.toHaveBeenCalled()
  expect(abandoned).not.toHaveBeenCalled()
})

it.each([
  ['STALE', 'stale'],
  ['SNAPSHOT_EXISTS', 'already-published']
])('reports %s without creating or abandoning the selected build', async (code, conflict) => {
  const publish = vi.fn(async () => {
    throw refusal(code)
  })
  const { ready, job, running, jobs, abandoned } = startSharing(undefined, publish)
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({ phase: 'failed', versionConflict: conflict })
  expect(publish).toHaveBeenCalledOnce()
  expect(jobs.saveDraft).not.toHaveBeenCalled()
  expect(abandoned).not.toHaveBeenCalled()
})

it('keeps the published version ID when the readiness check fails', async () => {
  stubPublication([refused('UNAUTHORIZED', 401)])
  const publish = vi.fn(async () => 'release')
  const { ready, job, running, abandoned } = startSharing(undefined, publish)
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({ phase: 'failed', buildId: 'selected', releaseId: 'release' })
  expect(publish).toHaveBeenCalledOnce()
  expect(abandoned).not.toHaveBeenCalled()
})

const combined: LocalPublication = {
  kind: 'share',
  windows: true,
  cloud,
  startCloudWhenLinuxReady: true
}

function combinedVersion(windows: string, linux = 'ready') {
  return Response.json({
    ...release,
    status: linux === 'building' || windows === 'building' ? 'building' : 'complete',
    deployable: linux === 'ready',
    artifacts: [
      { os: 'linux', gpu: 'nvidia', status: linux },
      { os: 'windows', gpu: 'nvidia', status: windows }
    ]
  })
}

function combinedShare(windows: (string | Error)[], linux = 'ready', failCloud = false) {
  const requests: string[] = []
  const keys: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    requests.push(path)
    if (path.endsWith('/release-labels'))
      return Response.json({ labels: [{ releaseId: 'release' }] })
    if (path.endsWith('/releases')) return Response.json({ releaseId: 'release' })
    if (path.endsWith('/artifacts')) {
      expect(JSON.parse(String(init.body))).toEqual({ target: { os: 'windows', gpu: 'nvidia' } })
      return Response.json({ artifactId: 'artifact' })
    }
    if (path.endsWith('/release')) {
      const status = windows.shift() ?? 'ready'
      if (status instanceof Error) throw status
      return combinedVersion(status, linux)
    }
    if (path.endsWith('/deployments')) {
      keys.push(new Headers(init.headers).get('Idempotency-Key')!)
      return Response.json({ id: 'instance' })
    }
    if (path.endsWith('/instance'))
      return Response.json({
        id: 'instance',
        releaseId: 'release',
        status: failCloud ? 'failed' : 'ready'
      })
    throw new Error(path)
  })
  return { ...startSharing(combined), requests, keys }
}

it('starts Cloud while Windows builds and retries only Windows on the same release', async () => {
  const { job, ready, running, keys, requests } = combinedShare(['building', 'failed', 'ready'])
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    releaseId: 'release',
    deploymentId: 'instance',
    destinations: { windows: 'failed', cloud: 'ready' }
  })
  expect(requests.indexOf('/deploy/v1/deployments')).toBeLessThan(
    requests.lastIndexOf('/builder/v1/releases/release')
  )
  await job.retryWindows()
  expect(requests).toContain('/builder/v1/releases/release/artifacts')
  expect(job.state()).toMatchObject({
    phase: 'done',
    destinations: { windows: 'ready', cloud: 'ready' }
  })
  expect(keys).toEqual([job.state().id])
})

it('ignores an older Windows failure when Linux finishes during a retry', async () => {
  const linux = Promise.withResolvers<Response>()
  const windows = Promise.withResolvers<Response>()
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    combinedVersion('failed', 'building'),
    linux.promise,
    Response.json({ artifactId: 'artifact' }),
    windows.promise,
    Response.json({ id: 'instance' }),
    Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await vi.waitFor(() => expect(requests()).toHaveLength(3))
  const retry = job.retryWindows()
  await vi.waitFor(() => expect(requests()).toHaveLength(5))
  linux.resolve(combinedVersion('failed'))
  await vi.waitFor(() => expect(job.state().destinations?.cloud).toBe('ready'))
  expect(job.state().destinations?.windows).toBe('building')
  windows.resolve(combinedVersion('ready'))
  await Promise.all([retry, running])
  expect(job.state().phase).toBe('done')
})

it('retries Windows without clearing the Cloud capacity prompt or resubmitting Cloud', async () => {
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    combinedVersion('failed'),
    refused('CONCURRENCY_LIMIT', 429),
    Response.json({ maxActiveDeployments: 1, used: { activeDeployments: 1 } }),
    Response.json({ artifactId: 'artifact' }),
    combinedVersion('ready'),
    Response.json({ id: 'instance' }),
    Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await vi.waitFor(() => expect(job.state().limit).toBe('deployments'))
  await job.retryWindows()
  expect(job.state()).toMatchObject({
    phase: 'failed',
    limit: 'deployments',
    destinations: { windows: 'ready', cloud: 'deploying' }
  })
  expect(requests().slice(4)).toEqual([
    'POST /builder/v1/releases/release/artifacts',
    'GET /builder/v1/releases/release'
  ])
  job.resume()
  await running
  expect(job.state()).toMatchObject({ phase: 'done', deploymentId: 'instance' })
  expect(job.state().limit).toBeUndefined()
})

it('keeps the Windows retry active when Cloud finishes during the retry', async () => {
  const cloudReady = Promise.withResolvers<Response>()
  const windowsReady = Promise.withResolvers<Response>()
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    combinedVersion('failed'),
    Response.json({ id: 'instance' }),
    cloudReady.promise,
    Response.json({ artifactId: 'artifact' }),
    windowsReady.promise
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await vi.waitFor(() => expect(requests()).toContain('GET /deploy/v1/deployments/instance'))
  const retry = job.retryWindows()
  expect(() => job.retryWindows()).toThrow('Windows cannot be retried.')
  cloudReady.resolve(Response.json({ id: 'instance', releaseId: 'release', status: 'ready' }))
  await vi.waitFor(() => expect(job.state().destinations?.cloud).toBe('ready'))
  expect(job.state().phase).toBe('after')
  windowsReady.resolve(combinedVersion('ready'))
  await Promise.all([retry, running])
  expect(job.state()).toMatchObject({
    phase: 'done',
    destinations: { windows: 'ready', cloud: 'ready' }
  })
  expect(requests().filter((path) => path.startsWith('POST'))).toEqual([
    'POST /builder/v1/builds/draft/releases',
    'POST /deploy/v1/deployments',
    'POST /builder/v1/releases/release/artifacts'
  ])
})

it('keeps the deployment progress when the deployment fails', async () => {
  const instance = { id: 'instance', releaseId: 'release' }
  stubPublication([
    Response.json({ releaseId: 'release' }),
    combinedVersion('ready'),
    Response.json({ id: 'instance' }),
    Response.json({
      ...instance,
      status: 'provisioning',
      progress: { step: 'staging_models', bytesDone: 5, bytesTotal: 10 }
    }),
    Response.json({ ...instance, status: 'failed' })
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await running
  expect(job.state().steps.find((step) => step.id === 'deploy')).toMatchObject({
    state: 'failed',
    progress: 0.35
  })
})

it('keeps the deployment progress when Windows finishes during the deployment', async () => {
  const cloudReady = Promise.withResolvers<Response>()
  const instance = { id: 'instance', releaseId: 'release' }
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    combinedVersion('failed'),
    Response.json({ id: 'instance' }),
    Response.json({
      ...instance,
      status: 'provisioning',
      progress: { step: 'staging_models', bytesDone: 5, bytesTotal: 10 }
    }),
    cloudReady.promise,
    Response.json({ artifactId: 'artifact' }),
    combinedVersion('ready')
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await vi.waitFor(() => expect(requests()).toHaveLength(5))
  await job.retryWindows()
  expect(job.state().destinations).toEqual({ windows: 'ready', cloud: 'deploying' })
  expect(job.state().steps.find(({ id }) => id === 'deploy')?.progress).toBe(0.35)
  cloudReady.resolve(Response.json({ ...instance, status: 'ready' }))
  await running
  expect(job.state().phase).toBe('done')
})

it('reports Windows and Cloud progress separately, and starts Windows again on a retry', async () => {
  const linuxReady = Promise.withResolvers<Response>()
  const cloudReady = Promise.withResolvers<Response>()
  const windowsReady = Promise.withResolvers<Response>()
  const instance = { id: 'instance', releaseId: 'release' }
  const building = (linux: string, windows: string) =>
    Response.json({
      ...release,
      status: 'building',
      artifacts: [
        { id: 'l', os: 'linux', gpu: 'nvidia', status: linux },
        { id: 'w', os: 'windows', gpu: 'nvidia', status: windows }
      ],
      timeline: [
        { phase: 'freeze', artifactId: 'w' },
        { phase: 'validate', artifactId: 'l' }
      ]
    })
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    building('building', 'building'),
    linuxReady.promise,
    Response.json({ id: 'instance' }),
    Response.json({
      ...instance,
      status: 'provisioning',
      progress: { step: 'staging_models', bytesDone: 5, bytesTotal: 10 }
    }),
    cloudReady.promise,
    Response.json({ artifactId: 'artifact' }),
    windowsReady.promise
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await vi.waitFor(() => expect(requests()).toHaveLength(3))
  const { windows, cloud } = job.state().destinationProgress!
  expect(windows).toBeCloseTo(2 / 6)
  expect(cloud).toBeCloseTo(4 / 7)

  linuxReady.resolve(building('ready', 'failed'))
  await vi.waitFor(() => expect(requests()).toHaveLength(6))
  expect(job.state().destinationProgress).toEqual({ windows, cloud: 0.35 })

  const retry = job.retryWindows()
  expect(job.state().destinationProgress).toEqual({ windows: 0, cloud: 0.35 })
  windowsReady.resolve(combinedVersion('ready'))
  cloudReady.resolve(Response.json({ ...instance, status: 'ready' }))
  await Promise.all([retry, running])
  expect(job.state().destinationProgress).toEqual({ windows: 1, cloud: 1 })
})

it('keeps the connection wait visible when Cloud finishes while Windows is offline', async () => {
  const held = Promise.withResolvers<void>()
  const { job, ready, running, waits } = combinedShare(['building', dropped(), 'ready'])
  await ready
  vi.mocked(delay).mockImplementationOnce(() => held.promise)
  job.approve([])
  await vi.waitFor(() => expect(job.state().destinations?.cloud).toBe('ready'))
  expect(job.state().waitingForConnection).toBe(true)
  held.resolve()
  await running
  expect(waits).toEqual([true, false])
  expect(job.state().phase).toBe('done')
})

it('waits for the Windows retry and an installable version before reporting success', async () => {
  const { job, ready, running, keys } = combinedShare(['failed'])
  await ready
  job.approve([])
  await running
  const version = (status: string, windows: string) =>
    Response.json({
      ...release,
      status,
      artifacts: [...release.artifacts, { os: 'windows', gpu: 'nvidia', status: windows }]
    })
  const requests = stubPublication([
    Response.json({ artifactId: 'artifact' }),
    version('complete', 'queued'),
    version('building', 'building'),
    version('building', 'ready'),
    version('complete', 'ready')
  ])
  await job.retryWindows()
  expect(requests()).toEqual([
    'POST /builder/v1/releases/release/artifacts',
    ...Array<string>(4).fill('GET /builder/v1/releases/release')
  ])
  expect(job.state().destinations).toEqual({ windows: 'ready', cloud: 'ready' })
  expect(keys).toEqual([job.state().id])
})

it('resumes polling Windows when Builder accepted the retry but the reply was lost', async () => {
  const { job, ready, running, waits } = combinedShare(['failed'])
  await ready
  job.approve([])
  await running
  const requests = stubPublication([
    dropped(),
    refused('EXISTS', 409),
    Response.json({
      ...release,
      artifacts: [...release.artifacts, { os: 'windows', gpu: 'nvidia', status: 'ready' }]
    })
  ])
  await job.retryWindows()
  expect(requests()).toEqual([
    'POST /builder/v1/releases/release/artifacts',
    'POST /builder/v1/releases/release/artifacts',
    'GET /builder/v1/releases/release'
  ])
  expect(waits).toEqual([true, false])
  expect(job.state()).toMatchObject({
    phase: 'done',
    deploymentId: 'instance',
    destinations: { windows: 'ready', cloud: 'ready' }
  })
})

it('keeps Windows failed when Builder refuses the retry with a different conflict', async () => {
  const { job, ready, running } = combinedShare(['failed'])
  await ready
  job.approve([])
  await running
  const requests = stubPublication([refused('BUILD_CLAIM_CONFLICT', 409)])
  await expect(job.retryWindows()).rejects.toMatchObject({ code: 'BUILD_CLAIM_CONFLICT' })
  expect(requests()).toEqual(['POST /builder/v1/releases/release/artifacts'])
  expect(job.state().destinations).toEqual({ windows: 'failed', cloud: 'ready' })
})

it('keeps the draft and retries only Windows when both builds fail', async () => {
  const { job, ready, running, abandoned, keys } = combinedShare(['failed'], 'failed')
  await ready
  job.approve([])
  await running
  expect(job.state().destinations).toEqual({ windows: 'failed', cloud: 'failed' })
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', false)
  await job.retryWindows()
  expect(job.state()).toMatchObject({
    phase: 'failed',
    failure: { kind: 'build' },
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(keys).toEqual([])
})

it('retries Windows on the same version and keeps the Cloud deployment failure', async () => {
  const { job, ready, running, keys, requests } = combinedShare(['failed'], 'ready', true)
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    failure: { kind: 'deployment' },
    destinations: { windows: 'failed', cloud: 'failed' }
  })
  await job.retryWindows()
  expect(job.state()).toMatchObject({
    phase: 'failed',
    failure: { kind: 'deployment' },
    releaseId: 'release',
    deploymentId: 'instance',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(requests).toContain('/builder/v1/releases/release/artifacts')
  expect(requests.filter((path) => path.endsWith('/releases'))).toHaveLength(1)
  expect(keys).toEqual([job.state().id])
  expect(() => job.retryWindows()).toThrow('Windows cannot be retried.')
})

it('stops polling a failed version even if Windows still says queued', async () => {
  const { job, ready, running } = combinedShare(['failed'])
  await ready
  job.approve([])
  await running
  const requests = stubPublication([
    Response.json({ artifactId: 'artifact' }),
    Response.json({
      ...release,
      status: 'failed',
      artifacts: [...release.artifacts, { os: 'windows', gpu: 'nvidia', status: 'queued' }]
    })
  ])
  await expect(job.retryWindows()).rejects.toThrow('The build failed.')
  expect(requests()).toEqual([
    'POST /builder/v1/releases/release/artifacts',
    'GET /builder/v1/releases/release'
  ])
  expect(job.state().destinations).toEqual({ windows: 'failed', cloud: 'ready' })
})

it('keeps the draft if cancellation races with the release reply', async () => {
  const { job, ready, running, abandoned } = startSharing(combined)
  await ready
  vi.stubGlobal('fetch', async () => {
    job.cancel()
    return Response.json({ releaseId: 'release' })
  })
  job.approve([])
  await running
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', false)
})

it('clears both pending destinations if publishing is refused', async () => {
  stubPublication([refused('INVALID_REQUEST', 400)])
  const { job, ready, running, abandoned } = startSharing(combined)
  await ready
  job.approve([])
  await running
  expect(job.state().phase).toBe('failed')
  expect(job.state().destinations).toBeUndefined()
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', true)
})

it('remembers the draft when a combined share is canceled while waiting for Linux', async () => {
  const { job, ready, running, abandoned } = combinedShare(['building'], 'building')
  await ready
  vi.mocked(delay).mockImplementationOnce(async () => job.cancel())
  job.approve([])
  await running
  expect(job.state().destinations).toEqual({ windows: 'building', cloud: 'building' })
  expect(abandoned).toHaveBeenCalledExactlyOnceWith('draft', false)
})

it('keeps tracking Windows after a refused Linux status read without starting Cloud', async () => {
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    refused('INVALID_REQUEST', 400),
    combinedVersion('building'),
    combinedVersion('ready')
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    releaseId: 'release',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(requests()).toEqual([
    'POST /builder/v1/builds/draft/releases',
    ...Array<string>(3).fill('GET /builder/v1/releases/release')
  ])
})

async function shareAfterLinuxTimeout(...replies: Response[]) {
  vi.useFakeTimers({ toFake: ['Date'] })
  onTestFinished(() => {
    vi.useRealTimers()
    vi.mocked(delay).mockReset()
  })
  const linuxPolls = 60
  vi.mocked(delay)
    .mockClear()
    .mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 60_000)
    })
  const requests = stubPublication([
    Response.json({ releaseId: 'release' }),
    ...Array.from({ length: linuxPolls }, () => combinedVersion('building', 'building')),
    ...replies
  ])
  const { job, ready, running } = startSharing(combined)
  await ready
  job.approve([])
  await running
  return { job, requests, linuxPolls }
}

it('keeps polling an active Windows build after Linux times out without starting Cloud', async () => {
  const { job, requests, linuxPolls } = await shareAfterLinuxTimeout(
    combinedVersion('building', 'failed'),
    combinedVersion('ready', 'failed')
  )
  expect(delay).toHaveBeenCalledTimes(linuxPolls + 1)
  expect(job.state()).toMatchObject({
    phase: 'failed',
    releaseId: 'release',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(requests()).toEqual([
    'POST /builder/v1/builds/draft/releases',
    ...Array<string>(linuxPolls + 2).fill('GET /builder/v1/releases/release')
  ])
})

it('gives Windows a fresh polling budget on the same version after Linux times out', async () => {
  const { job, requests, linuxPolls } = await shareAfterLinuxTimeout(
    combinedVersion('failed'),
    Response.json({ artifactId: 'artifact' }),
    combinedVersion('building'),
    combinedVersion('ready')
  )
  expect(delay).toHaveBeenCalledTimes(linuxPolls)
  expect(job.state()).toMatchObject({
    phase: 'failed',
    destinations: { windows: 'failed', cloud: 'failed' }
  })
  vi.mocked(delay).mockClear()
  await job.retryWindows()
  expect(delay).toHaveBeenCalledOnce()
  expect(job.state()).toMatchObject({
    phase: 'failed',
    releaseId: 'release',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(requests()).toEqual([
    'POST /builder/v1/builds/draft/releases',
    ...Array<string>(linuxPolls + 1).fill('GET /builder/v1/releases/release'),
    'POST /builder/v1/releases/release/artifacts',
    'GET /builder/v1/releases/release',
    'GET /builder/v1/releases/release'
  ])
})

it('keeps a usable Windows result if Linux fails without requesting a GPU', async () => {
  const { job, ready, running, keys } = combinedShare(['ready'], 'failed')
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
  expect(keys).toEqual([])
})

it('keeps the Windows result when deployment fails', async () => {
  const { job, ready, running } = combinedShare(['building', 'ready'], 'ready', true)
  await ready
  job.approve([])
  await running
  expect(job.state()).toMatchObject({
    phase: 'failed',
    destinations: { windows: 'ready', cloud: 'failed' }
  })
})

it('still starts Cloud if Windows has already failed', async () => {
  const { job, ready, running, keys } = combinedShare(['failed'])
  await ready
  job.approve([])
  await running
  expect(job.state().destinations).toEqual({ windows: 'failed', cloud: 'ready' })
  expect(keys).toEqual([job.state().id])
})
