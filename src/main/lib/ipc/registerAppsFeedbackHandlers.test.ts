import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, payload?: unknown) => Promise<boolean>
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
  forgetFeedbackAsked: vi.fn(),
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
  feedbackAskedIn: () => mocks.asked,
  forgetFeedbackAsked: mocks.forgetFeedbackAsked
}))
vi.mock('../../host/registry', () => ({ isPanelSender: () => mocks.isPanel }))
vi.mock('../telemetry', () => ({ sendSurveyResponse: mocks.sendSurveyResponse }))

import {
  APPS_FEEDBACK_OPEN_CHANNEL,
  APPS_FEEDBACK_SEND_CHANNEL,
  registerAppsFeedbackHandlers
} from './registerAppsFeedbackHandlers'

const SENDER = {}
const EVENT = { sender: SENDER, senderFrame: {} }
const FEEDBACK = { topic: 'broken', text: 'The cutout lost the hair' }

function call(channel: string, payload?: unknown): Promise<boolean> {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return handler(EVENT, payload)
}

function sentProperties(): Record<string, unknown> | undefined {
  return mocks.sendSurveyResponse.mock.calls[0]?.[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.isAppsPage = true
  mocks.pageAdmitted = true
  mocks.isPanel = true
  mocks.page = { appId: 'remove-background', document: 1 }
  mocks.asked = { appId: 'remove-background', document: 1 }
  mocks.askAppFeedback.mockReturnValue(true)
  mocks.sendSurveyResponse.mockResolvedValue(true)
  registerAppsFeedbackHandlers()
})

describe('a hosted app page opening the feedback form', () => {
  it('answers on the channel the Apps preload invokes', () => {
    expect(APPS_FEEDBACK_OPEN_CHANNEL).toBe('apps-feedback:open')
  })

  it('asks the panel for the form for the app the page loaded', async () => {
    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(true)

    expect(mocks.askAppFeedback).toHaveBeenCalledWith(SENDER, {
      appId: 'remove-background',
      document: 1
    })
  })

  it('says the form did not open when the panel could not show it', async () => {
    mocks.askAppFeedback.mockReturnValue(false)

    await expect(call(APPS_FEEDBACK_OPEN_CHANNEL)).resolves.toBe(false)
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

  it('sends the answers to the survey, tagged with the app that asked', async () => {
    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, FEEDBACK)).resolves.toBe(true)

    expect(sentProperties()).toMatchObject({
      $survey_completed: true,
      app_id: 'remove-background'
    })
    expect(mocks.forgetFeedbackAsked).toHaveBeenCalledWith(SENDER, mocks.asked)
  })

  it('tags the answers with the app Desktop remembered, never one the panel names', async () => {
    await call(APPS_FEEDBACK_SEND_CHANNEL, { ...FEEDBACK, appId: 'something-else' })

    expect(sentProperties()?.['app_id']).toBe('remove-background')
  })

  it('keeps the ask when sending fails, so the person can try again', async () => {
    mocks.sendSurveyResponse.mockResolvedValue(false)

    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, FEEDBACK)).resolves.toBe(false)
    expect(mocks.forgetFeedbackAsked).not.toHaveBeenCalled()
  })

  it.each([
    ['a sender that is not the panel', () => (mocks.isPanel = false), FEEDBACK],
    ['no app page that asked', () => (mocks.asked = null), FEEDBACK],
    ['answers the survey cannot take', () => undefined, { topic: 'broken', text: ' ' }]
  ])('sends nothing for %s', async (_case, arrange, feedback) => {
    arrange()

    await expect(call(APPS_FEEDBACK_SEND_CHANNEL, feedback)).resolves.toBe(false)
    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
  })
})
