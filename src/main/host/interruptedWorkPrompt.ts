import type { MessageBoxSyncOptions } from 'electron'
import { unfinishedShareLines } from '../devplatform/unfinishedShares'
import type { InterruptedWork } from './interruptedWork'

type Translate = (key: string, params?: Record<string, string | number>) => string

export const QUIT_BUTTON = 0

export function interruptedWorkPrompt(
  work: readonly InterruptedWork[],
  action: 'close' | 'quit',
  t: Translate
) {
  const apps = work.filter((item) => item.kind === 'app')
  const shares = work.filter((item) => item.kind === 'share')
  const downloads = work.filter((item) => item.kind === 'download')
  const closing = action === 'close'
  const lines: string[] = []
  if (apps.length === 1) lines.push(t('appsQuit.detailOne', { app: apps[0]!.name }))
  if (apps.length > 1) lines.push(t('appsQuit.detailMany', { count: apps.length }))
  lines.push(...unfinishedShareLines(shares, closing ? 'shareClose' : 'shareQuit', t))
  const hasTemplate = work.some((item) => item.kind === 'template')
  if (hasTemplate) lines.push(t('downloadQuit.template'))
  if (downloads.length === 1)
    lines.push(t(closing ? 'downloadClose.detailOne' : 'downloadQuit.detailOne'))
  if (downloads.length > 1)
    lines.push(
      t(closing ? 'downloadClose.detailMany' : 'downloadQuit.detailMany', {
        count: downloads.length
      })
    )
  const keepDownloading = downloads.length > 0 || hasTemplate ? t('templateQuit.cancel') : undefined
  return {
    message: lines.join('\n\n'),
    hint: downloads.length === 1 ? downloads[0]?.name : undefined,
    cancelLabel: keepDownloading ?? t('common.cancel'),
    secondaryLabel: keepDownloading
  }
}

export function quitPrompt(work: readonly InterruptedWork[], t: Translate): MessageBoxSyncOptions {
  const safeDefault = { type: 'warning', defaultId: 1, cancelId: 1 } as const
  if (work.every((item) => item.kind === 'template')) {
    return {
      ...safeDefault,
      title: t('templateQuit.title'),
      buttons: [t('templateQuit.quit'), t('templateQuit.cancel')],
      message: t('templateQuit.message')
    }
  }
  const { message, hint, cancelLabel } = interruptedWorkPrompt(work, 'quit', t)
  return {
    ...safeDefault,
    buttons: [t('appsQuit.quit'), cancelLabel],
    message: t('appsQuit.message'),
    detail: [message, hint].filter(Boolean).join('\n\n')
  }
}
