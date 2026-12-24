import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  captureVerifiedProactiveGreeting: vi.fn(),
  canEnrollProactiveGreeting: vi.fn(() => true),
  canCaptureVerifiedProactiveGreeting: vi.fn(() => true),
  enrollProactiveGreeting: vi.fn(() => true),
  getProactiveGreetingActor: vi.fn<() => string | null>(() => null),
  getProactiveGreetingConsentRevision: vi.fn<() => number | null>(() => 1),
  getUnverifiedLocalFirebaseSignInReport: vi.fn(),
  getFirebaseIdentityConsensus: vi.fn<() => { status: string; userId?: string }>(() => ({
    status: 'unknown'
  })),
  observeFirebaseIdentityConsensus: vi.fn(),
  lookupAccount: vi.fn(),
  observeProactiveGreetingAdmissionChanged: vi.fn(),
  captureExceptionAndForward: vi.fn((_error: unknown, _properties: unknown) => true),
  findEntryByComfySender: vi.fn(),
  comfyWindows: new Map(),
  getConsentState: vi.fn(() => 'granted'),
  getOpsFlagResult: vi.fn(),
  getVersion: vi.fn(() => '1.2.5-beta.1'),
  getFlag: vi.fn(),
  handle: vi.fn(),
  on: vi.fn(),
  recordExposure: vi.fn(),
  reportFirebaseAuthState: vi.fn(),
  viewsReportingFirebaseUser: vi.fn((): unknown[] => []),
  registerPersonProperties: vi.fn(),
  markTelemetryRelayTargetReady: vi.fn(),
  relayRunImageOutput: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getVersion: mocks.getVersion },
  ipcMain: {
    handle: mocks.handle,
    on: mocks.on
  }
}))

vi.mock('../../host/registry', () => ({
  findEntryByComfySender: mocks.findEntryByComfySender,
  comfyWindows: mocks.comfyWindows,
  findEntryByTitleBarSender: (sender: unknown) => (sender === TITLE_BAR ? { id: 9 } : null),
  isPanelSender: (sender: unknown) => sender === PANEL
}))

vi.mock('../../apps/appsPages', () => ({ isAppsPageSender: () => false }))
vi.mock('../embeddedSession', () => ({ isTrustedSender: () => false }))
vi.mock('../logsPopoutWindow', () => ({ findLogsPopoutInstallationIdBySender: () => null }))

vi.mock('../telemetry', () => ({
  asDeployment: (v: unknown) => (v === 'local' || v === 'cloud' || v === 'remote' ? v : null),
  getConsentState: mocks.getConsentState,
  getOpsFlagResult: mocks.getOpsFlagResult,
  emit: mocks.capture,
  captureVerifiedProactiveGreeting: mocks.captureVerifiedProactiveGreeting,
  canEnrollProactiveGreeting: mocks.canEnrollProactiveGreeting,
  canCaptureVerifiedProactiveGreeting: mocks.canCaptureVerifiedProactiveGreeting,
  enrollProactiveGreeting: mocks.enrollProactiveGreeting,
  getProactiveGreetingActor: mocks.getProactiveGreetingActor,
  getProactiveGreetingConsentRevision: mocks.getProactiveGreetingConsentRevision,
  observeProactiveGreetingAdmissionChanged: mocks.observeProactiveGreetingAdmissionChanged,
  captureExceptionAndForward: mocks.captureExceptionAndForward,
  registerPersonProperties: mocks.registerPersonProperties,
  relayRunImageOutput: mocks.relayRunImageOutput,
  markTelemetryRelayTargetReady: mocks.markTelemetryRelayTargetReady
}))

vi.mock('../firebaseAuthIdentity', () => ({
  reportFirebaseAuthState: mocks.reportFirebaseAuthState,
  viewsReportingFirebaseUser: mocks.viewsReportingFirebaseUser,
  getUnverifiedLocalFirebaseSignInReport: mocks.getUnverifiedLocalFirebaseSignInReport,
  getFirebaseIdentityConsensus: mocks.getFirebaseIdentityConsensus,
  observeFirebaseIdentityConsensus: mocks.observeFirebaseIdentityConsensus
}))

vi.mock('../../auth/desktopLoginCode/customTokenSignIn', () => ({
  lookupAccount: mocks.lookupAccount
}))

vi.mock('../experiments', () => ({
  getFlag: mocks.getFlag,
  recordExposure: mocks.recordExposure
}))

import { registerTelemetryHandlers } from './registerTelemetryHandlers'

type IpcListener = (_event: unknown, payload: unknown) => void
type PageEvent = { sender: unknown; senderFrame: unknown }

const PANEL = { mainFrame: { processId: 8, routingId: 2, url: 'file:///panel.html' } }
const TITLE_BAR = { mainFrame: { processId: 9, routingId: 3, url: 'file:///comfyTitleBar.html' } }
const FROM_TITLE_BAR: PageEvent = { sender: TITLE_BAR, senderFrame: TITLE_BAR.mainFrame }
const FROM_PANEL: PageEvent = { sender: PANEL, senderFrame: PANEL.mainFrame }
const INSTALL_URL = 'http://127.0.0.1:8188'
const NO_SENDER = { sender: {}, senderFrame: null }

function installOf(sender: unknown): unknown {
  return (sender as { install?: unknown } | null)?.install ?? null
}

