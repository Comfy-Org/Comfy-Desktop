import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { LocalPublication } from '@comfyorg/desktop-host-contract/src/types/localSharing'

const mocks = vi.hoisted(() => ({
  notifyShareEnded: vi.fn(),
  notifyShareCloudReady: vi.fn(),
  stateDir: '',
  session: {} as unknown,
  builder: {} as unknown
}))

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('node:timers/promises', () => ({
  setTimeout: () => new Promise((resolve) => setImmediate(resolve))
}))
vi.mock('../../host/registry', () => ({ isPanelSender: () => true }))
vi.mock('../../host/shareNotice', () => ({
  notifyShareEnded: mocks.notifyShareEnded,
  notifyShareCloudReady: mocks.notifyShareCloudReady
}))
vi.mock('../paths', () => ({ stateDir: () => mocks.stateDir, dataDir: () => mocks.stateDir }))
vi.mock('../../settings', () => ({ get: () => undefined, defaults: {} }))
vi.mock('../../devplatform/session', () => ({
  getCloudSession: () => mocks.session,
  getBuilderClient: () => mocks.builder,
  getDeployClient: () => ({})
}))
vi.mock('../snapshots/store', () => ({
  captureState: async () => ({ comfyui: {}, customNodes: [] }),
  readSnapshotCore: () => ({})
}))
vi.mock('./shared', () => ({
  buildUploadEnvelope: (_name: string, [entry]: { snapshot: unknown }[]) => ({
    snapshots: [entry!.snapshot],
    models: []
  })
}))

import { sharesStoppedByQuitting } from '../../devplatform/unfinishedShares'
import { cloudAuthEvents } from '../cloudAuthEvents'
import { registerLocalSharing } from './registerLocalSharing'

const cloud = {
  gpuClass: 'h100',
  region: 'us',
  min: 0,
  max: 1,
  keepWarmSeconds: 60,
  startupArgs: ['--lowvram']
}
const toCloud: LocalPublication = { kind: 'run', windows: false, cloud }
const toWindows: LocalPublication = { kind: 'share', windows: true }
const toBoth: LocalPublication = { kind: 'share', windows: true, cloud }
const cloudFirst: LocalPublication = { ...toBoth, startCloudWhenLinuxReady: true }

const updatedAt = '2026-12-01T01:00:00.123456Z'
const TOKEN = 'secret-token'

type Status = 'building' | 'ready' | 'failed'

function startServer() {
  const server = {
    linux: 'building' as Status,
    windows: 'building' as Status,
    deployment: 'provisioning',
    versionAnswer: Promise.resolve(),
    deployAnswer: Promise.resolve(),
    deployRefusal: null as Response | null,
    deployRequests: [] as unknown[],
    deployments: new Map<string, string>(),
    reads: 0
  }
  function version() {
    const statuses = [server.linux, server.windows]
    const ended = statuses.includes('building')
      ? 'building'
      : statuses.includes('failed')
        ? 'failed'
        : 'complete'
    return {
      id: 'release',
      buildId: 'draft',
      status: ended,
      deployable: server.linux === 'ready',
      artifacts: [
        { os: 'linux', gpu: 'nvidia', status: server.linux },
        { os: 'windows', gpu: 'nvidia', status: server.windows }
      ]
    }
  }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/compute-catalog'))
      return Response.json({
        regions: [{ region: 'us', gpus: [{ gpuClass: 'h100', pricePerHourUsd: 3 }] }]
      })
    if (pathname.endsWith('/release-labels'))
      return Response.json({ labels: [{ releaseId: 'release' }] })
    if (pathname.endsWith('/releases')) {
      await server.versionAnswer
      return Response.json({ releaseId: 'release' })
    }
    if (pathname.endsWith('/releases/release')) {
      server.reads += 1
      return Response.json(version())
    }
    if (pathname.endsWith('/deployments')) {
      server.deployRequests.push(JSON.parse(String(init.body)))
      if (server.deployRefusal) return server.deployRefusal.clone()
      const key = new Headers(init.headers).get('Idempotency-Key')!
      if (!server.deployments.has(key))
        server.deployments.set(key, `instance-${server.deployments.size + 1}`)
      await server.deployAnswer
      return Response.json({ id: server.deployments.get(key) })
    }
    if (pathname.endsWith('/limits'))
      return Response.json({ maxActiveDeployments: 9, used: { activeDeployments: 1 } })
    return Response.json({
      id: pathname.split('/').at(-1),
      releaseId: 'release',
      status: server.deployment
    })
  })
  return server
}

