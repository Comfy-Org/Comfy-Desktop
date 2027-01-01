import { randomUUID } from 'node:crypto'
import type {
  LocalPublication,
  LocalShareFailure,
  LocalShareJob,
  LocalShareLimit,
  LocalShareRequest,
  LocalShareStep
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import type { inspectShare } from './buildContents'
import type { DraftModel } from './deployModels'
import {
  cutVersion,
  deployVersion,
  publicationApi,
  publishVersion,
  versionTargets,
  waitForDeployment,
  waitForLinux,
  waitForVersion,
  waitForWindows,
  VersionGoneError
} from './sharePublication'
import { neverSent, shareConnection } from './shareConnection'
import { shareFailure, ShareStageError } from './shareFailure'
import { liveMatches } from './shareLinks'
import type { BuildOs } from './shareProgress'
import { deploymentsFull, refusedLimit } from './shareRoom'
import { shareChecks } from './shareChecks'
import { prepareLocalShare } from './shareSelection'
import { stagingModelUpload } from './shareUpload'
import { shareTimeLeft } from './shareTimeLeft'
import { shareUploadReview } from './shareUploadReview'

export type ShareScan = Awaited<ReturnType<typeof inspectShare>>
type CurrentToken = (stop: AbortSignal) => Promise<string>

export interface ShareProgress {
  job: LocalShareJob
  publication?: LocalPublication
  existingTargets?: BuildOs[]
  cloudResult?: { imageReady: boolean; failure?: LocalShareFailure }
}

function step(id: 'build' | 'upload' | 'deploy', done: number, total: number): LocalShareStep {
  return {
    id,
    done,
    total,
    state: done === total ? 'done' : 'running',
    progress: total ? done / total : 1,
    lines: []
  }
}

const UNDECIDED_STATUSES: ReadonlySet<number> = new Set([401, 403, 408, 429])

function wasRefused(error: unknown): boolean {
  const status = error instanceof ComfyBuilderApiError ? error.status : undefined
  return status !== undefined && status >= 400 && status < 500 && !UNDECIDED_STATUSES.has(status)
}

function failedSteps(steps: LocalShareStep[]): LocalShareStep[] {
  return steps.map((s) => (s.state === 'running' ? { ...s, state: 'failed' } : s))
}

type DestinationProgress = NonNullable<LocalShareJob['destinationProgress']>

function progressAfter(
  status: 'building' | 'deploying' | 'ready' | 'failed',
  progress: number
): number {
  if (status === 'ready') return 1
  return status === 'failed' ? progress : 0
}

function shareTask(
  { job, publication, existingTargets, cloudResult }: ShareProgress,
  changed: (state: LocalShareJob) => void,
  sessionCurrent: () => boolean,
  versionGone: (jobId: string) => void,
  abandoned: (buildId: string, versionRefused: boolean) => void
) {
  const stop = new AbortController()
  const { signal } = stop
  const timeLeft = shareTimeLeft(publication?.startCloudWhenLinuxReady)
  let imageReady = cloudResult?.imageReady ?? false
  let cloudFailure = cloudResult?.failure
  let retryWindows: (() => Promise<void>) | undefined
  let madeRoom: (() => void) | undefined
  let state = job
  function update(patch: Partial<LocalShareJob>) {
    signal.throwIfAborted()
    state = { ...state, ...patch }
    state.minutesLeft = timeLeft(state)
    changed(state)
  }
  function progressed(id: 'build' | 'deploy', progress: number) {
    update({
      steps: state.steps.map((s) =>
        s.id === id && s.state === 'running'
          ? { ...s, progress: Math.max(s.progress, progress) }
          : s
      ),
      ...(id === 'deploy' && destinationProgressed({ cloud: progress }))
    })
  }
  function destinationProgressed(
    reached: Partial<DestinationProgress>
  ): Pick<LocalShareJob, 'destinationProgress'> {
    const { destinations, destinationProgress: now } = state
    if (!destinations || !now) return {}
    const { windows = 0, cloud = 0 } = reached
    return {
      destinationProgress: {
        windows: destinations.windows === 'building' ? Math.max(now.windows, windows) : now.windows,
        cloud: Math.max(now.cloud, cloud)
      }
    }
  }
  const waiting = new Set<symbol>()
  function connection() {
    const id = Symbol()
    return shareConnection(signal, sessionCurrent, (lost) => {
      if (lost) waiting.add(id)
      else waiting.delete(id)
      const offline = waiting.size > 0
      if (offline !== !!state.waitingForConnection)
        update({ waitingForConnection: offline || undefined })
    })
  }
  function connectWith(currentToken: CurrentToken) {
    const { pause, untilAnswered } = connection()
    const api = publicationApi(
      async (stop) => {
        const token = await currentToken(stop)
        assertSession()
        return token
      },
      signal,
      untilAnswered
    )
    return { api, pause }
  }
  async function finishExistingBuild(
    buildId: string,
    releaseId: string,
    targets: BuildOs[],
    currentToken: CurrentToken
  ) {
    const { api, pause } = connectWith(currentToken)
    await waitForVersion(api, buildId, releaseId, targets, pause, (progress) =>
      progressed('build', progress)
    )
  }
  async function publish(buildId: string, currentToken: CurrentToken) {
    if (!publication) return
    update({ buildId })
    const { cloud } = publication
    const connect = () => connectWith(currentToken)
    async function deploy(releaseId: string, config: NonNullable<typeof cloud>) {
      await untilRoom('deployments', async () => {
        const { api, pause } = connect()
        const { deploymentId } = state
        try {
          const deploying = (progress: number) => progressed('deploy', progress)
          if (deploymentId) await waitForDeployment(api, releaseId, deploymentId, pause, deploying)
          else
            await deployVersion(
              api,
              config,
              releaseId,
              state.id,
              pause,
              (id) => update({ deploymentId: id }),
              deploying
            )
        } catch (error) {
          await api.assertVersionExists(releaseId)
          if (
            refusedLimit(error) === 'deployments' &&
            !deploymentsFull(await api.deployLimits().catch(() => ({})))
          )
            throw new Error('The deployment was refused.', { cause: error })
          throw error
        }
      })
    }
    if (publication.startCloudWhenLinuxReady === true && cloud && publication.windows) {
      const destinations = state.destinations ?? { windows: 'building', cloud: 'building' }
      update({
        destinations,
        destinationProgress: {
          windows: progressAfter(destinations.windows, 0),
          cloud: progressAfter(destinations.cloud, 0)
        }
      })
      const releaseId =
        state.releaseId ??
        (await untilRoom('versions', () => cutVersion(connect().api, publication, buildId)))
          .releaseId
      update({ releaseId })
      const buildStartedAt = Date.now()
      const windowsProgressed = (windows: number) => update(destinationProgressed({ windows }))
      let retried = false
      retryWindows = async () => {
        assertSession()
        retried = true
        const retry = connect()
        destination({ windows: 'building' })
        try {
          await retry.api.retryWindows(releaseId)
          await waitForWindows(retry.api, buildId, releaseId, retry.pause, windowsProgressed)
          destination({ windows: 'ready' })
        } catch (error) {
          if (signal.aborted) return
          if (error instanceof VersionGoneError) return versionGone(state.id)
          destination({ windows: 'failed' })
          throw error
        }
      }
      if (cloudResult) return finishWindows()
      try {
        const { api, pause } = connect()
        imageReady = await waitForLinux(
          api,
          buildId,
          releaseId,
          pause,
          (windows) => {
            if (!retried && windows !== state.destinations?.windows) destination({ windows })
          },
          ({ windows, cloud }) =>
            update(destinationProgressed(retried ? { cloud } : { windows, cloud })),
          buildStartedAt
        )
      } catch (error) {
        if (signal.aborted || error instanceof VersionGoneError) throw error
        cloudFailure = shareFailure(error, state, [])
        destination({ cloud: 'failed' })
        return finishWindows()
      }
      signal.throwIfAborted()
      assertSession()
      async function finishWindows() {
        if (retried || state.destinations?.windows !== 'building') return
        try {
          const { api, pause } = connect()
          await waitForWindows(api, buildId, releaseId, pause, windowsProgressed, buildStartedAt)
          destination({ windows: 'ready' })
        } catch (error) {
          if (error instanceof VersionGoneError) throw error
          destination({ windows: 'failed' })
        }
      }
      async function finishCloud(config: NonNullable<typeof cloud>) {
        try {
          if (!imageReady) throw new ShareStageError('build')
          destination({ cloud: 'deploying' })
          await deploy(releaseId, config)
          destination({ cloud: 'ready' })
        } catch (error) {
          if (error instanceof VersionGoneError) throw error
          cloudFailure = shareFailure(error, state, [])
          destination({ cloud: 'failed' })
        }
      }
      await Promise.all([finishCloud(cloud), finishWindows()])
      return
    }
    const releaseId = await untilRoom('versions', async () => {
      const { api, pause } = connect()
      const building = (progress: number) => progressed('build', progress)
      if (state.releaseId) {
        const targets = versionTargets(publication)
        await waitForVersion(api, buildId, state.releaseId, targets, pause, building)
        return state.releaseId
      }
      return publishVersion(
        api,
        publication,
        buildId,
        pause,
        (id) => update({ releaseId: id }),
        building
      )
    })
    if (!cloud) return
    update({
      steps: [
        ...state.steps.filter((s) => s.id !== 'build'),
        step('build', 1, 1),
        step('deploy', 0, 1)
      ]
    })
    await deploy(releaseId, cloud)
  }
  function destination(change: Partial<NonNullable<LocalShareJob['destinations']>>) {
    signal.throwIfAborted()
    if (!state.destinations) throw new Error('Missing destinations.')
    const destinations = { ...state.destinations, ...change }
    const reached = state.destinationProgress ?? { windows: 0, cloud: 0 }
    const destinationProgress = {
      windows: change.windows ? progressAfter(change.windows, reached.windows) : reached.windows,
      cloud: change.cloud ? progressAfter(change.cloud, reached.cloud) : reached.cloud
    }
    const { windows, cloud } = destinations
    const build = step('build', Number(windows === 'ready') + Number(imageReady), 2)
    if (windows === 'failed' || (cloud === 'failed' && !imageReady)) build.state = 'failed'
    const launching = step('deploy', Number(cloud === 'ready'), 1)
    if (cloud === 'failed') launching.state = 'failed'
    if (launching.state !== 'done')
      launching.progress = state.steps.find((s) => s.id === 'deploy')?.progress ?? 0
    const finished = windows !== 'building' && (cloud === 'ready' || cloud === 'failed')
    let phase: LocalShareJob['phase'] = state.limit ? 'failed' : 'after'
    let failure: LocalShareJob['failure']
    if (finished) {
      phase = cloud === 'failed' || windows === 'failed' ? 'failed' : 'done'
      if (phase === 'failed') {
        failure = cloud === 'failed' ? cloudFailure : { kind: 'build' }
        if (state.buildId) abandoned(state.buildId, false)
      }
    }
    update({
      phase,
      failure,
      destinations,
      destinationProgress,
      steps: [
        ...state.steps.filter((s) => s.id !== 'build' && s.id !== 'deploy'),
        build,
        ...(imageReady ? [launching] : [])
      ]
    })
  }
  async function untilRoom<T>(limit: LocalShareLimit, attempt: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await attempt()
      } catch (error) {
        if (refusedLimit(error) !== limit) throw error
        await roomMade(limit)
      }
    }
  }
  function assertSession() {
    if (!sessionCurrent()) throw new Error('The workspace changed.')
  }
  async function roomMade(limit: LocalShareLimit) {
    signal.throwIfAborted()
    assertSession()
    const { phase, steps } = state
    const room = Promise.withResolvers<void>()
    const canceled = () => room.reject(signal.reason)
    signal.addEventListener('abort', canceled, { once: true })
    madeRoom = () => {
      update({ phase, limit: undefined, steps: state.destinations ? state.steps : steps })
      room.resolve()
    }
    try {
      update({ phase: 'failed', limit, steps: state.destinations ? steps : failedSteps(steps) })
      await room.promise
    } finally {
      madeRoom = undefined
      signal.removeEventListener('abort', canceled)
    }
    assertSession()
  }
  async function settle(models: DraftModel[], work: () => Promise<void>) {
    try {
      await work()
      if (state.destinations) return
      update({
        phase: 'done',
        steps: state.steps.map((s) =>
          s.id === 'build' || s.id === 'deploy' ? step(s.id, 1, 1) : s
        )
      })
    } catch (error) {
      if (!existingTargets && state.buildId) {
        const canceledBeforePublish = signal.aborted && (!state.destinations || !!state.limit)
        abandoned(state.buildId, !state.releaseId && (canceledBeforePublish || wasRefused(error)))
      }
      if (signal.aborted) return
      if (error instanceof VersionGoneError) versionGone(state.id)
      else
        update({
          phase: 'failed',
          destinations: state.releaseId ? state.destinations : undefined,
          destinationProgress: state.releaseId ? state.destinationProgress : undefined,
          missingModels: state.phase === 'after' ? state.missingModels : [],
          searchingOnline: false,
          waitingForConnection: undefined,
          steps: failedSteps(state.steps),
          ...(existingTargets &&
            error instanceof ComfyBuilderApiError &&
            error.status === 409 && {
              versionConflict:
                error.code === 'STALE'
                  ? 'stale'
                  : error.code === 'SNAPSHOT_EXISTS'
                    ? 'already-published'
                    : undefined
            }),
          failure: shareFailure(error, state, models)
        })
    }
  }
  function progress(): ShareProgress {
    const { destinations } = state
    const cloudEnded = destinations?.cloud === 'ready' || destinations?.cloud === 'failed'
    return {
      job: {
        id: state.id,
        name: state.name,
        installationId: state.installationId,
        sizeBytes: state.sizeBytes,
        createdAt: state.createdAt,
        phase: 'after',
        steps: [
          ...state.steps.filter((s) => s.id !== 'build' && s.id !== 'deploy'),
          step('build', 0, 1)
        ],
        missingModels: state.missingModels,
        searchingOnline: false,
        uploadsMissingModels: state.uploadsMissingModels,
        buildId: state.buildId,
        publication: state.publication,
        releaseId: state.releaseId,
        deploymentId: state.deploymentId,
        destinations
      },
      publication,
      existingTargets,
      cloudResult: cloudEnded ? { imageReady, failure: cloudFailure } : undefined
    }
  }
  return {
    signal,
    state: () => state,
    progress,
    update,
    connection,
    assertSession,
    untilRoom,
    finishExistingBuild,
    publish,
    settle,
    controls: {
      resume() {
        if (!madeRoom) throw new Error('This share is not waiting for room.')
        madeRoom()
      },
      retryWindows() {
        if (!retryWindows || state.destinations?.windows !== 'failed')
          throw new Error('Windows cannot be retried.')
        return retryWindows()
      },
      cancel: () => stop.abort()
    }
  }
}

