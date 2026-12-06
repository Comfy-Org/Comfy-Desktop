import { ipcMain } from 'electron'
import type { IpcMainEvent } from 'electron'

import { trackAppPageEvent } from '../../apps/appPageEvents'
import { loadedAppPage } from '../../apps/appPageView'
import type { LoadedAppPage } from '../../apps/appPageView'
import { appsPageAdmits, isAppsPageSender } from '../../apps/appsPages'
import {
  refreshCreditBalanceAfterRun,
  refreshCreditBalanceOnRunFinished
} from './registerCreditBalanceHandlers'

export const APPS_TELEMETRY_TRACK_CHANNEL = 'apps-telemetry:track'

interface TrackPayload {
  name?: unknown
  props?: unknown
}

async function isFromAppsPage(event: IpcMainEvent): Promise<boolean> {
  return isAppsPageSender(event.sender, event.senderFrame) && (await appsPageAdmits(event.sender))
}

function isSamePage(now: LoadedAppPage | null, sent: LoadedAppPage): boolean {
  return now !== null && now.appId === sent.appId && now.document === sent.document
}

function isCloudRunFinished(name: unknown, props: unknown): boolean {
  return (
    name === 'run_finished' &&
    typeof props === 'object' &&
    props !== null &&
    !Array.isArray(props) &&
    (props as Record<string, unknown>)['where'] === 'cloud'
  )
}

export async function trackFromAppsPage(event: IpcMainEvent, payload: unknown): Promise<boolean> {
  const sentFrom = loadedAppPage(event.sender)
  if (sentFrom === null || !(await isFromAppsPage(event))) return false
  if (!isSamePage(loadedAppPage(event.sender), sentFrom)) return false
  const { name, props } = (payload && typeof payload === 'object' ? payload : {}) as TrackPayload
  if (name === 'run_started') refreshCreditBalanceAfterRun()
  else if (isCloudRunFinished(name, props)) refreshCreditBalanceOnRunFinished()
  return trackAppPageEvent(name, props, sentFrom.appId, sentFrom.pageTest ?? null)
}

export function registerAppsTelemetryHandlers(): void {
  ipcMain.on(APPS_TELEMETRY_TRACK_CHANNEL, (event, payload: unknown) => {
    trackFromAppsPage(event, payload).catch(() => {})
  })
}
