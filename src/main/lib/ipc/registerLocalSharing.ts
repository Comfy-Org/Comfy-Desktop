import { randomUUID } from 'node:crypto'
import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import type { LocalShareRequest } from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { isPanelSender } from '../../host/registry'
import { getBuilderClient, getCloudSession } from '../../devplatform/session'
import { localShareJob } from '../../devplatform/shareJob'
import type { ShareScan } from '../../devplatform/shareJob'
import { cloudAuthEvents } from '../cloudAuthEvents'
import { captureState } from '../snapshots/store'
import { buildUploadEnvelope } from './shared'
import type { InstallationRecord } from '../../installations'

type Reviewed = {
  id: string
  installation: InstallationRecord
  scan: ShareScan
  current: () => Promise<void>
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
  const panels = new WeakMap<WebContents, ReturnType<typeof createPanel>>()

  function createPanel(event: IpcMainInvokeEvent, workspaceId: string) {
    const generation = session.currentAuthGeneration()
    const { sender, senderFrame } = event
    const jobs = new Map<string, ReturnType<typeof localShareJob>>()
    let reviewed: Reviewed | undefined
    function active() {
      return (
        !sender.isDestroyed() &&
        sender.mainFrame === senderFrame &&
        isPanelSender(sender) &&
        session.currentAuthGeneration() === generation &&
        session.status().workspaceId === workspaceId
      )
    }
    function close() {
      reviewed = undefined
      for (const job of jobs.values()) job.cancel()
      jobs.clear()
      panels.delete(sender)
      cloudAuthEvents.off('changed', recheck)
      sender.removeListener('destroyed', close)
      sender.removeListener('did-start-loading', close)
    }
    function recheck() {
      if (!active()) close()
    }
    cloudAuthEvents.on('changed', recheck)
    sender.once('destroyed', close)
    sender.once('did-start-loading', close)
    function job(id: unknown) {
      const found = typeof id === 'string' && jobs.get(id)
      if (!found) throw new Error('Unknown sharing job.')
      return found
    }
    return {
      active,
      close,
      job,
      remember(installation: InstallationRecord, scan: ShareScan, current: () => Promise<void>) {
        reviewed = { id: randomUUID(), installation, scan, current }
        return reviewed.id
      },
      async options() {
        try {
          const lookup = await getBuilderClient().modelLookups(AbortSignal.timeout(15000))
          return active() ? { searchAvailable: lookup.searchAvailable?.() === true } : null
        } catch {
          return null
        }
      },
      list: () => Array.from(jobs.values(), (j) => j.state()),
      cancel(id: string) {
        const task = job(id)
        const { phase, steps } = task.state()
        if (
          phase === 'done' ||
          steps.some((step) => step.id === 'build' && step.state === 'running')
        )
          throw new Error('The draft can no longer be canceled.')
        task.cancel()
        jobs.delete(id)
      },
      start(request: LocalShareRequest) {
        const selection = reviewed
        if (
          !selection ||
          !request ||
          selection.id !== request.reviewId ||
          request.installationId !== selection.installation.id ||
          typeof request.name !== 'string' ||
          !request.name.trim() ||
          request.name.trim().length > 200 ||
          !validNames(request.removedNodes) ||
          !validNames(request.removedModels)
        )
          throw new Error('Review the local build again.')
        for (const [key, existing] of jobs) {
          const state = existing.state()
          const finished = state.phase === 'done' || state.phase === 'failed'
          if (finished && (jobs.size >= 12 || state.installationId === request.installationId))
            jobs.delete(key)
          else if (!finished && state.installationId === request.installationId)
            throw new Error('Already sharing this build.')
        }
        if (jobs.size >= 12) throw new Error('Finish a sharing job first.')
        reviewed = undefined
        const { installation, scan } = selection
        const current = async () => {
          await selection.current()
          if (!active()) throw new Error('The workspace changed.')
        }
        const task = localShareJob(request, scan, workspaceId, current, () => {
          if (active()) sender.send('comfybuilder:shareChanged')
        })
        jobs.set(task.state().id, task)
        void task.run(getBuilderClient(), async () => {
          const snapshot = await captureState(
            installation.installPath,
            installation,
            scan.customNodeRoot
          )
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
    const { signedIn, workspaceId } = session.status()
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
  ipcMain.handle('comfybuilder:shareCancel', (event, id: string) => panel(event).cancel(id))
  ipcMain.handle('comfybuilder:shareSkipSearch', (event, id: unknown) =>
    panel(event).job(id).skipSearch()
  )
  ipcMain.handle('comfybuilder:shareApprove', (event, id: unknown, names: unknown) =>
    panel(event).job(id).approve(names)
  )
  return panel
}
