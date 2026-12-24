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

export interface QuitPrompt extends MessageBoxSyncOptions {
  buttons: [quit: string, stay: string]
  message: string
  detail: string
}

export const QUIT_BUTTON = 0

function quitPrompt(
  message: string,
  detail: string,
  quitLabel: string,
  stayLabel: string
): QuitPrompt {
  return {
    type: 'warning',
    buttons: [quitLabel, stayLabel],
    noLink: true,
    defaultId: 1,
    cancelId: 1,
    message,
    detail
  }
}

function runsDetail({ running, onlyTitle }: AppsQuitState, t: Translate): string | null {
  if (running === 0) return null
  if (running > 1) return t('appsQuit.detailMany', { count: running })
  return onlyTitle !== null
    ? t('appsQuit.detailOne', { app: onlyTitle })
    : t('quitWhileMaking.detailUnnamed')
}

export function appsQuitPrompt(state: AppsQuitState, t: Translate): QuitPrompt | null {
  const stops = [
    runsDetail(state, t),
    ...unfinishedShareLines(state.shares, 'shareQuit', t)
  ].filter((line) => line !== null)
  if (stops.length === 0) return null
  if (state.downloading) stops.push(t('templateQuit.message'))
  const detail = stops.join('\n\n')
  return state.running > 0
    ? quitPrompt(
        t('quitWhileMaking.message'),
        detail,
        t('quitWhileMaking.stopAndQuit'),
        t('quitWhileMaking.dontQuit')
      )
    : quitPrompt(t('appsQuit.message'), detail, t('appsQuit.quit'), t('appsQuit.cancel'))
}

export function templateDownloadQuitPrompt(t: Translate): QuitPrompt {
  return quitPrompt(
    t('templateQuit.title'),
    t('templateQuit.message'),
    t('templateQuit.quit'),
    t('templateQuit.cancel')
  )
}

export function workQuitPrompt(state: AppsQuitState, t: Translate): QuitPrompt | null {
  return appsQuitPrompt(state, t) ?? (state.downloading ? templateDownloadQuitPrompt(t) : null)
}
