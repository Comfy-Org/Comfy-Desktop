import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, ...args: unknown[]) => unknown

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  listeners: new Map<string, Handler>(),
  isPanel: true,
  isGlobalSettings: true,
  canPasteDrafts: vi.fn(async () => true),
  closeDraftPages: vi.fn(),
  closeStaffPagesOfOtherAccounts: vi.fn(),
  acceptDraft: vi.fn(async (_sender: unknown, _token: unknown) => null),
  draftsStillAllowed: vi.fn(async () => true),
  currentDrafts: vi.fn((): readonly unknown[] => []),
  draftCards: vi.fn((): unknown[] => []),
  listApps: vi.fn(async (): Promise<unknown[]> => []),
  listHiddenApps: vi.fn(async (): Promise<unknown> => ({ apps: [] })),
  forgetHiddenApps: vi.fn(),
  tellPanelsTheListChanged: vi.fn(),
  openPastedDraft: vi.fn(async (_address: unknown) => ({ kind: 'asked' })),
  draftForHiddenApp: vi.fn((_id: unknown): unknown => null),
  hubPageForHiddenApp: vi.fn(async (_id: unknown): Promise<string | null> => null),
  openStaffDraft: vi.fn(async (_draft: unknown): Promise<unknown> => null),
  tryOpenExternalUrl: vi.fn(async (_url: unknown) => true),
  isAppsPage: true,
  titleBarEntry: null as unknown,
  running: [] as { id: string; title: string }[],
  ready: [] as { id: string; title: string }[],
  noteAppPageRunning: vi.fn(),
  noteAppPageRuns: vi.fn(),
  askPageToStopRun: vi.fn(),
  runsPopupWindowKey: null as number | null,
  reportedRunPages: [] as {
    appId: string
    title: string
    page: unknown
    runs: unknown[]
  }[],
  reportedRunsListeners: [] as ((windowKey: number) => void)[],
  pageBuildId: vi.fn((_page: unknown): string | null => 'build-1'),
  usableLocalBuilds: vi.fn(async () => [{ id: 'build-1', name: 'My ComfyUI' }]),
  openRunsPopup: vi.fn(),
  refreshRunsPopup: vi.fn(),
  closeRunsPopup: vi.fn(),
  runsPopupOpen: false,
  popupOpens: new Map<number, number>(),
  appRuns: vi.fn(() => [{ appId: 'remove-background', running: true, finished: false }]),
  appSwitchStopsRun: vi.fn(() => ({ appTitle: 'Remove Background', otherRuns: 3 })),
  closeAppPage: vi.fn(),
  openRunningAppsMenu: vi.fn(),
  sendSurveyResponse: vi.fn(async (_properties: Record<string, unknown>) => true)
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler),
    on: (channel: string, handler: Handler) => mocks.listeners.set(channel, handler)
  }
}))
vi.mock('../../apps/appPageView', () => ({
  appRuns: mocks.appRuns,
  appSwitchStopsRun: mocks.appSwitchStopsRun,
  captureAppPage: vi.fn(),
  closeAppPage: mocks.closeAppPage,
  closeDraftPages: mocks.closeDraftPages,
  closeStaffPagesOfOtherAccounts: mocks.closeStaffPagesOfOtherAccounts,
  hideAppPage: vi.fn(),
  noteAppPageRunning: mocks.noteAppPageRunning,
  noteAppPageRuns: mocks.noteAppPageRuns,
  askPageToStopRun: mocks.askPageToStopRun,
  onReportedRunsChanged: (listener: (windowKey: number) => void) => {
    mocks.reportedRunsListeners.push(listener)
    return () => {}
  },
  reportedRunPages: () => mocks.reportedRunPages,
  showAppPage: vi.fn(),
  tellPanelsTheListChanged: mocks.tellPanelsTheListChanged,
  titleBarApps: () => ({ running: mocks.running, ready: mocks.ready })
}))
vi.mock('../../apps/hiddenApps', () => ({
  draftForHiddenApp: mocks.draftForHiddenApp,
  hubPageForHiddenApp: mocks.hubPageForHiddenApp,
  forgetHiddenApps: mocks.forgetHiddenApps,
  listHiddenApps: mocks.listHiddenApps,
  NO_HIDDEN_APPS: { apps: [] },
  pictureForHiddenApp: (id: string) =>
    id === 'explore-worlds' ? 'data:image/png;base64,AA==' : null
}))
vi.mock('../../apps/appsPages', () => ({ isAppsPageSender: () => mocks.isAppsPage }))
vi.mock('../../apps/appsCatalog', () => ({
  listApps: mocks.listApps,
  pictureForListedApp: (id: string) =>
    id === 'remove-background' ? 'https://comfy.org/rb.webp' : null
}))
vi.mock('../../apps/localBuild', () => ({ usableLocalBuilds: mocks.usableLocalBuilds }))
vi.mock('../../apps/localComfy', () => ({ pageBuildId: mocks.pageBuildId }))
vi.mock('../../host/registry', () => ({
  isPanelSender: () => mocks.isPanel,
  findEntryByTitleBarSender: () => mocks.titleBarEntry
}))
vi.mock('../../popups/titlePopup', () => ({
  isGlobalSettingsSender: () => mocks.isGlobalSettings,
  closeRunsPopup: mocks.closeRunsPopup,
  isRunsPopupOpen: () => mocks.runsPopupOpen,
  openRunningAppsMenu: mocks.openRunningAppsMenu,
  openRunsPopup: mocks.openRunsPopup,
  refreshRunsPopup: mocks.refreshRunsPopup,
  runsPopupWindowKey: () => mocks.runsPopupWindowKey,
  titlePopupOpens: (windowKey: number) => mocks.popupOpens.get(windowKey) ?? 0
}))
vi.mock('../../apps/draftApps', () => ({
  currentDrafts: mocks.currentDrafts,
  draftCards: mocks.draftCards
}))
vi.mock('../../apps/draftLinks', () => ({
  acceptDraft: mocks.acceptDraft,
  canPasteDrafts: mocks.canPasteDrafts,
  draftsStillAllowed: mocks.draftsStillAllowed,
  openPastedDraft: mocks.openPastedDraft,
  openStaffDraft: mocks.openStaffDraft
}))
vi.mock('../telemetry', () => ({ sendSurveyResponse: mocks.sendSurveyResponse }))
vi.mock('../openExternal', () => ({ tryOpenExternalUrl: mocks.tryOpenExternalUrl }))

