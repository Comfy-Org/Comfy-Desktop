import type { MessageBoxSyncOptions } from 'electron'
import { unfinishedShareLines } from '../devplatform/unfinishedShares'
import type { NamedShare } from '../devplatform/unfinishedShares'

type Translate = (key: string, params?: Record<string, string | number>) => string

export interface AppsQuitState {
  running: number
  onlyTitle: string | null
  downloading: boolean
  shares: readonly NamedShare[]
}

export const QUIT_BUTTON = 0

function runsDetail({ running, onlyTitle }: AppsQuitState, t: Translate): string | null {
  if (running === 0) return null
  return running === 1 && onlyTitle !== null
    ? t('appsQuit.detailOne', { app: onlyTitle })
    : t('appsQuit.detailMany', { count: running })
}

export function appsQuitPrompt(state: AppsQuitState, t: Translate): MessageBoxSyncOptions | null {
  const stops = [
    runsDetail(state, t),
    ...unfinishedShareLines(state.shares, 'shareQuit', t)
  ].filter((line) => line !== null)
  if (stops.length === 0) return null
  if (state.downloading) stops.push(t('templateQuit.message'))
  return {
    type: 'warning',
    buttons: [t('appsQuit.quit'), t('appsQuit.cancel')],
    defaultId: 1,
    cancelId: 1,
    message: t('appsQuit.message'),
    detail: stops.join('\n\n')
  }
}