function installPageEvent(install: Record<string, unknown> = {}): PageEvent {
  return identityEvent(`${INSTALL_URL}/`, true, false, {
    installationId: 'inst-1',
    comfyUrl: INSTALL_URL,
    ...install
  })
}

function listener(channel: string): IpcListener {
  const call = mocks.on.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  return call![1] as IpcListener
}

function handler<Result = boolean>(
  channel: string
): (event: unknown, payload: unknown, token?: unknown) => Result {
  const call = mocks.handle.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  return call![1]
}

const getAdmission = () => handler<Promise<string>>('telemetry:get-proactive-greeting-admission')

const experimentProperties = {
  proactive_greeting_user_id: 'user-a',
  proactive_greeting_workspace_id: 'workspace-a',
  proactive_greeting_group_key: '["user-a","workspace-a"]',
  proactive_greeting_variant: 'generic',
  canvas_state: 'workflow',
  copy_locale: 'en'
}

const standaloneHost = {
  installationId: 'i',
  sourceCategory: 'local',
  sourceId: 'standalone',
  comfyUrl: 'http://127.0.0.1:8000/'
}

function identityEvent(
  url: string,
  mainFrame: boolean = true,
  equivalentWrapper: boolean = false,
  install: Record<string, unknown> = { installationId: 'inst-1', comfyUrl: url }
): PageEvent {
  const senderMainFrame = { url, processId: 100, routingId: 200 }
  const sender = {
    mainFrame: senderMainFrame,
    getURL: () => url,
    isDestroyed: () => false,
    send: vi.fn(),
    install
  }
  return {
    sender,
    senderFrame: mainFrame
      ? equivalentWrapper
        ? { ...senderMainFrame }
        : senderMainFrame
      : { url, processId: 101, routingId: 201 }
  }
}

