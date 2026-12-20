import type { MessageBoxSyncOptions } from 'electron'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface AppsQuitState {
  running: number
  onlyTitle: string | null
  downloading: boolean
}

export interface QuitQuestion {
  title: string
  message: string
  note?: string
  confirmLabel: string
  cancelLabel: string
}

export const QUIT_BUTTON = 0

export function appsQuitQuestion(state: AppsQuitState, t: Translate): QuitQuestion | null {
  if (state.running === 0) return null
  const runs =
    state.running > 1
      ? t('appsQuit.detailMany', { count: state.running })
      : state.onlyTitle !== null
        ? t('appsQuit.detailOne', { app: state.onlyTitle })
        : t('quitWhileMaking.detailUnnamed')
  return {
    title: t('quitWhileMaking.message'),
    message: runs,
    ...(state.downloading ? { note: t('templateQuit.message') } : {}),
    confirmLabel: t('quitWhileMaking.stopAndQuit'),
    cancelLabel: t('quitWhileMaking.dontQuit')
  }
}

export function templateDownloadQuitQuestion(t: Translate): QuitQuestion {
  return {
    title: t('templateQuit.title'),
    message: t('templateQuit.message'),
    confirmLabel: t('templateQuit.quit'),
    cancelLabel: t('templateQuit.cancel')
  }
}

export function nativeQuitPrompt(question: QuitQuestion): MessageBoxSyncOptions {
  return {
    type: 'warning',
    buttons: [question.confirmLabel, question.cancelLabel],
    noLink: true,
    defaultId: 1,
    cancelId: 1,
    message: question.title,
    detail: question.note ? `${question.message}\n\n${question.note}` : question.message
  }
}

export function quitQuestion(state: AppsQuitState, t: Translate): QuitQuestion | null {
  return appsQuitQuestion(state, t) ?? (state.downloading ? templateDownloadQuitQuestion(t) : null)
}
