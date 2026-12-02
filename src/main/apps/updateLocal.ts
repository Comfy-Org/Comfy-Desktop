import type { WebContents } from 'electron'
import { isDeepStrictEqual } from 'node:util'
import semver from 'semver'

import { meetsCatalogWorkflowMinimum } from '../../shared/catalogWorkflowCompatibility'
import { currentChannelValue, findActionById } from '../../shared/findAction'
import { performanceTestSessionKey } from '../../shared/performanceTestSession'
import type { ComfyDesktopLocalUpdate } from '../../types/comfyDesktopBridge'
import type { ActionDef, DetailSection } from '../../types/ipc'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { readRecord } from '../lib/comfyProcessRecord'
import { t } from '../lib/i18n'
import { openSystemModalAsync } from '../popups/systemModal'
import { dispatchSessionAction } from '../lib/ipc/sessionActions'
import {
  _hasActiveLaunch,
  _isStopping,
  _operationAborts,
  _runningSessions,
  isPortListening,
  sourceMap
} from '../lib/ipc/shared'
import type { SessionInfo } from '../lib/ipc/shared'
import { loadedAppPage, visibleAppHost } from './appPageView'
import { captureRelaunchForUpdate, otherLaunchSettled } from './localComfy'
import type { RelaunchUpdatedBuild } from './localComfy'
import { installedVersion, runsOnThisComputer } from './localBuild'

const pending = new Set<string>()
const restartOffers = new Map<
  string,
  {
    build: InstallationRecord
    port: number
    relaunch: RelaunchUpdatedBuild
  }
>()

function failed(key: string, params?: Record<string, string>): ComfyDesktopLocalUpdate {
  return { state: 'failed', error: t(key, params) }
}

function updateBlocked(id: string, expected?: SessionInfo): ComfyDesktopLocalUpdate | null {
  const performance = performanceTestSessionKey(id)
  if (_runningSessions.has(performance)) return failed('apps.local.updatePerformance')
  if (_runningSessions.get(id) !== expected) return failed('apps.local.updateSessionChanged')
  const busy = [id, performance].some(
    (key) => _operationAborts.has(key) || _hasActiveLaunch(key) || _isStopping(key)
  )
  return busy ? failed('apps.local.updateBusy') : null
}

async function stillListening(
  inst: InstallationRecord,
  previousPort?: number
): Promise<ComfyDesktopLocalUpdate | null> {
  const ports = new Set<number>()
  if (previousPort) ports.add(previousPort)
  for (const key of [inst.id, performanceTestSessionKey(inst.id)]) {
    const record = readRecord(key)
    if (record && record.installPath === inst.installPath && record.installationId === inst.id)
      ports.add(record.port)
  }
  for (const port of ports) {
    const inOtherBuild = [..._runningSessions.entries()].some(
      ([id, session]) =>
        (session.sourceInstallationId ?? id) !== inst.id && session.port === port && !session.url
    )
    if (!inOtherBuild && (await isPortListening(port)))
      return failed('apps.local.updateStillRunning')
  }
  return null
}

function sameBuild(
  inst: InstallationRecord | null,
  chosen: InstallationRecord
): inst is InstallationRecord {
  return (
    inst !== null &&
    runsOnThisComputer(inst) &&
    inst.sourceId === chosen.sourceId &&
    inst.workspaceId === chosen.workspaceId &&
    inst.installPath === chosen.installPath &&
    inst.createdAt === chosen.createdAt &&
    inst.distributionId === chosen.distributionId
  )
}

function availableAction(inst: InstallationRecord): ActionDef | null {
  const sections: DetailSection[] = sourceMap[inst.sourceId]!.getDetailSections(inst)
  const channel = currentChannelValue(sections)
  const action = findActionById(
    sections,
    inst.sourceId === 'git' ? 'git-pull' : 'update-comfyui',
    channel
  )
  if (!action || action.enabled === false || action.data?.isDowngrade === true) return null
  if (action.data?.channel && action.data.channel !== channel) return null
  return action
}

async function finishUpdate(
  chosen: InstallationRecord,
  minimum: string | null,
  relaunch?: RelaunchUpdatedBuild
): Promise<ComfyDesktopLocalUpdate> {
  const { id } = chosen
  const updated = await installations.get(id)
  if (!sameBuild(updated, chosen)) return failed('apps.local.openUnknownBuild')
  if (relaunch && _hasActiveLaunch(id)) {
    await otherLaunchSettled(id)
    if (!_runningSessions.has(id)) return failed('apps.local.updateRestartFailed')
  }
  if (relaunch && !_runningSessions.has(id)) {
    if (updateBlocked(id)) return failed('apps.local.updateRestartFailed')
    try {
      if (!(await relaunch(updated))) return failed('apps.local.updateRestartFailed')
    } catch (error) {
      console.warn('Could not restart the updated local build:', error)
      return failed('apps.local.updateRestartFailed')
    }
  }
  if (minimum && !meetsCatalogWorkflowMinimum(await installedVersion(updated), minimum))
    return failed('apps.local.updateBelowMinimum', { version: minimum })
  return { state: 'done' }
}

