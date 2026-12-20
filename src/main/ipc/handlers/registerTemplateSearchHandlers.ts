import { ipcMain } from 'electron'
import {
  TEMPLATE_SEARCH_MAX_QUERY,
  type TemplateSearchAvailability,
  type TemplateSearchConfig,
  type TemplateSearchQueryOptions,
  type TemplateSearchResponse
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { InstallationRecord } from '../../installations'
import { _broadcastToRenderer } from '../../lib/ipc/broadcast'
import { setSessionActionObserver } from '../../lib/ipc/sessionActions'
import { registerCancelAllHook, sessionLifecycleEvents } from '../../lib/ipc/shared'
import { createDesktopSearch, type DesktopSearch } from '../../templateSearch/desktopSearch'
import type { BackgroundTrigger } from '../../templateSearch/bundles'
import { asRecord } from '../../templateSearch/json'
import {
  changesBuildEnv,
  createSearchProcess,
  templateSearchPartnersOn,
  type SearchProcess
} from '../../templateSearch/searchProcess'
import {
  getTemplateSearchConfig,
  isTemplateSearchFlagEnabled
} from '../../templateSearch/templateSearchFlag'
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
  getConfig?: () => Promise<TemplateSearchConfig>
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
  if (typeof rec.partnersShown === 'boolean') {
    out.partnersShown = rec.partnersShown
  }
  if (rec.browseDefault === true) {
    out.browseDefault = true
  }
  if (rec.includeBadHwFit === true) {
    out.includeBadHwFit = true
  }
  return out
}

export function registerTemplateSearchHandlers({
  isLocalInstallation,
  terminalEnvOf,
  settled,
  isFlagEnabled = isTemplateSearchFlagEnabled,
  getConfig = getTemplateSearchConfig,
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
    getSearchMode: async () => (await getConfig()).mode,
    getBadHwFitMode: async () => (await getConfig()).badHwFitMode,
    getShowMoreRelated: async () => (await getConfig()).showMoreRelated,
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
      if (!changesBuildEnv(actionId)) return
      search.forget(installationId)
      await process.onBuildAction(installationId)
    },
    after(installationId, actionId) {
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

  ipcMain.handle('template-search:config', () => getConfig())
  ipcMain.handle('template-search:availability', () => process.availability())
  ipcMain.handle('template-search:prepare', () => process.prepare())
  ipcMain.handle('template-search:download', () => process.download())

  ipcMain.handle(
    'template-search:search',
    async (_event, value: unknown, rawOptions: unknown): Promise<TemplateSearchResponse> => {
      const options = parseQueryOptionsArg(rawOptions)
      const browseDefault =
        typeof options === 'object' && options !== null && options.browseDefault === true
      const query = browseDefault ? '' : queryFrom(value)
      if (query === null) return { kind: 'failed' }
      try {
        return await search.search(query, options)
      } catch (err) {
        console.warn('[template-search] search failed:', (err as Error).message)
        return { kind: 'failed' }
      }
    }
  )
}
