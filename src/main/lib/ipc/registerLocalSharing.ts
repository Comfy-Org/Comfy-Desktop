import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import type {
  LocalBuildRevision,
  LocalPublicationOptions,
  LocalShareJob,
  LocalShareLimit,
  LocalShareRequest,
  LocalShareStartResult
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { isPanelSender } from '../../host/registry'
import { notifyShareCloudReady, notifyShareEnded } from '../../host/shareNotice'
import { getBuilderClient, getCloudSession, getDeployClient } from '../../devplatform/session'
import { localModelName } from '../../devplatform/buildContents'
import { modelPickerOptions } from '../../devplatform/deployModels'
import {
  publicationApi,
  publicationOptions,
  validPublication
} from '../../devplatform/sharePublication'
import { abandonedDrafts } from '../../devplatform/shareNames'
import { localShareJob, resumedShareJob } from '../../devplatform/shareJob'
import type { ShareScan } from '../../devplatform/shareJob'
import { savedShares } from '../../devplatform/savedShares'
import { trackUnfinishedShares } from '../../devplatform/unfinishedShares'
import { listOccupants, makeRoom, shareLimits } from '../../devplatform/shareRoom'
import { cloudAuthEvents } from '../cloudAuthEvents'
import { captureState, readSnapshotCore } from '../snapshots/store'
import { buildUploadEnvelope } from './shared'
import type { InstallationRecord } from '../../installations'

type Reviewed = {
  id: string
  installation: InstallationRecord
  scan: ShareScan
  core: ReturnType<typeof readSnapshotCore>
  current: () => Promise<void>
}

type SharingJob = {
  state: LocalShareJob
  task: Omit<ReturnType<typeof resumedShareJob>, 'run'>
  control?: { sender: WebContents; task: ReturnType<typeof localShareJob> }
}

const MAX_REMOVALS = 1000
const LIMITS: ReadonlySet<unknown> = new Set<LocalShareLimit>(['builds', 'versions', 'deployments'])

function limitOf(value: unknown): LocalShareLimit {
  if (!LIMITS.has(value)) throw new Error('Unknown sharing limit.')
  return value as LocalShareLimit
}

function idOf(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value))
    throw new Error('Unknown sharing item.')
  return value
}

function isFinished({ phase, limit }: LocalShareJob): boolean {
  return phase === 'done' || (phase === 'failed' && !limit)
}

function cloudReadyFirst({ destinations }: LocalShareJob): boolean {
  return destinations?.cloud === 'ready' && destinations.windows === 'building'
}

function announce(state: LocalShareJob, before: LocalShareJob): void {
  try {
    if (isFinished(state) && !isFinished(before)) notifyShareEnded(state)
    else if (cloudReadyFirst(state) && before.destinations?.cloud !== 'ready')
      notifyShareCloudReady(state)
  } catch (error) {
    console.warn('Could not show the notification for a share', error)
  }
}

function validNames(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((name) => typeof name === 'string') &&
    new Set(value).size === value.length
  )
}

