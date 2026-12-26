import { expect, it } from 'vitest'
import type {
  LocalShareJob,
  LocalShareStep
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { shareTimeLeft } from './shareTimeLeft'

const MINUTE = 60_000
const cloudOnly = { kind: 'share', windows: false, gpuClass: 'h100' } as const

function sharing(
  id: LocalShareStep['id'],
  {
    done = 0,
    total = 1,
    ...job
  }: Partial<LocalShareJob & Pick<LocalShareStep, 'done' | 'total'>> = {}
): LocalShareJob {
  return {
    id: 'job',
    name: 'Local',
    installationId: 'local-1',
    sizeBytes: 1,
    createdAt: '2026-12-23T00:00:00.000Z',
    phase: 'after',
    steps: [{ id, state: 'running', progress: done / total, done, total, lines: [] }],
    missingModels: [],
    searchingOnline: false,
    uploadsMissingModels: false,
    buildId: null,
    publication: cloudOnly,
    ...job
  }
}

it('adds the measured upload to a typical build and deployment', () => {
  const timeLeft = shareTimeLeft()
  const upload = (done: number) => sharing('upload', { done, total: 1000 })
  expect(timeLeft(upload(0), 0)).toBeUndefined()
  expect(timeLeft(upload(1), 1000)).toBeUndefined()
  expect(timeLeft(upload(100), MINUTE)).toBe(9 + 5 + 3)
})

it('measures a resumed upload from the bytes it started with', () => {
  const timeLeft = shareTimeLeft()
  timeLeft(sharing('upload', { done: 800, total: 1000 }), 0)
  expect(timeLeft(sharing('upload', { done: 900, total: 1000 }), 10 * MINUTE)).toBe(10 + 5 + 3)
})

it('measures the upload again after the connection comes back', () => {
  const timeLeft = shareTimeLeft()
  const upload = (done: number, job: Partial<LocalShareJob> = {}) =>
    sharing('upload', { done, total: 1000, ...job })
  timeLeft(upload(0), 0)
  expect(timeLeft(upload(100, { waitingForConnection: true }), 30 * MINUTE)).toBeUndefined()
  expect(timeLeft(upload(100), 30 * MINUTE)).toBeUndefined()
  expect(timeLeft(upload(200), 31 * MINUTE)).toBe(8 + 5 + 3)
})

it('starts the build clock once the build can be sent, and keeps it through a later drop', () => {
  const timeLeft = shareTimeLeft()
  timeLeft(sharing('build', { waitingForConnection: true }), 0)
  expect(timeLeft(sharing('build'), 10 * MINUTE)).toBe(8)
  const built = { releaseId: 'release', waitingForConnection: true } as const
  expect(timeLeft(sharing('build', built), 12 * MINUTE)).toBe(6)
})

it('counts a build and then its deployment down', () => {
  const timeLeft = shareTimeLeft()
  expect(timeLeft(sharing('build'), 0)).toBe(8)
  expect(timeLeft(sharing('build'), 2 * MINUTE)).toBe(6)
  expect(timeLeft(sharing('deploy'), 4 * MINUTE)).toBe(3)
  expect(timeLeft(sharing('deploy'), 6 * MINUTE)).toBe(1)
})

it('waits for the Windows build and leaves out a deployment that was not asked for', () => {
  expect(
    shareTimeLeft()(sharing('build', { publication: { kind: 'share', windows: true } }), 0)
  ).toBe(12)
})

it('stops guessing once a build takes longer than usual', () => {
  const timeLeft = shareTimeLeft()
  timeLeft(sharing('build'), 0)
  expect(timeLeft(sharing('build'), 5 * MINUTE)).toBeUndefined()
  expect(timeLeft(sharing('deploy'), 7 * MINUTE)).toBe(3)
})

it('says nothing while models are still being found, or for a draft', () => {
  expect(shareTimeLeft()(sharing('models', { phase: 'find' }), 0)).toBeUndefined()
  expect(shareTimeLeft()(sharing('build', { publication: undefined }), 0)).toBeUndefined()
})

it('waits for the slower of Windows and Cloud while they move ahead separately', () => {
  const timeLeft = shareTimeLeft(true)
  const split = (
    windows: 'building' | 'ready' | 'failed',
    cloud: 'building' | 'deploying' | 'ready'
  ) => sharing('build', { destinations: { windows, cloud } })
  expect(timeLeft(sharing('build'), 0)).toBe(12)
  expect(timeLeft(split('building', 'building'), 0)).toBe(12)
  expect(timeLeft(split('building', 'deploying'), 4 * MINUTE)).toBe(8)
  expect(timeLeft(split('ready', 'deploying'), 5 * MINUTE)).toBe(2)
  expect(timeLeft(split('failed', 'deploying'), 6 * MINUTE)).toBe(1)
})

it('starts the Windows clock again when Windows is tried again', () => {
  const timeLeft = shareTimeLeft(true)
  const windows = (state: 'building' | 'failed', phase: 'after' | 'failed' = 'after') =>
    sharing('build', { phase, destinations: { windows: state, cloud: 'ready' } })
  timeLeft(windows('building'), 0)
  expect(timeLeft(windows('building'), 13 * MINUTE)).toBeUndefined()
  timeLeft(windows('failed', 'failed'), 14 * MINUTE)
  expect(timeLeft(windows('building'), 20 * MINUTE)).toBe(12)
})

it('keeps counting the Windows build while the share waits for room, and restarts the deployment', () => {
  const timeLeft = shareTimeLeft(true)
  const cloudDeploying = (windows: 'building' | 'ready', job: Partial<LocalShareJob> = {}) =>
    sharing('build', {
      releaseId: 'release',
      destinations: { windows, cloud: 'deploying' },
      ...job
    })
  expect(timeLeft(cloudDeploying('building'), 0)).toBe(12)
  const waiting = cloudDeploying('building', { phase: 'failed', limit: 'deployments' })
  expect(timeLeft(waiting, MINUTE)).toBeUndefined()
  expect(timeLeft(cloudDeploying('building'), 8 * MINUTE)).toBe(4)
  expect(timeLeft(cloudDeploying('ready'), 8 * MINUTE)).toBe(3)
})
