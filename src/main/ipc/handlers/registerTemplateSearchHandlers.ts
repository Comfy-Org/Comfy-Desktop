import { ipcMain } from 'electron'
import {
  TEMPLATE_SEARCH_MAX_QUERY,
  opensInAWindow,
  type OpenTemplateOptions,
  type OpenTemplateOutcome,
  type TemplateSearchAvailability,
  type TemplateSearchQueryOptions,
  type TemplateSearchResponse
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { navigatorFor } from '../../host/buildNavigator'
import { getEntryByInstallationId, type ComfyWindowEntry } from '../../host/registry'
import { get as getInstallation, type InstallationRecord } from '../../installations'
import { _broadcastToRenderer } from '../../lib/ipc/broadcast'
import { setSessionActionObserver } from '../../lib/ipc/sessionActions'
import {
  _runningSessions,
  registerCancelAllHook,
  sessionLifecycleEvents
} from '../../lib/ipc/shared'
import { createDesktopSearch, type DesktopSearch } from '../../templateSearch/desktopSearch'
import type { BackgroundTrigger } from '../../templateSearch/bundles'
import { asRecord } from '../../templateSearch/json'
import {
  buildTemplateDeeplink,
  claimTemplateOpen,
  dropTemplateOpen,
  isWorkflowTemplateOpenTarget,
  queueTemplateOpen
} from '../../templateSearch/openTemplate'
import {
  changesBuildEnv,
  createSearchProcess,
  isBuildBusy,
  templateSearchPartnersOn,
  type SearchProcess
} from '../../templateSearch/searchProcess'
import { isTemplateSearchFlagEnabled } from '../../templateSearch/templateSearchFlag'
import type { TerminalEnv } from '../../types/sources'

type SearchProcessApi = Pick<
  SearchProcess,
  | 'search'
  | 'prepare'
  | 'availability'
  | 'download'
  | 'downloadInBackground'
  | 'onBuildAction'
  | 'onBuildActionEnd'
  | 'stopAll'
>
type SearchApi = Pick<DesktopSearch, 'search' | 'forget'>

export const STARTUP_SETTLE_MS = 15_000

export interface TemplateSearchHandlerOptions {
  isLocalInstallation: (installation: InstallationRecord) => boolean
  terminalEnvOf: (installation: InstallationRecord) => TerminalEnv | null
  settled: Promise<unknown>
  isFlagEnabled?: () => Promise<boolean>
  process?: SearchProcessApi
  search?: SearchApi
}

let activeStopAll: (() => Promise<void>) | null = null

export async function stopRegisteredTemplateSearch(): Promise<void> {
  const stop = activeStopAll
  if (stop) await stop()
}

function broadcastAvailability(availability: TemplateSearchAvailability): void {
  _broadcastToRenderer('template-search:availability', availability)
}

function queryFrom(value: unknown): string | null {
  const query = typeof value === 'string' ? value.trim() : ''
  return query && query.length <= TEMPLATE_SEARCH_MAX_QUERY ? query : null
}

function parseQueryOptionsArg(raw: unknown): TemplateSearchQueryOptions | string | null {
  if (typeof raw === 'string') return raw.trim() || null
  const rec = asRecord(raw)
  if (!rec) return null
  const out: TemplateSearchQueryOptions = {}
  if (typeof rec.installationId === 'string' && rec.installationId.trim()) {
    out.installationId = rec.installationId.trim()
  }
  if (rec.filterMode === 'all' || rec.filterMode === 'apps' || rec.filterMode === 'workflows') {
    out.filterMode = rec.filterMode
  }
  if (rec.surface === 'desktop_home' || rec.surface === 'desktop_explore') {
    out.surface = rec.surface
  }
  if (Array.isArray(rec.files)) {
    out.files = rec.files.filter(
      (item): item is 'image' | 'video' | 'audio' | '3d' =>
        item === 'image' || item === 'video' || item === 'audio' || item === '3d'
    )
  }
  if (typeof rec.partnersShown === 'boolean') {
    out.partnersShown = rec.partnersShown
  }
  return out
}

function parseOpenOptionsArg(raw: unknown): OpenTemplateOptions | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const searchId =
    typeof rec.searchId === 'string' && rec.searchId.trim() ? rec.searchId.trim() : null
  const searchSessionId =
    typeof rec.searchSessionId === 'string' && rec.searchSessionId.trim()
      ? rec.searchSessionId.trim()
      : null
  return searchId || searchSessionId ? { searchId, searchSessionId } : undefined
}