import { cloudAuthEvents } from '../cloudAuthEvents'
import { registerAppsHandlers } from './registerAppsHandlers'
import { OPEN_RUNNING_APP_CHANNEL } from '@comfyorg/desktop-host-contract/src/types/ipc'

const SURVEY_ID = '01a2343d-1c38-0000-a548-a72573a062c2'
const APP_ANSWER = '$survey_response_77137191-24e3-48d7-aeed-763e74313f21'
const REQUEST = {
  usage: 'building',
  team: 'aiStudio',
  teamOther: '',
  app: '  An app that colors line art  '
}

function sentProperties(): Record<string, unknown> | undefined {
  return mocks.sendSurveyResponse.mock.calls[0]?.[0]
}

function sendRequest(request: unknown): Promise<unknown> {
  const handler = mocks.handlers.get('apps:send-request')
  if (!handler) throw new Error('No handler for apps:send-request')
  return Promise.resolve(handler({ sender: {} }, request))
}

describe('apps:send-request', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.isPanel = true
    cloudAuthEvents.removeAllListeners()
    mocks.sendSurveyResponse.mockResolvedValue(true)
    registerAppsHandlers()
  })

  it('sends the three answers to the app request survey', async () => {
    expect(await sendRequest(REQUEST)).toBe(true)

    expect(mocks.sendSurveyResponse).toHaveBeenCalledOnce()
    expect(sentProperties()).toMatchObject({
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel',
      $survey_id: SURVEY_ID,
      $survey_completed: true,
      '$survey_response_ea390e65-0dda-447a-a5e8-4ba88bb4c4a9':
        'Building products or tools on top of ComfyUI',
      '$survey_response_e7b133fb-2a15-475e-a585-3c9ab8079214':
        'AI-first studio or startup (building tools or making content)',
      [APP_ANSWER]: 'An app that colors line art',
      q1_usage: 'work'
    })
  })

  it('gives each send its own submission id', async () => {
    await sendRequest(REQUEST)
    await sendRequest(REQUEST)

    const [first, second] = mocks.sendSurveyResponse.mock.calls.map(
      ([properties]) => properties.$survey_submission_id
    )
    expect(first).toEqual(expect.any(String))
    expect(second).toEqual(expect.any(String))
    expect(first).not.toBe(second)
  })

  it('sends a plain text request from an older Apps page as the app answer', async () => {
    expect(await sendRequest('  An app that colors line art  ')).toBe(true)

    expect(sentProperties()).toMatchObject({
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel',
      $survey_id: SURVEY_ID,
      [APP_ANSWER]: 'An app that colors line art'
    })
  })

  it('reports that PostHog did not take the answer', async () => {
    mocks.sendSurveyResponse.mockResolvedValue(false)

    expect(await sendRequest(REQUEST)).toBe(false)
  })

  it.each([
    ['an empty string', ''],
    ['only spaces', '   \n\t'],
    ['a number', 42],
    ['an empty app', { ...REQUEST, app: ' ' }],
    ['an unknown usage', { ...REQUEST, usage: 'hobby' }],
    ['nothing', undefined]
  ])('returns false and sends nothing for %s', async (_label, request) => {
    expect(await sendRequest(request)).toBe(false)

    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
  })

  it('ignores requests from outside the Desktop panel', async () => {
    mocks.isPanel = false

    expect(await sendRequest(REQUEST)).toBe(false)
    expect(mocks.sendSurveyResponse).not.toHaveBeenCalled()
  })
})

