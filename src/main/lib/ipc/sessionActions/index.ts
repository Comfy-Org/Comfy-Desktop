import { _broadcastToRenderer } from '../broadcast'
import type { ActionContext, ActionResult } from './types'
import { handleRemove, handleOpenFolder, handleRename } from './basic'
import { handleDelete } from './delete'
import { handleCopy, handleCopyUpdate, handleCopyChangePytorch, handleReleaseUpdate } from './copy'
import { handleMigrateToStandalone } from './migrate'
import { handleLaunch } from './launch'
import { handleRestart } from './restart'
import { handleDelegateToSource } from './delegate'
import { occupiesInstall } from '@comfyorg/desktop-host-contract/src/shared/occupiesInstall'

export type { ActionContext, ActionResult } from './types'
export { handleRemove, handleOpenFolder, handleRename } from './basic'
export { handleDelete } from './delete'
export { handleCopy, handleCopyUpdate, handleCopyChangePytorch, handleReleaseUpdate } from './copy'
export { handleMigrateToStandalone } from './migrate'
export { handleLaunch } from './launch'
export { handleRestart } from './restart'
export { handleDelegateToSource } from './delegate'
export { withAbortableSessionAction } from './withAbortable'

const SESSION_ACTION_IDS = [
  'remove',
  'rename',
  'open-folder',
  'delete',
  'copy',
  'copy-update',
  'copy-pytorch',
  'release-update',
  'migrate-to-standalone',
  'launch',
  'restart'
] as const

export type SessionActionId = (typeof SESSION_ACTION_IDS)[number]

const SESSION_ACTION_ID_SET: ReadonlySet<string> = new Set(SESSION_ACTION_IDS)

function isSessionActionId(id: string): id is SessionActionId {
  return SESSION_ACTION_ID_SET.has(id)
}

function dispatchToSessionHandler(
  ctx: ActionContext,
  actionId: SessionActionId
): Promise<ActionResult> {
  switch (actionId) {
    case 'remove':
      return handleRemove(ctx)
    case 'rename':
      return handleRename(ctx)
    case 'open-folder':
      return handleOpenFolder(ctx)
    case 'delete':
      return handleDelete(ctx)
    case 'copy':
      return handleCopy(ctx)
    case 'copy-update':
      return handleCopyUpdate(ctx)
    case 'copy-pytorch':
      return handleCopyChangePytorch(ctx)
    case 'release-update':
      return handleReleaseUpdate(ctx)
    case 'migrate-to-standalone':
      return handleMigrateToStandalone(ctx)
    case 'launch':
      return handleLaunch(ctx)
    case 'restart':
      return handleRestart(ctx)
    default: {
      const _exhaustive: never = actionId
      throw new Error(`Unhandled session action: ${String(_exhaustive)}`)
    }
  }
}

const MSG_CANCELLED = 'Operation cancelled.'

interface ActiveOperation {
  actionId: string
  sessionId?: string
}

const _activeActions = new Map<string, ActiveOperation>()
const _actionReady = new WeakMap<ActiveOperation, Promise<void>>()
const _pendingBeforeAborts = new Map<string, AbortController>()

export interface SessionActionObserver {
  before(installationId: string, actionId: string): Promise<void>
  after(installationId: string, actionId: string): void
}

let observer: SessionActionObserver | null = null

export function setSessionActionObserver(next: SessionActionObserver | null): void {
  observer = next
}

export function _getActiveOperations(): ({ installationId: string } & ActiveOperation)[] {
  return Array.from(_activeActions, ([installationId, entry]) => ({ installationId, ...entry }))
}

export function _hasOccupyingOperation(installationId: string): boolean {
  const active = _activeActions.get(installationId)
  return active !== undefined && occupiesInstall(active.actionId)
}

export function _cancelPendingSessionAction(installationId: string): boolean {
  const pending = _pendingBeforeAborts.get(installationId)
  if (!pending) return false
  pending.abort()
  return true
}

export async function dispatchSessionAction(
  ctx: ActionContext,
  actionId: string
): Promise<ActionResult> {
  const { installationId, sessionId } = ctx
  const running = _activeActions.get(installationId)
  const takesOverFromLookup =
    running !== undefined && occupiesInstall(actionId) && !occupiesInstall(running.actionId)
  const owned = running === undefined || takesOverFromLookup
  const entry: ActiveOperation = sessionId ? { actionId, sessionId } : { actionId }
  if (owned) {
    _activeActions.set(installationId, entry)
    _broadcastToRenderer('operation-changed', { installationId, ...entry, active: true })
  }
  let beforeAbort: AbortController | null = null
  try {
    const before = owned ? observer?.before(installationId, actionId).catch(() => {}) : undefined
    if (before) {
      _actionReady.set(entry, before)
      if (occupiesInstall(actionId)) {
        beforeAbort = new AbortController()
        _pendingBeforeAborts.set(installationId, beforeAbort)
      }
    }
    const holder = owned ? entry : running
    const ready = holder && _actionReady.get(holder)
    if (ready) await ready
    if (beforeAbort) {
      if (_pendingBeforeAborts.get(installationId) === beforeAbort) {
        _pendingBeforeAborts.delete(installationId)
      }
      if (beforeAbort.signal.aborted) {
        return { ok: false, cancelled: true, message: MSG_CANCELLED }
      }
    }
    if (isSessionActionId(actionId)) {
      return await dispatchToSessionHandler(ctx, actionId)
    }
    return await handleDelegateToSource(ctx, actionId)
  } finally {
    if (beforeAbort && _pendingBeforeAborts.get(installationId) === beforeAbort) {
      _pendingBeforeAborts.delete(installationId)
    }
    if (owned && _activeActions.get(installationId) === entry) {
      _activeActions.delete(installationId)
      _broadcastToRenderer('operation-changed', { installationId, ...entry, active: false })
    }
    if (owned) observer?.after(installationId, actionId)
  }
}
