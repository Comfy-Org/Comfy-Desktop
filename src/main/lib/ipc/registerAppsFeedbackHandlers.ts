import { randomUUID } from 'node:crypto'

import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, WebContents } from 'electron'

import {
  appFeedbackSurveyProperties,
  isAppFeedbackSurveyReady
} from '@comfyorg/desktop-host-contract/src/shared/appFeedbackSurvey'
import { withTelemetryOrigin } from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'

import {
  askAppFeedback,
  loadedAppPage,
  restoreFeedbackAsked,
  takeFeedbackAsked
} from '../../apps/appPageView'
import { appsPageAdmits, isAppsPageSender } from '../../apps/appsPages'
import { isPanelSender } from '../../host/registry'
import { sendSurveyResponse } from '../telemetry'

export const APPS_FEEDBACK_OPEN_CHANNEL = 'apps-feedback:open'
export const APPS_FEEDBACK_SEND_CHANNEL = 'apps:send-feedback'
export const FEEDBACK_OPEN_GAP_MS = 1000

const lastOpenAt = new WeakMap<WebContents, number>()

async function isFromAppsPage(event: IpcMainInvokeEvent): Promise<boolean> {
  return isAppsPageSender(event.sender, event.senderFrame) && (await appsPageAdmits(event.sender))
}

function openedTooRecently(page: WebContents, now: number): boolean {
  const last = lastOpenAt.get(page)
  return last !== undefined && now - last < FEEDBACK_OPEN_GAP_MS
}

export async function openFeedbackFromAppsPage(event: IpcMainInvokeEvent): Promise<boolean> {
  const sentFrom = loadedAppPage(event.sender)
  if (sentFrom === null || !(await isFromAppsPage(event))) return false
  const now = Date.now()
  if (openedTooRecently(event.sender, now)) return false
  const asked = askAppFeedback(event.sender, sentFrom)
  if (asked) lastOpenAt.set(event.sender, now)
  return asked
}

export async function sendFeedbackFromPanel(
  event: IpcMainInvokeEvent,
  appId: unknown,
  feedback: unknown
): Promise<boolean> {
  if (!isPanelSender(event.sender) || typeof appId !== 'string') return false
  const asked = takeFeedbackAsked(event.sender, appId)
  if (asked === null) return false
  const properties = appFeedbackSurveyProperties(feedback, asked.appId, randomUUID())
  const sent = properties
    ? await sendSurveyResponse(withTelemetryOrigin(properties, 'desktop_renderer', 'panel'))
    : false
  if (!sent) restoreFeedbackAsked(event.sender, asked)
  return sent
}

export function registerAppsFeedbackHandlers(surveyReady = isAppFeedbackSurveyReady()): boolean {
  if (!surveyReady) return false
  ipcMain.handle(APPS_FEEDBACK_OPEN_CHANNEL, openFeedbackFromAppsPage)
  ipcMain.handle(APPS_FEEDBACK_SEND_CHANNEL, sendFeedbackFromPanel)
  return true
}
