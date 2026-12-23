import { afterEach, expect, it, vi } from 'vitest'
import {
  deployVersion,
  publicationApi,
  publicationOptions,
  publishVersion,
  validPublication,
  VersionGoneError
} from './sharePublication'
import type { LocalPublication } from '@comfyorg/desktop-host-contract/src/types/localSharing'

const gpu = { gpuClass: 'h100', label: 'H100', pricePerHourUsd: 4, vramGb: 80 }
const plan: LocalPublication = {
  kind: 'run',
  windows: false,
  cloud: {
    gpuClass: 'h100',
    region: 'anywhere',
    min: 0,
    max: 1,
    keepWarmSeconds: 180,
    startupArgs: []
  }
}
const linux = { os: 'linux', gpu: 'nvidia', status: 'ready' }
const release = {
  id: 'release',
  buildId: 'build',
  status: 'complete',
  deployable: true,
  artifacts: [linux]
}
const deployment = { id: 'instance', releaseId: 'release', status: 'ready' }

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }))

afterEach(() => {
  vi.unstubAllGlobals()
})

const pause = async () => {}
const known = async () => Response.json({ labels: [{ releaseId: 'release' }] })
const deleted = async () => Response.json({ labels: [] })

function start(
  replies: unknown[],
  selection = plan,
  token = vi.fn(async () => 'signed-in'),
  labels: () => Promise<Response> = known
) {
  const calls = vi.fn(async (_url: string, _init: RequestInit) => Response.json(replies.shift()))
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url.endsWith('/builder/v1/release-labels?id=release') ? labels() : calls(url, init)
  )
  const signal = new AbortController().signal
  const published = vi.fn()
  const created = vi.fn()
  const built = vi.fn()
  const deployed = vi.fn()
  const api = publicationApi(token, signal)
  async function publish() {
    const releaseId = await publishVersion(api, selection, 'build', pause, published, built)
    if (selection.cloud)
      await deployVersion(api, selection.cloud, releaseId, 'job', pause, created, deployed)
  }
  return { calls, published, created, built, deployed, done: publish() }
}

it('offers priced cards for the workspace and rejects unavailable locations and invalid worker limits', () => {
  const options = publicationOptions({
    regions: [
      { region: 'anywhere', gpus: [gpu, { ...gpu, gpuClass: 'busy', status: 'at_capacity' }] }
    ]
  })
  expect(options.gpus.map((g) => g.gpuClass)).toEqual(['h100'])
  expect(validPublication(plan, options)).toBe(true)
  expect(validPublication({ ...plan, cloud: { ...plan.cloud!, region: 'us' } }, options)).toBe(
    false
  )
  expect(validPublication({ ...plan, cloud: { ...plan.cloud!, min: 2 } }, options)).toBe(false)
  expect(validPublication({ ...plan, cloud: { ...plan.cloud!, max: 0 } }, options)).toBe(false)
  expect(validPublication({ kind: 'run', windows: false }, options)).toBe(false)
})

it('offers a GPU only in the regions where the catalog has capacity for it', () => {
  const options = publicationOptions({
    regions: [
      { region: 'anywhere', gpus: [{ ...gpu, status: 'at_capacity' }] },
      { region: 'north-america', gpus: [gpu] },
      { region: 'US-NE-1', gpus: [{ ...gpu, pricePerHourUsd: 5 }] }
    ]
  })
  expect(options.gpus[0]?.hourlyUsdByRegion).toEqual({ 'north-america': 4, 'US-NE-1': 5 })
  const cloud = { ...plan.cloud!, region: 'US-NE-1' }
  expect(validPublication({ ...plan, cloud }, options)).toBe(true)
  expect(validPublication(plan, options)).toBe(false)
})

