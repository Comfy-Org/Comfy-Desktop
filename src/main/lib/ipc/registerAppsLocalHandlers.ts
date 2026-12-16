import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'

import { loadedAppPage } from '../../apps/appPageView'
import type { LoadedAppPage } from '../../apps/appPageView'
import type { PageTestGroup } from '../../apps/pageTest'
import { appsPageAdmits, isAppsPageSender, liveAppsPages } from '../../apps/appsPages'
import { onRunsChanged } from '../../apps/localAppEvents'
import {
  cancelLocalDownload,
  localDownload,
  localFetch,
  localState,
  pageBuildId,
  startLocal
} from '../../apps/localComfy'
import { machine } from '../../apps/machine'
import { updateLocal } from '../../apps/updateLocal'
import {
  localBuilds,
  localBuildsForEach,
  openInComfy,
  refreshModelListsIn
} from '../../apps/openInComfy'
import type {
  ComfyDesktopLocalBuild,
  ComfyDesktopLocalComfy,
  ComfyDesktopLocalDownload,
  ComfyDesktopLocalUpdate,
  ComfyDesktopMachine,
  ComfyDesktopOpenInComfy
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { DASHBOARD_WORKSPACE_SETTING } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { globalSettingsEvents } from '../globalSettingsEvents'
import * as i18n from '../i18n'

export const APPS_LOCAL_CHANNELS = {
  get: 'apps-local:get',
  start: 'apps-local:start',
  update: 'apps-local:update',
  fetch: 'apps-local:fetch',
  download: 'apps-local:download',
  cancelDownload: 'apps-local:cancel-download',
  openInComfy: 'apps-local:open-in-comfy',
  builds: 'apps-local:builds',
  buildsChanged: 'apps-local:builds-changed',
  machine: 'apps-local:machine'
} as const

let latestAnnouncement = 0

async function announceBuilds(): Promise<void> {
  const announcement = ++latestAnnouncement
  if (liveAppsPages().length === 0) return
  const pages = liveAppsPages()
  const asked = pages.map((page) => loadedAppPage(page))
  const lists = await localBuildsForEach(asked.map((loaded) => loaded?.appId ?? null)).catch(
    () => null
  )
  if (!lists || announcement !== latestAnnouncement) return
  const admitted = await Promise.all(pages.map((page) => appsPageAdmits(page)))
  if (announcement !== latestAnnouncement) return
  pages.forEach((page, index) => {
    const builds = lists[index]
    if (!builds || !admitted[index] || page.isDestroyed()) return
    if (!isSamePage(loadedAppPage(page), asked[index] ?? null)) return
    page.send(APPS_LOCAL_CHANNELS.buildsChanged, builds)
  })
}

async function isFromAppsPage(event: IpcMainInvokeEvent): Promise<boolean> {
  return isAppsPageSender(event.sender, event.senderFrame) && (await appsPageAdmits(event.sender))
}

interface Caller {
  appId: string | null
  pageTest: PageTestGroup | null
  document: number | null
}

function isSamePage(now: LoadedAppPage | null, sent: LoadedAppPage | null): boolean {
  return now?.appId === sent?.appId && now?.document === sent?.document
}

async function callerUnchanged(event: IpcMainInvokeEvent): Promise<Caller | null> {
  const sentFrom = loadedAppPage(event.sender)
  if (!(await isFromAppsPage(event))) return null
  if (!isSamePage(loadedAppPage(event.sender), sentFrom)) return null
  return {
    appId: sentFrom?.appId ?? null,
    pageTest: sentFrom?.pageTest ?? null,
    document: sentFrom?.document ?? null
  }
}

function notOffered(): ComfyDesktopLocalComfy {
  return { state: 'unsupported', error: i18n.t('apps.local.notRunning') }
}

export function registerAppsLocalHandlers(): void {
  ipcMain.handle(APPS_LOCAL_CHANNELS.get, async (event, want: unknown) =>
    (await isFromAppsPage(event)) ? localState(event.sender, want) : notOffered()
  )

  ipcMain.handle(APPS_LOCAL_CHANNELS.start, async (event, want: unknown) => {
    const caller = await callerUnchanged(event)
    return caller ? startLocal(event.sender, want, caller.appId, caller.pageTest) : notOffered()
  })

  ipcMain.handle(
    APPS_LOCAL_CHANNELS.update,
    async (event, request: unknown): Promise<ComfyDesktopLocalUpdate> => {
      const page = loadedAppPage(event.sender)
      const current = async (): Promise<boolean> =>
        page !== null &&
        !event.sender.isDestroyed() &&
        (await isFromAppsPage(event)) &&
        isSamePage(loadedAppPage(event.sender), page)
      if (!(await current())) return { state: 'failed', error: i18n.t('apps.local.updateRefused') }
      return updateLocal(event.sender, request, current)
    }
  )

  ipcMain.handle(APPS_LOCAL_CHANNELS.fetch, async (event, request: unknown) => {
    const caller = await callerUnchanged(event)
    if (!caller) throw new Error(i18n.t('apps.local.notRunning'))
    return localFetch(event.sender, request, caller.appId, caller.pageTest)
  })

  ipcMain.handle(
    APPS_LOCAL_CHANNELS.download,
    async (event, model: unknown): Promise<ComfyDesktopLocalDownload> => {
      const caller = await callerUnchanged(event)
      if (!caller) return { state: 'failed', error: i18n.t('apps.local.notRunning') }
      const build = pageBuildId(event.sender)
      const answer = await localDownload(
        event.sender,
        model,
        caller.appId,
        caller.pageTest,
        caller.document
      )
      if (answer.state === 'done' && build) void refreshModelListsIn(build).catch(() => false)
      return answer
    }
  )

  ipcMain.handle(
    APPS_LOCAL_CHANNELS.cancelDownload,
    async (event, model: unknown): Promise<boolean> => {
      const caller = await callerUnchanged(event)
      return caller ? cancelLocalDownload(event.sender, model, caller.document) : false
    }
  )

  ipcMain.handle(
    APPS_LOCAL_CHANNELS.openInComfy,
    async (event, request: unknown): Promise<ComfyDesktopOpenInComfy> =>
      (await isFromAppsPage(event))
        ? openInComfy(event.sender, request)
        : { opened: false, error: i18n.t('apps.local.notRunning') }
  )

  ipcMain.handle(APPS_LOCAL_CHANNELS.builds, async (event): Promise<ComfyDesktopLocalBuild[]> => {
    const caller = await callerUnchanged(event)
    return caller ? localBuilds(caller.appId) : []
  })

  ipcMain.handle(APPS_LOCAL_CHANNELS.machine, async (event): Promise<ComfyDesktopMachine> => {
    if (!(await isFromAppsPage(event))) throw new Error('This page cannot ask about this computer.')
    return machine()
  })

  onRunsChanged(() => void announceBuilds())
  globalSettingsEvents.on('changed', (key: unknown) => {
    if (key === DASHBOARD_WORKSPACE_SETTING) void announceBuilds()
  })
}