describe('pasting a draft app address in Desktop settings', () => {
  function call(channel: string, ...args: unknown[]): Promise<unknown> {
    const handler = mocks.handlers.get(channel)
    if (!handler) throw new Error(`No handler for ${channel}`)
    return Promise.resolve(handler({ sender: {} }, ...args))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.isGlobalSettings = true
    cloudAuthEvents.removeAllListeners()
    registerAppsHandlers()
  })

  it('tells Desktop settings whether it takes a pasted address', async () => {
    expect(await call('apps:can-paste-draft')).toBe(true)
  })

  it('opens the pasted address through the draft link checks', async () => {
    const address = 'http://localhost:4321/apps/depth-swap/'
    expect(await call('apps:open-pasted-draft', address)).toEqual({ kind: 'asked' })
    expect(mocks.openPastedDraft).toHaveBeenCalledExactlyOnceWith(address)
  })

  it('answers nothing to a page other than Desktop settings', async () => {
    mocks.isGlobalSettings = false

    expect(await call('apps:can-paste-draft')).toBe(false)
    expect(await call('apps:open-pasted-draft', 'http://localhost:4321/apps/x/')).toBeNull()
    expect(mocks.canPasteDrafts).not.toHaveBeenCalled()
    expect(mocks.openPastedDraft).not.toHaveBeenCalled()
  })
})

describe('listing apps for the panel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.isPanel = true
    cloudAuthEvents.removeAllListeners()
    registerAppsHandlers()
  })

  it('lists the drafts open when the catalog answers, not when the panel asked', async () => {
    const dropped = { id: 'draft-dropped', title: 'Dropped' }
    const listed = { id: 'remove-background', title: 'Remove Background' }
    let answerCatalog: (apps: unknown[]) => void = () => {}
    mocks.draftCards.mockReturnValue([dropped])
    mocks.listApps.mockReturnValueOnce(
      new Promise<unknown[]>((resolve) => {
        answerCatalog = resolve
      })
    )

    const answer = Promise.resolve(mocks.handlers.get('apps:list')?.({ sender: {} }))
    await settle()
    mocks.draftCards.mockReturnValue([])
    answerCatalog([listed])

    expect(await answer).toEqual([listed])
  })
})