function panelEvent() {
  const mainFrame = {}
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: vi.fn(),
    mainFrame
  })
  return { sender, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
}

const quits: (() => void)[] = []

function launchDesktop({ workspaceId = 'w1', subject = 'user-1' } = {}) {
  const account = { signedIn: true, workspaceId, subject, generation: 0 }
  mocks.session = {
    status: () => ({ signedIn: account.signedIn, workspaceId: account.workspaceId }),
    currentAuthGeneration: () => account.generation,
    currentSubject: () => account.subject
  }
  mocks.builder = {
    listBuilds: async () => [{ id: 'draft', name: 'Studio', updatedAt }],
    modelLookups: async () => ({
      currentToken: async () => TOKEN,
      publishSnapshot: async () => 'release',
      saveDraft: async () => ({ buildId: 'draft', workspaceId: account.workspaceId })
    })
  }
  const panel = registerLocalSharing()
  const event = panelEvent()
  function quit() {
    account.signedIn = false
    cloudAuthEvents.removeAllListeners('changed')
  }
  quits.push(quit)
  return {
    quit,
    event,
    jobs: () => panel(event).list(),
    cancel: (id: string) => panel(event).cancel(id),
    switchTo(change: Partial<typeof account>) {
      Object.assign(account, change)
      account.generation += 1
      cloudAuthEvents.emit('changed')
    },
    async share(publication?: LocalPublication) {
      const sharing = panel(event)
      await sharing.options()
      const [destination] = publication ? [] : await sharing.existingBuilds()
      const reviewId = sharing.remember(
        { id: 'local-1', name: 'Studio', installPath: '/installs/local-1' } as never,
        {
          contents: { nodes: [], models: [], baseSizeBytes: 42 },
          inventory: { models: [], truncated: false },
          coreDir: '/installs/local-1',
          customNodeRoot: '/installs/local-1',
          nodeIdentities: new Map()
        } as never,
        async () => {}
      )
      const started = sharing.start({
        reviewId,
        name: 'Studio',
        installationId: 'local-1',
        removedModels: [],
        removedNodes: [],
        ...(publication
          ? { publication }
          : { existingBuild: { ...destination!, targets: ['windows'] } })
      })
      assert('id' in started)
      return started.id
    }
  }
}

function savedFile() {
  const file = path.join(mocks.stateDir, 'unfinished-shares.json')
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : '[]'
}

async function shareUntilBuilding(
  publication?: LocalPublication,
  server = startServer()
): Promise<{ id: string; server: typeof server; desktop: ReturnType<typeof launchDesktop> }> {
  const desktop = launchDesktop()
  const id = await desktop.share(publication)
  await vi.waitFor(() => expect(desktop.jobs()).toMatchObject([{ id, releaseId: 'release' }]))
  return { id, server, desktop }
}

async function settled(turns = 20) {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve))
}

beforeEach(() => {
  mocks.notifyShareEnded.mockClear()
  mocks.notifyShareCloudReady.mockClear()
  mocks.stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saved-shares-'))
})

afterEach(async () => {
  for (const quit of quits.splice(0)) quit()
  await settled()
  vi.unstubAllGlobals()
  fs.rmSync(mocks.stateDir, { recursive: true, force: true })
})