describe('registerTelemetryHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.comfyWindows.clear()
    mocks.getProactiveGreetingActor.mockReturnValue(null)
    mocks.getProactiveGreetingConsentRevision.mockReturnValue(1)
    mocks.getUnverifiedLocalFirebaseSignInReport.mockReset().mockReturnValue(null)
    mocks.getFirebaseIdentityConsensus.mockReturnValue({ status: 'unknown' })
    mocks.lookupAccount.mockReset()
    mocks.findEntryByComfySender.mockReset()
    mocks.findEntryByComfySender.mockImplementation(installOf)
    registerTelemetryHandlers()
  })

  it('admits flat pair attribution only from the main frame of its authenticated hosted view', () => {
    const event = identityEvent('https://cloud.comfy.org/') as { sender: unknown }
    const properties = experimentProperties
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'i',
      sourceCategory: 'cloud',
      comfyUrl: 'https://cloud.comfy.org/'
    })
    mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    listener('telemetry:capture')(event, { event: '$experiment_exposure', properties })
    expect(mocks.capture).toHaveBeenCalledWith('$experiment_exposure', {
      ...properties,
      deployment: 'cloud',
      telemetry_origin: 'hosted_frontend'
    })
    mocks.capture.mockClear()
    mocks.viewsReportingFirebaseUser.mockReturnValue([])
    listener('telemetry:capture')(event, { event: '$experiment_exposure', properties })
    expect(mocks.capture).not.toHaveBeenCalled()
    mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    listener('telemetry:capture')(
      { ...event, senderFrame: null },
      { event: '$experiment_exposure', properties }
    )
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('rejects malformed or incomplete experiment events before the generic relay', () => {
    listener('telemetry:capture')(NO_SENDER, {
      event: '$experiment_exposure',
      properties: {
        $feature_flag: 'agent-proactive-greeting-v1'
      }
    })
    listener('telemetry:capture')(NO_SENDER, {
      event: 'app:agent_message_sent',
      properties: {
        proactive_greeting_user_id: 'user-a'
      }
    })
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('answers enrollment eligibility only for the authenticated hosted main-frame actor', async () => {
    const admission = getAdmission()
    const event = identityEvent('https://cloud.comfy.org/') as { sender: unknown }
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'i',
      sourceCategory: 'cloud',
      comfyUrl: 'https://cloud.comfy.org/'
    })
    mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    mocks.canEnrollProactiveGreeting.mockReturnValue(true)
    expect(await admission(event, 'user-a')).toBe('allowed')
    expect(await admission(event, ' user-a ')).toBe('denied')
    expect(await admission({ ...event, senderFrame: null }, 'user-a')).toBe('denied')
    mocks.canEnrollProactiveGreeting.mockReturnValue(false)
    expect(await admission(event, 'user-a')).toBe('denied')
    mocks.canEnrollProactiveGreeting.mockReturnValue(true)
    mocks.viewsReportingFirebaseUser.mockReturnValue([])
    expect(await admission(event, 'user-a', 'unused-token')).toBe('denied')
    expect(mocks.lookupAccount).not.toHaveBeenCalled()
  })

  it('returns the actual main admission result for a valid exposure with effective copy locale', () => {
    const enroll = handler('telemetry:enroll-proactive-greeting')
    const event = identityEvent('http://127.0.0.1:8000/graph') as { sender: unknown }
    mocks.findEntryByComfySender.mockReturnValue(standaloneHost)
    mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    mocks.enrollProactiveGreeting.mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect(enroll(event, experimentProperties)).toBe(false)
    expect(enroll(event, experimentProperties)).toBe(true)
    expect(mocks.enrollProactiveGreeting).toHaveBeenLastCalledWith({
      ...experimentProperties,
      deployment: 'local',
      telemetry_origin: 'hosted_frontend'
    })
    expect(enroll(event, {})).toBe(false)
    expect(enroll({ ...event, senderFrame: null }, experimentProperties)).toBe(false)
    expect(mocks.enrollProactiveGreeting).toHaveBeenCalledTimes(2)
    expect(mocks.capture).not.toHaveBeenCalled()
  })

  it('requests proof only for a consented standalone view reporting the requested Firebase UID', async () => {
    const event = identityEvent(standaloneHost.comfyUrl) as { sender: unknown }
    const report = { userId: 'user-a', origin: 'http://127.0.0.1:8000' }
    mocks.findEntryByComfySender.mockReturnValue(standaloneHost)
    mocks.viewsReportingFirebaseUser.mockReturnValue([])
    const admission = getAdmission()

    expect(await admission(event, 'user-a', 'unused-token')).toBe('denied')
    mocks.getUnverifiedLocalFirebaseSignInReport.mockReturnValue(report)
    expect(await admission(event, 'other-user', 'unused-token')).toBe('denied')
    mocks.getProactiveGreetingConsentRevision.mockReturnValue(null)
    expect(await admission(event, 'user-a', 'unused-token')).toBe('denied')
    mocks.getProactiveGreetingConsentRevision.mockReturnValue(1)
    expect(await admission(event, 'user-a')).toBe('verify-firebase')
    expect(mocks.lookupAccount).not.toHaveBeenCalled()

    mocks.lookupAccount.mockResolvedValueOnce({ localId: 'wrong-user' })
    expect(await admission(event, 'user-a', 'wrong-token')).toBe('denied')
    expect(await admission(event, 'user-a')).toBe('verify-firebase')

    mocks.lookupAccount.mockResolvedValueOnce({ localId: 'user-a' })
    expect(await admission(event, 'user-a', 'valid-token')).toBe('allowed')
    expect(await admission(event, 'user-a')).toBe('allowed')
    expect(mocks.reportFirebaseAuthState).not.toHaveBeenCalled()

    const scopedProperties = {
      ...experimentProperties,
      deployment: 'local',
      telemetry_origin: 'hosted_frontend'
    }
    expect(handler('telemetry:enroll-proactive-greeting')(event, experimentProperties)).toBe(true)
    expect(mocks.enrollProactiveGreeting).toHaveBeenCalledWith(scopedProperties, 'user-a')
    listener('telemetry:capture')(event, {
      event: 'app:agent_message_sent',
      properties: experimentProperties
    })
    expect(mocks.captureVerifiedProactiveGreeting).toHaveBeenCalledWith(
      'app:agent_message_sent',
      scopedProperties,
      'user-a'
    )
    listener('telemetry:capture')(event, { event: 'ordinary:event' })
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith('ordinary:event', {
      deployment: 'local',
      telemetry_origin: 'hosted_frontend'
    })
  })

  it.each(['new report', 'new consent revision', 'conflicting consensus'])(
    'denies a delayed proof after a %s even when the user and consent values match',
    async (change) => {
      const event = identityEvent(standaloneHost.comfyUrl)
      const report = { userId: 'user-a', origin: 'http://127.0.0.1:8000' }
      mocks.findEntryByComfySender.mockReturnValue(standaloneHost)
      mocks.viewsReportingFirebaseUser.mockReturnValue([])
      mocks.getUnverifiedLocalFirebaseSignInReport.mockReturnValue(report)
      const lookup = Promise.withResolvers<{ localId: string }>()
      mocks.lookupAccount.mockReturnValueOnce(lookup.promise)
      const result = getAdmission()(event, 'user-a', 'valid-token')
      expect(mocks.lookupAccount).toHaveBeenCalledTimes(1)
      if (change === 'new report') {
        mocks.getUnverifiedLocalFirebaseSignInReport.mockReturnValue({ ...report })
      } else if (change === 'new consent revision') {
        mocks.getProactiveGreetingConsentRevision.mockReturnValue(2)
      } else {
        mocks.getFirebaseIdentityConsensus.mockReturnValue({ status: 'conflicted' })
      }
      lookup.resolve({ localId: 'user-a' })
      expect(await result).toBe('denied')
      expect(handler('telemetry:enroll-proactive-greeting')(event, experimentProperties)).toBe(
        false
      )
    }
  )

  it('invalidates a denied probe when the first unverified Local Firebase report arrives', async () => {
    const event = identityEvent(standaloneHost.comfyUrl) as { sender: { send: unknown } }
    const report = { userId: 'user-a', origin: 'http://127.0.0.1:8000' }
    mocks.findEntryByComfySender.mockReturnValue(standaloneHost)
    mocks.viewsReportingFirebaseUser.mockReturnValue([])
    const admission = getAdmission()
    expect(await admission(event, 'user-a')).toBe('denied')
    mocks.reportFirebaseAuthState.mockImplementationOnce(() => {
      mocks.getUnverifiedLocalFirebaseSignInReport.mockReturnValue(report)
    })
    listener('telemetry:firebaseAuthState')(event, { status: 'signed_in', userId: 'user-a' })
    expect(event.sender.send).toHaveBeenCalledExactlyOnceWith(
      'telemetry:proactive-greeting-admission-changed'
    )
    expect(await admission(event, 'user-a')).toBe('verify-firebase')
    expect(mocks.lookupAccount).not.toHaveBeenCalled()
  })

  it.each([
    {
      installationId: null,
      sourceId: 'standalone',
      sourceCategory: 'local',
      comfyUrl: 'http://127.0.0.1:8000/'
    },
    {
      installationId: 'i',
      sourceId: 'portable',
      sourceCategory: 'local',
      comfyUrl: 'http://127.0.0.1:8000/'
    },
    {
      installationId: 'i',
      sourceId: 'git',
      sourceCategory: 'local',
      comfyUrl: 'http://127.0.0.1:8000/'
    },
    { installationId: 'i', sourceCategory: 'remote', comfyUrl: 'http://127.0.0.1:8000/' },
    {
      installationId: 'i',
      sourceId: 'standalone',
      sourceCategory: 'local',
      comfyUrl: 'http://127.0.0.1:9000/'
    },
    { installationId: 'i', sourceCategory: 'cloud', comfyUrl: 'http://127.0.0.1:8000/' }
  ])('denies experiment IPC from a view outside the managed host scope %j', async (entry) => {
    const event = identityEvent('http://127.0.0.1:8000/') as { sender: unknown }
    mocks.findEntryByComfySender.mockReturnValue(entry)
    mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    expect(await getAdmission()(event, 'user-a', 'unused-token')).toBe('denied')
    expect(handler('telemetry:enroll-proactive-greeting')(event, experimentProperties)).toBe(false)
    listener('telemetry:capture')(event, {
      event: '$experiment_exposure',
      properties: experimentProperties
    })
    expect(mocks.enrollProactiveGreeting).not.toHaveBeenCalled()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.lookupAccount).not.toHaveBeenCalled()
  })

  it('invalidates supported hosted views after main admission or view identity changes', async () => {
    const url = 'https://cloud.comfy.org/'
    const event = identityEvent(url) as { sender: object }
    const send = vi.fn()
    const remoteSend = vi.fn()
    Object.assign(event.sender, { isDestroyed: () => false, getURL: () => url, send })
    const entry = {
      installationId: 'cloud-i',
      sourceCategory: 'cloud',
      comfyUrl: url,
      comfyView: { webContents: event.sender }
    }
    mocks.comfyWindows.set(1, entry)
    mocks.comfyWindows.set(2, {
      installationId: 'remote-i',
      sourceCategory: 'remote',
      comfyView: { webContents: { isDestroyed: () => false, getURL: () => url, send: remoteSend } }
    })

    const mainAdmissionChanged = mocks.observeProactiveGreetingAdmissionChanged.mock.calls[0]![0]
    mainAdmissionChanged()
    await Promise.resolve()
    expect(send).toHaveBeenCalledExactlyOnceWith('telemetry:proactive-greeting-admission-changed')
    expect(remoteSend).not.toHaveBeenCalled()

    send.mockClear()
    mocks.findEntryByComfySender.mockReturnValue(entry)
    mocks.getProactiveGreetingActor.mockReturnValue('user-a')
    mocks.viewsReportingFirebaseUser.mockReturnValue([])
    mocks.reportFirebaseAuthState.mockImplementationOnce(() => {
      mocks.viewsReportingFirebaseUser.mockReturnValue([event.sender])
    })
    listener('telemetry:firebaseAuthState')(event, { status: 'signed_in', userId: 'user-a' })
    await Promise.resolve()
    expect(send).toHaveBeenCalledExactlyOnceWith('telemetry:proactive-greeting-admission-changed')
    expect(remoteSend).not.toHaveBeenCalled()
  })

  describe('legacy local editor Run image consent query', () => {
    const channel = 'telemetry:localRunImageOutputEnabled'

    async function query(sender = identityEvent('http://localhost:8188')) {
      const call = mocks.handle.mock.calls.find(([name]) => name === channel)
      expect(call).toBeDefined()
      const handle = call![1] as (event: unknown) => boolean | Promise<boolean>
      return handle(sender)
    }

    beforeEach(() => {
      mocks.getConsentState.mockReturnValue('granted')
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'install',
        comfyUrl: 'http://localhost:8188',
        sourceCategory: 'local'
      })
    })

    it('grants an opted-in local editor even when flag evaluation is unavailable', async () => {
      mocks.getOpsFlagResult.mockResolvedValue({ kind: 'unreachable' })
      await expect(query()).resolves.toBe(true)
      expect(mocks.getOpsFlagResult).not.toHaveBeenCalled()
    })

    it.each(['denied', 'undecided'])('fails closed when consent is %s', async (consent) => {
      mocks.getConsentState.mockReturnValue(consent)
      await expect(query()).resolves.toBe(false)
    })

    it.each([
      ['Cloud', { installationId: 'install', sourceCategory: 'cloud' }],
      ['remote', { installationId: 'install', sourceCategory: 'remote' }],
      ['unregistered', null],
      ['unbound local', { installationId: null, sourceCategory: 'local' }]
    ])('denies the %s editor', async (_label, entry) => {
      mocks.findEntryByComfySender.mockReturnValue(entry)
      await expect(query()).resolves.toBe(false)
    })

    it('denies editor subframes', async () => {
      await expect(query(identityEvent('http://localhost:8188', false))).resolves.toBe(false)
    })
  })

  describe('editor Run image output', () => {
    const channel = 'telemetry:runImageOutput'
    const started = 'app:workflow_run_image_output_started'
    const resolved = 'app:workflow_run_image_output_resolved'
    const receiver = { send: vi.fn() }

    beforeEach(() => {
      mocks.getConsentState.mockReturnValue('granted')
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'install',
        comfyUrl: 'http://localhost:8188',
        sourceCategory: 'local',
        titleBarView: { webContents: receiver }
      })
    })

    it('queues both vitals for the originating title bar with bounded editor context', () => {
      const sender = identityEvent('http://localhost:8188')
      const start = Date.now() - 250
      const receive = listener(channel)
      receive(sender, { name: started, properties: { started_at_unix_ms: start, duration_ms: 1 } })
      receive(sender, {
        name: resolved,
        properties: {
          started_at_unix_ms: start,
          duration_ms: 250,
          outcome: 'visible',
          workspace_target: 'web',
          execution_mode: 'cloud',
          product_version: '8.8.8',
          filename: 'private.png'
        }
      })
      const context = {
        started_at_unix_ms: start,
        workspace_target: 'desktop',
        product_version: '1.2.5-beta.1',
        execution_mode: 'local',
        output_kind: 'persisted_image',
        telemetry_origin: 'hosted_frontend',
        surface: 'vue_graph'
      }
      expect(receiver.send).not.toHaveBeenCalled()
      expect(mocks.relayRunImageOutput.mock.calls).toEqual([
        [receiver, started, { ...context, duration_ms: 1 }],
        [receiver, resolved, { ...context, duration_ms: 250, outcome: 'visible' }]
      ])
      expect(mocks.capture).not.toHaveBeenCalled()
    })

    it.each([
      ['cache_only', 50],
      ['freshness_unknown', 50],
      ['queue_status_unknown', 120_000]
    ])('forwards %s as a separate outcome', (outcome, duration) => {
      const properties = { started_at_unix_ms: Date.now(), duration_ms: duration, outcome }
      listener(channel)(identityEvent('http://localhost:8188'), { name: resolved, properties })
      expect(mocks.relayRunImageOutput).toHaveBeenCalledWith(
        receiver,
        resolved,
        expect.objectContaining(properties)
      )
    })

    it('drops unknown queue outcomes before the deadline', () => {
      listener(channel)(identityEvent('http://localhost:8188'), {
        name: resolved,
        properties: {
          started_at_unix_ms: Date.now(),
          duration_ms: 119_999,
          outcome: 'queue_status_unknown'
        }
      })
      expect(mocks.relayRunImageOutput).not.toHaveBeenCalled()
    })

    it('classifies Cloud from the sending installation', () => {
      const cloudReceiver = { send: vi.fn() }
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'cloud-install',
        comfyUrl: 'https://cloud.comfy.org',
        sourceCategory: 'cloud',
        titleBarView: { webContents: cloudReceiver }
      })
      const start = Date.now() - 120_000
      listener(channel)(identityEvent('https://cloud.comfy.org'), {
        name: resolved,
        properties: {
          started_at_unix_ms: start,
          duration_ms: 120_000,
          outcome: 'timed_out'
        }
      })
      expect(mocks.relayRunImageOutput).toHaveBeenCalledWith(
        cloudReceiver,
        resolved,
        expect.objectContaining({ execution_mode: 'cloud', outcome: 'timed_out' })
      )
    })

    it.each([
      ['local', 'denied'],
      ['local', 'undecided'],
      ['cloud', 'denied'],
      ['cloud', 'undecided']
    ])('drops %s events when consent is %s', (sourceCategory, consent) => {
      mocks.getConsentState.mockReturnValue(consent)
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'install',
        sourceCategory,
        comfyUrl: sourceCategory === 'local' ? 'http://localhost:8188' : 'https://cloud.comfy.org',
        titleBarView: { webContents: receiver }
      })
      const url = sourceCategory === 'local' ? 'http://localhost:8188' : 'https://cloud.comfy.org'
      listener(channel)(identityEvent(url), {
        name: started,
        properties: { started_at_unix_ms: Date.now(), duration_ms: 1 }
      })
      expect(mocks.relayRunImageOutput).not.toHaveBeenCalled()
    })

    it('ignores subframes, unknown senders and unsupported installations', () => {
      const payload = {
        name: started,
        properties: { started_at_unix_ms: Date.now(), duration_ms: 1 }
      }
      listener(channel)(identityEvent('http://localhost:8188', false), payload)
      mocks.findEntryByComfySender.mockReturnValue(null)
      listener(channel)(identityEvent('http://localhost:8188'), payload)
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'install',
        sourceCategory: 'remote',
        comfyUrl: 'https://remote.example',
        titleBarView: { webContents: receiver }
      })
      listener(channel)(identityEvent('https://remote.example'), payload)
      expect(mocks.relayRunImageOutput).not.toHaveBeenCalled()
    })

    it('drops unknown names, invalid outcomes and unbounded timings', () => {
      const sender = identityEvent('http://localhost:8188')
      const properties = { started_at_unix_ms: Date.now(), duration_ms: 1 }
      for (const payload of [
        null,
        { name: 'unrelated', properties },
        { name: resolved, properties },
        { name: resolved, properties: { ...properties, outcome: 'unexpected' } },
        { name: resolved, properties: { ...properties, duration_ms: 120001, outcome: 'visible' } },
        { name: started, properties: { ...properties, started_at_unix_ms: Number.NaN } }
      ])
        listener(channel)(sender, payload)
      expect(mocks.relayRunImageOutput).not.toHaveBeenCalled()
    })
  })

  it('marks the sending WebContents ready to relay Datadog signals', () => {
    const sender = { id: 7 }
    listener('telemetry:relayReady')({ sender }, undefined)

    expect(mocks.markTelemetryRelayTargetReady).toHaveBeenCalledWith(sender)
  })

  it('ignores a relay-ready report with no sender', () => {
    listener('telemetry:relayReady')(undefined, undefined)

    expect(mocks.markTelemetryRelayTargetReady).not.toHaveBeenCalled()
  })

  it('caps event property keys, arrays, and strings', () => {
    const properties: Record<string, unknown> = {
      long: 'x'.repeat(3000),
      model_paths: Array.from({ length: 200 }, (_, i) => (i === 0 ? 'y'.repeat(3000) : i))
    }
    for (let i = 0; i < 200; i++) properties[`key_${i}`] = i

    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.sidebar.page_opened',
      properties
    })

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    const { telemetry_origin: origin, origin_role: role, ...payloadKeys } = sent
    expect(Object.keys(payloadKeys)).toHaveLength(128)
    expect(origin).toBe('desktop_renderer')
    expect(role).toBe('panel')
    expect(sent.long).toBe('x'.repeat(2048))
    expect(sent.key_125).toBe(125)
    expect(sent.key_126).toBeUndefined()

    const paths = sent.model_paths as unknown[]
    expect(paths).toHaveLength(128)
    expect(paths[0]).toBe('y'.repeat(2048))
    expect(paths[127]).toBe(127)
  })

  it('drops arrays of objects but preserves a JSON-stringified payload', () => {
    const gpus = [
      { vendor: 'NVIDIA', model: 'RTX 4090', vram_mb: 24576 },
      { vendor: '', model: 'Microsoft Basic Render Driver', vram_mb: null }
    ]
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.session.system_info',
      properties: {
        gpu_count: gpus.length,
        gpus,
        gpus_json: JSON.stringify(gpus)
      }
    })

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    expect(sent.gpu_count).toBe(2)
    expect(sent.gpus).toBeUndefined()
    expect(JSON.parse(sent.gpus_json as string)).toEqual(gpus)
  })

  it('gives allow-listed JSON keys a larger ceiling, clamps everything else', () => {
    const big = JSON.stringify(Array.from({ length: 500 }, (_, i) => ({ id: i, name: `n${i}` })))
    expect(big.length).toBeGreaterThan(2048)
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.session.installs_inventory',
      properties: {
        installs_json: big,
        sneaky_json: 'q'.repeat(3000),
        plain_long: 'z'.repeat(3000)
      }
    })

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    expect(sent.installs_json).toBe(big)
    expect(sent.sneaky_json).toBe('q'.repeat(2048))
    expect(sent.plain_long).toBe('z'.repeat(2048))
  })

  it('keeps person properties scalar-only while applying the same caps', () => {
    const properties: Record<string, unknown> = {
      array: [1, 2, 3],
      long: 'x'.repeat(3000),
      blob_json: 'j'.repeat(3000)
    }
    for (let i = 0; i < 200; i++) properties[`key_${i}`] = i

    listener('telemetry:registerProperties')(null, properties)

    const sent = mocks.registerPersonProperties.mock.calls[0]![0] as Record<string, unknown>
    expect(Object.keys(sent)).toHaveLength(127)
    expect(sent.array).toBeUndefined()
    expect(sent.long).toBe('x'.repeat(2048))
    expect(sent.blob_json).toBe('j'.repeat(2048))
    expect(sent.key_124).toBe(124)
    expect(sent.key_125).toBeUndefined()
  })

  it('accepts declarative auth state from Cloud main frames', () => {
    const signedInEvent = identityEvent('https://cloud.comfy.org/workspaces/abc')
    const signedOutEvent = identityEvent('https://pr-123.testingcloud.comfy.org/workspaces/abc')
    listener('telemetry:firebaseAuthState')(signedInEvent, {
      status: 'signed_in',
      userId: ' firebase-uid-123 '
    })
    listener('telemetry:firebaseAuthState')(signedOutEvent, { status: 'signed_out' })

    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      1,
      signedInEvent.sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_in', userId: 'firebase-uid-123' }
    )
    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      2,
      signedOutEvent.sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_out' }
    )
  })

  it('accepts an equivalent main-frame wrapper and rejects a different frame identity', () => {
    const equivalentMainFrame = identityEvent('https://cloud.comfy.org/workspaces/abc', true, true)
    listener('telemetry:firebaseAuthState')(equivalentMainFrame, { status: 'signed_out' })
    listener('telemetry:firebaseAuthState')(
      identityEvent('https://cloud.comfy.org/workspaces/abc', false),
      { status: 'signed_out' }
    )

    expect(mocks.reportFirebaseAuthState).toHaveBeenCalledTimes(1)
    expect(mocks.reportFirebaseAuthState).toHaveBeenCalledWith(
      equivalentMainFrame.sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_out' }
    )
  })

  it('rejects PostHog-illegal Firebase UIDs at the IPC boundary', () => {
    listener('telemetry:firebaseAuthState')(
      identityEvent('https://cloud.comfy.org/workspaces/abc'),
      { status: 'signed_in', userId: 'anonymous' }
    )

    expect(mocks.reportFirebaseAuthState).not.toHaveBeenCalled()
  })

  it("forwards the install's own page for auth-scope validation and drops other sites, subframes and malformed payloads", () => {
    const localEvent = installPageEvent()
    const remoteEvent = identityEvent('https://remote.example.test/')
    listener('telemetry:firebaseAuthState')(localEvent, {
      status: 'signed_in',
      userId: 'local-user'
    })
    listener('telemetry:firebaseAuthState')(remoteEvent, {
      status: 'signed_out'
    })
    listener('telemetry:firebaseAuthState')(
      identityEvent('https://attacker.example/', true, false, {
        installationId: 'inst-1',
        comfyUrl: 'https://cloud.comfy.org/'
      }),
      { status: 'signed_out' }
    )
    listener('telemetry:firebaseAuthState')(identityEvent('file:///launcher/index.html'), {
      status: 'signed_out'
    })
    listener('telemetry:firebaseAuthState')(identityEvent('https://cloud.comfy.org/', false), {
      status: 'pending'
    })
    listener('telemetry:firebaseAuthState')(identityEvent('https://cloud.comfy.org/'), {
      status: 'signed_in',
      userId: '\u0000invalid'
    })
    listener('telemetry:firebaseAuthState')(identityEvent('https://cloud.comfy.org/'), {
      status: 'unknown'
    })

    expect(mocks.reportFirebaseAuthState).toHaveBeenCalledTimes(2)
    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      1,
      localEvent.sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_in', userId: 'local-user' }
    )
    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      2,
      remoteEvent.sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_out' }
    )
  })

  it.each([
    [
      'tags relayed events with the deployment of the sender comfyView install',
      { sourceCategory: 'cloud' },
      { a: 1 },
      { deployment: 'cloud', a: 1, telemetry_origin: 'hosted_frontend' }
    ],
    [
      'leaves events without a deployment when the sender is not an attached comfyView',
      null,
      { a: 1 },
      { a: 1, telemetry_origin: 'desktop_renderer', origin_role: 'panel' }
    ],
    [
      'overwrites a payload deployment with the sender-derived value',
      { sourceCategory: 'local' },
      { deployment: 'cloud' },
      { deployment: 'local', telemetry_origin: 'hosted_frontend' }
    ],
    [
      'keeps a payload deployment when the sender is not an attached comfyView',
      null,
      { deployment: 'local' },
      { deployment: 'local', telemetry_origin: 'desktop_renderer', origin_role: 'panel' }
    ],
    [
      'ignores unknown source categories rather than emitting a junk tag',
      { sourceCategory: null },
      {},
      { telemetry_origin: 'hosted_frontend' }
    ],
    [
      'strips an invalid payload deployment even from non-comfyView senders',
      null,
      { deployment: 'banana' },
      { telemetry_origin: 'desktop_renderer', origin_role: 'panel' }
    ]
  ])('%s', (_case, entry, properties, expectedSent) => {
    const event = entry ? installPageEvent(entry) : FROM_PANEL

    listener('telemetry:capture')(event, { event: 'execution_start', properties })

    expect(mocks.findEntryByComfySender).toHaveBeenCalledWith(event.sender)
    expect(mocks.capture.mock.calls[0]![1]).toEqual(expectedSent)
  })

  it('takes nothing from a ComfyUI view that shows another site', () => {
    const elsewhere = identityEvent('https://elsewhere.example.test/', true, false, {
      installationId: 'inst-1',
      comfyUrl: INSTALL_URL,
      sourceCategory: 'local'
    })

    listener('telemetry:capture')(elsewhere, { event: 'execution_start', properties: { a: 1 } })
    listener('telemetry:captureException')(elsewhere, { message: 'boom' })

    expect(mocks.capture).not.toHaveBeenCalled()
    expect(mocks.captureExceptionAndForward).not.toHaveBeenCalled()
  })

  it.each(['comfy.platform.sidebar.typo', 'comfy.desktop.sidebar.typo'])(
    'rejects unregistered renderer event %s',
    (event) => {
      listener('telemetry:capture')(FROM_PANEL, { event })
      expect(mocks.capture).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['comfy.desktop.sidebar.page_opened', 'comfy.platform.sidebar.page_opened'],
    ['comfy.platform.apps.example_used', 'comfy.platform.apps.example_used'],
    ['comfy.desktop.first_use.consent_decision', 'comfy.platform.first_use.consent_decision'],
    ['comfy.desktop.feedback.submitted', 'comfy.platform.feedback.submitted'],
    ['comfy.platform.feedback.submitted', 'comfy.platform.feedback.submitted'],
    ['execution_start', 'execution_start'],
    ['other.comfy.desktop.event', 'other.comfy.desktop.event']
  ])('delivers renderer event %s once as %s', (event, expected) => {
    listener('telemetry:capture')(FROM_PANEL, { event, properties: { client: 'web', count: 1 } })

    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith(expected, {
      count: 1,
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
  })

  it('strips a payload client so the SDK default (desktop) applies', () => {
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'execution_start',
      properties: { client: 'web', a: 1 }
    })

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    expect(sent.client).toBeUndefined()
    expect(sent.a).toBe(1)
  })

  it('applies the same platform-axes handling to relayed exceptions', () => {
    listener('telemetry:captureException')(installPageEvent({ sourceCategory: 'local' }), {
      message: 'boom',
      stack: 'Error: boom\n at app.ts:1:1',
      properties: {
        client: 'web',
        deployment: 'cloud',
        error_type: 'workspace_auth_gate_initialization_failure'
      }
    })

    const [err, sent] = mocks.captureExceptionAndForward.mock.calls[0]! as [
      Error,
      Record<string, unknown>
    ]
    expect(err.message).toBe('boom')
    expect(err.stack).toBe('Error: boom\n at app.ts:1:1')
    expect(sent.error_type).toBe('workspace_auth_gate_initialization_failure')
    expect(sent.deployment).toBe('local')
    expect(sent.client).toBeUndefined()
  })

  describe('telemetry origin', () => {
    it.each([
      [FROM_PANEL, { telemetry_origin: 'desktop_renderer', origin_role: 'panel' }],
      [FROM_TITLE_BAR, { telemetry_origin: 'desktop_renderer', origin_role: 'title-bar' }],
      [
        installPageEvent({ sourceCategory: 'remote' }),
        { telemetry_origin: 'hosted_frontend', deployment: 'remote' }
      ]
    ] as const)('attributes actions and exceptions to the sender for %o', (sender, expected) => {
      const properties = { telemetry_origin: 'desktop_main', origin_role: 'title-menu' }
      listener('telemetry:capture')(sender, { event: 'comfy.platform.execution.error', properties })
      listener('telemetry:captureException')(sender, { message: 'boom', properties })

      expect(mocks.capture).toHaveBeenCalledExactlyOnceWith(
        'comfy.platform.execution.error',
        expected
      )
      expect(mocks.captureExceptionAndForward).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expected
      )
    })

    it('rejects an unregistered sender even if it uses the panel URL and role', () => {
      const sender = { mainFrame: { ...PANEL.mainFrame } }
      const other = { sender, senderFrame: sender.mainFrame }
      const properties = { telemetry_origin: 'desktop_renderer', origin_role: 'panel' }
      listener('telemetry:capture')(other, { event: 'comfy.platform.execution.error', properties })
      listener('telemetry:captureException')(other, { message: 'boom', properties })
      expect(mocks.capture).not.toHaveBeenCalled()
      expect(mocks.captureExceptionAndForward).not.toHaveBeenCalled()
    })
  })

  it('scrubs exception properties before applying string limits', () => {
    const secret = `password="${'private words '.repeat(200)}"`
    listener('telemetry:captureException')(FROM_PANEL, {
      message: 'boom',
      properties: { detail: secret, nested: { secret } }
    })

    const [, sent] = mocks.captureExceptionAndForward.mock.calls[0]! as [
      Error,
      Record<string, unknown>
    ]
    expect(sent.detail).toBe('password=[REDACTED]')
    expect(sent.nested).toBeUndefined()
  })

  it('drops the benign ResizeObserver loop warning instead of reporting it', () => {
    listener('telemetry:captureException')(FROM_PANEL, {
      message: 'ResizeObserver loop completed with undelivered notifications.',
      properties: { forwarded_source: 'renderer-window-error' }
    })

    expect(mocks.captureExceptionAndForward).not.toHaveBeenCalled()
  })

  it('preserves bounded shallow shown_items records on comfy.platform.templates.search and rejects unsafe entries (N01)', () => {
    const shownItems = Array.from({ length: 7 }, (_, pos) => ({
      id: `wf:item-${pos}`,
      pos,
      rank_path: pos === 0 ? 'semantic' : 'lexical',
      tier: 'fits',
      sem_score: 0.9 - pos * 0.05,
      lex_score: 0.4,
      quality_score: 0.85,
      speed_tier: 'fast',
      hw_badge: 'ok',
      resident_gb: 12,
      size_gb: 6.4,
      version_incompatible: false,
      is_partner: false,
      is_ready: pos % 2 === 0
    }))

    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.templates.search',
      properties: {
        search_id: 'srch-n01',
        popover_layout: 'split_preview',
        bad_hw_fit_mode: 'hide',
        hidden_bad_hw_count: 3,
        shown_items: shownItems
      }
    })

    expect(mocks.capture).toHaveBeenCalledTimes(1)
    const [eventName, sent] = mocks.capture.mock.calls[0]! as [string, Record<string, unknown>]
    expect(eventName).toBe('comfy.platform.templates.search')
    expect(sent.search_id).toBe('srch-n01')
    expect(sent.popover_layout).toBe('split_preview')
    expect(sent.bad_hw_fit_mode).toBe('hide')
    expect(sent.hidden_bad_hw_count).toBe(3)
    expect(sent.shown_items).toEqual(shownItems)

    mocks.capture.mockClear()
    const protoPolluted = JSON.parse('{"__proto__":{"polluted":true},"id":"wf:bad"}') as Record<
      string,
      unknown
    >
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.templates.search',
      properties: {
        shown_items: [protoPolluted]
      }
    })
    expect((mocks.capture.mock.calls[0]![1] as Record<string, unknown>).shown_items).toBeUndefined()

    mocks.capture.mockClear()
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.templates.search',
      properties: {
        shown_items: [{ id: 'wf:nested', nested: { bad: 1 } }]
      }
    })
    expect((mocks.capture.mock.calls[0]![1] as Record<string, unknown>).shown_items).toBeUndefined()

    mocks.capture.mockClear()
    const oversized = Array.from({ length: 30 }, (_, pos) => ({ id: `wf:${pos}`, pos }))
    listener('telemetry:capture')(FROM_PANEL, {
      event: 'comfy.platform.templates.search',
      properties: {
        shown_items: oversized
      }
    })
    const capped = (mocks.capture.mock.calls[0]![1] as Record<string, unknown>)
      .shown_items as unknown[]
    expect(capped).toHaveLength(24)
    expect(capped[23]).toEqual({ id: 'wf:23', pos: 23 })
  })
})
