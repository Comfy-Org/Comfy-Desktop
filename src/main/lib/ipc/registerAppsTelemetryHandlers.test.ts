import { beforeEach, describe, expect, it, vi } from 'vitest'

type Listener = (event: unknown, payload: unknown) => void
interface LoadedPage {
  appId: string
  document: number
}

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, Listener>(),
  isAppsPage: true,
  pageAdmitted: true,
  page: { appId: 'remove-background', document: 1 } as LoadedPage | null,
  whileAuthorizing: () => {},
  capture: vi.fn<(event: string, properties: unknown) => boolean>(() => true),
  refreshCreditBalanceAfterRun: vi.fn(),
  refreshCreditBalanceOnRunFinished: vi.fn()
}))

vi.mock('./registerCreditBalanceHandlers', () => ({
  refreshCreditBalanceAfterRun: mocks.refreshCreditBalanceAfterRun,
  refreshCreditBalanceOnRunFinished: mocks.refreshCreditBalanceOnRunFinished
}))

vi.mock('electron', () => ({
  ipcMain: {
    on: (channel: string, listener: Listener) => mocks.listeners.set(channel, listener)
  }
}))
vi.mock('../../apps/appsPages', () => ({
  appsPageAdmits: async () => {
    mocks.whileAuthorizing()
    return mocks.pageAdmitted
  },
  isAppsPageSender: () => mocks.isAppsPage
}))
vi.mock('../../apps/appPageView', () => ({ loadedAppPage: () => mocks.page }))
vi.mock('../telemetry', () => ({
  capture: mocks.capture,
  DEFAULT_EVENT_PROPERTY_NAMES: new Set(['app_version', 'installation_id'])
}))

import {
  PAGE_EVENTS_PER_MINUTE,
  PAGE_EVENTS_PER_SESSION,
  PAGE_RUN_FINISHED_PER_MINUTE,
  _resetPageEventLimitsForTest,
  trackAppPageEvent
} from '../../apps/appPageEvents'
import {
  APPS_TELEMETRY_TRACK_CHANNEL,
  registerAppsTelemetryHandlers,
  trackFromAppsPage
} from './registerAppsTelemetryHandlers'

const EVENT = { sender: {}, senderFrame: {} } as unknown as Electron.IpcMainEvent
const RUN = { name: 'run_started', props: { where: 'cloud' } }
const CLOUD_RUN_FINISHED = { name: 'run_finished', props: { where: 'cloud', outcome: 'success' } }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listeners.clear()
  mocks.isAppsPage = true
  mocks.pageAdmitted = true
  mocks.page = { appId: 'remove-background', document: 1 }
  mocks.whileAuthorizing = () => {}
  _resetPageEventLimitsForTest()
  mocks.capture.mockReturnValue(true)
  registerAppsTelemetryHandlers()
})