describe('listing hidden apps for the panel', () => {
  const HIDDEN = { apps: [{ id: 'explore-worlds', title: 'Explore Worlds' }] }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.isPanel = true
    cloudAuthEvents.removeAllListeners()
    mocks.listHiddenApps.mockResolvedValue(HIDDEN)
    registerAppsHandlers()
  })

  it('hands the panel the hidden apps of the signed-in staff account', async () => {
    expect(await mocks.handlers.get('apps:list-hidden')?.({ sender: {} })).toEqual(HIDDEN)
  })

  it('lists no hidden apps, and asks nothing, for a page other than the panel', async () => {
    mocks.isPanel = false

    expect(await mocks.handlers.get('apps:list-hidden')?.({ sender: {} })).toEqual({ apps: [] })
    expect(mocks.listHiddenApps).not.toHaveBeenCalled()
  })

  it('lists no hidden apps when reading them fails', async () => {
    mocks.listHiddenApps.mockRejectedValueOnce(new Error('offline'))

    expect(await mocks.handlers.get('apps:list-hidden')?.({ sender: {} })).toEqual({ apps: [] })
  })

  it('forgets the hidden apps on any Cloud account change and tells the panels to list again', () => {
    cloudAuthEvents.emit('changed')

    expect(mocks.forgetHiddenApps).toHaveBeenCalledOnce()
    expect(mocks.tellPanelsTheListChanged).toHaveBeenCalledOnce()
    expect(mocks.forgetHiddenApps.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.tellPanelsTheListChanged.mock.invocationCallOrder[0]!
    )
  })

  it('closes the hidden apps the last account opened on any Cloud account change', () => {
    cloudAuthEvents.emit('changed')

    expect(mocks.closeStaffPagesOfOtherAccounts).toHaveBeenCalledOnce()
    expect(mocks.closeStaffPagesOfOtherAccounts.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.forgetHiddenApps.mock.invocationCallOrder[0]!
    )
  })
})

describe('opening a hidden app that has no page on comfy.org', () => {
  const DRAFT = {
    origin: 'https://comfy-website-preview-pr-445.vercel.app',
    path: '/apps/compose-scene/desktop.html',
    slug: 'compose-scene',
    pr: 445,
    mount: '/'
  }
  const QUESTION = { kind: 'ask', appId: 'draft-pr445-compose-scene-0a1b2c3d', token: 't' }

  function call(channel: string, ...args: unknown[]): Promise<unknown> {
    const handler = mocks.handlers.get(channel)
    if (!handler) throw new Error(`No handler for ${channel}`)
    return Promise.resolve(handler({ sender: {} }, ...args))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.isPanel = true
    cloudAuthEvents.removeAllListeners()
    registerAppsHandlers()
  })

  it("asks about the app's draft page through the draft app checks", async () => {
    mocks.draftForHiddenApp.mockReturnValueOnce(DRAFT)
    mocks.openStaffDraft.mockResolvedValueOnce(QUESTION)

    expect(await call('apps:open-hidden-draft', 'compose-scene')).toEqual(QUESTION)
    expect(mocks.draftForHiddenApp).toHaveBeenCalledExactlyOnceWith('compose-scene')
    expect(mocks.openStaffDraft).toHaveBeenCalledExactlyOnceWith(DRAFT)
  })

  it('asks nothing for an app with no draft page', async () => {
    expect(await call('apps:open-hidden-draft', 'relight')).toBeNull()
    expect(mocks.openStaffDraft).not.toHaveBeenCalled()
  })

  it("opens a Hub-only app's Hub page in the browser", async () => {
    mocks.hubPageForHiddenApp.mockResolvedValueOnce('https://comfy.org/hub/apps/reshoot/')

    expect(await call('apps:open-hidden-hub-page', 'reshoot')).toBe(true)
    expect(mocks.hubPageForHiddenApp).toHaveBeenCalledExactlyOnceWith('reshoot')
    expect(mocks.tryOpenExternalUrl).toHaveBeenCalledExactlyOnceWith(
      'https://comfy.org/hub/apps/reshoot/?utm_source=comfy_desktop&utm_medium=product&utm_campaign=hidden_apps_hub_page'
    )
  })

  it('opens no browser for an app with no Hub page, or when finding it fails', async () => {
    expect(await call('apps:open-hidden-hub-page', 'relight')).toBe(false)
    mocks.hubPageForHiddenApp.mockRejectedValueOnce(new Error('offline'))
    expect(await call('apps:open-hidden-hub-page', 'reshoot')).toBe(false)
    expect(mocks.tryOpenExternalUrl).not.toHaveBeenCalled()
  })

  it('answers nothing to a page other than the panel', async () => {
    mocks.isPanel = false
    mocks.draftForHiddenApp.mockReturnValue(DRAFT)
    mocks.hubPageForHiddenApp.mockResolvedValue('https://comfy.org/hub/apps/reshoot/')

    expect(await call('apps:open-hidden-draft', 'compose-scene')).toBeNull()
    expect(await call('apps:open-hidden-hub-page', 'reshoot')).toBe(false)
    expect(mocks.draftForHiddenApp).not.toHaveBeenCalled()
    expect(mocks.hubPageForHiddenApp).not.toHaveBeenCalled()
    expect(mocks.tryOpenExternalUrl).not.toHaveBeenCalled()
    mocks.draftForHiddenApp.mockReset().mockReturnValue(null)
    mocks.hubPageForHiddenApp.mockReset().mockResolvedValue(null)
  })
})

