import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
  ipcRenderer: {
    invoke: mocks.invoke,
    on: mocks.on,
    removeListener: mocks.removeListener,
    send: mocks.send
  }
}))

import './comfyTitlePopupPreload'
import type { ComfyTitlePopupBridge, PopupGlobalSettingsSnapshot } from './comfyTitlePopupPreload'
import { PICKER_SETTINGS_CHANNELS } from '@comfyorg/desktop-host-contract/src/types/ipc'

const GLOBAL_SETTINGS_CHANNEL = 'comfy-titlepopup:global-settings-changed'

function popupBridge(): ComfyTitlePopupBridge {
  const exposed = mocks.exposeInMainWorld.mock.calls[0]?.[1]
  return (exposed ??
    (globalThis as Record<string, unknown>)['__comfyTitlePopup']) as ComfyTitlePopupBridge
}

function validSnapshot(): PopupGlobalSettingsSnapshot {
  return {
    initialTab: null,
    languageFields: [],
    generalFields: [],
    telemetryFields: [],
    desktopUpdateFields: [],
    cacheFields: [],
    advancedFields: [],
    sharedDirectoriesFields: [],
    installLocationFields: [],
    modelsDirs: [],
    modelsSystemDefault: '',
    telemetryGranted: false,
    appUpdate: {
      state: {},
      progress: null,
      isDownloading: false,
      capabilities: { systemManaged: false, canSelfUpdate: true },
      installedVersion: '0.0.0-test',
      platform: 'linux',
      lastCheckedAt: null
    },
    githubUrl: '',
    githubStars: null,
    githubStarsLoading: false,
    i18n: {
      overview: '',
      updates: '',
      storage: '',
      models: '',
      advanced: '',
      logs: '',
      sharedDirectories: ''
    }
  }
}

function deliver(payload: unknown): unknown[] {
  const received: unknown[] = []
  popupBridge().onGlobalSettingsSnapshot((snapshot) => received.push(snapshot))
  const handler = mocks.on.mock.calls.find(([channel]) => channel === GLOBAL_SETTINGS_CHANNEL)?.[1]
  expect(handler).toBeTypeOf('function')
  ;(handler as (event: unknown, data: unknown) => void)(undefined, payload)
  return received
}

it('forwards picker window-close requests with the build and how to close it', async () => {
  mocks.invoke.mockResolvedValueOnce(true)
  const opts = { skipConfirm: true, keepDesktopOpen: true }

  expect(await popupBridge().pickerSettingsCloseComfyWindow('build-A', opts)).toBe(true)
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(PICKER_SETTINGS_CHANNELS.closeComfyWindow, {
    installationId: 'build-A',
    opts
  })
})

describe('global-settings snapshot guard', () => {
  beforeEach(() => {
    mocks.on.mockClear()
  })

  it('accepts a snapshot carrying a boolean telemetryGranted', () => {
    const snapshot = validSnapshot()
    snapshot.telemetryGranted = true

    expect(deliver(snapshot)).toEqual([snapshot])
  })

  it('rejects a snapshot with telemetryGranted missing', () => {
    const { telemetryGranted: _dropped, ...withoutGrant } = validSnapshot()

    expect(deliver(withoutGrant)).toEqual([])
  })

  it('rejects a truthy non-boolean telemetryGranted', () => {
    expect(deliver({ ...validSnapshot(), telemetryGranted: 'true' })).toEqual([])
  })

  it('rejects a null telemetryGranted', () => {
    expect(deliver({ ...validSnapshot(), telemetryGranted: null })).toEqual([])
  })

  it('still rejects snapshots that fail the pre-existing field checks', () => {
    expect(deliver({ ...validSnapshot(), modelsSystemDefault: 7 })).toEqual([])
  })
})

describe('run overview delivery', () => {
  const theme = { bg: '#000', text: '#fff' }
  const overview = {
    runs: [
      { appId: 'cutout', title: 'Remove Background', id: 'r1', where: 'cloud', state: 'running' }
    ],
    apps: []
  }

  beforeEach(() => {
    mocks.on.mockClear()
  })

  function handlerFor(channel: string): (event: unknown, data: unknown) => void {
    const handler = mocks.on.mock.calls.find(([name]) => name === channel)?.[1]
    expect(handler).toBeTypeOf('function')
    return handler as (event: unknown, data: unknown) => void
  }

  it('passes a runs pop-up config with its overview to the pop-up', () => {
    const received: unknown[] = []
    popupBridge().onConfig((config) => received.push(config))

    handlerFor('comfy-titlepopup:set-config')(undefined, { kind: 'runs', overview, theme })

    expect(received).toEqual([{ kind: 'runs', overview, theme }])
  })

  it('drops a runs pop-up config without a run list', () => {
    const received: unknown[] = []
    popupBridge().onConfig((config) => received.push(config))
    const deliver = handlerFor('comfy-titlepopup:set-config')

    deliver(undefined, { kind: 'runs', theme })
    deliver(undefined, { kind: 'runs', overview: { runs: [] }, theme })

    expect(received).toEqual([])
  })

  it('tells the pop-up a runs pop-up is about to show', () => {
    const received: unknown[] = []
    popupBridge().onWillShow((info) => received.push(info))

    handlerFor('comfy-titlepopup:will-show')(undefined, { kind: 'runs' })
    handlerFor('comfy-titlepopup:will-show')(undefined, { kind: 'unknown' })

    expect(received).toEqual([{ kind: 'runs' }])
  })

  it('tells the pop-up it was hidden', () => {
    let hides = 0
    popupBridge().onDidHide(() => (hides += 1))

    handlerFor('comfy-titlepopup:did-hide')(undefined, undefined)

    expect(hides).toBe(1)
  })
})