function buildWindow(installationId: string): ComfyWindowEntry | null {
  const entry = getEntryByInstallationId(installationId)
  const contents = entry?.comfyView.webContents
  if (!entry?.comfyUrl || !contents || contents.isDestroyed()) return null
  return entry
}

export function registerTemplateSearchHandlers({
  isLocalInstallation,
  terminalEnvOf,
  settled,
  isFlagEnabled = isTemplateSearchFlagEnabled,
  process = createSearchProcess({
    isLocalInstallation,
    terminalEnvOf,
    broadcast: broadcastAvailability,
    isFlagEnabled
  }),
  search = createDesktopSearch({
    process,
    isLocalInstallation,
    terminalEnvOf,
    isFlagEnabled,
    partnersOn: templateSearchPartnersOn
  })
}: TemplateSearchHandlerOptions): void {
  activeStopAll = () => process.stopAll()
  registerCancelAllHook(() => {
    void process.stopAll()
  })

  let automaticDownload: 'after_startup' | 'pending' | 'done' = 'after_startup'

  function downloadAutomatically(trigger: BackgroundTrigger): void {
    if (automaticDownload !== 'pending') return
    void process.downloadInBackground(trigger).then(
      (done) => {
        if (done) automaticDownload = 'done'
      },
      () => false
    )
  }

  function onBuildActionEnd(): void {
    process.onBuildActionEnd()
    downloadAutomatically('build_ready')
  }

  setSessionActionObserver({
    async before(installationId, actionId) {
      if (actionId === 'launch') claimTemplateOpen(installationId)
      if (!changesBuildEnv(actionId)) return
      search.forget(installationId)
      await process.onBuildAction(installationId)
    },
    after(installationId, actionId) {
      if (actionId === 'launch') dropTemplateOpen(installationId)
      if (changesBuildEnv(actionId)) search.forget(installationId)
      onBuildActionEnd()
    }
  })

  sessionLifecycleEvents.on('launch-ended', onBuildActionEnd)

  void settled.then(() => {
    const timer = setTimeout(() => {
      automaticDownload = 'pending'
      downloadAutomatically('launch')
    }, STARTUP_SETTLE_MS)
    timer.unref?.()
  })

  ipcMain.handle('template-search:availability', () => process.availability())
  ipcMain.handle('template-search:prepare', () => process.prepare())
  ipcMain.handle('template-search:download', () => process.download())

  ipcMain.handle(
    'template-search:search',
    async (_event, value: unknown, rawOptions: unknown): Promise<TemplateSearchResponse> => {
      const query = queryFrom(value)
      if (!query) return { kind: 'failed' }
      try {
        return await search.search(query, parseQueryOptionsArg(rawOptions))
      } catch (err) {
        console.warn('[template-search] search failed:', (err as Error).message)
        return { kind: 'failed' }
      }
    }
  )

  ipcMain.handle(
    'template-search:open',
    async (
      _event,
      installationId: unknown,
      templateId: unknown,
      rawOptions: unknown
    ): Promise<OpenTemplateOutcome> => {
      if (typeof installationId !== 'string' || !installationId) return 'refused'
      if (!isWorkflowTemplateOpenTarget(templateId)) return 'refused'
      const installation = await getInstallation(installationId)
      if (!installation || !isLocalInstallation(installation)) return 'refused'
      if (!opensInAWindow(installation.launchMode) || isBuildBusy(installationId)) {
        return 'refused'
      }
      const openOpts = parseOpenOptionsArg(rawOptions)
      const session = _runningSessions.get(installationId)
      if (!session) {
        return queueTemplateOpen(installationId, templateId, openOpts) ? 'launch' : 'refused'
      }
      const entry = session.mode === 'window' ? buildWindow(installationId) : null
      if (!entry) return 'refused'
      try {
        const deeplink = buildTemplateDeeplink(entry.comfyUrl, templateId, openOpts)
        return (await navigatorFor(entry).open(deeplink)) === 'loaded' ? 'opened' : 'refused'
      } catch {
        return 'refused'
      }
    }
  )
}