describe('accepting a draft app', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    cloudAuthEvents.removeAllListeners()
    registerAppsHandlers()
  })

  it('passes the token of the question the person answered', async () => {
    const sender = { id: 'panel' }
    await mocks.handlers.get('apps:accept-draft')?.({ sender }, 'question-1')

    expect(mocks.acceptDraft).toHaveBeenCalledExactlyOnceWith(sender, 'question-1')
  })
})

function laterAnswer(): { promise: Promise<boolean>; resolve: (allowed: boolean) => void } {
  let resolve: (allowed: boolean) => void = () => {}
  const promise = new Promise<boolean>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('a Cloud account change', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.currentDrafts.mockReset().mockReturnValue([])
    mocks.draftsStillAllowed.mockReset().mockResolvedValue(true)
    mocks.handlers.clear()
    cloudAuthEvents.removeAllListeners()
    registerAppsHandlers()
  })

  it('closes every draft app once they are no longer allowed, so the next account is asked again', async () => {
    const drafts = [{ id: 'draft-a' }, { id: 'draft-b' }]
    mocks.currentDrafts.mockReturnValueOnce(drafts)
    mocks.draftsStillAllowed.mockResolvedValueOnce(false)

    cloudAuthEvents.emit('changed')
    await vi.waitFor(() => expect(mocks.closeDraftPages).toHaveBeenCalledTimes(1))

    expect(mocks.draftsStillAllowed).toHaveBeenCalledOnce()
    expect(mocks.closeDraftPages).toHaveBeenCalledWith(drafts)
  })

  it('closes only the drafts it checked, not one opened while it was checking', async () => {
    const checked = { id: 'draft-old-account' }
    const opened = { id: 'draft-new-account' }
    const answer = laterAnswer()
    mocks.currentDrafts.mockReturnValueOnce([checked]).mockReturnValueOnce([checked, opened])
    mocks.draftsStillAllowed.mockReturnValueOnce(answer.promise)

    cloudAuthEvents.emit('changed')
    answer.resolve(false)
    await vi.waitFor(() => expect(mocks.closeDraftPages).toHaveBeenCalledTimes(1))

    expect(mocks.closeDraftPages).toHaveBeenCalledWith([checked])
  })

  it('drops the answer of a check that a later account change replaced', async () => {
    const stale = laterAnswer()
    mocks.currentDrafts.mockReturnValueOnce([{ id: 'draft-old-account' }])
    mocks.currentDrafts.mockReturnValueOnce([{ id: 'draft-new-account' }])
    mocks.draftsStillAllowed.mockReturnValueOnce(stale.promise)
    mocks.draftsStillAllowed.mockResolvedValueOnce(true)

    cloudAuthEvents.emit('changed')
    cloudAuthEvents.emit('changed')
    await settle()
    stale.resolve(false)
    await settle()

    expect(mocks.draftsStillAllowed).toHaveBeenCalledTimes(2)
    expect(mocks.closeDraftPages).not.toHaveBeenCalled()
  })

  it('closes the drafts the latest account change found no longer allowed', async () => {
    const stale = laterAnswer()
    const latest = [{ id: 'draft-old-account' }, { id: 'draft-opened-before-the-change' }]
    mocks.currentDrafts.mockReturnValueOnce([{ id: 'draft-old-account' }])
    mocks.currentDrafts.mockReturnValueOnce(latest)
    mocks.draftsStillAllowed.mockReturnValueOnce(stale.promise)
    mocks.draftsStillAllowed.mockResolvedValueOnce(false)

    cloudAuthEvents.emit('changed')
    cloudAuthEvents.emit('changed')
    await vi.waitFor(() => expect(mocks.closeDraftPages).toHaveBeenCalledTimes(1))
    stale.resolve(false)
    await settle()

    expect(mocks.closeDraftPages).toHaveBeenCalledExactlyOnceWith(latest)
  })

  it('closes every draft app when Desktop cannot tell whether they are still allowed', async () => {
    mocks.draftsStillAllowed.mockRejectedValueOnce(new Error('offline'))

    cloudAuthEvents.emit('changed')

    await vi.waitFor(() => expect(mocks.closeDraftPages).toHaveBeenCalledTimes(1))
  })

  it('keeps an open draft while it is still allowed, as after a failed workspace switch', async () => {
    mocks.draftsStillAllowed.mockResolvedValueOnce(true)

    cloudAuthEvents.emit('changed')
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(mocks.draftsStillAllowed).toHaveBeenCalledOnce()

    expect(mocks.closeDraftPages).not.toHaveBeenCalled()
  })
})