it('starts a deployment for the ready Linux release and returns its id', async () => {
  const { calls, published, created, done } = start([
    { releaseId: 'release' },
    release,
    { id: 'instance' },
    deployment
  ])
  await done
  expect(calls.mock.calls.map(([url]) => url)).toEqual([
    'https://stagingplatformapi.comfy.org/builder/v1/builds/build/releases',
    'https://stagingplatformapi.comfy.org/builder/v1/releases/release',
    'https://stagingplatformapi.comfy.org/deploy/v1/deployments',
    'https://stagingplatformapi.comfy.org/deploy/v1/deployments/instance'
  ])
  expect(calls.mock.calls[2]![1]).toMatchObject({
    method: 'POST',
    headers: { 'Idempotency-Key': 'job' },
    redirect: 'error'
  })
  expect(JSON.parse(String(calls.mock.calls[2]![1].body))).toEqual({
    releaseId: 'release',
    computeConfig: plan.cloud,
    editor: true
  })
  expect(published).toHaveBeenCalledExactlyOnceWith('release')
  expect(created).toHaveBeenCalledExactlyOnceWith('instance')
})

it('publishes Windows on its own without provisioning compute', async () => {
  const { calls, done } = start(
    [
      { releaseId: 'release' },
      { ...release, deployable: false, artifacts: [{ ...linux, os: 'windows' }] }
    ],
    { kind: 'share', windows: true }
  )
  await done
  expect(JSON.parse(String(calls.mock.calls[0]![1].body))).toEqual({
    targets: [{ os: 'windows', gpu: 'nvidia' }]
  })
  expect(calls).toHaveBeenCalledTimes(2)
})

it.each([
  { ...release, deployable: false },
  { ...release, buildId: 'other' },
  { ...release, artifacts: [{ ...linux, status: 'failed' }] }
])('does not deploy a failed or mismatched release', async (result) => {
  const { calls, done } = start([{ releaseId: 'release' }, result])
  await expect(done).rejects.toThrow()
  expect(calls).toHaveBeenCalledTimes(2)
})

const windowsShare: LocalPublication = { kind: 'share', windows: true }
const windowsRelease = {
  ...release,
  deployable: false,
  artifacts: [{ ...linux, os: 'windows' }]
}

it.each([
  { still: 'building', result: { ...windowsRelease, status: 'building' } },
  { still: 'finished', result: windowsRelease },
  { still: 'failed', result: { ...windowsRelease, status: 'failed' } }
])('tells a deleted version apart when its release still reads as $still', async ({ result }) => {
  const { done } = start([{ releaseId: 'release' }, result], windowsShare, undefined, deleted)
  await expect(done).rejects.toBeInstanceOf(VersionGoneError)
})

it('notices a deleted version when its release can no longer be read', async () => {
  vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
    if (method === 'POST') return Response.json({ releaseId: 'release' })
    if (url.includes('/release-labels')) return deleted()
    return Response.json({ error: 'NOT_FOUND' }, { status: 404 })
  })
  const { signal } = new AbortController()
  const api = publicationApi(async () => 'signed-in', signal)
  await expect(
    publishVersion(api, windowsShare, 'build', pause, vi.fn(), vi.fn())
  ).rejects.toBeInstanceOf(VersionGoneError)
})

it.each([
  {
    answer: 'a lost connection',
    labels: async () => {
      throw new TypeError('fetch failed')
    }
  },
  { answer: 'a server error', labels: async () => new Response(null, { status: 503 }) },
  { answer: 'a server without the check', labels: async () => new Response(null, { status: 404 }) },
  { answer: 'an unknown label', labels: async () => Response.json({ labels: [null] }) },
  { answer: 'a reply without labels', labels: async () => Response.json({}) },
  { answer: 'an unreadable reply', labels: async () => new Response('<html>') }
])('does not take $answer for a deleted version', async ({ labels }) => {
  const { done } = start(
    [{ releaseId: 'release' }, windowsRelease],
    windowsShare,
    undefined,
    labels
  )
  await expect(done).resolves.toBeUndefined()
})

