import { randomUUID } from 'node:crypto'
import type {
  LocalShareJob,
  LocalShareLimit,
  LocalShareRequest,
  LocalShareStep
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import type { inspectShare } from './buildContents'
import { deployVersion, publicationApi, publishVersion } from './sharePublication'
import { deploymentsFull, refusedLimit } from './shareRoom'
import { shareChecks } from './shareChecks'
import { prepareLocalShare } from './shareSelection'
import { stagingModelUpload } from './shareUpload'
import { shareUploadReview } from './shareUploadReview'

const PUBLISH_TIMEOUT_MS = 60 * 60 * 1000

export type ShareScan = Awaited<ReturnType<typeof inspectShare>>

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

export function localShareJob(
  request: LocalShareRequest,
  scan: ShareScan,
  workspaceId: string,
  current: () => Promise<void>,
  changed: (state: LocalShareJob) => void,
  sessionCurrent: () => boolean,
  abandoned: (buildId: string, versionRefused: boolean) => void
) {
  const { installationId, removedModels, removedNodes, publication } = request
  const { contents, read, checkFile } = scan
  const nodes = contents.nodes.filter((n) => !removedNodes.includes(n.name))
  const models = contents.models.filter((m) => !removedModels.includes(m.name))
  const checks = shareChecks(nodes.length, models.length)
  const stop = new AbortController()
  const skip = new AbortController()
  const { signal } = stop
  let madeRoom: (() => void) | undefined
  let state: LocalShareJob = {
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
  function update(patch: Partial<LocalShareJob>) {
    signal.throwIfAborted()
    state = { ...state, ...patch }
    changed(state)
  }
  const review = shareUploadReview(signal, (missingModels) => {
    update({ phase: 'ask', steps: checks.steps(true), missingModels, searchingOnline: false })
  })
  async function guard() {
    signal.throwIfAborted()
    await current()
    signal.throwIfAborted()
  }
  async function publish(buildId: string, currentToken: (stop: AbortSignal) => Promise<string>) {
    if (!publication) return
    update({ buildId })
    const { cloud } = publication
    function connect() {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(PUBLISH_TIMEOUT_MS)])
      const api = publicationApi(async (stop) => {
        const token = await currentToken(stop)
        assertSession()
        return token
      }, timeout)
      return { api, timeout }
    }
    const releaseId = await untilRoom('versions', () => {
      const { api, timeout } = connect()
      return publishVersion(api, publication, buildId, timeout, (id) => update({ releaseId: id }))
    })
    if (!cloud) return
    update({
      steps: [
        ...state.steps.filter((s) => s.id !== 'build'),
        step('build', 1, 1),
        step('deploy', 0, 1)
      ]
    })
    await untilRoom('deployments', async () => {
      const { api, timeout } = connect()
      try {
        await deployVersion(api, cloud, releaseId, state.id, timeout, (id) =>
          update({ deploymentId: id })
        )
      } catch (error) {
        if (
          refusedLimit(error) === 'deployments' &&
          !deploymentsFull(await api.deployLimits().catch(() => ({})))
        )
          throw new Error('The deployment was refused.', { cause: error })
        throw error
      }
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
      update({ phase, limit: undefined, steps })
      room.resolve()
    }
    try {
      update({ phase: 'failed', limit, steps: failedSteps(steps) })
      await room.promise
    } finally {
      madeRoom = undefined
      signal.removeEventListener('abort', canceled)
    }
    assertSession()
  }
  async function run(
    client: Pick<ComfyBuilderClient, 'modelLookups'>,
    capture: () => Promise<SnapshotUploadEnvelope>
  ) {
    try {
      await guard()
      const lookup = await client.modelLookups(signal)
      await guard()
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
          targetOs: publication && !publication.windows ? [] : ['windows'],
          runsOnCloud: !!publication?.cloud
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
            return lookup.matchNames(files)
          },
          matchHashes: async (files) => {
            await guard()
            if (!state.searchingOnline) update({ steps: checks.begin('fingerprint') })
            return lookup.matchHashes(files)
          },
          search: async (names, searchSignal) => {
            await guard()
            searchSignal.throwIfAborted()
            update({ steps: checks.online(names), searchingOnline: true })
            try {
              await lookup.search(names, searchSignal)
            } finally {
              if (!signal.aborted && state.phase === 'find') update({ searchingOnline: false })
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
                missingModels: state.missingModels.filter((_, index) =>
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
              update({ steps: [...checks.steps(true), step('upload', completed + done, total)] })
            }
            if (done === size) completed += size
          },
          createBlob: async (input) => {
            await guard()
            return lookup.createBlob(input)
          },
          upload: async (...args) => {
            await guard()
            return stagingModelUpload(workspaceId, read)(...args)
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
            return untilRoom('builds', () => lookup.saveDraft(envelope, selected))
          }
        },
        signal
      )
      if (!result || result.draft.workspaceId !== workspaceId || !result.draft.buildId)
        throw new Error('No draft.')
      await publish(result.draft.buildId, lookup.currentToken)
      update({
        phase: 'done',
        buildId: result.draft.buildId,
        steps: state.steps.map((s) =>
          s.id === 'build' || s.id === 'deploy' ? step(s.id, 1, 1) : s
        )
      })
    } catch (error) {
      if (state.buildId)
        abandoned(state.buildId, !state.releaseId && (signal.aborted || wasRefused(error)))
      if (!signal.aborted)
        update({
          phase: 'failed',
          missingModels: [],
          searchingOnline: false,
          steps: failedSteps(state.steps)
        })
    }
  }
  return {
    state: () => state,
    run,
    approve: review.approveUpload,
    skipSearch() {
      if (!state.searchingOnline) throw new Error('No search in progress.')
      skip.abort()
      update({ searchingOnline: false })
    },
    resume() {
      if (!madeRoom) throw new Error('This share is not waiting for room.')
      madeRoom()
    },
    cancel: () => stop.abort()
  }
}