it.each([
  ['Cloud', toCloud],
  ['Windows and Cloud', toBoth],
  ['Cloud as soon as Linux is ready', cloudFirst]
])('lists a share to %s again after a restart, and deploys it once', async (_, publication) => {
  const { id, server, desktop } = await shareUntilBuilding(publication)
  const [before] = desktop.jobs()
  desktop.quit()

  const reopened = launchDesktop()
  expect(reopened.jobs()).toMatchObject([
    {
      id,
      name: 'Studio',
      installationId: 'local-1',
      sizeBytes: 42,
      createdAt: before!.createdAt,
      phase: 'after',
      buildId: 'draft'
    }
  ])
  expect(server.deployRequests).toEqual([])
  Object.assign(server, { linux: 'ready', windows: 'ready', deployment: 'ready' })
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))

  expect(server.deployRequests).toEqual([
    { releaseId: 'release', computeConfig: cloud, editor: true }
  ])
  expect([...server.deployments.keys()]).toEqual([id])
  expect(mocks.notifyShareEnded.mock.calls).toMatchObject([[{ id, phase: 'done' }]])
  expect(reopened.jobs()[0]!.steps).toMatchObject([
    { id: 'nodes', state: 'done' },
    { id: 'models', state: 'done' },
    { id: 'build', state: 'done' },
    { id: 'deploy', state: 'done' }
  ])
  expect(savedFile()).toBe('[]')
})

it('reuses the deployment when the answer to the first request was lost', async () => {
  const { id, server, desktop } = await shareUntilBuilding(toCloud)
  server.deployAnswer = new Promise(() => {})
  Object.assign(server, { linux: 'ready', windows: 'ready' })
  await vi.waitFor(() => expect(server.deployments.size).toBe(1))
  desktop.quit()

  server.deployAnswer = Promise.resolve()
  server.deployment = 'ready'
  const reopened = launchDesktop()
  await vi.waitFor(() =>
    expect(reopened.jobs()).toMatchObject([{ id, phase: 'done', deploymentId: 'instance-1' }])
  )
  expect(server.deployments.size).toBe(1)
})

it.each([
  ['Cloud', toCloud],
  ['Cloud as soon as Linux is ready', cloudFirst]
])('only watches a deployment to %s that already exists', async (_, publication) => {
  const { id, server, desktop } = await shareUntilBuilding(publication)
  Object.assign(server, { linux: 'ready', windows: 'ready' })
  await vi.waitFor(() => expect(desktop.jobs()).toMatchObject([{ deploymentId: 'instance-1' }]))
  desktop.quit()

  const reopened = launchDesktop()
  await settled()
  expect(reopened.jobs()).toMatchObject([{ id, phase: 'after', deploymentId: 'instance-1' }])
  server.deployment = 'ready'
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(server.deployRequests).toHaveLength(1)
})

it('shows once that the build failed while Desktop was closed', async () => {
  const { id, server, desktop } = await shareUntilBuilding(toCloud)
  desktop.quit()
  Object.assign(server, { linux: 'failed', windows: 'ready' })

  const reopened = launchDesktop()
  await vi.waitFor(() =>
    expect(reopened.jobs()).toMatchObject([{ id, phase: 'failed', failure: { kind: 'build' } }])
  )
  expect(server.deployRequests).toEqual([])
  reopened.quit()
  expect(launchDesktop().jobs()).toEqual([])
})

it('shows that a Windows build finished while Desktop was closed', async () => {
  const { id, server, desktop } = await shareUntilBuilding(toWindows)
  desktop.quit()
  Object.assign(server, { linux: 'ready', windows: 'ready' })

  const reopened = launchDesktop()
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(server.deployRequests).toEqual([])
})