describe('usage events from the hosted Apps page', () => {
  it('listens on the channel the Apps preload sends on', async () => {
    const listener = mocks.listeners.get(APPS_TELEMETRY_TRACK_CHANNEL)
    expect(APPS_TELEMETRY_TRACK_CHANNEL).toBe('apps-telemetry:track')
    expect(listener).toBeTypeOf('function')

    listener?.(EVENT, RUN)

    await vi.waitFor(() =>
      expect(mocks.capture).toHaveBeenCalledWith('comfy.platform.apps.run_started', {
        where: 'cloud',
        app_id: 'remove-background',
        telemetry_origin: 'app_page'
      })
    )
  })

  it('sends any well-formed event through Desktop telemetry with the Apps prefix', async () => {
    expect(await trackFromAppsPage(EVENT, { name: 'click', props: { target: 'run' } })).toBe(true)
    expect(
      await trackFromAppsPage(EVENT, {
        name: 'example_used',
        props: { example: 'dance-1', first: true, index: 2 }
      })
    ).toBe(true)

    expect(mocks.capture.mock.calls).toEqual([
      [
        'comfy.platform.apps.click',
        { target: 'run', app_id: 'remove-background', telemetry_origin: 'app_page' }
      ],
      [
        'comfy.platform.apps.example_used',
        {
          example: 'dance-1',
          first: true,
          index: 2,
          app_id: 'remove-background',
          telemetry_origin: 'app_page'
        }
      ]
    ])
  })

  it('fills app_id from the app Desktop loaded in that view, not from the page', async () => {
    mocks.page = { appId: 'upscale', document: 3 }

    await trackFromAppsPage(EVENT, {
      name: 'click',
      props: { app: 'remove-background', app_id: 'remove-background', target: 'run' }
    })

    expect(mocks.capture).toHaveBeenCalledWith('comfy.platform.apps.click', {
      target: 'run',
      app_id: 'upscale',
      telemetry_origin: 'app_page'
    })
  })

  it.each([
    ['a sender that is not the hosted Apps page', { isAppsPage: false }],
    ['a draft app page whose draft was dropped', { pageAdmitted: false }],
    ['a page Desktop holds no loaded app for, as while the next app loads', { page: null }]
  ])('refuses %s', async (_who, state) => {
    Object.assign(mocks, state)

    expect(await trackFromAppsPage(EVENT, RUN)).toBe(false)

    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it.each([
    ['the next app loads', () => (mocks.page = null)],
    [
      'the page is replaced by another document',
      () => (mocks.page = { appId: 'remove-background', document: 2 })
    ],
    ['the view moves to another app', () => (mocks.page = { appId: 'upscale', document: 2 })]
  ])('drops an event when %s while Desktop checks the sender', async (_what, change) => {
    mocks.whileAuthorizing = change

    expect(await trackFromAppsPage(EVENT, RUN)).toBe(false)

    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it.each([
    ['app_opened, which Desktop sends itself', { name: 'app_opened', props: {} }],
    ['app_page_failed, which Desktop sends itself', { name: 'app_page_failed', props: {} }],
    [
      'run_finished for a run on this computer, which Desktop sends itself',
      { name: 'run_finished', props: { where: 'local', outcome: 'success' } }
    ],
    ['setup, which Desktop sends itself', { name: 'setup', props: { stage: 'start' } }],
    ['a name outside the pattern', { name: 'Run Started', props: {} }],
    ['a payload with no name', { props: { where: 'cloud' } }],
    ['a payload that is not an object', 'run_started'],
    ['no payload', undefined]
  ])('drops %s', async (_what, payload) => {
    expect(await trackFromAppsPage(EVENT, payload)).toBe(false)

    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('drops free text and properties Desktop sets itself before sending', async () => {
    await trackFromAppsPage(EVENT, {
      name: 'run_started',
      props: {
        where: 'cloud',
        prompt: 'a cat on the moon',
        file: '/Users/someone/me.png',
        app_version: '9.9.9',
        installation_id: 'fake',
        telemetry_origin: 'desktop_main',
        origin_role: 'title-bar'
      }
    })

    expect(mocks.capture).toHaveBeenCalledWith('comfy.platform.apps.run_started', {
      where: 'cloud',
      app_id: 'remove-background',
      telemetry_origin: 'app_page'
    })
  })
})

describe('the credit balance after a run', () => {
  it('asks for a later balance refetch when a run starts, not for other events', async () => {
    await trackFromAppsPage(EVENT, { name: 'click', props: {} })
    expect(mocks.refreshCreditBalanceAfterRun).not.toHaveBeenCalled()

    await trackFromAppsPage(EVENT, RUN)
    expect(mocks.refreshCreditBalanceAfterRun).toHaveBeenCalledOnce()
  })

  it('asks for the refetch even when telemetry does not send the event', async () => {
    mocks.capture.mockReturnValue(false)

    expect(await trackFromAppsPage(EVENT, RUN)).toBe(false)

    expect(mocks.refreshCreditBalanceAfterRun).toHaveBeenCalledOnce()
  })

  it('asks for no refetch for a run event Desktop refused', async () => {
    mocks.isAppsPage = false

    await trackFromAppsPage(EVENT, RUN)

    expect(mocks.refreshCreditBalanceAfterRun).not.toHaveBeenCalled()
  })

  it.each(['success', 'failed', 'cancelled'])(
    'asks for an immediate balance refetch when a Comfy Cloud run finishes with %s',
    async (outcome) => {
      await trackFromAppsPage(EVENT, { name: 'run_finished', props: { where: 'cloud', outcome } })

      expect(mocks.refreshCreditBalanceOnRunFinished).toHaveBeenCalledOnce()
      expect(mocks.refreshCreditBalanceAfterRun).not.toHaveBeenCalled()
    }
  )

  it.each([
    [
      'a local run_finished event',
      { name: 'run_finished', props: { where: 'local', outcome: 'success' } }
    ],
    [
      'a run_finished event without where cloud',
      { name: 'run_finished', props: { outcome: 'success' } }
    ],
    ['another event', { name: 'click', props: { where: 'cloud' } }]
  ])('asks for no immediate refetch for %s', async (_what, payload) => {
    await trackFromAppsPage(EVENT, payload)

    expect(mocks.refreshCreditBalanceOnRunFinished).not.toHaveBeenCalled()
  })

  it('asks for the run-finished refetch even when telemetry does not send the event', async () => {
    mocks.capture.mockReturnValue(false)

    expect(await trackFromAppsPage(EVENT, CLOUD_RUN_FINISHED)).toBe(false)

    expect(mocks.refreshCreditBalanceOnRunFinished).toHaveBeenCalledOnce()
  })

  it('asks for no run-finished refetch for an event Desktop refused', async () => {
    mocks.isAppsPage = false

    await trackFromAppsPage(EVENT, CLOUD_RUN_FINISHED)

    expect(mocks.refreshCreditBalanceOnRunFinished).not.toHaveBeenCalled()
  })
})

describe('how many page events Desktop sends', () => {
  const sent = () => mocks.capture.mock.calls.length

  it(`sends at most ${PAGE_EVENTS_PER_MINUTE} a minute for one app, whatever their names, then again a minute later`, () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-11-14T10:00:00Z'))
      for (let i = 0; i <= PAGE_EVENTS_PER_MINUTE; i++) {
        trackAppPageEvent(`step_${i}`, {}, 'genjutsu')
      }
      expect(sent()).toBe(PAGE_EVENTS_PER_MINUTE)

      expect(trackAppPageEvent('click', {}, 'upscale')).toBe(true)

      vi.setSystemTime(new Date('2026-11-14T10:01:01Z'))
      expect(trackAppPageEvent('click', {}, 'genjutsu')).toBe(true)
      expect(sent()).toBe(PAGE_EVENTS_PER_MINUTE + 2)
    } finally {
      vi.useRealTimers()
    }
  })

  it(`sends at most ${PAGE_RUN_FINISHED_PER_MINUTE} Comfy Cloud run_finished a minute from all pages, so Desktop keeps room for its own`, () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-11-14T10:00:00Z'))
      const cloudRunEnd = { where: 'cloud', outcome: 'success' }
      for (let i = 0; i < PAGE_RUN_FINISHED_PER_MINUTE; i++) {
        trackAppPageEvent('run_finished', cloudRunEnd, i % 2 ? 'genjutsu' : 'upscale')
      }
      expect(sent()).toBe(PAGE_RUN_FINISHED_PER_MINUTE)

      expect(trackAppPageEvent('run_finished', cloudRunEnd, 'hdr')).toBe(false)
      expect(trackAppPageEvent('click', {}, 'hdr')).toBe(true)

      vi.setSystemTime(new Date('2026-11-14T10:01:01Z'))
      expect(trackAppPageEvent('run_finished', cloudRunEnd, 'hdr')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it(`sends at most ${PAGE_EVENTS_PER_SESSION} page events in all, so pages cannot use up Desktop's own telemetry`, () => {
    vi.useFakeTimers()
    try {
      for (let i = 0; i < PAGE_EVENTS_PER_SESSION + 5; i++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 10, 14, 10, 0, 0) + i * 60_000))
        trackAppPageEvent('click', {}, 'genjutsu')
      }
      expect(sent()).toBe(PAGE_EVENTS_PER_SESSION)
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts no event telemetry did not send, as while consent is off', () => {
    vi.useFakeTimers()
    try {
      mocks.capture.mockReturnValue(false)
      for (let i = 0; i < PAGE_EVENTS_PER_SESSION + 5; i++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 10, 14, 10, 0, 0) + i * 60_000))
        trackAppPageEvent('click', {}, 'genjutsu')
      }
      for (let i = 0; i < PAGE_EVENTS_PER_MINUTE; i++) {
        trackAppPageEvent(`step_${i}`, {}, 'genjutsu')
      }

      mocks.capture.mockReturnValue(true)
      expect(trackAppPageEvent('click', {}, 'genjutsu')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts no event it refuses', () => {
    for (let i = 0; i < PAGE_EVENTS_PER_MINUTE; i++) trackAppPageEvent('error', {}, 'genjutsu')

    expect(trackAppPageEvent('click', {}, 'genjutsu')).toBe(true)
    expect(sent()).toBe(1)
  })
})