it('rechecks the session between a ready release and a deployment', async () => {
  const token = vi
    .fn(async (): Promise<string> => {
      throw new Error('Switched workspace')
    })
    .mockResolvedValueOnce('first')
    .mockResolvedValueOnce('first')
  const { calls, done } = start([{ releaseId: 'release' }, release], plan, token)
  await expect(done).rejects.toThrow('Switched workspace')
  expect(calls).toHaveBeenCalledTimes(2)
})

it('keeps the reason a version was refused', async () => {
  const refusal = { error: 'RELEASE_LIMIT', message: 'You are at the limit.' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(refusal, { status: 409 }))
  )
  const { signal } = new AbortController()
  const api = publicationApi(async () => 'signed-in', signal)
  await expect(publishVersion(api, plan, 'build', pause, vi.fn(), vi.fn())).rejects.toMatchObject({
    status: 409,
    code: 'RELEASE_LIMIT'
  })
})

it('keeps checking a build while the server is busy', async () => {
  const replies = [
    Response.json({ releaseId: 'release' }),
    ...Array.from({ length: 10 }, () => Response.json({}, { status: 503 })),
    Response.json({ ...release, artifacts: [{ ...linux, os: 'windows' }] })
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => replies.shift()!)
  )
  const { signal } = new AbortController()
  const api = publicationApi(async () => 'signed-in', signal)
  const windows: LocalPublication = { kind: 'share', windows: true }
  await expect(publishVersion(api, windows, 'build', pause, vi.fn(), vi.fn())).resolves.toBe(
    'release'
  )
})

it('asks again when a reply is cut off but not when it is unreadable', async () => {
  const signal = new AbortController().signal
  const cut = new ReadableStream({
    pull: (controller) => controller.error(new TypeError('terminated'))
  })
  const calls = vi
    .fn()
    .mockResolvedValueOnce(new Response(cut))
    .mockImplementation(async () => new Response('<html>'))
  vi.stubGlobal('fetch', calls)

  await expect(publicationApi(async () => 'signed-in', signal).release('release')).rejects.toThrow(
    'Unreadable reply.'
  )
  expect(calls).toHaveBeenCalledTimes(2)
})

it('reports how far the build and the deployment have come', async () => {
  const building = { ...release, status: 'building', deployable: false }
  const artifacts = [{ ...linux, id: 'cloud', status: 'building' }]
  const { built, deployed, done } = start([
    { releaseId: 'release' },
    { ...building, artifacts, timeline: [] },
    {
      ...building,
      artifacts,
      timeline: [{ phase: 'freeze' }, { phase: 'validate', artifactId: 'cloud' }]
    },
    release,
    { id: 'instance' },
    { ...deployment, status: 'queued' },
    {
      ...deployment,
      status: 'provisioning',
      progress: { step: 'staging_models', bytesDone: 5, bytesTotal: 10 }
    },
    { ...deployment, status: 'starting', progress: { step: 'waiting_for_worker' } },
    deployment
  ])
  await done
  expect(built.mock.calls.map(([progress]) => progress)).toEqual([
    expect.closeTo(0, 2),
    expect.closeTo(4 / 7, 5)
  ])
  expect(deployed.mock.calls.map(([progress]) => progress)).toEqual([0, 0.35, 0.85])
})

it('waits for both targets unless the caller opts into starting Cloud early', async () => {
  const windows = { ...linux, os: 'windows' }
  const { calls, done } = start(
    [
      { releaseId: 'release' },
      { ...release, status: 'building', artifacts: [linux, { ...windows, status: 'building' }] },
      { ...release, artifacts: [linux, windows] },
      { id: 'instance' },
      deployment
    ],
    { ...plan, kind: 'share', windows: true }
  )
  await done
  expect(calls.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    '/builder/v1/builds/build/releases',
    '/builder/v1/releases/release',
    '/builder/v1/releases/release',
    '/deploy/v1/deployments',
    '/deploy/v1/deployments/instance'
  ])
})
