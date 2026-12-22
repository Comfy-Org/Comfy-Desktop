import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, ...args: unknown[]) => Promise<boolean>
interface LoadedPage {
  appId: string
  document: number
}

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  isAppsPage: true,
  pageAdmitted: true,
  isPanel: true,
  page: { appId: 'remove-background', document: 1 } as LoadedPage | null,
  asked: { appId: 'remove-background', document: 1 } as LoadedPage | null,
  askAppFeedback: vi.fn((_contents: unknown, _sentFrom: unknown) => true),
  takeFeedbackAsked: vi.fn((_panel: unknown, appId: string): LoadedPage | null => {
    const asked = mocks.asked
    if (!asked || asked.appId !== appId) return null
    mocks.asked = null
    return asked
  }),
  restoreFeedbackAsked: vi.fn((_panel: unknown, page: LoadedPage) => {
    mocks.asked ??= page
  }),
  sendSurveyResponse: vi.fn(async (_properties: Record<string, unknown>) => true)
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler)
  }
}))
vi.mock('../../apps/appsPages', () => ({
  appsPageAdmits: async () => mocks.pageAdmitted,
  isAppsPageSender: () => mocks.isAppsPage
}))
vi.mock('../../apps/appPageView', () => ({
  loadedAppPage: () => mocks.page,
  askAppFeedback: mocks.askAppFeedback,
  takeFeedbackAsked: mocks.takeFeedbackAsked,
  restoreFeedbackAsked: mocks.restoreFeedbackAsked
}))
vi.mock('../../host/registry', () => ({ isPanelSender: () => mocks.isPanel }))
vi.mock('../telemetry', () => ({ sendSurveyResponse: mocks.sendSurveyResponse }))

import {
  APPS_FEEDBACK_OPEN_CHANNEL,
  APPS_FEEDBACK_SEND_CHANNEL,
  FEEDBACK_OPEN_GAP_MS,
  registerAppsFeedbackHandlers
} from './registerAppsFeedbackHandlers'

const APP = 'remove-background'
const FEEDBACK = { topic: 'broken', text: 'The cutout lost the hair' }
let sender: object

function call(channel: string, ...args: unknown[]): Promise<boolean> {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return handler({ sender, senderFrame: {} }, ...args)
}

function sentProperties(): Record<string, unknown> | undefined {
  return mocks.sendSurveyResponse.mock.calls[0]?.[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.handlers.clear()
  sender = {}
  mocks.isAppsPage = true
  mocks.pageAdmitted = true
  mocks.isPanel = true
  mocks.page = { appId: APP, document: 1 }
  mocks.asked = { appId: APP, document: 1 }
  mocks.askAppFeedback.mockReturnValue(true)
  mocks.sendSurveyResponse.mockResolvedValue(true)
  registerAppsFeedbackHandlers(true)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('registering the feedback handlers', () => {
  it('registers nothing while the PostHog survey is still a placeholder', () => {
    mocks.handlers.clear()

    expect(registerAppsFeedbackHandlers()).toBe(false)
    expect(registerAppsFeedbackHandlers(false)).toBe(false)
    expect(mocks.handlers.size).toBe(0)
  })

  it('registers both channels once the survey is real', () => {
    mocks.handlers.clear()

    expect(registerAppsFeedbackHandlers(true)).toBe(true)
    expect([...mocks.handlers.keys()]).toEqual([
      APPS_FEEDBACK_OPEN_CHANNEL,
      APPS_FEEDBACK_SEND_CHANNEL
    ])
  })
})

describe('a hosted app page opening the feedback form', () => {
  it('answers on the channel the Apps preload invokes', () => {
    expect(APPS_FEEDBACK_OPEN_CHANNEL).toBe('apps-feedback:open')
  })

  it('asks the panel for the form for the app the page loaded', async () => {
    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(true)

    expect(mocks.askAppFeedback).toHaveBeenCalledWith(sender, { appId: APP, document: 1 })
  })

  it('says the form did not open when the panel could not show it', async () => {
    mocks.askAppFeedback.mockReturnValue(false)

    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(false)
  })

  it('opens the form at most once a second for a page, so a page cannot keep taking focus', async () => {
    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(true)
    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(false)

    vi.advanceTimersByTime(FEEDBACK_OPEN_GAP_MS)

    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(true)
    expect(mocks.askAppFeedback).toHaveBeenCalledTimes(2)
  })

  it('lets a page try again right away when the form did not open', async () => {
    mocks.askAppFeedback.mockReturnValueOnce(false)

    await call(APPS_FEEDBACK_OPEN_CHANNEL)

    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(true)
  })

  it.each([
    ['a page with no app loaded', () => (mocks.page = null)],
    ['a sender that is not an Apps page', () => (mocks.isAppsPage = false)],
    ['an Apps page Desktop no longer admits', () => (mocks.pageAdmitted = false)]
  ])('opens nothing for %s', async (_case, arrange) => {
    arrange()

    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(false)
    expect(mocks.askAppFeedback).not.toHaveBeenCalled()
  })
})

describe('the panel sending feedback', () => {
  it('answers on the channel the panel preload invokes', () => {
    expect(APPS_FEEDBACK_SEND_CHANNEL).toBe('apps:send-feedback')
  })

  it('sends the answers to the survey, tagged with the app that asked and the panel as origin', async () => {
    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, APP, FEEDBACK)).resolves.toBe(true)

    expect(sentProperties()).toMatchObject({
      $survey_completed: true,
      app_id: APP,
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
    expect(mocks.restoreFeedbackAsked).not.toHaveBeenCalled()
  })

  it('sends nothing when the panel names another app than the one that asked', async () => {
    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, 'upscale', FEEDBACK)).resolves.toBe(false)

    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
    expect(mocks.asked?.appId).toBe(APP)
  })

  it('sends once when Send is pressed twice before the first send finishes', async () => {
    let finish: (sent: boolean) => void = () => {}
    mocks.sendSurveyResponse.mockImplementationOnce(
      () => new Promise<boolean>((resolve) => (finish = resolve))
    )

    const first = call(APPS_FEEDBACK_SEND_CHANNEL, APP, FEEDBACK)
    const second = call(APPS_FEEDBACK_SEND_CHANNEL, APP, FEEDBACK)
    await expect(second).resolves.toBe(false)
    finish(true)

    await expect(first).resolves.toBe(true)
    expect(mocks.sendSurveyResponse).toHaveBeenCalledTimes(1)
  })

  it('keeps the ask when sending fails, so the person can try again', async () => {
    mocks.sendSurveyResponse.mockResolvedValueOnce(false)

    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, APP, FEEDBACK)).resolves.toBe(false)
    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, APP, FEEDBACK)).resolves.toBe(true)
    expect(mocks.sendSurveyResponse).toHaveBeenCalledTimes(2)
  })

  it('keeps the ask when the answers are not ones the survey takes', async () => {
    await expect(
      call(APPS_FEEDBACK_SEND_CHANNEL, APP, { topic: 'broken', text: ' ' })
    ).resolves.toBe(false)

    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
    expect(mocks.asked?.appId).toBe(APP)
  })

  it.each([
    ['a sender that is not the panel', () => (mocks.isPanel = false), APP],
    ['no app page that asked', () => (mocks.asked = null), APP],
    ['an app id that is not text', () => undefined, 42]
  ])('sends nothing for %s', async (_case, arrange, appId) => {
    arrange()

    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, appId, FEEDBACK)).resolves.toBe(false)
    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
  })
})