export function resumedShareJob(
  saved: ShareProgress,
  changed: (state: LocalShareJob) => void,
  sessionCurrent: () => boolean,
  versionGone: (jobId: string) => void,
  abandoned: (buildId: string, versionRefused: boolean) => void
) {
  const task = shareTask(saved, changed, sessionCurrent, versionGone, abandoned)
  const { signal, state, progress, controls } = task
  async function run(client: Pick<ComfyBuilderClient, 'modelLookups'>) {
    await task.settle([], async () => {
      const { buildId, releaseId } = state()
      if (!buildId || !releaseId) throw new Error('No version to follow.')
      const { currentToken } = await task
        .connection()
        .untilAnswered(() => client.modelLookups(signal))
      if (saved.existingTargets)
        await task.finishExistingBuild(buildId, releaseId, saved.existingTargets, currentToken)
      else await task.publish(buildId, currentToken)
    })
  }
  return { state, progress, run, ...controls }
}

export function localShareJob(
  request: LocalShareRequest,
  scan: ShareScan,
  workspaceId: string,
  current: () => Promise<void>,
  changed: (state: LocalShareJob) => void,
  sessionCurrent: () => boolean,
  versionGone: (jobId: string) => void,
  abandoned: (buildId: string, versionRefused: boolean) => void
) {
  const { installationId, removedModels, removedNodes, publication } = request
  const { contents, read, checkFile } = scan
  const nodes = contents.nodes.filter((n) => !removedNodes.includes(n.name))
  const models = contents.models.filter((m) => !removedModels.includes(m.name))
  const checks = shareChecks(nodes.length, models.length)
  const job: LocalShareJob = {
    id: randomUUID(),
    installationId,
    name: request.name.trim(),
    createdAt: new Date().toISOString(),
    sizeBytes: [...nodes, ...models].reduce(
      (size, item) => size + item.sizeBytes,
      contents.baseSizeBytes
    ),
    phase: 'find',
    steps: checks.steps(),
    missingModels: [],
    searchingOnline: false,
    uploadsMissingModels: false,
    buildId: null,
    ...(publication && {
      publication: {
        kind: publication.kind,
        windows: publication.windows,
        gpuClass: publication.cloud?.gpuClass
      }
    })
  }
  const task = shareTask(
    { job, publication, existingTargets: request.existingBuild?.targets },
    changed,
    sessionCurrent,
    versionGone,
    abandoned
  )
  const { signal, state, progress, update, connection, untilRoom, controls } = task
  const skip = new AbortController()
  const live = liveMatches(signal)
  const savedModels: DraftModel[] = []
  const review = shareUploadReview(signal, (missingModels) => {
    update({ phase: 'ask', steps: checks.steps(true), missingModels, searchingOnline: false })
  })
  async function guard() {
    signal.throwIfAborted()
    await current()
    signal.throwIfAborted()
  }
  async function run(
    client: Pick<ComfyBuilderClient, 'modelLookups'>,
    capture: () => Promise<SnapshotUploadEnvelope>
  ) {
    await task.settle(savedModels, async () => {
      await guard()
      const lookup = await connection().untilAnswered(() => client.modelLookups(signal))
      await guard()
      const { existingBuild } = request
      const publishSnapshot = lookup.publishSnapshot
      if (
        existingBuild &&
        (!publishSnapshot || existingBuild.workspaceId !== workspaceId || publication)
      )
        throw new Error('Review the selected build again.')
      const snapshot = await capture()
      await guard()
      let total = 0
      let completed = 0
      let lastProgress = 0
      const result = await prepareLocalShare(
        { installationId, contents, nodeIdentities: scan.nodeIdentities },
        snapshot,
        {
          ...request,
          kind: publication?.kind ?? 'share',
          targetOs:
            existingBuild?.targets ?? (publication && !publication.windows ? [] : ['windows']),
          runsOnCloud: existingBuild?.targets.includes('linux') ?? !!publication?.cloud
        },
        {
          ...lookup,
          read,
          checkFile,
          skipSearch: skip.signal,
          onNode: async (name, type) => update({ steps: checks.node(name, type) }),
          onCheck: async (check) => update({ steps: checks.model(check) }),
          matchNames: async (files) => {
            await guard()
            update({ steps: checks.begin('catalog') })
            return live(await connection().untilAnswered(() => lookup.matchNames(files)))
          },
          matchHashes: async (files) => {
            await guard()
            if (state().searchingOnline) return live(await lookup.matchHashes(files))
            update({ steps: checks.begin('fingerprint') })
            return live(await connection().untilAnswered(() => lookup.matchHashes(files)))
          },
          findUploaded: async (files) => {
            await guard()
            return connection()
              .untilAnswered(() => lookup.findUploaded(files))
              .catch(() => {
                signal.throwIfAborted()
                return []
              })
          },
          search: async (names, searchSignal) => {
            await guard()
            searchSignal.throwIfAborted()
            update({ steps: checks.online(names), searchingOnline: true })
            try {
              await lookup.search(names, searchSignal)
            } finally {
              if (!signal.aborted && state().phase === 'find') update({ searchingOnline: false })
            }
          },
          approve: async (files, budget) => {
            await guard()
            const decision = await review.approve(files, budget)
            await guard()
            if (decision.action === 'continue') {
              total = files.reduce(
                (sum, f) => sum + (decision.uploadIds.includes(f.id) ? f.size : 0),
                0
              )
              update({
                phase: 'after',
                uploadsMissingModels: total > 0,
                missingModels: state().missingModels.filter((_, index) =>
                  decision.uploadIds.includes(files[index]!.id)
                )
              })
            }
            return decision
          },
          progress: (_id, stage, done, size) => {
            if (stage !== 'upload') return
            if (done === size || Date.now() - lastProgress >= 150) {
              lastProgress = Date.now()
              update({
                steps: [...checks.steps(true), step('upload', completed + done, total)],
                waitingForConnection: undefined
              })
            }
            if (done === size) completed += size
          },
          createBlob: async (input) => {
            await guard()
            return connection().untilAnswered(() => lookup.createBlob(input))
          },
          upload: async (...args) => {
            await guard()
            return stagingModelUpload(workspaceId, read, lookup, (attempt, lost, busy) =>
              connection().untilAnswered(attempt, lost, busy)
            )(...args)
          },
          saveDraft: async (envelope, selected) => {
            await guard()
            update({
              phase: 'after',
              searchingOnline: false,
              steps: [
                ...checks.steps(true),
                ...(total ? [step('upload', total, total)] : []),
                step('build', 0, 1)
              ]
            })
            savedModels.push(...selected)
            if (existingBuild && publishSnapshot) {
              const { buildId, targets } = existingBuild
              const releaseId = await untilRoom('versions', () =>
                connection().untilAnswered(() => {
                  task.assertSession()
                  return publishSnapshot(existingBuild, state().id, envelope, selected)
                })
              )
              update({ buildId, releaseId })
              await task.finishExistingBuild(buildId, releaseId, targets, lookup.currentToken)
              const query = new URLSearchParams({ workspace: workspaceId, edit: buildId })
              return { buildId, workspaceId, editUrl: '/profile/builds/new?' + query.toString() }
            }
            return untilRoom('builds', () =>
              connection().untilAnswered(
                () => lookup.saveDraft(envelope, selected),
                neverSent,
                () => false
              )
            )
          }
        },
        signal
      )
      if (!result || result.draft.workspaceId !== workspaceId || !result.draft.buildId)
        throw new Error('No draft.')
      update({ buildId: result.draft.buildId })
      if (!existingBuild) await task.publish(result.draft.buildId, lookup.currentToken)
    })
  }
  return {
    state,
    progress,
    run,
    approve: review.approveUpload,
    skipSearch() {
      if (!state().searchingOnline) throw new Error('No search in progress.')
      skip.abort()
      update({ searchingOnline: false })
    },
    ...controls
  }
}
