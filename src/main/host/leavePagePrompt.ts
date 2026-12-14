import type { MessageBoxSyncOptions } from 'electron'

type Translate = (key: string, params?: Record<string, string | number>) => string

export const LEAVE_PAGE_BUTTON = 0

export type LeavePageDetailKey = 'leavePage.detail' | 'leavePage.returnDetail'

export function leavePagePrompt(
  t: Translate,
  detailKey: LeavePageDetailKey = 'leavePage.detail'
): MessageBoxSyncOptions {
  return {
    type: 'warning',
    buttons: [t('leavePage.leave'), t('leavePage.stay')],
    defaultId: 1,
    cancelId: 1,
    message: t('leavePage.message'),
    detail: t(detailKey)
  }
}
