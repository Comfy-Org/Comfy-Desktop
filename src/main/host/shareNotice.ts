import { app, BrowserWindow, Notification } from 'electron'
import type { LocalShareJob } from '@comfyorg/desktop-host-contract/src/types/localSharing'
import * as i18n from '../lib/i18n'
import { findEntryByHostWindow, openOrFocusHomeHostWindow } from './registry'

const WINDOWS_APP_ID = 'com.todesktop.241012ess7yxs0e'
const shown = new Set<Notification>()

function homeHasFocus(): boolean {
  const focused = BrowserWindow.getFocusedWindow()
  return !!focused && findEntryByHostWindow(focused)?.installationId === null
}

function wordsFor({ phase, name, publication, failure, steps }: LocalShareJob) {
  const runs = publication?.kind === 'run'
  if (phase === 'done')
    return {
      title: i18n.t(runs ? 'shareNotice.ready' : 'shareNotice.shared', { name }),
      body: i18n.t(runs ? 'shareNotice.readyBody' : 'shareNotice.sharedBody')
    }
  if (!failure && steps.some(({ id }) => id === 'build'))
    return {
      title: i18n.t(runs ? 'shareNotice.unknownRun' : 'shareNotice.unknown', { name }),
      body: i18n.t('shareNotice.checkBuilds')
    }
  return {
    title: i18n.t(
      runs || failure?.kind === 'deployment' ? 'shareNotice.runFailed' : 'shareNotice.shareFailed',
      { name }
    ),
    body: i18n.t('shareNotice.seeWhy')
  }
}

export function notifyShareEnded(job: LocalShareJob): void {
  if (homeHasFocus() || !Notification.isSupported()) return
  if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(WINDOWS_APP_ID)
  const notice = new Notification(wordsFor(job))
  const forget = () => shown.delete(notice)
  shown.add(notice)
  notice.on('click', () => {
    forget()
    openOrFocusHomeHostWindow()
  })
  notice.on('close', forget)
  notice.on('failed', forget)
  notice.show()
}