async function requestUpdate(
  page: WebContents,
  id: string,
  minimum: string | null,
  current: () => Promise<boolean>
): Promise<ComfyDesktopLocalUpdate> {
  const chosen = await installations.get(id)
  if (!chosen || !runsOnThisComputer(chosen)) return failed('apps.local.openUnknownBuild')
  if (minimum && meetsCatalogWorkflowMinimum(await installedVersion(chosen), minimum)) {
    restartOffers.delete(id)
    return { state: 'done' }
  }
  if (!(await current())) return failed('apps.local.updateRefused')
  const document = loadedAppPage(page)
  const host = visibleAppHost(page)
  const sender = host?.panelView?.webContents
  if (!host || host.window.isDestroyed() || !sender || sender.isDestroyed())
    return failed('apps.local.updateRefused')
  const stillVisible = (): boolean =>
    loadedAppPage(page) === document && visibleAppHost(page) === host
  const event = { sender }
  const session = _runningSessions.get(id)
  const blocked = updateBlocked(id, session)
  if (blocked) return blocked
  const offer = restartOffers.get(id)
  const restart =
    offer && sameBuild(chosen, offer.build) && chosen.lastLaunchedAt === offer.build.lastLaunchedAt
      ? offer
      : undefined
  if (!restart) restartOffers.delete(id)
  const sections: DetailSection[] = sourceMap[chosen.sourceId]!.getDetailSections(chosen)
  const check = findActionById(sections, 'check-update')
  if (check?.enabled === false || (!check && chosen.sourceId !== 'git'))
    return failed('apps.local.updateUnsupported')
  const validate = async (
    approved?: ActionDef
  ): Promise<InstallationRecord | ComfyDesktopLocalUpdate> => {
    const inst = await installations.get(id)
    if (!sameBuild(inst, chosen)) return failed('apps.local.openUnknownBuild')
    if (minimum && meetsCatalogWorkflowMinimum(await installedVersion(inst), minimum))
      return { state: 'done' }
    if (inst.updateChannel !== chosen.updateChannel) return failed('apps.local.updateOfferChanged')
    if (!session) {
      const listening = await stillListening(inst, restart?.port)
      if (listening) return listening
    }
    if (!(await current()) || !stillVisible()) return failed('apps.local.updateRefused')
    const blocked = updateBlocked(id, session)
    if (blocked) return blocked
    if (inst.lastLaunchedAt !== chosen.lastLaunchedAt)
      return failed('apps.local.updateSessionChanged')
    if (approved && !isDeepStrictEqual(availableAction(inst), approved))
      return failed('apps.local.updateOfferChanged')
    return inst
  }
  if (check) {
    const inst = await validate()
    if (!('id' in inst)) return inst
    const result = await dispatchSessionAction(
      { event, inst, installationId: id, actionData: { silent: true } },
      'check-update'
    )
    if (!result.ok) return failed('apps.local.updateFailed')
  }

  let inst = await validate()
  if (!('id' in inst)) return inst
  const action = availableAction(inst)
  if (!action)
    return minimum
      ? failed('apps.local.updateBelowMinimum', { version: minimum })
      : failed('apps.local.updateUnavailable')
  if (session) {
    if (session.proc?.pid && !session.url && (session.sourceInstallationId ?? id) === id)
      restartOffers.set(id, {
        build: chosen,
        port: session.port,
        relaunch: captureRelaunchForUpdate(id, session.mode)
      })
    return failed('apps.local.updateRequiresStop', { name: chosen.name })
  }
  const confirm = action.confirm
  const accepted = await openSystemModalAsync({
    parent: host.window,
    spec: {
      title: confirm?.title ?? t('apps.local.updateConfirm', { name: inst.name }),
      message: confirm?.message ?? t('apps.local.updateDetail'),
      hint: [
        confirm?.title && inst.name,
        confirm?.hint,
        restart && t('apps.local.updateRestartDetail')
      ]
        .filter(Boolean)
        .join('\n'),
      note: confirm?.note,
      details: confirm?.messageDetails,
      confirmLabel: restart
        ? t('apps.local.updateRestart')
        : (confirm?.confirmLabel ?? action.label),
      cancelLabel: t('common.cancel'),
      confirmStyle: 'primary',
      theme: host.lastTheme
    }
  })
  if (!accepted) {
    restartOffers.delete(id)
    return { state: 'cancelled' }
  }
  inst = await validate(action)
  if (!('id' in inst)) return inst
  const blockedBeforeUpdate = updateBlocked(id)
  if (blockedBeforeUpdate) return blockedBeforeUpdate
  const result = await dispatchSessionAction(
    { event, inst, installationId: id, actionData: action.data },
    action.id
  )
  if (result.cancelled) return { state: 'cancelled' }
  if (!result.ok) return failed('apps.local.updateFailed')
  restartOffers.delete(id)
  return finishUpdate(chosen, minimum, restart?.relaunch)
}

export async function updateLocal(
  page: WebContents,
  request: unknown,
  current: () => Promise<boolean>
): Promise<ComfyDesktopLocalUpdate> {
  if (!request || typeof request !== 'object' || !('build' in request))
    return failed('apps.local.updateInvalid')
  const { build } = request
  if (typeof build !== 'string' || !build.trim() || build.length > 256)
    return failed('apps.local.updateInvalid')
  const minimum = 'minVersion' in request ? request.minVersion : undefined
  if (minimum !== undefined && (typeof minimum !== 'string' || !semver.valid(minimum)))
    return failed('apps.local.updateInvalid')
  if (pending.has(build)) return failed('apps.local.updateBusy')
  pending.add(build)
  try {
    return await requestUpdate(page, build, minimum ?? null, current)
  } catch (error) {
    console.warn('Could not update the selected local build:', error)
    return failed('apps.local.updateFailed')
  } finally {
    pending.delete(build)
  }
}
