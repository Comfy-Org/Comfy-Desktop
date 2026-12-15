import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEMPLATE_SEARCH_EVENTS } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'

const ipcState = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  return {
    handlers: new Map<string, (...args: unknown[]) => unknown>(),
    cancelHooks: new Set<() => void>(),
    observer: null as {
      before: (id: string, action: string) => Promise<void>
      after: (id: string, action: string) => void
    } | null,
    lifecycle: {
      on(event: string, fn: (...args: unknown[]) => void) {
        const set = listeners.get(event) ?? new Set()
        set.add(fn)
        listeners.set(event, set)
      },
      emit(event: string, ...args: unknown[]) {
        for (const fn of listeners.get(event) ?? []) fn(...args)
      }
    },
    capturedEvents: [] as { name: string; props: Record<string, unknown> }[]
  }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => path.join(os.tmpdir(), 'd1-ipc-test'),
    getLocale: () => 'en'
  },
  net: { fetch: vi.fn(), isOnline: () => true },
  session: {
    fromPartition: () => ({
      cookies: { get: vi.fn(async () => []) }
    })
  },
  ipcMain: {
    handle: vi.fn((channel: string, fn: (...args: unknown[]) => unknown) => {
      ipcState.handlers.set(channel, fn)
    })
  }
}))

vi.mock('../../lib/ipc/broadcast', () => ({
  _broadcastToRenderer: vi.fn()
}))

vi.mock('../../lib/ipc/sessionActions', () => ({
  setSessionActionObserver: vi.fn((obs) => {
    ipcState.observer = obs
  }),
  _getActiveOperations: () => []
}))

vi.mock('../../lib/ipc/shared', () => ({
  _operationAborts: new Map(),
  _hasActiveLaunch: () => false,
  sessionLifecycleEvents: ipcState.lifecycle,
  registerCancelAllHook: vi.fn((hook: () => void) => {
    ipcState.cancelHooks.add(hook)
    return () => ipcState.cancelHooks.delete(hook)
  })
}))

vi.mock('../../lib/telemetry', () => ({
  capture: vi.fn((name: string, props: Record<string, unknown>) => {
    ipcState.capturedEvents.push({ name, props })
  })
}))

import { emitTemplateSearchTelemetry } from '../../templateSearch/searchTelemetry'
import {
  STARTUP_SETTLE_MS,
  registerTemplateSearchHandlers,
  stopRegisteredTemplateSearch
} from './registerTemplateSearchHandlers'

describe('registerTemplateSearchHandlers IPC, off-launch settle, and both-arm telemetry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    ipcState.handlers.clear()
    ipcState.cancelHooks.clear()
    ipcState.observer = null
    ipcState.capturedEvents.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('registers template-search:* channels including config, omits dead template-search:open, and never mutes control-arm telemetry', async () => {
    const processMock = {
      search: vi.fn(),
      prepare: vi.fn(async () => ({ kind: 'off' as const })),
      availability: vi.fn(async () => ({ kind: 'off' as const })),
      download: vi.fn(async () => ({ kind: 'off' as const })),
      downloadInBackground: vi.fn(async () => false),
      onBuildAction: vi.fn(async () => {}),
      onBuildActionEnd: vi.fn(),
      stopAll: vi.fn(async () => {})
    }
    const searchMock = {
      search: vi.fn(async (query: string) => ({
        kind: 'result' as const,
        result: {
          answer: 'templates' as const,
          results: [],
          alsoTry: [],
          agentCreate: null,
          handoffToAgent: false,
          offerReason: null,
          lookup: false,
          dataVersion: null,
          cccSnapshotId: 'snap-1',
          searchBankRevision: null,
          surface: 'desktop_home' as const,
          filterMode: 'all' as const,
          searchArm: 'control' as const,
          searchEngine: 'legacy_client' as const,
          degradedReason: 'flag_off' as const,
          availability: { kind: 'off' as const },
          matchedRegion: null,
          shownIds: [],
          partnerSwitch: false,
          partnersShown: true,
          templateOpenMode: 'direct_no_download' as const,
          echoed: query
        }
      })),
      suggest: vi.fn(async (prefix: string) => [
        {
          id: 'image_z_image_turbo',
          kind: 'workflow' as const,
          title: 'Z-Image Turbo',
          subtitle: 'Z-Image',
          matchedText: prefix,
          templateName: 'image_z_image_turbo',
          resourceUid: 'wf-zimage',
          appId: null,
          partner: false
        }
      ]),
      forget: vi.fn()
    }

    registerTemplateSearchHandlers({
      isLocalInstallation: () => true,
      terminalEnvOf: () => null,
      settled: Promise.resolve(),
      isFlagEnabled: async () => false,
      getConfig: async () => ({
        enabled: true,
        mode: 'semantic',
        templateOpenMode: 'confirm_download_size',
        showMoreRelated: 'hidden'
      }),
      process: processMock,
      search: searchMock
    })

    for (const eventName of [
      TEMPLATE_SEARCH_EVENTS.view,
      TEMPLATE_SEARCH_EVENTS.search,
      TEMPLATE_SEARCH_EVENTS.open,
      TEMPLATE_SEARCH_EVENTS.abandoned,
      TEMPLATE_SEARCH_EVENTS.appOpened
    ]) {
      emitTemplateSearchTelemetry(eventName, { search_arm: 'control' })
    }
    expect(ipcState.capturedEvents.map((e) => e.name)).toEqual([
      'comfy.desktop.templates.view',
      'comfy.desktop.templates.search',
      'comfy.desktop.templates.open',
      'comfy.desktop.templates.search_abandoned',
      'comfy.desktop.apps.app_opened'
    ])

    await vi.advanceTimersByTimeAsync(STARTUP_SETTLE_MS + 50)
    expect(processMock.downloadInBackground).toHaveBeenCalledWith('launch')

    const configHandler = ipcState.handlers.get('template-search:config')!
    expect(await configHandler({})).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'confirm_download_size',
      showMoreRelated: 'hidden'
    })

    expect(ipcState.handlers.has('template-search:open')).toBe(false)

    const availHandler = ipcState.handlers.get('template-search:availability')!
    expect(await availHandler({})).toEqual({ kind: 'off' })

    const searchHandler = ipcState.handlers.get('template-search:search')!
    const res = await searchHandler({}, '  remove background  ', {
      filterMode: 'apps',
      surface: 'desktop_explore'
    })
    expect(searchMock.search).toHaveBeenCalledWith('remove background', {
      filterMode: 'apps',
      surface: 'desktop_explore'
    })
    expect((res as { kind: string }).kind).toBe('result')

    const suggestHandler = ipcState.handlers.get('template-search:suggest')!
    expect(await suggestHandler({}, '   ', 5)).toEqual([])
    const suggestions = await suggestHandler({}, 'z', 5)
    expect(searchMock.suggest).toHaveBeenCalledWith('z', 5)
    expect(suggestions).toHaveLength(1)

    await ipcState.observer?.before('local-1', 'update-comfyui')
    expect(processMock.onBuildAction).toHaveBeenCalledWith('local-1')
    expect(searchMock.forget).toHaveBeenCalledWith('local-1')

    await stopRegisteredTemplateSearch()
    expect(processMock.stopAll).toHaveBeenCalledOnce()
  })
})
