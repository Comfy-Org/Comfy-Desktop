import { randomUUID } from 'node:crypto'

import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'

import { appFeedbackSurveyProperties } from '@comfyorg/desktop-host-contract/src/shared/appFeedbackSurvey'

import {
  askAppFeedback,
  feedbackAskedIn,
  forgetFeedbackAsked,
  loadedAppPage
} from '../../apps/appPageView'
import { appsPageAdmits, isAppsPageSender } from '../../apps/appsPages'
import { isPanelSender } from '../../host/registry'
import { sendSurveyResponse } from '../telemetry'

export const APPS_FEEDBACK_OPEN_CHANNEL = 'apps-feedback:open'
export const APPS_FEEDBACK_SEND_CHANNEL = 'apps:send-feedback'

async function isFromAppsPage(event: IpcMainInvokeEvent): Promise<boolean> {
  return isAppsPageSender(event.sender, event.senderFrame) && (await appsPageAdmits(event.sender))
}

export async function openFeedbackFromAppsPage(event: IpcMainInvokeEvent): Promise<boolean> {
  const sentFrom = loadedAppPage(event.sender)
  if (sentFrom === null || !(await isFromAppsPage(event))) return false
  return askAppFeedback(event.sender, sentFrom)
}

export async function sendFeedbackFromPanel(
  event: IpcMainInvokeEvent,
  feedback: unknown
): Promise<boolean> {
  if (!isPanelSender(event.sender)) return false
  const asked = feedbackAskedIn(event.sender)
  if (asked === null) return false
  const properties = appFeedbackSurveyProperties(feedback, asked.appId, randomUUID())
  if (!properties) return false
  const sent = await sendSurveyResponse(properties)
  if (sent) forgetFeedbackAsked(event.sender, asked)
  return sent
}

export function registerAppsFeedbackHandlers(): void {
  ipcMain.handle(APPS_FEEDBACK_OPEN_CHANNEL, openFeedbackFromAppsPage)
  ipcMain.handle(APPS_FEEDBACK_SEND_CHANNEL, sendFeedbackFromPanel)
}
