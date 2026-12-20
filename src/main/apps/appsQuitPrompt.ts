import type { MessageBoxSyncOptions } from 'electron'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface AppsQuitState {
  running: number
  onlyTitle: string | null
  downloading: boolean
}

export const QUIT_BUTTON = 0

export function appsQuitPrompt(state: AppsQuitState, t: Translate): MessageBoxSyncOptions | null {
  if (state.running === 0) return null
  const runs =
    state.running > 1
      ? t('appsQuit.detailMany', { count: state.running })
      : state.onlyTitle !== null
        ? t('appsQuit.detailOne', { app: state.onlyTitle })
        : t('quitWhileMaking.detailUnnamed')
  return {
    type: 'warning',
    buttons: [t('quitWhileMaking.stopAndQuit'), t('quitWhileMaking.dontQuit')],
    noLink: true,
    defaultId: 1,
    cancelId: 1,
    message: t('quitWhileMaking.message'),
    detail: state.downloading ? `${runs}\n\n${t('templateQuit.message')}` : runs
  }
}

export function templateDownloadQuitPrompt(t: Translate): MessageBoxSyncOptions {
  return {
    type: 'warning',
    buttons: [t('templateQuit.quit'), t('templateQuit.cancel')],
    noLink: true,
    defaultId: 1,
    cancelId: 1,
    message: t('templateQuit.title'),
    detail: t('templateQuit.message')
  }
}