export function registerLocalSharing() {
  const session = getCloudSession()
  const panels = new Map<WebContents, ReturnType<typeof createPanel>>()
  const jobs = new Map<string, SharingJob>()
  const drafts = abandonedDrafts()
  const saved = savedShares()
  let generation = session.currentAuthGeneration()
  let workspace = session.status().workspaceId
  let subject = session.currentSubject()

  function syncSession() {
    const status = session.status()
    const { signedIn, workspaceId } = status
    const current = session.currentAuthGeneration()
    const currentSubject = session.currentSubject()
    if (
      !signedIn ||
      current !== generation ||
      workspaceId !== workspace ||
      currentSubject !== subject
    ) {
      for (const panel of panels.values()) panel.close()
      for (const { task } of jobs.values()) task.cancel()
      jobs.clear()
      drafts.forget()
      generation = current
      workspace = workspaceId
      subject = currentSubject
      resumeSaved()
    }
    return status
  }

  function drop(id: string) {
    jobs.delete(id)
    saved.remove(id)
  }

  function save({ state, task }: SharingJob) {
    if (isFinished(state)) saved.remove(state.id)
    else if (state.releaseId && workspace && subject)
      saved.save({ ...task.progress(), workspaceId: workspace, subject })
  }

  function followJobs(workspaceId: string) {
    const auth = session.currentAuthGeneration()
    const owner = session.currentSubject()
    const sessionCurrent = () =>
      session.currentAuthGeneration() === auth &&
      session.currentSubject() === owner &&
      session.status().signedIn &&
      session.status().workspaceId === workspaceId
    return {
      sessionCurrent,
      changed(state: LocalShareJob) {
        const entry = jobs.get(state.id)
        if (!entry) return
        const before = entry.state
        entry.state = state
        if (state.steps.some((step) => step.id === 'build' && step.state === 'running'))
          delete entry.control
        if (sessionCurrent()) save(entry)
        notify(entry)
        if (sessionCurrent()) announce(state, before)
      },
      versionGone(id: string) {
        const entry = jobs.get(id)
        if (!entry) return
        entry.task.cancel()
        drop(id)
        notify(entry, id)
      },
      abandoned(buildId: string, versionRefused: boolean) {
        if (!sessionCurrent()) return
        drafts.remember(buildId)
        if (versionRefused)
          drafts
            .deleteEmpty(buildId, getBuilderClient(), sessionCurrent)
            .catch((error: unknown) => {
              console.warn('Could not delete the empty build of a canceled share', error)
            })
      }
    }
  }

  function resumeSaved() {
    const { signedIn, workspaceId } = session.status()
    if (!signedIn || !workspaceId || !subject) return
    const { changed, sessionCurrent, versionGone, abandoned } = followJobs(workspaceId)
    for (const share of saved.list(workspaceId, subject)) {
      const task = resumedShareJob(share, changed, sessionCurrent, versionGone, abandoned)
      jobs.set(share.job.id, { state: task.state(), task })
      void task.run(getBuilderClient())
    }
  }

  resumeSaved()
  cloudAuthEvents.on('changed', syncSession)
  trackUnfinishedShares(() =>
    Array.from(jobs.values())
      .filter(({ state }) => !isFinished(state))
      .map(({ state, control }) => ({
        id: state.id,
        name: state.name,
        continuesNextStart: saved.has(state.id),
        stopsWithPanel: control?.sender ?? null
      }))
  )

  function notify(job: SharingJob, ...versionDeletedJobId: [string?]) {
    if (job.control) panels.get(job.control.sender)?.notify(...versionDeletedJobId)
    else {
      for (const panel of panels.values()) panel.notify(...versionDeletedJobId)
    }
  }

  function createPanel(event: IpcMainInvokeEvent, workspaceId: string) {
    const { sender, senderFrame } = event
    let closed = false
    let reviewed: Reviewed | undefined
    let destinations: LocalBuildRevision[] = []
    function validDestination({ existingBuild, publication, name }: LocalShareRequest) {
      if (existingBuild === undefined) return true
      if (!existingBuild || publication !== undefined) return false
      const { targets } = existingBuild
      return (
        Array.isArray(targets) &&
        targets.length > 0 &&
        targets.length <= 2 &&
        new Set(targets).size === targets.length &&
        targets.every((os) => os === 'windows' || os === 'linux') &&
        destinations.some(
          (row) =>
            row.buildId === existingBuild.buildId &&
            row.updatedAt === existingBuild.updatedAt &&
            row.workspaceId === existingBuild.workspaceId &&
            row.name === existingBuild.name &&
            row.name.trim() === name.trim()
        )
      )
    }
    let publication: LocalPublicationOptions | undefined
    function active() {
      const status = session.status()
      return (
        !closed &&
        !sender.isDestroyed() &&
        sender.mainFrame === senderFrame &&
        isPanelSender(sender) &&
        session.currentAuthGeneration() === generation &&
        status.signedIn &&
        status.workspaceId === workspaceId
      )
    }
    function assertActive() {
      if (!active()) throw new Error('The workspace changed.')
    }
    async function whileActive<T>(answer: Promise<T>): Promise<T> {
      const value = await answer
      assertActive()
      return value
    }
    function close() {
      closed = true
      reviewed = undefined
      for (const [id, job] of jobs) {
        if (job.control?.sender !== sender) continue
        job.task.cancel()
        jobs.delete(id)
      }
      panels.delete(sender)
      sender.removeListener('destroyed', close)
      sender.removeListener('did-start-loading', close)
    }
    sender.once('destroyed', close)
    sender.once('did-start-loading', close)
    function visible({ control }: SharingJob) {
      return !control || control.sender === sender
    }
    function job(id: unknown) {
      const found = typeof id === 'string' ? jobs.get(id) : undefined
      if (found?.control?.sender !== sender) throw new Error('Unknown sharing job.')
      return found.control.task
    }
    return {
      active,
      close,
      job,
      notify(...versionDeletedJobId: [string?]) {
        if (active()) sender.send('comfybuilder:shareChanged', ...versionDeletedJobId)
      },
      remember(installation: InstallationRecord, scan: ShareScan, current: () => Promise<void>) {
        const core = readSnapshotCore(installation.installPath, installation, scan.coreDir)
        reviewed = { id: randomUUID(), installation, scan, core, current }
        return reviewed.id
      },
      async options() {
        try {
          const signal = AbortSignal.timeout(15000)
          const lookup = await getBuilderClient().modelLookups(signal)
          if (!active()) return null
          const api = publicationApi(lookup.currentToken, signal)
          publication = await api
            .catalog()
            .then(publicationOptions)
            .catch(() => ({ gpus: [] }))
          return active()
            ? { searchAvailable: lookup.searchAvailable?.() === true, publication }
            : null
        } catch {
          return null
        }
      },
      list: () =>
        Array.from(jobs.values())
          .filter(visible)
          .map(({ state }) => state),
      cancel(id: string) {
        const entry = jobs.get(id)
        if (!entry) throw new Error('Unknown sharing job.')
        if (entry.control) job(id).cancel()
        else if (entry.state.phase !== 'failed' && entry.state.destinations?.cloud !== 'building')
          throw new Error('The draft can no longer be canceled.')
        else entry.task.cancel()
        drop(id)
        if (!entry.control) notify(entry)
      },
      async existingBuilds(): Promise<LocalBuildRevision[]> {
        const client = getBuilderClient()
        const lookup = await whileActive(client.modelLookups(AbortSignal.timeout(15000)))
        if (!lookup.publishSnapshot) return []
        const builds = await whileActive(client.listBuilds())
        destinations = builds.flatMap(({ id, name, updatedAt }) =>
          typeof name === 'string' &&
          name.trim() &&
          typeof updatedAt === 'string' &&
          Number.isFinite(Date.parse(updatedAt))
            ? [{ buildId: idOf(id), workspaceId, name, updatedAt }]
            : []
        )
        return destinations
      },
      async takenNames() {
        const sharing = Array.from(jobs.values(), ({ state }) => state)
          .filter(({ phase, limit }) => limit || (phase !== 'failed' && phase !== 'done'))
          .map(({ name }) => name)
        const saved = await whileActive(drafts.takenNames(getBuilderClient(), getDeployClient()))
        return [...saved, ...sharing]
      },
      limits: () => whileActive(shareLimits(getBuilderClient(), getDeployClient())),
      occupants: (limit: unknown) =>
        whileActive(listOccupants(limitOf(limit), getBuilderClient(), getDeployClient())),
      remove(limit: unknown, id: unknown, deploymentIds: unknown) {
        if (!Array.isArray(deploymentIds) || deploymentIds.length > MAX_REMOVALS)
          throw new Error('Unknown sharing item.')
        return makeRoom(
          limitOf(limit),
          idOf(id),
          deploymentIds.map(idOf),
          getBuilderClient(),
          getDeployClient(),
          assertActive
        )
      },
      retryWindows(id: unknown) {
        const entry = typeof id === 'string' ? jobs.get(id) : undefined
        if (!entry || !visible(entry)) throw new Error('Unknown sharing job.')
        return entry.task.retryWindows()
      },
      resume(id: unknown) {
        const entry = typeof id === 'string' ? jobs.get(id) : undefined
        if (!entry || !visible(entry)) throw new Error('Unknown sharing job.')
        entry.task.resume()
      },
      start(request: LocalShareRequest): LocalShareStartResult {
        const selection = reviewed
        if (
          !selection ||
          !request ||
          selection.id !== request.reviewId ||
          request.installationId !== selection.installation.id ||
          typeof request.name !== 'string' ||
          !request.name.trim() ||
          request.name.trim().length > 200 ||
          !validDestination(request) ||
          (request.publication !== undefined &&
            !validPublication(request.publication, publication)) ||
          !validNames(request.removedNodes) ||
          !validNames(request.removedModels)
        )
          throw new Error('Review the local build again.')
        const { installation, scan } = selection
        const removed = new Set(request.removedModels)
        const unsupported = modelPickerOptions(scan.inventory.models).find(
          (model) => model.unsupported && !removed.has(localModelName(model))
        )
        if (unsupported) return { error: 'unsupported-model', name: localModelName(unsupported) }
        for (const [key, entry] of jobs) {
          const { state } = entry
          const finished = isFinished(state) || (!!state.limit && !state.destinations)
          if (finished && !visible(entry)) continue
          const sameBuild = state.installationId === request.installationId
          if (finished && (sameBuild || (jobs.size >= 12 && !state.limit))) {
            entry.task.cancel()
            drop(key)
            notify(entry)
          } else if (!finished && sameBuild) throw new Error('Already sharing this build.')
        }
        if (jobs.size >= 12) return { error: 'queue-full' }
        reviewed = undefined
        const current = async () => {
          await selection.current()
          assertActive()
        }
        const { changed, sessionCurrent, versionGone, abandoned } = followJobs(workspaceId)
        const task = localShareJob(
          request,
          scan,
          workspaceId,
          current,
          changed,
          sessionCurrent,
          versionGone,
          abandoned
        )
        jobs.set(task.state().id, { state: task.state(), task, control: { sender, task } })
        void task.run(getBuilderClient(), async () => {
          const snapshot = await captureState(installation.installPath, installation, {
            coreDir: scan.coreDir,
            customNodeRoot: scan.customNodeRoot
          })
          if (request.existingBuild) {
            const core = readSnapshotCore(installation.installPath, installation, scan.coreDir)
            if (
              !isDeepStrictEqual(snapshot.comfyui, selection.core) ||
              !isDeepStrictEqual(core, selection.core)
            )
              throw new Error('The build changed. Review it again.')
          }
          return buildUploadEnvelope(
            installation.name,
            [
              {
                filename: 'snapshot.json',
                snapshot: {
                  ...snapshot,
                  version: 2,
                  createdAt: new Date().toISOString(),
                  trigger: 'manual',
                  label: null
                }
              }
            ],
            scan.inventory
          )
        })
        return task.state()
      }
    }
  }
  function panel(event: IpcMainInvokeEvent) {
    const { sender, senderFrame } = event
    const { signedIn, workspaceId } = syncSession()
    if (
      !senderFrame ||
      sender.mainFrame !== senderFrame ||
      !isPanelSender(sender) ||
      !signedIn ||
      !workspaceId
    )
      throw new Error('Invalid sharing request.')
    const existing = panels.get(sender)
    if (existing?.active()) return existing
    existing?.close()
    const created = createPanel(event, workspaceId)
    panels.set(sender, created)
    return created
  }

  ipcMain.handle('comfybuilder:shareOptions', (event) => panel(event).options())
  ipcMain.handle('comfybuilder:shareStart', (event, request: LocalShareRequest) =>
    panel(event).start(request)
  )
  ipcMain.handle('comfybuilder:shareList', (event) => panel(event).list())
  ipcMain.handle('comfybuilder:shareExistingBuilds', (event) => panel(event).existingBuilds())
  ipcMain.handle('comfybuilder:shareTakenNames', (event) => panel(event).takenNames())
  ipcMain.handle('comfybuilder:shareCancel', (event, id: string) => panel(event).cancel(id))
  ipcMain.handle('comfybuilder:shareSkipSearch', (event, id: unknown) =>
    panel(event).job(id).skipSearch()
  )
  ipcMain.handle('comfybuilder:shareApprove', (event, id: unknown, names: unknown) =>
    panel(event).job(id).approve(names)
  )
  ipcMain.handle('comfybuilder:shareLimits', (event) => panel(event).limits())
  ipcMain.handle('comfybuilder:shareOccupants', (event, limit: unknown) =>
    panel(event).occupants(limit)
  )
  ipcMain.handle(
    'comfybuilder:shareRemove',
    (event, limit: unknown, id: unknown, deploymentIds: unknown) =>
      panel(event).remove(limit, id, deploymentIds)
  )
  ipcMain.handle('comfybuilder:shareRetryWindows', (event, id: unknown) =>
    panel(event).retryWindows(id)
  )
  ipcMain.handle('comfybuilder:shareResume', (event, id: unknown) => panel(event).resume(id))
  return panel
}