it('keeps following a new version of an existing build', async () => {
  const { id, server, desktop } = await shareUntilBuilding()
  desktop.quit()

  const reopened = launchDesktop()
  expect(reopened.jobs()).toMatchObject([{ id, phase: 'after', buildId: 'draft' }])
  Object.assign(server, { linux: 'ready', windows: 'ready' })
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(server.deployRequests).toEqual([])
})

it('keeps Cloud ready after a restart without announcing it again', async () => {
  const { id, server, desktop } = await shareUntilBuilding(cloudFirst)
  Object.assign(server, { linux: 'ready', deployment: 'ready' })
  const cloudReady = [{ id, phase: 'after', destinations: { windows: 'building', cloud: 'ready' } }]
  await vi.waitFor(() => expect(desktop.jobs()).toMatchObject(cloudReady))
  desktop.quit()

  const reopened = launchDesktop()
  await vi.waitFor(() =>
    expect(reopened.jobs()).toMatchObject([{ id, destinationProgress: { cloud: 1 } }])
  )
  expect(reopened.jobs()).toMatchObject(cloudReady)
  server.windows = 'ready'
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(mocks.notifyShareCloudReady).toHaveBeenCalledOnce()
  expect(mocks.notifyShareEnded).toHaveBeenCalledOnce()
})

it('does not ask for a refused deployment again while Windows still builds', async () => {
  const { id, server, desktop } = await shareUntilBuilding(cloudFirst)
  server.deployRefusal = Response.json(
    { error: 'NO_CREDIT', message: 'Add credit' },
    { status: 402 }
  )
  server.linux = 'ready'
  await vi.waitFor(() =>
    expect(desktop.jobs()).toMatchObject([
      { destinations: { windows: 'building', cloud: 'failed' } }
    ])
  )
  desktop.quit()
  server.deployRefusal = null

  const reopened = launchDesktop()
  await settled()
  server.windows = 'ready'
  await vi.waitFor(() =>
    expect(reopened.jobs()).toMatchObject([
      {
        id,
        phase: 'failed',
        failure: { kind: 'deployment' },
        destinations: { windows: 'ready', cloud: 'failed' }
      }
    ])
  )
  expect(server.deployRequests).toHaveLength(1)
})

it.each([
  ['workspace', { workspaceId: 'w2' }],
  ['account', { subject: 'user-2' }]
])('leaves a share alone until its %s is open again', async (_, other) => {
  const { id, server, desktop } = await shareUntilBuilding(toCloud)
  desktop.quit()
  await settled()
  Object.assign(server, { linux: 'ready', windows: 'ready', deployment: 'ready', reads: 0 })

  const reopened = launchDesktop(other)
  await settled()
  expect(reopened.jobs()).toEqual([])
  expect(server).toMatchObject({ reads: 0, deployRequests: [] })

  reopened.switchTo({ workspaceId: 'w1', subject: 'user-1' })
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(server.deployments.size).toBe(1)
})

it('carries on after switching to another workspace and back without a restart', async () => {
  const { id, server, desktop } = await shareUntilBuilding(toCloud)
  desktop.switchTo({ workspaceId: 'w2' })
  expect(desktop.jobs()).toEqual([])
  await settled()
  desktop.switchTo({ workspaceId: 'w1' })
  expect(desktop.jobs()).toMatchObject([{ id, phase: 'after' }])
  Object.assign(server, { linux: 'ready', windows: 'ready', deployment: 'ready' })
  await vi.waitFor(() => expect(desktop.jobs()).toMatchObject([{ id, phase: 'done' }]))
  expect(server.deployRequests).toHaveLength(1)
})

it('saves nothing before the version exists, and says that quitting stops the share', async () => {
  const server = startServer()
  server.versionAnswer = new Promise(() => {})
  const desktop = launchDesktop()
  await desktop.share(toCloud)
  await vi.waitFor(() => expect(desktop.jobs()).toMatchObject([{ buildId: 'draft' }]))
  expect(sharesStoppedByQuitting()).toMatchObject([{ name: 'Studio', continuesNextStart: false }])
  desktop.quit()
  expect(savedFile()).toBe('[]')
  expect(launchDesktop().jobs()).toEqual([])
})

