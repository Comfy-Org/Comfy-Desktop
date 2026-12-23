import {
  ipcMain,
  installations,
  i18n,
  killByPort,
  findPidsByPort,
  isPortListening,
  removePortLock,
  REQUIRES_STOPPED,
  _onStop,
  _operationAborts,
  _getPublicSessions,
  _getLaunchingInstances,
  _getStoppingInstallationIds,
  hasRunningSessionForInstallation,
  stopRunning,
  stopRunningOnPort
} from './shared'
import {
  dispatchSessionAction,
  _cancelPendingSessionAction,
  _getActiveOperations,
  _hasOccupyingOperation
} from './sessionActions'
import { recordIpcInvocation } from '../e2eOverrides'
import { performanceTestSessionKey } from '@comfyorg/desktop-host-contract/src/shared/performanceTestSession'

const WAITS_FOR_OPERATIONS_TOO = new Set(['remove'])

function waitsForOperations(actionId: string): boolean {
  return REQUIRES_STOPPED.has(actionId) || WAITS_FOR_OPERATIONS_TOO.has(actionId)
}

export function registerSessionHandlers(): void {
  ipcMain.handle('stop-comfyui', async (_event, installationId?: string) => {
    recordIpcInvocation('stop-comfyui', installationId)
    const onEnterStopping = _onStop ?? undefined
    await stopRunning(installationId, onEnterStopping)
    if (_onStop) _onStop({ installationId })
  })

  ipcMain.handle('get-running-instances', () => _getPublicSessions())

  ipcMain.handle('get-launching-instances', () => _getLaunchingInstances())

  ipcMain.handle('get-stopping-instances', () => _getStoppingInstallationIds())

  ipcMain.handle('get-active-operations', () => _getActiveOperations())

  ipcMain.handle('cancel-launch', () => {
    for (const abort of _operationAborts.values()) {
      abort.abort()
    }
  })

  ipcMain.handle('cancel-operation', (_event, installationId: string) => {
    recordIpcInvocation('cancel-operation', installationId)
    _cancelPendingSessionAction(installationId)
    _operationAborts.get(installationId)?.abort()
  })

  ipcMain.handle('kill-port-process', async (_event, port: number) => {
    recordIpcInvocation('kill-port-process', port)
    const holders = await findPidsByPort(port).catch(() => [] as number[])
    console.info(
      `[launch] stopping what holds port ${port} at the user's request: ` +
        (holders.length > 0 ? `pids ${holders.join(', ')}` : 'no listener could be listed')
    )
    await stopRunningOnPort(port)
    await killByPort(port)
    await new Promise((r) => setTimeout(r, 500))
    const remaining = await findPidsByPort(port)
    const free = remaining.length === 0 && !(await isPortListening(port))
    if (free) removePortLock(port)
    console.info(
      `[launch] port ${port} ` +
        (free
          ? 'is free'
          : remaining.length > 0
            ? `is still held by pids ${remaining.join(', ')}`
            : 'is still in use by a process that could not be listed')
    )
    return { ok: free }
  })

  ipcMain.on('run-action-events-flush', (event, flushId: unknown) => {
    if (!event.sender.isDestroyed()) event.sender.send('run-action-events-flushed', flushId)
  })

  ipcMain.handle(
    'run-action',
    async (
      _event,
      installationId: string,
      actionId: string,
      actionData?: Record<string, unknown>
    ) => {
      recordIpcInvocation('run-action', { installationId, actionId, actionData })
      const maybeInst = await installations.get(installationId)
      if (!maybeInst) return { ok: false, message: 'Installation not found.' }
      const inst = maybeInst
      if (REQUIRES_STOPPED.has(actionId) && hasRunningSessionForInstallation(installationId)) {
        return { ok: false, message: i18n.t('errors.stopRequired'), running: true }
      }
      if (
        waitsForOperations(actionId) &&
        (_operationAborts.has(installationId) || _hasOccupyingOperation(installationId))
      ) {
        const labelKey = `actions.${actionId}`
        const label = i18n.t(labelKey)
        const operation = label === labelKey ? actionId : label
        return { ok: false, message: i18n.t('errors.operationInProgress', { operation }) }
      }

      const requestedSessionId = actionData?.sessionIdOverride
      const sessionId =
        actionId === 'launch' && requestedSessionId === performanceTestSessionKey(installationId)
          ? requestedSessionId
          : undefined
      return dispatchSessionAction(
        { event: _event, installationId, sessionId, inst, actionData },
        actionId
      )
    }
  )
}
