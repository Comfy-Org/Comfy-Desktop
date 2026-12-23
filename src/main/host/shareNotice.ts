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

function cloudReadyWords({ name }: LocalShareJob) {
  return {
    title: i18n.t('shareNotice.cloudReady', { name }),
    body: i18n.t('shareNotice.cloudReadyBody')
  }
}

function halfFailedWords({ name, destinations, failure }: LocalShareJob) {
  if (!failure) return null
  if (destinations?.windows === 'failed' && destinations.cloud === 'ready')
    return {
      title: i18n.t('shareNotice.windowsFailed', { name }),
      body: i18n.t('shareNotice.windowsFailedBody')
    }
  if (destinations?.windows === 'ready' && destinations.cloud === 'failed')
    return {
      title: i18n.t('shareNotice.runFailed', { name }),
      body: i18n.t('shareNotice.windowsReadyBody')
    }
  return null
}

function wordsFor(job: LocalShareJob) {
  const { phase, name, publication, failure, steps, destinations } = job
  const halfFailed = halfFailedWords(job)
  if (halfFailed) return halfFailed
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
  const onlyCloudFailed = failure?.kind === 'deployment' && destinations?.windows !== 'failed'
  return {
    title: i18n.t(runs || onlyCloudFailed ? 'shareNotice.runFailed' : 'shareNotice.shareFailed', {
      name
    }),
    body: i18n.t('shareNotice.seeWhy')
  }
}

export function notifyShareEnded(job: LocalShareJob): void {
  show(wordsFor(job))
}

export function notifyShareCloudReady(job: LocalShareJob): void {
  show(cloudReadyWords(job))
}

function show(words: { title: string; body: string }): void {
  if (homeHasFocus() || !Notification.isSupported()) return
  if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(WINDOWS_APP_ID)
  const notice = new Notification(words)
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