it('says a building share continues, and saves no token', async () => {
  await shareUntilBuilding(toCloud)
  expect(sharesStoppedByQuitting()).toMatchObject([{ name: 'Studio', continuesNextStart: true }])
  expect(savedFile()).toContain('release')
  expect(savedFile()).not.toContain(TOKEN)
})

it('says quitting stops the share when it could not be saved', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  fs.rmSync(mocks.stateDir, { recursive: true })
  fs.writeFileSync(mocks.stateDir, '')
  await shareUntilBuilding(toCloud)
  expect(sharesStoppedByQuitting()).toMatchObject([{ continuesNextStart: false }])
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})

it('does not bring back a canceled share', async () => {
  const { id, desktop } = await shareUntilBuilding(cloudFirst)
  desktop.cancel(id)
  desktop.quit()
  expect(launchDesktop().jobs()).toEqual([])
})

it('does not bring back a canceled share when the file can no longer be written', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { id, desktop } = await shareUntilBuilding(cloudFirst)
  const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
    throw Object.assign(new Error('The disk is full.'), { code: 'ENOSPC' })
  })
  desktop.cancel(id)
  desktop.quit()
  expect(launchDesktop().jobs()).toEqual([])
  expect(warn).toHaveBeenCalled()
  rename.mockRestore()
  warn.mockRestore()
})

it('keeps the other saved shares when removing one frees the space to write again', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { id, desktop } = await shareUntilBuilding(cloudFirst)
  const file = path.join(mocks.stateDir, 'unfinished-shares.json')
  const [share] = JSON.parse(savedFile())
  desktop.quit()
  const other = { ...share, workspaceId: 'w2', job: { ...share.job, id: 'other' } }
  fs.writeFileSync(file, JSON.stringify([share, other]))
  const reopened = launchDesktop()
  const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    throw Object.assign(new Error('The disk is full.'), { code: 'ENOSPC' })
  })
  reopened.cancel(id)
  expect(JSON.parse(savedFile())).toMatchObject([{ job: { id: 'other' } }])
  rename.mockRestore()
  warn.mockRestore()
})

it('leaves saved shares alone when they could not be read at start', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const { desktop } = await shareUntilBuilding(toCloud)
  desktop.quit()
  const before = savedFile()
  const read = vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
    throw Object.assign(new Error('Not permitted.'), { code: 'EACCES' })
  })
  const reopened = launchDesktop()
  read.mockRestore()
  const id = await reopened.share(toCloud)
  await vi.waitFor(() => expect(reopened.jobs()).toMatchObject([{ id, releaseId: 'release' }]))
  expect(savedFile()).toBe(before)
  expect(sharesStoppedByQuitting()).toMatchObject([{ continuesNextStart: false }])
  warn.mockRestore()
})

it.each([
  ['a broken step', { steps: [null] }],
  ['an id that is not an id', { id: 'a\r\nb' }],
  ['a name that is too long', { name: 'x'.repeat(201) }]
])('skips a saved share with %s', async (_, damage) => {
  const { desktop } = await shareUntilBuilding(toCloud)
  desktop.quit()
  const [share] = JSON.parse(savedFile())
  fs.writeFileSync(
    path.join(mocks.stateDir, 'unfinished-shares.json'),
    JSON.stringify([{ ...share, job: { ...share.job, ...damage } }])
  )
  expect(launchDesktop().jobs()).toEqual([])
})

it.each(['', '{', '{}', '[null, {"job": {}}]'])(
  'starts with no shares from a damaged file: %s',
  (text) => {
    startServer()
    fs.writeFileSync(path.join(mocks.stateDir, 'unfinished-shares.json'), text)
    expect(launchDesktop().jobs()).toEqual([])
  }
)