describe('runs of apps kept open', () => {
  const panelSend = vi.fn()
  const hostWindow = { isDestroyed: () => false }
  const REMOVE_BACKGROUND = { id: 'remove-background', title: 'Remove Background' }
  const HDR = { id: 'sdr-to-hdr', title: 'SDR to HDR' }
  const UPSCALE = { id: 'upscale', title: 'Upscale' }
  const RELIGHT = { id: 'relight', title: 'Relight' }

  function listener(channel: string): Handler {
    const handler = mocks.listeners.get(channel)
    if (!handler) throw new Error(`No listener for ${channel}`)
    return handler
  }

  function clickRunningApps(anchor: unknown = { x: 812.4, y: 36 }): void {
    void listener('comfy-titlebar:click-running-apps')({ sender: {} }, { anchor })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.listeners.clear()
    cloudAuthEvents.removeAllListeners()
    mocks.isPanel = true
    mocks.isAppsPage = true
    mocks.running = []
    mocks.ready = []
    mocks.reportedRunPages = []
    mocks.reportedRunsListeners = []
    mocks.runsPopupOpen = false
    mocks.runsPopupWindowKey = null
    mocks.popupOpens.clear()
    mocks.titleBarEntry = {
      id: 7,
      entry: {
        window: hostWindow,
        panelView: { webContents: { send: panelSend, isDestroyed: () => false } }
      }
    }
    registerAppsHandlers()
  })

  it('hands the panel the runs of its window', async () => {
    const handler = mocks.handlers.get('apps:get-runs')

    expect(await handler?.({ sender: {} })).toEqual([
      { appId: 'remove-background', running: true, finished: false }
    ])
    mocks.isPanel = false
    expect(await handler?.({ sender: {} })).toEqual([])
  })

  it('asks the page host whether opening an app stops a run, for the panel only', async () => {
    const handler = mocks.handlers.get('apps:switch-stops-run')
    const sender = {}

    expect(await handler?.({ sender }, 'sdr-to-hdr')).toEqual({
      appTitle: 'Remove Background',
      otherRuns: 3
    })
    expect(mocks.appSwitchStopsRun).toHaveBeenCalledWith(sender, 'sdr-to-hdr')
    mocks.isPanel = false
    expect(await handler?.({ sender }, 'sdr-to-hdr')).toBeNull()
  })

  it('closes an app page when the panel says go back to all apps, for the panel only', () => {
    const sender = {}

    listener('apps:close-page')({ sender }, 'depth-swap')
    expect(mocks.closeAppPage).toHaveBeenCalledWith(sender, 'depth-swap')

    mocks.isPanel = false
    listener('apps:close-page')({ sender }, 'depth-swap')
    expect(mocks.closeAppPage).toHaveBeenCalledTimes(1)
  })

  it('takes a run report only from an app page', () => {
    const sender = {}
    listener('apps-page:running')({ sender, senderFrame: {} }, true)
    expect(mocks.noteAppPageRunning).toHaveBeenCalledExactlyOnceWith(sender, true)

    mocks.isAppsPage = false
    listener('apps-page:running')({ sender, senderFrame: {} }, false)
    expect(mocks.noteAppPageRunning).toHaveBeenCalledTimes(1)
  })

  it('opens the one running app when its title bar indicator is clicked', () => {
    mocks.running = [REMOVE_BACKGROUND]

    clickRunningApps()

    expect(panelSend).toHaveBeenCalledExactlyOnceWith(
      OPEN_RUNNING_APP_CHANNEL,
      REMOVE_BACKGROUND.id
    )
    expect(mocks.openRunningAppsMenu).not.toHaveBeenCalled()
  })

  it('lists two or more running apps with their pictures in the title bar menu', () => {
    mocks.running = [REMOVE_BACKGROUND, HDR]

    clickRunningApps()

    expect(mocks.openRunningAppsMenu).toHaveBeenCalledExactlyOnceWith(
      7,
      [
        { ...REMOVE_BACKGROUND, picture: 'https://comfy.org/rb.webp', state: 'running' },
        { ...HDR, picture: null, state: 'running' }
      ],
      { x: 812, y: 36 }
    )
    expect(panelSend).not.toHaveBeenCalled()
  })

  it('pictures a running hidden app in the title bar menu with its still', () => {
    const WORLDS = { id: 'explore-worlds', title: 'Explore Worlds' }
    mocks.running = [REMOVE_BACKGROUND, WORLDS]

    clickRunningApps()

    expect(mocks.openRunningAppsMenu.mock.lastCall?.[1]).toEqual([
      { ...REMOVE_BACKGROUND, picture: 'https://comfy.org/rb.webp', state: 'running' },
      { ...WORLDS, picture: 'data:image/png;base64,AA==', state: 'running' }
    ])
  })

  it('opens the one app whose run ended, and lists ready apps after running ones', () => {
    mocks.ready = [HDR]
    clickRunningApps()
    expect(panelSend).toHaveBeenCalledExactlyOnceWith(OPEN_RUNNING_APP_CHANNEL, HDR.id)

    mocks.running = [REMOVE_BACKGROUND]
    clickRunningApps()
    expect(mocks.openRunningAppsMenu.mock.lastCall?.[1]).toEqual([
      { ...REMOVE_BACKGROUND, picture: 'https://comfy.org/rb.webp', state: 'running' },
      { ...HDR, picture: null, state: 'ready' }
    ])
  })

  it('passes Stop on to the app page only from an open run overview', () => {
    listener('comfy-titlepopup:stop-run')({ sender: {} }, 4, 'r1')
    expect(mocks.askPageToStopRun).not.toHaveBeenCalled()

    mocks.runsPopupWindowKey = 7
    listener('comfy-titlepopup:stop-run')({ sender: {} }, 4, 'r1')

    expect(mocks.askPageToStopRun).toHaveBeenCalledExactlyOnceWith(7, 4, 'r1')
  })

  it('takes a run list only from an app page', () => {
    const sender = {}
    const runs = [{ id: 'a', where: 'cloud', state: 'running' }]
    listener('apps-page:runs')({ sender, senderFrame: {} }, runs)
    expect(mocks.noteAppPageRuns).toHaveBeenCalledExactlyOnceWith(sender, runs)

    mocks.isAppsPage = false
    listener('apps-page:runs')({ sender, senderFrame: {} }, runs)
    expect(mocks.noteAppPageRuns).toHaveBeenCalledTimes(1)
  })

  describe('when app pages report their runs', () => {
    const CLOUD_RUN = {
      id: 'c1',
      lifeId: 4,
      where: 'cloud',
      state: 'running',
      step: 'Swapping the face'
    }
    const LOCAL_RUN = { id: 'l1', lifeId: 5, where: 'local', state: 'queued', ahead: 1 }

    beforeEach(() => {
      mocks.running = [REMOVE_BACKGROUND, HDR]
      mocks.reportedRunPages = [
        {
          ...REMOVE_BACKGROUND,
          appId: REMOVE_BACKGROUND.id,
          page: {},
          runs: [CLOUD_RUN, LOCAL_RUN]
        },
        { ...HDR, appId: HDR.id, page: {}, runs: [] }
      ]
    })

    it('opens the run overview with each run, its app and the build it runs on', async () => {
      clickRunningApps()

      await vi.waitFor(() => expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1))
      const app = {
        appId: REMOVE_BACKGROUND.id,
        appTitle: REMOVE_BACKGROUND.title,
        picture: 'https://comfy.org/rb.webp'
      }
      expect(mocks.openRunsPopup).toHaveBeenCalledWith(
        7,
        {
          runs: [
            { ...CLOUD_RUN, ...app, buildId: null, buildName: null },
            { ...LOCAL_RUN, ...app, buildId: 'build-1', buildName: 'My ComfyUI' }
          ],
          apps: [{ ...HDR, picture: null, state: 'running' }]
        },
        { x: 812, y: 36 }
      )
      expect(mocks.openRunningAppsMenu).not.toHaveBeenCalled()
      expect(panelSend).not.toHaveBeenCalled()
    })

    it('lists the open apps that send no run list next to the runs', async () => {
      mocks.running = [REMOVE_BACKGROUND, HDR, UPSCALE]
      mocks.ready = [RELIGHT]

      clickRunningApps()

      await vi.waitFor(() => expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1))
      expect(mocks.openRunsPopup.mock.lastCall?.[1].apps).toEqual([
        { ...HDR, picture: null, state: 'running' },
        { ...UPSCALE, picture: null, state: 'running' },
        { ...RELIGHT, picture: null, state: 'ready' }
      ])
    })

    it('opens the overview once for a second click while the first is still opening', async () => {
      clickRunningApps()
      clickRunningApps()

      await vi.waitFor(() => expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1))
      await Promise.resolve()
      expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1)
      expect(mocks.usableLocalBuilds).toHaveBeenCalledTimes(1)
    })

    it('does not open the overview over a pop-up that opened while it was looking up builds', async () => {
      mocks.usableLocalBuilds.mockImplementationOnce(async () => {
        mocks.popupOpens.set(7, 1)
        return [{ id: 'build-1', name: 'My ComfyUI' }]
      })

      clickRunningApps()

      await vi.waitFor(() => expect(mocks.usableLocalBuilds).toHaveBeenCalledTimes(1))
      await new Promise((done) => setTimeout(done, 0))
      expect(mocks.openRunsPopup).not.toHaveBeenCalled()
    })

    it('still opens the overview when a pop-up opens in another window meanwhile', async () => {
      mocks.usableLocalBuilds.mockImplementationOnce(async () => {
        mocks.popupOpens.set(8, 1)
        return [{ id: 'build-1', name: 'My ComfyUI' }]
      })

      clickRunningApps()

      await vi.waitFor(() => expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1))
    })

    it('does not open an empty overview when the last app closes while it looks up builds', async () => {
      mocks.usableLocalBuilds.mockImplementationOnce(async () => {
        mocks.reportedRunPages = []
        mocks.running = []
        return [{ id: 'build-1', name: 'My ComfyUI' }]
      })

      clickRunningApps()

      await vi.waitFor(() => expect(mocks.usableLocalBuilds).toHaveBeenCalledTimes(1))
      await new Promise((done) => setTimeout(done, 0))
      expect(mocks.openRunsPopup).not.toHaveBeenCalled()
    })

    it('keeps the apps menu while no page has a run in its list', () => {
      mocks.reportedRunPages = [{ ...HDR, appId: HDR.id, page: {}, runs: [] }]

      clickRunningApps()

      expect(mocks.openRunningAppsMenu).toHaveBeenCalledTimes(1)
      expect(mocks.openRunsPopup).not.toHaveBeenCalled()
    })

    it('refreshes the open run overview when a page reports again, and only then', async () => {
      const [changed] = mocks.reportedRunsListeners
      changed?.(7)
      expect(mocks.refreshRunsPopup).not.toHaveBeenCalled()

      clickRunningApps()
      await vi.waitFor(() => expect(mocks.openRunsPopup).toHaveBeenCalledTimes(1))
      mocks.runsPopupOpen = true
      changed?.(7)

      expect(mocks.refreshRunsPopup).toHaveBeenCalledTimes(1)
      expect(mocks.refreshRunsPopup.mock.lastCall?.[0]).toBe(7)
      expect(mocks.refreshRunsPopup.mock.lastCall?.[1].runs).toHaveLength(2)
      expect(mocks.refreshRunsPopup.mock.lastCall?.[1].runs[1].buildName).toBe('My ComfyUI')
      expect(mocks.usableLocalBuilds).toHaveBeenCalledTimes(1)
    })

    it('closes the open run overview once nothing is left to list', () => {
      const [changed] = mocks.reportedRunsListeners
      mocks.runsPopupOpen = true
      mocks.running = []
      mocks.reportedRunPages = [{ ...HDR, appId: HDR.id, page: {}, runs: [] }]

      changed?.(7)

      expect(mocks.closeRunsPopup).toHaveBeenCalledWith(7)
      expect(mocks.refreshRunsPopup).not.toHaveBeenCalled()
    })
  })

  it('does nothing for a click from outside a title bar, or with nothing running', () => {
    clickRunningApps()
    mocks.running = [REMOVE_BACKGROUND]
    mocks.titleBarEntry = null
    clickRunningApps()

    expect(panelSend).not.toHaveBeenCalled()
  })
})
