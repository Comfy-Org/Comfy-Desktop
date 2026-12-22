import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(async () => true),
  surveyReady: false
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
  ipcRenderer: { invoke: mocks.invoke, send: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  webUtils: { getPathForFile: () => '' }
}))
vi.mock('./appRunWatcher', () => ({
  createRunReporter: () => ({ reportRun: vi.fn(), watchToast: vi.fn() })
}))
vi.mock('@comfyorg/desktop-host-contract/src/shared/appFeedbackSurvey', () => ({
  isAppFeedbackSurveyReady: () => mocks.surveyReady
}))

async function loadPreload(): Promise<Map<string, unknown>> {
  vi.resetModules()
  mocks.exposeInMainWorld.mockClear()
  await import('./appsPreload')
  return new Map(mocks.exposeInMainWorld.mock.calls.map(([name, value]) => [name, value]))
}

beforeEach(() => {
  vi.stubGlobal('document', {})
  vi.stubGlobal('window', { addEventListener: vi.fn() })
  mocks.invoke.mockClear()
})

describe('the Apps page preload', () => {
  it('gives the page no feedback form while the PostHog survey is still a placeholder', async () => {
    mocks.surveyReady = false

    const exposed = await loadPreload()

    expect(exposed.has('comfyDesktopFeedback')).toBe(false)
    expect(exposed.has('comfyDesktopRuns')).toBe(true)
  })

  it('gives the page a feedback form that asks Desktop to open it, once the survey is real', async () => {
    mocks.surveyReady = true

    const exposed = await loadPreload()
    const feedback = exposed.get('comfyDesktopFeedback') as { open: () => Promise<boolean> }

    await expect(feedback.open()).resolves.toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith('apps-feedback:open')
  })
})
