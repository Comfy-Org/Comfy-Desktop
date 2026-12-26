import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'
import type { TelemetryValue } from './telemetry'
import {
  DEFAULT_POSTHOG_API_KEY,
  DEFAULT_POSTHOG_HOST
} from '@comfyorg/desktop-host-contract/src/shared/posthogConfig'
import { installationSampleBucket } from './telemetryVolumePolicy'

const electronAppMock = vi.hoisted(() => ({
  on: vi.fn<(event: string, listener: (event: Electron.Event) => void) => void>(),
  quit: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => path.join(os.tmpdir(), 'launcher-test'),
    isPackaged: true,
    ...electronAppMock
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

function makeStubWebContents(): {
  wc: Electron.WebContents
  sends: { channel: string; data: unknown }[]
  destroy: () => void
  emit: (event: 'did-start-loading' | 'did-finish-load' | 'render-process-gone') => void
} {
  const sends: { channel: string; data: unknown }[] = []
  let destroyed = false
  const ee = new EventEmitter()
  const wc = {
    isDestroyed: () => destroyed,
    send: (channel: string, data: unknown) => sends.push({ channel, data }),
    once: (event: string, cb: () => void) => {
      ee.once(event, cb)
    },
    on: (event: string, cb: () => void) => {
      ee.on(event, cb)
    }
  } as unknown as Electron.WebContents
  return {
    wc,
    sends,
    destroy: () => {
      destroyed = true
      ee.emit('destroyed')
    },
    emit: (event) => {
      ee.emit(event)
    }
  }
}

function registerReadyRelayTarget(wc: Electron.WebContents): void {
  telemetry.registerTelemetryRelayTarget(wc)
  telemetry.markTelemetryRelayTargetReady(wc)
}

interface CapturedCall {
  distinctId: string
  event: string
  properties?: Record<string, unknown>
  groups?: Record<string, unknown>
  timestamp?: Date
}
const captured: CapturedCall[] = []

interface IdentifyCall {
  distinctId: string
  properties?: {
    $set?: Record<string, unknown>
    $set_once?: Record<string, unknown>
    $anon_distinct_id?: string
  }
}
const identifies: IdentifyCall[] = []

interface ExceptionCall {
  error: unknown
  distinctId: string
  properties?: Record<string, unknown>
}
const exceptions: ExceptionCall[] = []
interface FlagEvaluationOptions {
  sendFeatureFlagEvents?: boolean
  personProperties?: Record<string, string>
}
const featureFlagResultCalls: Array<{
  key: string
  distinctId: string
  options?: FlagEvaluationOptions
}> = []
const posthogConstructorCalls: Array<{ apiKey: string; options: Record<string, unknown> }> = []

interface MockPostHogClient {
  shutdownCalls: number
  shutdown(): Promise<void>
  emitError(error: Error): void
}
const posthogInstances: MockPostHogClient[] = []

interface PendingImmediateCapture {
  call: CapturedCall
  accept(): void
  reportError(): void
}
const pendingImmediateCaptures: PendingImmediateCapture[] = []

const posthogClientMock = vi.hoisted(() => ({
  failNextCaptures: 0,
  immediateCaptureOutcome: 'sent' as 'sent' | 'rejected' | 'reported-error' | 'deferred',
  failNextFlushes: 0,
  shutdown: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  autoFailNextIdentifies: 0,
  featureFlagResult: undefined as
    { enabled: boolean; variant?: string; payload?: unknown } | undefined,
  featureFlagBehavior: 'resolve' as 'resolve' | 'throw' | 'hang' | 'defer',
  evaluateCondition: undefined as
    | ((options?: {
        personProperties?: Record<string, string>
      }) => { enabled: boolean; variant?: string; payload?: unknown } | undefined)
    | undefined,
  deferred: null as {
    resolve: (value: { enabled: boolean; variant?: string; payload?: unknown } | undefined) => void
    reject: (reason: unknown) => void
  } | null
}))

vi.mock('posthog-node', () => ({
  PostHog: class {
    private listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    private queuedIdentifies: Array<Record<string, unknown>> = []
    shutdownCalls = 0

    constructor(apiKey: string, options: Record<string, unknown>) {
      posthogConstructorCalls.push({ apiKey, options })
      posthogInstances.push(this)
    }

    emitError(error: Error): void {
      this.emit('error', error)
    }

    on(event: string, listener: (...args: unknown[]) => void): () => void {
      const listeners = this.listeners.get(event) ?? new Set()
      listeners.add(listener)
      this.listeners.set(event, listeners)
      return () => listeners.delete(listener)
    }
    private emit(event: string, ...args: unknown[]): void {
      for (const listener of this.listeners.get(event) ?? []) listener(...args)
    }
    capture(call: CapturedCall): void {
      if (posthogClientMock.failNextCaptures > 0) {
        posthogClientMock.failNextCaptures--
        throw new Error('sdk rejected capture')
      }
      captured.push(call)
    }
    async captureImmediate(call: CapturedCall): Promise<void> {
      if (posthogClientMock.immediateCaptureOutcome === 'rejected') {
        throw new Error('sdk rejected immediate capture')
      }
      if (posthogClientMock.immediateCaptureOutcome === 'reported-error') {
        this.emit('error', new Error('batch request failed'))
        return
      }
      if (posthogClientMock.immediateCaptureOutcome === 'deferred') {
        return new Promise<void>((resolve) => {
          pendingImmediateCaptures.push({
            call,
            accept: () => {
              captured.push(call)
              resolve()
            },
            reportError: () => {
              this.emit('error', new Error('batch request failed'))
              resolve()
            }
          })
        })
      }
      captured.push(call)
    }
    identify(call: IdentifyCall): void {
      identifies.push(call)
      if (posthogClientMock.autoFailNextIdentifies > 0) {
        posthogClientMock.autoFailNextIdentifies--
        queueMicrotask(() => this.emit('error', new Error('auto-flush failed')))
        return
      }
      this.queuedIdentifies.push({
        event: '$identify',
        distinct_id: call.distinctId,
        properties: call.properties
      })
    }
    captureException(
      error: unknown,
      distinctId: string,
      properties?: Record<string, unknown>
    ): void {
      exceptions.push({ error, distinctId, properties })
    }
    flush(): Promise<void> {
      if (posthogClientMock.failNextFlushes > 0) {
        posthogClientMock.failNextFlushes--
        this.queuedIdentifies = []
        this.emit('error', new Error('offline'))
        return Promise.reject(new Error('offline'))
      }
      const sent = this.queuedIdentifies
      this.queuedIdentifies = []
      if (sent.length > 0) this.emit('flush', sent)
      return Promise.resolve()
    }
    shutdown(): Promise<void> {
      this.shutdownCalls++
      return Promise.resolve(posthogClientMock.shutdown())
    }
    getFeatureFlagResult(
      key: string,
      distinctId: string,
      options?: FlagEvaluationOptions
    ): Promise<{ enabled: boolean; variant?: string; payload?: unknown } | undefined> {
      featureFlagResultCalls.push({ key, distinctId, options })
      if (posthogClientMock.evaluateCondition) {
        return Promise.resolve(posthogClientMock.evaluateCondition(options))
      }
      if (posthogClientMock.featureFlagBehavior === 'throw') {
        return Promise.reject(new Error('flag evaluation failed'))
      }
      if (posthogClientMock.featureFlagBehavior === 'hang') return new Promise(() => {})
      if (posthogClientMock.featureFlagBehavior === 'defer') {
        return new Promise((resolve, reject) => {
          posthogClientMock.deferred = { resolve, reject }
        })
      }
      return Promise.resolve(posthogClientMock.featureFlagResult)
    }
  }
}))

const anonymousIdentityMock = vi.hoisted(() => ({
  rotations: ['anonymous-next-1', 'anonymous-next-2', 'anonymous-next-3'],
  index: 0,
  fail: false
}))

const pendingIdentityMergeMock = vi.hoisted(() => ({
  entries: [] as Array<{
    id: string
    anonymousId: string
    userId: string
    nextAnonymousId: string
    installationId: string
    personSet: Record<string, boolean | number | string | null>
    personSetOnce?: Record<string, boolean | number | string | null>
  }>,
  nextId: 1
}))

vi.mock('./anonymousIdentity', () => ({
  rotatePersistedAnonymousDistinctId: () => {
    if (anonymousIdentityMock.fail) return null
    return anonymousIdentityMock.rotations[anonymousIdentityMock.index++] ?? null
  }
}))

vi.mock('./pendingIdentityMerge', () => ({
  readPendingIdentityMerges: () => [...pendingIdentityMergeMock.entries],
  reservePendingIdentityMerge: (
    merge: Omit<(typeof pendingIdentityMergeMock.entries)[number], 'id' | 'nextAnonymousId'>
  ) => {
    if (anonymousIdentityMock.fail) return null
    const nextAnonymousId = anonymousIdentityMock.rotations[anonymousIdentityMock.index++] ?? null
    if (!nextAnonymousId) return null
    const entry = {
      ...merge,
      nextAnonymousId,
      id: `merge-${pendingIdentityMergeMock.nextId++}`
    }
    pendingIdentityMergeMock.entries.push(entry)
    return entry
  },
  clearPendingIdentityMerges: (ids: ReadonlySet<string>) => {
    pendingIdentityMergeMock.entries = pendingIdentityMergeMock.entries.filter(
      (entry) => !ids.has(entry.id)
    )
    return true
  }
}))

let testConfigDir = ''
vi.mock('./paths', () => ({
  configDir: () => testConfigDir
}))

const telemetry = await import('./telemetry')
const { makeOpsFlag } = await import('./opsFlag')

function bindTestAnonymous(id: string, properties: Record<string, TelemetryValue> = {}): void {
  telemetry.bindAnonymousId(id, id, properties)
}

interface SetupTelemetryOptions {
  consent?: 'granted' | 'denied' | 'undecided' | null
  bind?: string | null
  appVersion?: string
  appEnv?: string
  deploymentEnv?: 'prod' | 'staging' | 'test'
  isPackaged?: boolean
  env?: Partial<Record<PostHogEnvName, string | undefined>>
}

type PostHogEnvName =
  | 'E2E'
  | 'E2E_POSTHOG_PORT'
  | 'POSTHOG_API_KEY'
  | 'POSTHOG_HOST'
  | 'POSTHOG_ENABLED'
  | 'COMFY_DESKTOP_POSTHOG_API_KEY'
  | 'COMFY_DESKTOP_POSTHOG_HOST'
  | 'COMFY_DESKTOP_POSTHOG_ENABLED'
  | 'COMFY_DESKTOP_POSTHOG_EXCEPTIONS'
  | 'POSTHOG_EXCEPTIONS'

const postHogEnvNames: PostHogEnvName[] = [
  'E2E',
  'E2E_POSTHOG_PORT',
  'POSTHOG_API_KEY',
  'POSTHOG_HOST',
  'POSTHOG_ENABLED',
  'COMFY_DESKTOP_POSTHOG_API_KEY',
  'COMFY_DESKTOP_POSTHOG_HOST',
  'COMFY_DESKTOP_POSTHOG_ENABLED',
  'COMFY_DESKTOP_POSTHOG_EXCEPTIONS',
  'POSTHOG_EXCEPTIONS'
]
let previousPostHogEnv: Partial<Record<PostHogEnvName, string>> = {}

beforeEach(() => {
  previousPostHogEnv = Object.fromEntries(
    postHogEnvNames.flatMap((name) =>
      process.env[name] === undefined ? [] : [[name, process.env[name]!]]
    )
  )
})

function setupTelemetry(options: SetupTelemetryOptions = {}): void {
  const {
    consent = 'granted',
    bind = 'test-distinct-id',
    appVersion = '0.0.0',
    appEnv = 'test',
    deploymentEnv = 'test',
    isPackaged = true,
    env = {}
  } = options
  captured.length = 0
  identifies.length = 0
  exceptions.length = 0
  featureFlagResultCalls.length = 0
  posthogConstructorCalls.length = 0
  posthogInstances.length = 0
  pendingImmediateCaptures.length = 0
  for (const name of postHogEnvNames) delete process.env[name]
  process.env[isPackaged ? 'COMFY_DESKTOP_POSTHOG_API_KEY' : 'POSTHOG_API_KEY'] = 'test-key'
  process.env['COMFY_DESKTOP_POSTHOG_ENABLED'] = '1'
  process.env['COMFY_DESKTOP_POSTHOG_EXCEPTIONS'] = '1'
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  telemetry._resetForTest()
  telemetry.initTelemetry({ appVersion, appEnv, deploymentEnv, isPackaged })
  if (consent) telemetry.setConsentState(consent)
  if (bind) bindTestAnonymous(bind)
  telemetry._resetTelemetryRelayTargets()
  telemetry._test_resetVolumeGuards()
}

describe('proactive greeting pair attribution', () => {
  const exposure = '$experiment_exposure'
  function pair(workspace = 'workspace-a', user = 'firebase-user'): Record<string, string> {
    return {
      proactive_greeting_user_id: user,
      proactive_greeting_workspace_id: workspace,
      proactive_greeting_group_key: JSON.stringify([user, workspace]),
      proactive_greeting_variant: 'control',
      canvas_state: 'empty'
    }
  }
  function signIn(): void {
    setupTelemetry()
    telemetry.applyFirebaseUserConsensus('firebase-user')
    captured.length = 0
  }
  const exposures = () => captured.filter((call) => call.event === exposure)

  it('only permits enrollment for the current authenticated actor with granted analytics consent', () => {
    setupTelemetry()
    expect(telemetry.canEnrollProactiveGreeting('test-distinct-id')).toBe(false)
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(true)
    expect(telemetry.canEnrollProactiveGreeting('other-user')).toBe(false)
    for (const consent of ['denied', 'undecided'] as const) {
      telemetry.setConsentState(consent)
      expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(false)
    }
    telemetry.setConsentState('granted')
    telemetry.applyFirebasePendingConsensus()
    expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(false)
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(true)
    setupTelemetry({ env: { COMFY_DESKTOP_POSTHOG_ENABLED: '0' } })
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(false)
  })

  it.each(['control', 'generic', 'canvas-prefill', 'canvas-only'])(
    'attributes %s exposure and send to the canonical user and frozen workspace',
    (variant) => {
      signIn()
      const properties = {
        ...pair(),
        proactive_greeting_variant: variant,
        distinct_id: 'spoofed-user',
        $user_id: 'spoofed-user'
      }
      telemetry.capture(exposure, properties)
      telemetry.capture('app:agent_message_sent', properties)
      expect(captured).toHaveLength(2)
      for (const call of captured) {
        expect(call.distinctId).toBe('firebase-user')
        expect(call.groups).toEqual({
          user_workspace: '["firebase-user","workspace-a"]'
        })
        expect(call.properties).toMatchObject({
          $groups: { user_workspace: '["firebase-user","workspace-a"]' },
          '$feature/agent-proactive-greeting-v1': variant,
          user_id: 'firebase-user',
          distinct_id: 'firebase-user',
          $user_id: 'firebase-user',
          workspace_id: 'workspace-a'
        })
      }
      expect(exposures()[0]?.properties).toMatchObject({
        $feature_flag: 'agent-proactive-greeting-v1',
        $feature_flag_response: variant
      })
    }
  )

  it.each([
    { proactive_greeting_group_key: '["different-user","workspace-a"]' },
    { proactive_greeting_workspace_id: '' },
    { proactive_greeting_variant: 'unknown' },
    { proactive_greeting_user_id: ' firebase-user ' },
    { canvas_state: 'unknown' }
  ])('rejects malformed attribution %j', (invalid) => {
    signIn()
    expect(telemetry.capture(exposure, { ...pair(), ...invalid })).toBe(false)
    expect(exposures()).toHaveLength(0)
  })

  it('deduplicates only successful exposure admission per pair and variant in this process', () => {
    signIn()
    posthogClientMock.failNextCaptures = 1
    expect(telemetry.capture(exposure, pair())).toBe(false)
    expect(telemetry.capture(exposure, pair())).toBe(true)
    expect(telemetry.capture(exposure, pair())).toBe(false)
    telemetry.capture(exposure, pair('workspace-b'))
    expect(exposures()).toHaveLength(2)
    telemetry.capture('app:agent_message_sent', pair())
    telemetry.capture('app:agent_message_sent', pair())
    expect(captured.filter((call) => call.event === 'app:agent_message_sent')).toHaveLength(2)
  })

  it('acknowledges an exposure only after handoff and rechecks consent on duplicates', () => {
    signIn()
    posthogClientMock.failNextCaptures = 1
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(false)
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(true)
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(true)
    expect(exposures()).toHaveLength(1)

    telemetry.setConsentState('denied')
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(false)
    telemetry.setConsentState('granted')
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(true)
    telemetry.applyFirebaseUserConsensus('other-user')
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(false)
    expect(exposures()).toHaveLength(1)
  })

  it('rejects rather than queues enrollment during pending identity consensus', () => {
    signIn()
    telemetry.applyFirebasePendingConsensus()
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(false)
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(exposures()).toHaveLength(0)
    expect(telemetry.enrollProactiveGreeting(pair())).toBe(true)
  })

  it('reports admission changes on binding, consent changes and quarantine', () => {
    setupTelemetry()
    const observed: boolean[] = []
    const unsubscribe = telemetry.observeProactiveGreetingAdmissionChanged(() =>
      observed.push(telemetry.canEnrollProactiveGreeting('firebase-user'))
    )
    telemetry.applyFirebaseUserConsensus('firebase-user')
    telemetry.setConsentState('denied')
    telemetry.setConsentState('denied')
    telemetry.setConsentState('granted')
    telemetry.applyFirebasePendingConsensus()
    telemetry.applyFirebaseUserConsensus('firebase-user')
    bindTestAnonymous('replacement-anonymous-id')
    unsubscribe()
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(observed).toEqual([true, false, true, false, true, false])
  })

  it('notifies consent transitions without a bound user and changes proof revision on regrant', () => {
    setupTelemetry({ consent: 'denied' })
    const changes = vi.fn()
    const unsubscribe = telemetry.observeProactiveGreetingAdmissionChanged(changes)
    expect(telemetry.getProactiveGreetingConsentRevision()).toBeNull()
    telemetry.setConsentState('granted')
    const revision = telemetry.getProactiveGreetingConsentRevision()
    expect(revision).not.toBeNull()
    telemetry.setConsentState('denied')
    expect(telemetry.getProactiveGreetingConsentRevision()).toBeNull()
    telemetry.setConsentState('granted')
    expect(telemetry.getProactiveGreetingConsentRevision()).not.toBe(revision)
    expect(changes).toHaveBeenCalledTimes(3)
    unsubscribe()
  })

  it('honors a canceled quit, then drains and reissues a confirmed quit once', async () => {
    vi.useFakeTimers()
    try {
      signIn()
      telemetry.installAppHooks()
      const onBeforeQuit = electronAppMock.on.mock.calls.find(
        ([event]) => event === 'before-quit'
      )![1]
      const canceled = { defaultPrevented: true, preventDefault: vi.fn() }
      onBeforeQuit(canceled)
      await vi.runAllTimersAsync()
      expect(posthogClientMock.shutdown).not.toHaveBeenCalled()
      expect(electronAppMock.quit).not.toHaveBeenCalled()
      expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(true)
      expect(telemetry.capture('after.canceled.quit')).toBe(true)

      const drain = Promise.withResolvers<void>()
      posthogClientMock.shutdown.mockReturnValueOnce(drain.promise)
      const confirmed = { defaultPrevented: false, preventDefault: vi.fn() }
      const reissued = { defaultPrevented: false, preventDefault: vi.fn() }
      electronAppMock.quit.mockImplementationOnce(() => onBeforeQuit(reissued))
      onBeforeQuit(confirmed)
      await vi.advanceTimersByTimeAsync(0)
      expect(confirmed.preventDefault).toHaveBeenCalledTimes(1)
      expect(posthogClientMock.shutdown).toHaveBeenCalledTimes(1)
      expect(electronAppMock.quit).not.toHaveBeenCalled()

      drain.resolve()
      await vi.runAllTimersAsync()
      expect(electronAppMock.quit).toHaveBeenCalledTimes(1)
      expect(posthogClientMock.shutdown).toHaveBeenCalledTimes(1)
      expect(reissued.preventDefault).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['success', 'failure'])(
    'shutdown invalidates admission after an SDK drain %s',
    async (outcome) => {
      signIn()
      const changes: boolean[] = []
      const unsubscribe = telemetry.observeProactiveGreetingAdmissionChanged(() =>
        changes.push(telemetry.canEnrollProactiveGreeting('firebase-user'))
      )
      if (outcome === 'failure') {
        posthogClientMock.shutdown.mockRejectedValueOnce(new Error('offline'))
      }
      await telemetry.shutdown('quit')
      expect(posthogClientMock.shutdown).toHaveBeenCalledTimes(1)
      expect(changes).toEqual([false])
      expect(telemetry.canEnrollProactiveGreeting('firebase-user')).toBe(false)
      unsubscribe()
    }
  )

  it('attributes a verified Local experiment without binding or identifying ordinary telemetry', () => {
    setupTelemetry()
    captured.length = 0
    const treatment = { ...pair(), proactive_greeting_variant: 'generic', copy_locale: 'en' }
    expect(telemetry.enrollProactiveGreeting(treatment, 'firebase-user')).toBe(true)
    expect(
      telemetry.captureVerifiedProactiveGreeting(
        'app:agent_message_sent',
        treatment,
        'firebase-user'
      )
    ).toBe(true)
    expect(telemetry.capture('ordinary:event')).toBe(true)
    expect(captured.map((call) => call.distinctId)).toEqual([
      'firebase-user',
      'firebase-user',
      'test-distinct-id'
    ])
    expect(exposures()[0]).toMatchObject({
      groups: { user_workspace: '["firebase-user","workspace-a"]' },
      properties: { copy_locale: 'en' }
    })
    expect(identifies).toHaveLength(0)
    expect(telemetry.getProactiveGreetingActor()).toBeNull()
  })

  it.each(['denied', 'undecided'] as const)(
    'does not consume exposure while consent is %s',
    (consent) => {
      signIn()
      telemetry.setConsentState(consent)
      expect(telemetry.capture(exposure, pair())).toBe(false)
      expect(exposures()).toHaveLength(0)
      telemetry.setConsentState('granted')
      expect(telemetry.capture(exposure, pair())).toBe(true)
    }
  )

  it('drops old-user events after account switch rather than attributing them to the new user', () => {
    signIn()
    telemetry.applyFirebaseUserConsensus('other-user')
    expect(telemetry.capture('app:agent_message_sent', pair())).toBe(false)
    expect(telemetry.capture(exposure, pair())).toBe(false)
    expect(exposures()).toHaveLength(0)
  })

  it('holds and deduplicates exposure during quarantine, retaining originating workspace', () => {
    signIn()
    telemetry.applyFirebasePendingConsensus()
    telemetry.capture(exposure, pair())
    telemetry.capture(exposure, pair())
    telemetry.capture('app:agent_message_sent', pair('workspace-b'))
    expect(exposures()).toHaveLength(0)
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(exposures()).toHaveLength(1)
    expect(
      captured.find((call) => call.event === 'app:agent_message_sent')?.properties
    ).toMatchObject({
      $groups: { user_workspace: '["firebase-user","workspace-b"]' }
    })
  })

  it('does not replay quarantined exposure after consent is revoked', () => {
    signIn()
    telemetry.applyFirebasePendingConsensus()
    telemetry.capture(exposure, pair())
    telemetry.setConsentState('denied')
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(exposures()).toHaveLength(0)
  })

  it('discards quarantined old-user attribution when consensus changes account', () => {
    signIn()
    telemetry.applyFirebasePendingConsensus()
    telemetry.capture(exposure, pair())
    telemetry.applyFirebaseUserConsensus('other-user')
    expect(exposures()).toHaveLength(0)
  })
})

afterEach(() => {
  anonymousIdentityMock.index = 0
  anonymousIdentityMock.fail = false
  posthogClientMock.failNextCaptures = 0
  posthogClientMock.immediateCaptureOutcome = 'sent'
  posthogClientMock.failNextFlushes = 0
  posthogClientMock.shutdown.mockReset().mockResolvedValue(undefined)
  electronAppMock.quit.mockReset()
  posthogClientMock.autoFailNextIdentifies = 0
  posthogClientMock.featureFlagResult = undefined
  posthogClientMock.featureFlagBehavior = 'resolve'
  posthogClientMock.evaluateCondition = undefined
  posthogClientMock.deferred = null
  pendingIdentityMergeMock.entries = []
  pendingIdentityMergeMock.nextId = 1
  for (const name of postHogEnvNames) {
    const previous = previousPostHogEnv[name]
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  }
  telemetry._resetForTest()
  telemetry._resetTelemetryRelayTargets()
})

describe('telemetry.bucketError', () => {
  it.each([
    ['Operation cancelled by user', 'cancelled'],
    ['request timeout after 30s', 'timeout'],
    ['fetch failed: network unreachable', 'network'],
    ['No space left on disk', 'disk'],
    ['permission denied: /var/log', 'permissions'],
    ['CUDA out of memory', 'oom'],
    ['torch.cuda.OutOfMemoryError: blah', 'oom'],
    ['Killed: process exceeded memory', 'oom'],
    ['CUDA not available', 'cuda_init'],
    ['no CUDA-capable device is detected', 'cuda_init'],
    ['ImportError: cannot import name xformers', 'import_error'],
    ['ModuleNotFoundError: No module named foo', 'import_error'],
    ['node not found: SomeCustomNode', 'node_missing'],
    ['Unknown node type FooNode', 'node_missing'],
    ['RuntimeError: something broke', 'python'],
    ['ValueError: bad input', 'python'],
    ['execution failed -> RuntimeError: bad input', 'python'],
    ['Got AttributeError while computing', 'python'],
    ['see module.error somewhere in foo.py', 'other'],
    ['the user.exception field is set', 'other'],
    ['size mismatch for transformer.h.0.weight', 'shape_mismatch'],
    ["shape '[1, 4, 64, 64]' is invalid for input of size 16384", 'shape_mismatch'],
    ['expected 4 dimensions but got 3', 'shape_mismatch'],
    ['Error while deserializing header: invalid byte 0x12', 'model_load'],
    ['Missing key(s) in state_dict: "transformer.h.0.weight"', 'model_load'],
    ['safetensors_rust.SafetensorError: corrupted', 'model_load'],
    ['Prompt outputs failed validation', 'validation'],
    ['validation_failed for node 5', 'validation'],
    [
      'source-missing: Downloading ComfyUI source from https://gitcode.com/gh_mirrors/co/ComfyUI.git',
      'source_missing'
    ],
    ['source_missing', 'source_missing'],
    ['Access is denied', 'permissions'],
    [
      'macOS denied access to "/Users/example/ComfyUI". Please grant access, then retry.',
      'permissions'
    ],
    ['PollingTimeoutError: Polling aborted due to error: Polling timed out', 'timeout'],
    ['requests.exceptions.ReadTimeout: read timed out', 'timeout'],
    ['workspace not found', 'other'],
    ['Access token expired', 'other'],
    ['prefetch skipped for filepath', 'other'],
    ['Aborted (core dumped)', 'other'],
    ['something blew up', 'other'],
    ['this is just a sentence', 'other'],
    ['', 'unknown']
  ])('buckets %j as %s', (message, bucket) => {
    expect(telemetry.bucketError(message)).toBe(bucket)
  })

  it('accepts Error instances', () => {
    expect(telemetry.bucketError(new Error('connection timeout'))).toBe('timeout')
  })

  it('buckets aborted operations as cancelled', () => {
    const controller = new AbortController()
    controller.abort()
    const named = Object.assign(new Error('Flow stopped'), { name: 'AbortError' })
    expect(telemetry.bucketError(controller.signal.reason)).toBe('cancelled')
    expect(telemetry.bucketError(named)).toBe('cancelled')
  })

  it('buckets denied access as permissions', () => {
    expect(
      telemetry.bucketError(
        "UnauthorizedAccessException: Access to the path 'C:\\ComfyUI' is denied."
      )
    ).toBe('permissions')
    expect(telemetry.bucketError('Access\nis denied')).toBe('permissions')
    expect(telemetry.bucketError("Denied\naccess to '/models'")).toBe('permissions')
    expect(telemetry.bucketError('Denied: access to the model folder')).toBe('permissions')
    expect(telemetry.bucketError({ code: 'ERR_ACCESS_DENIED', message: 'blocked' })).toBe(
      'permissions'
    )
  })

  it('uses messages from serialized error objects', () => {
    expect(telemetry.bucketError({ message: 'ECONNRESET' })).toBe('network')
  })
})

describe('telemetry default event properties', () => {
  it('sends each action once with the Desktop client and preserves unrelated event names', () => {
    setupTelemetry({ bind: 'id' })
    captured.length = 0
    telemetry.capture('comfy.platform.apps.app_opened', { app_id: 'video', client: 'web' })
    telemetry.capture('comfy.platform.session.started')
    telemetry.capture('app:user_logged_in')
    expect(captured.map(({ event }) => event)).toEqual([
      'comfy.platform.apps.app_opened',
      'comfy.platform.session.started',
      'app:user_logged_in'
    ])
    expect(captured[0]?.properties).toMatchObject({ app_id: 'video', client: 'desktop' })
  })

  it('carries sac_state on session.started when read before binding, as boot does', () => {
    setupTelemetry({ bind: null })
    telemetry.setSmartAppControlState('on')
    bindTestAnonymous('boot-id')

    const started = captured.find((c) => c.event === 'comfy.platform.session.started')
    expect(started?.properties).toMatchObject({ sac_state: 'on' })
  })

  it('carries prior_session_unclean on session.started when boot passes it in', () => {
    setupTelemetry({ consent: null, bind: null })
    telemetry._resetForTest()
    telemetry.initTelemetry({
      appVersion: '0.0.0',
      appEnv: 'test',
      isPackaged: true,
      sessionStartProps: { prior_session_unclean: true }
    })
    telemetry.setConsentState('granted')
    bindTestAnonymous('boot-id')

    const started = captured.filter((c) => c.event === 'comfy.platform.session.started')
    expect(started).toHaveLength(1)
    expect(started[0]?.properties).toMatchObject({ prior_session_unclean: true })
  })

  it('adds sac_state to every capture once read, keeping installation_id', () => {
    setupTelemetry({ bind: 'id' })
    telemetry.setSmartAppControlState('off')
    captured.length = 0

    telemetry.capture('comfy.platform.test.event', {})

    expect(captured[0]!.properties).toMatchObject({ sac_state: 'off', platform: process.platform })
    expect(captured[0]!.properties).toHaveProperty('installation_id')
  })

  it.each(['prod', 'staging', 'test'] as const)('reserves %s attribution on the wire', (env) => {
    setupTelemetry({ appEnv: 'prod-v2', deploymentEnv: env, bind: 'id' })
    captured.length = 0
    telemetry.capture('comfy.platform.sidebar.page_opened', { env: 'wrong', app_env: 'wrong' })
    expect(captured[0]?.properties).toMatchObject({
      client: 'desktop',
      env,
      app_env: 'prod-v2'
    })
  })

  it('injects app_version, app_channel, app_env, platform, arch, client on every capture', () => {
    setupTelemetry({ appVersion: '0.7.0-beta.3', appEnv: 'prod', bind: 'id' })
    captured.length = 0

    telemetry.capture('comfy.platform.test.event', { foo: 'bar' })

    expect(captured).toHaveLength(1)
    expect(captured[0]!.properties).toMatchObject({
      foo: 'bar',
      app_version: '0.7.0-beta.3',
      app_channel: 'beta',
      app_env: 'prod',
      is_packaged: true,
      platform: process.platform,
      arch: process.arch,
      client: 'desktop',
      $process_person_profile: false
    })
  })

  it('lists every default property in DEFAULT_EVENT_PROPERTY_NAMES', () => {
    setupTelemetry({ bind: 'id' })
    telemetry.setSmartAppControlState('off')
    captured.length = 0
    telemetry.capture('any.event')
    const keys = Object.keys(captured[0]!.properties ?? {}).filter((key) => !key.startsWith('$'))
    expect(new Set(keys)).toEqual(telemetry.DEFAULT_EVENT_PROPERTY_NAMES)
  })

  it('derives stable channel for a clean semver and unknown for an unfamiliar suffix', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'id' })
    captured.length = 0
    telemetry.capture('any.event')
    expect(captured[0]!.properties).toMatchObject({ app_channel: 'stable' })

    setupTelemetry({ appVersion: '1.0.0-rc.1', appEnv: 'prod', bind: 'id' })
    captured.length = 0
    telemetry.capture('any.event')
    expect(captured[0]!.properties).toMatchObject({ app_channel: 'unknown' })
  })

  it('per-call properties override defaults on key collision', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'id' })
    captured.length = 0

    telemetry.capture('any.event', {
      app_version: 'override-value',
      $process_person_profile: true
    })
    expect(captured[0]!.properties).toMatchObject({
      app_version: 'override-value',
      $process_person_profile: false
    })
  })

  it('merges the same defaults into captureException payloads', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'id' })
    exceptions.length = 0

    telemetry.captureException(new Error('boom'), {
      error_type: 'workspace_auth_gate_initialization_failure'
    })

    expect(exceptions).toHaveLength(1)
    expect(exceptions[0]!.properties).toMatchObject({
      error_type: 'workspace_auth_gate_initialization_failure',
      app_version: '1.0.0',
      client: 'desktop',
      $process_person_profile: false
    })
  })

  it.each([
    ['named', 'field_'],
    ['numeric', '']
  ])('keeps Desktop attribution and anonymous profile policy with 64 %s keys', (_, prefix) => {
    setupTelemetry({ bind: 'id' })
    exceptions.length = 0
    const context = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`${prefix}${i}`, i]))

    telemetry.captureException(new Error('boom'), context)

    const properties = exceptions[0]!.properties!
    expect(Object.keys(properties)).toHaveLength(64)
    expect(properties).toMatchObject({
      client: 'desktop',
      env: 'test',
      app_env: 'test',
      $process_person_profile: false
    })
  })

  it('scrubs exception messages, stacks, and properties at the SDK boundary', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'id' })
    exceptions.length = 0

    const error = new Error('failed at C:\\Users\\alice\\plugin.py?token=secret123')
    error.stack = 'Error: failed\n at C:\\Users\\alice\\plugin.py:1:1 github_pat_1234567890123456'
    telemetry.captureException(error, { account: 'alice@example.com' })

    const capturedError = exceptions[0]!.error as Error
    expect(capturedError.message).not.toContain('alice')
    expect(capturedError.message).not.toContain('secret123')
    expect(capturedError.stack).not.toContain('github_pat_')
    expect(exceptions[0]!.properties?.account).toBe('[REDACTED]')
  })

  it('stamps installation_id (the bound device id) on every captured event', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'install-abc123' })
    captured.length = 0

    telemetry.capture('comfy.platform.execution.session_summary', { foo: 'bar' })
    telemetry.capture('comfy.platform.template.fork', { template_id: 't1' })

    expect(captured).toHaveLength(2)
    expect(captured[0]!.properties).toMatchObject({ installation_id: 'install-abc123' })
    expect(captured[1]!.properties).toMatchObject({ installation_id: 'install-abc123' })
  })

  it('does not identify installation_id or anonymous D at boot', () => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'install-abc123' })

    expect(identifies).toHaveLength(0)
  })
})

describe('telemetry volume policy', () => {
  const SAMPLED_EVENT = 'comfy.platform.comfyui.assets.seeder.scan_completed'
  const candidates = Array.from({ length: 200 }, (_, index) => `volume-install-${index}`)
  const sampledIn = candidates.find((id) => installationSampleBucket(id) < 0.025)!
  const sampledOut = candidates.find((id) => installationSampleBucket(id) >= 0.025)!

  it('never sends a dropped event', () => {
    setupTelemetry({ bind: sampledIn })
    captured.length = 0

    expect(telemetry.capture('billing.capability_read.succeeded', {})).toBe(false)
    telemetry.emit('app:named_values_shadow_diff_mismatch', {})

    expect(captured).toEqual([])
  })

  it('sends a sampled event from a sampled-in installation with its sample rate', () => {
    setupTelemetry({ bind: sampledIn })
    captured.length = 0

    expect(telemetry.capture(SAMPLED_EVENT, { elapsed_ms: 12 })).toBe(true)

    expect(captured).toHaveLength(1)
    expect(captured[0]!.properties).toMatchObject({
      elapsed_ms: 12,
      telemetry_sample_rate: 0.025,
      installation_id: sampledIn
    })
  })

  it('drops a sampled event from a sampled-out installation without spending its rate budget', () => {
    setupTelemetry({ bind: sampledOut })
    captured.length = 0

    for (let i = 0; i < 100; i++) telemetry.capture(SAMPLED_EVENT, {})

    expect(captured).toEqual([])
  })

  it('leaves events outside the policy without a sample rate', () => {
    setupTelemetry({ bind: sampledOut })
    captured.length = 0

    telemetry.capture('comfy.platform.test.event', {})

    expect(captured[0]!.properties).not.toHaveProperty('telemetry_sample_rate')
  })
})

describe('telemetry PostHog client options', () => {
  function constructorOptions(): Record<string, unknown> {
    expect(posthogConstructorCalls).toHaveLength(1)
    return posthogConstructorCalls[0]!.options
  }

  it('passes a feature-flag request timeout above the SDK default to the client', () => {
    setupTelemetry()

    expect(constructorOptions().featureFlagsRequestTimeoutMs).toBe(10_000)
  })

  it('leaves the delivery and geoip options alone', () => {
    setupTelemetry()

    expect(constructorOptions()).toMatchObject({
      flushAt: 20,
      flushInterval: 10_000,
      disableGeoip: false
    })
  })

  it('does not set requestTimeout, which governs a path this app never takes', () => {
    setupTelemetry()

    expect(constructorOptions()).not.toHaveProperty('requestTimeout')
  })

  it('ignores generic PostHog key and host environment variables in packaged builds', () => {
    setupTelemetry({
      env: {
        POSTHOG_API_KEY: 'phx-unrelated-personal-key',
        POSTHOG_HOST: 'https://unrelated-posthog.example'
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'test-key',
      options: { host: DEFAULT_POSTHOG_HOST }
    })
  })

  it('uses packaged defaults when the scoped key and host are absent', () => {
    setupTelemetry({
      env: {
        POSTHOG_API_KEY: 'phx-unrelated-personal-key',
        POSTHOG_HOST: 'https://unrelated-posthog.example',
        COMFY_DESKTOP_POSTHOG_API_KEY: undefined,
        COMFY_DESKTOP_POSTHOG_HOST: undefined
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: DEFAULT_POSTHOG_API_KEY,
      options: { host: DEFAULT_POSTHOG_HOST }
    })
  })

  it('preserves the generic PostHog disable switch in packaged builds', () => {
    setupTelemetry({ env: { POSTHOG_ENABLED: '0' } })

    expect(posthogConstructorCalls).toHaveLength(0)
  })

  it('accepts product-scoped PostHog overrides in packaged builds', () => {
    setupTelemetry({
      env: {
        COMFY_DESKTOP_POSTHOG_API_KEY: 'scoped-key',
        COMFY_DESKTOP_POSTHOG_HOST: 'https://scoped-posthog.example'
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'scoped-key',
      options: { host: 'https://scoped-posthog.example' }
    })
  })

  it('keeps generic PostHog overrides available for unpackaged development', () => {
    setupTelemetry({
      isPackaged: false,
      env: {
        POSTHOG_API_KEY: 'dev-key',
        POSTHOG_HOST: 'https://dev-posthog.example'
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'dev-key',
      options: { host: 'https://dev-posthog.example' }
    })
  })

  it('prefers product-scoped PostHog overrides during unpackaged development', () => {
    setupTelemetry({
      isPackaged: false,
      env: {
        POSTHOG_API_KEY: 'generic-key',
        POSTHOG_HOST: 'https://generic-posthog.example',
        COMFY_DESKTOP_POSTHOG_API_KEY: 'scoped-key',
        COMFY_DESKTOP_POSTHOG_HOST: 'https://scoped-posthog.example'
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'scoped-key',
      options: { host: 'https://scoped-posthog.example' }
    })
  })

  it('routes unpackaged E2E telemetry to the dedicated loopback collector', () => {
    setupTelemetry({
      isPackaged: false,
      env: {
        E2E: '1',
        E2E_POSTHOG_PORT: '4321',
        COMFY_DESKTOP_POSTHOG_HOST: 'https://configured-posthog.example'
      }
    })

    telemetry.capture('comfy.platform.sidebar.page_opened', { from_page: 'home', page: 'apps' })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'phc_desktop_e2e',
      options: { host: 'http://127.0.0.1:4321' }
    })
    expect(captured.some((call) => call.event === 'comfy.platform.sidebar.page_opened')).toBe(true)
  })

  it.each([
    ['without a dedicated port', '1', undefined],
    ['outside E2E', undefined, '4321'],
    ['when E2E is not exactly 1', 'true', '4321'],
    ['with a URL in the port field', '1', 'http://127.0.0.1:4321'],
    ['with a fractional port', '1', '4321.5'],
    ['with port zero', '1', '0'],
    ['with a port above 65535', '1', '65536']
  ])('suppresses unpackaged emission %s', (_title, e2e, port) => {
    setupTelemetry({
      isPackaged: false,
      env: {
        E2E: e2e,
        E2E_POSTHOG_PORT: port,
        COMFY_DESKTOP_POSTHOG_HOST: 'http://127.0.0.1:4321'
      }
    })

    telemetry.capture('comfy.platform.sidebar.page_opened', { from_page: 'home', page: 'apps' })

    expect(captured.some((call) => call.event === 'comfy.platform.sidebar.page_opened')).toBe(false)
  })

  it('ignores the E2E collector port in packaged builds', () => {
    setupTelemetry({ env: { E2E: '1', E2E_POSTHOG_PORT: '4321' } })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'test-key',
      options: { host: DEFAULT_POSTHOG_HOST }
    })
  })

  it('reaches the E2E loopback collector even when PostHog is disabled for development', () => {
    setupTelemetry({
      isPackaged: false,
      env: { E2E: '1', E2E_POSTHOG_PORT: '4321', COMFY_DESKTOP_POSTHOG_ENABLED: '0' }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: 'phc_desktop_e2e',
      options: { host: 'http://127.0.0.1:4321' }
    })
  })

  it('honors the product-scoped disable switch during unpackaged development', () => {
    setupTelemetry({ isPackaged: false, env: { COMFY_DESKTOP_POSTHOG_ENABLED: '0' } })

    expect(posthogConstructorCalls).toHaveLength(0)
  })

  it('accepts common privacy opt-out spellings', () => {
    setupTelemetry({ env: { COMFY_DESKTOP_POSTHOG_ENABLED: 'disabled' } })

    expect(posthogConstructorCalls).toHaveLength(0)
  })

  it('does not let an unrelated inherited spelling disable telemetry', () => {
    setupTelemetry({ env: { POSTHOG_ENABLED: 'unrelated-tool-value' } })

    expect(posthogConstructorCalls).toHaveLength(1)
  })

  it('preserves the generic disable switch during unpackaged development', () => {
    setupTelemetry({ isPackaged: false, env: { POSTHOG_ENABLED: '0' } })

    expect(posthogConstructorCalls).toHaveLength(0)
  })

  it('falls back from whitespace-only overrides to packaged defaults', () => {
    setupTelemetry({
      env: {
        COMFY_DESKTOP_POSTHOG_API_KEY: '  ',
        COMFY_DESKTOP_POSTHOG_HOST: '\t'
      }
    })

    expect(posthogConstructorCalls[0]).toMatchObject({
      apiKey: DEFAULT_POSTHOG_API_KEY,
      options: { host: DEFAULT_POSTHOG_HOST }
    })
  })

  it('rejects a non-HTTPS packaged host override', () => {
    setupTelemetry({ env: { COMFY_DESKTOP_POSTHOG_HOST: 'http://posthog.example' } })

    expect(posthogConstructorCalls).toHaveLength(0)
  })

  it('rejects credentials embedded in a packaged host override', () => {
    setupTelemetry({
      env: { COMFY_DESKTOP_POSTHOG_HOST: 'https://user:password@posthog.example' }
    })

    expect(posthogConstructorCalls).toHaveLength(0)
  })
})

const PLATFORM = { platform: process.platform }
const BASE_PROPS = { ...PLATFORM, app_version: '0.0.0' }

describe('telemetry anonymous flag reads', () => {
  it('classifies an enabled flag as a value result, without implicit capture', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagResult = {
      enabled: true,
      variant: 'beta',
      payload: { flags: ['enable-assets'] }
    }

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toEqual({
      kind: 'value',
      value: 'beta',
      payload: { flags: ['enable-assets'] }
    })
    expect(featureFlagResultCalls).toEqual([
      {
        key: 'desktop_core_beta_features',
        distinctId: 'installation-id',
        options: {
          sendFeatureFlagEvents: false,
          personProperties: BASE_PROPS
        }
      }
    ])
  })

  it('classifies a disabled flag as a value result carrying false', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagResult = {
      enabled: false,
      variant: 'beta',
      payload: { flags: ['enable-assets'] }
    }

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toMatchObject({ kind: 'value', value: false })
  })

  it('classifies a missing flag result as unreachable', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagResult = undefined

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toEqual({ kind: 'unreachable' })
  })

  it('classifies a thrown evaluation request as unreachable', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagBehavior = 'throw'

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toEqual({ kind: 'unreachable' })
  })

  it('classifies a timed-out evaluation request as unreachable', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagBehavior = 'hang'

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 10)
    ).resolves.toEqual({ kind: 'unreachable' })
  })
})

describe('ops-flag person targeting', () => {
  function lastPersonProperties(): unknown {
    const call = featureFlagResultCalls.at(-1)
    return (call?.options as { personProperties?: unknown } | undefined)?.personProperties
  }

  async function evaluate(): Promise<void> {
    await telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
  }

  it('attaches comfy_staff for a staff install once consent is granted', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)

    await evaluate()

    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      comfy_staff: 'true'
    })
  })

  it('leaves the distinct id the installation hash, so bucketing is unchanged', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)

    await evaluate()

    expect(featureFlagResultCalls.at(-1)?.distinctId).toBe('installation-id')
  })

  it('never captures an event for the evaluation, so no person is created', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)

    await evaluate()

    expect(
      (featureFlagResultCalls.at(-1)?.options as { sendFeatureFlagEvents?: boolean } | undefined)
        ?.sendFeatureFlagEvents
    ).toBe(false)
    expect(captured.map((event) => event.event)).not.toContain('$feature_flag_called')
  })

  it('sends the OS the app is running on, not a fixed value', async () => {
    setupTelemetry({ consent: null })
    const original = Object.getOwnPropertyDescriptor(process, 'platform')!
    const other = process.platform === 'win32' ? 'darwin' : 'win32'
    Object.defineProperty(process, 'platform', { value: other, configurable: true })
    try {
      await evaluate()
    } finally {
      Object.defineProperty(process, 'platform', original)
    }

    expect(lastPersonProperties()).toEqual({ platform: other, app_version: '0.0.0' })
  })

  it('sends no comfy_staff for a non-staff install', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(false)

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('sends no comfy_staff when consent is undecided', async () => {
    setupTelemetry({ consent: null })
    telemetry.setFlagEvaluationStaff(true)

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('sends no comfy_staff when consent is denied', async () => {
    setupTelemetry({ consent: 'denied' })
    telemetry.setFlagEvaluationStaff(true)

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('still evaluates the flag without consent, carrying no staff property', async () => {
    setupTelemetry({ consent: 'denied' })
    telemetry.setFlagEvaluationStaff(true)
    posthogClientMock.featureFlagResult = { enabled: true, variant: 'beta', payload: null }

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toMatchObject({ kind: 'value', value: 'beta' })
    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it.each(['granted', 'denied', null] as const)(
    'sends sac_state once read, with consent %s',
    async (consent) => {
      setupTelemetry({ consent })
      telemetry.setSmartAppControlState('on')

      await evaluate()

      expect(lastPersonProperties()).toEqual({ ...BASE_PROPS, sac_state: 'on' })
    }
  )

  it.each([
    [true, 'on'],
    [false, 'off']
  ] as const)(
    'sends beta_features with beta %s, with or without consent',
    async (enabled, value) => {
      for (const consent of ['granted', 'denied', null] as const) {
        setupTelemetry({ consent })
        telemetry.setFlagEvaluationBetaFeatures(enabled)

        await evaluate()

        expect(lastPersonProperties(), `consent ${consent}`).toEqual({
          ...BASE_PROPS,
          beta_features: value
        })
      }
    }
  )

  it('sends no beta_features before the setting has been read', async () => {
    setupTelemetry({ consent: 'granted' })

    await evaluate()

    expect(lastPersonProperties()).not.toHaveProperty('beta_features')
  })

  it('sends no sac_state before it has been read', async () => {
    setupTelemetry({ consent: 'granted' })

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('attaches user_tier once consent is granted', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationUserTier('paid')

    await evaluate()

    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      user_tier: 'paid'
    })
    expect(featureFlagResultCalls.at(-1)?.distinctId).toBe('installation-id')
  })

  it('sends a known free tier too, so a condition can tell free from unknown', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationUserTier('free')

    await evaluate()

    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      user_tier: 'free'
    })
  })

  it('sends no user_tier while the tier is unknown', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationUserTier('paid')
    telemetry.setFlagEvaluationUserTier('unknown')

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it.each(['denied', null] as const)('sends no user_tier with consent %s', async (consent) => {
    setupTelemetry({ consent })
    telemetry.setFlagEvaluationUserTier('paid')

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('sends user_tier alongside comfy_staff for a consented paid staff install', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)
    telemetry.setFlagEvaluationUserTier('paid')

    await evaluate()

    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      comfy_staff: 'true',
      user_tier: 'paid'
    })
  })

  it('drops the consented properties when consent is revoked after binding', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationUserTier('paid')
    telemetry.setConsentState('denied')

    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('sends a tier bound before consent once consent is granted', async () => {
    setupTelemetry({ consent: null })
    telemetry.setFlagEvaluationUserTier('paid')
    telemetry.setConsentState('granted')

    await evaluate()

    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      user_tier: 'paid'
    })
  })

  it('stops sending once the install is reclassified, as on sign-out', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)
    await evaluate()
    expect(lastPersonProperties()).toEqual({
      ...PLATFORM,
      app_version: '0.0.0',
      comfy_staff: 'true'
    })

    telemetry.setFlagEvaluationStaff(false)
    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  it('does not survive a reset, so no classification leaks between launches in-process', async () => {
    setupTelemetry({ consent: 'granted' })
    telemetry.setFlagEvaluationStaff(true)
    telemetry.setFlagEvaluationUserTier('paid')

    setupTelemetry({ consent: 'granted' })
    await evaluate()

    expect(lastPersonProperties()).toEqual(BASE_PROPS)
  })

  describe('against a stand-in `comfy_staff = true` condition', () => {
    function serveStaffOnlyFlag(): void {
      posthogClientMock.evaluateCondition = (options) => {
        if (options?.personProperties?.['comfy_staff'] !== 'true') return { enabled: false }
        return { enabled: true, variant: 'beta', payload: { flags: [{ arg: '--enable-agent' }] } }
      }
    }

    it('matches for a staff install', async () => {
      setupTelemetry({ consent: 'granted' })
      serveStaffOnlyFlag()
      telemetry.setFlagEvaluationStaff(true)

      await expect(
        telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
      ).resolves.toEqual({
        kind: 'value',
        value: 'beta',
        payload: { flags: [{ arg: '--enable-agent' }] }
      })
    })

    it('does not match a non-staff install', async () => {
      setupTelemetry({ consent: 'granted' })
      serveStaffOnlyFlag()
      telemetry.setFlagEvaluationStaff(false)

      await expect(
        telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
      ).resolves.toEqual({ kind: 'value', value: false, payload: undefined })
    })

    it('does not match on the installation hash alone — the bug this fixes', async () => {
      setupTelemetry({ consent: 'granted' })
      serveStaffOnlyFlag()

      await expect(
        telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
      ).resolves.toEqual({ kind: 'value', value: false, payload: undefined })
    })

    it('does not match a staff install that withheld consent', async () => {
      setupTelemetry({ consent: 'denied' })
      serveStaffOnlyFlag()
      telemetry.setFlagEvaluationStaff(true)

      await expect(
        telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
      ).resolves.toEqual({ kind: 'value', value: false, payload: undefined })
    })
  })

  describe('app_version', () => {
    it.each([
      ['undecided', null],
      ['denied', 'denied'],
      ['granted', 'granted']
    ] as const)('is sent when consent is %s', async (_label, consent) => {
      setupTelemetry({ consent, appVersion: '1.1.4' })

      await evaluate()

      expect(lastPersonProperties()).toEqual({
        ...PLATFORM,
        app_version: '1.1.4'
      })
    })

    it('rides alongside comfy_staff for a consented staff install', async () => {
      setupTelemetry({ consent: 'granted', appVersion: '1.1.4' })
      telemetry.setFlagEvaluationStaff(true)

      await evaluate()

      expect(lastPersonProperties()).toEqual({
        ...PLATFORM,
        app_version: '1.1.4',
        comfy_staff: 'true'
      })
    })

    it('is the version initTelemetry was given, verbatim, prerelease included', async () => {
      setupTelemetry({ consent: null, appVersion: '1.1.4-rc.1' })

      await evaluate()

      expect(lastPersonProperties()).toEqual({ ...PLATFORM, app_version: '1.1.4-rc.1' })
    })

    it('is omitted rather than sent empty when the version is unknown', async () => {
      setupTelemetry({ consent: null, appVersion: '' })

      await evaluate()

      expect(lastPersonProperties()).toEqual(PLATFORM)
    })

    describe('against a stand-in `app_version semver_gte 1.1.4` condition', () => {
      function isAtLeast(version: string | undefined, min: [number, number, number]): boolean {
        if (!version) return false
        const [release = '', ...prerelease] = version.split('-')
        const [major = 0, minor = 0, patch = 0] = release.split('.').map(Number)
        if (major !== min[0]) return major > min[0]
        if (minor !== min[1]) return minor > min[1]
        if (patch !== min[2]) return patch > min[2]
        return prerelease.length === 0
      }

      function serveVersionGatedFlag(): void {
        posthogClientMock.evaluateCondition = (options) => {
          if (!isAtLeast(options?.personProperties?.['app_version'], [1, 1, 4])) {
            return { enabled: false }
          }
          return {
            enabled: true,
            variant: 'beta',
            payload: { flags: [{ arg: '--enable-assets-output-scanning' }] }
          }
        }
      }

      it.each(['1.1.4', '1.2.0'])('matches %s, even before consent', async (appVersion) => {
        setupTelemetry({ consent: null, appVersion })
        serveVersionGatedFlag()

        await expect(
          telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
        ).resolves.toMatchObject({ kind: 'value', value: 'beta' })
      })

      it.each(['1.1.3', '1.1.4-rc.1'])('does not match %s', async (appVersion) => {
        setupTelemetry({ consent: 'granted', appVersion })
        serveVersionGatedFlag()

        await expect(
          telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
        ).resolves.toEqual({ kind: 'value', value: false, payload: undefined })
      })
    })
  })
})

describe('telemetry late ops-flag results', () => {
  async function raceLostWith(onLate: (result: unknown) => void): Promise<void> {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagBehavior = 'defer'
    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 0, onLate)
    ).resolves.toEqual({ kind: 'unreachable' })
  }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('reports an explicit value that arrives after the deadline', async () => {
    const late: unknown[] = []
    await raceLostWith((result) => late.push(result))

    posthogClientMock.deferred?.resolve({ enabled: false, variant: 'beta', payload: { a: 1 } })
    await flush()

    expect(late).toEqual([{ kind: 'value', value: false, payload: { a: 1 } }])
  })

  it('reports a late enabled variant as that variant', async () => {
    const late: unknown[] = []
    await raceLostWith((result) => late.push(result))

    posthogClientMock.deferred?.resolve({ enabled: true, variant: 'beta', payload: null })
    await flush()

    expect(late).toEqual([{ kind: 'value', value: 'beta', payload: null }])
  })

  it('withholds a late result that carries no result for the key', async () => {
    const late: unknown[] = []
    await raceLostWith((result) => late.push(result))

    posthogClientMock.deferred?.resolve(undefined)
    await flush()

    expect(late).toEqual([])
  })

  it('withholds a late rejection, without an unhandled rejection', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const late: unknown[] = []
      await raceLostWith((result) => late.push(result))

      posthogClientMock.deferred?.reject(new Error('connection reset'))
      await flush()

      expect(late).toEqual([])
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('does not report late when the fetch wins the race', async () => {
    setupTelemetry({ consent: null, bind: null })
    posthogClientMock.featureFlagResult = { enabled: true, variant: 'beta', payload: null }
    const late: unknown[] = []

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100, (result) =>
        late.push(result)
      )
    ).resolves.toMatchObject({ kind: 'value', value: 'beta' })
    await flush()

    expect(late).toEqual([])
  })

  it('does not report late when the client is not initialised', async () => {
    delete process.env['COMFY_DESKTOP_POSTHOG_API_KEY']
    delete process.env['COMFY_DESKTOP_POSTHOG_ENABLED']
    telemetry._resetForTest()
    const late: unknown[] = []

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 0, (result) =>
        late.push(result)
      )
    ).resolves.toEqual({ kind: 'unreachable' })
    await flush()

    expect(late).toEqual([])
  })
})

describe('telemetry late ops-flag reporting', () => {
  const EVENT = 'comfy.platform.ops_flag.late_result'

  function lateEvents(): CapturedCall[] {
    return captured.filter((call) => call.event === EVENT)
  }

  function lateEvent(): Record<string, unknown> {
    expect(lateEvents()).toHaveLength(1)
    return lateEvents()[0]!.properties ?? {}
  }

  async function raceLostReporting(
    onLate?: (result: unknown) => void,
    options: SetupTelemetryOptions = {}
  ): Promise<void> {
    setupTelemetry(options)
    posthogClientMock.featureFlagBehavior = 'defer'
    captured.length = 0
    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 0, onLate)
    ).resolves.toEqual({ kind: 'unreachable' })
  }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  it('reports a late value, and still hands it to the caller', async () => {
    const late: unknown[] = []
    await raceLostReporting((result) => late.push(result))

    posthogClientMock.deferred?.resolve({ enabled: true, variant: 'beta', payload: { a: 1 } })
    await flush()

    expect(late).toEqual([{ kind: 'value', value: 'beta', payload: { a: 1 } }])
    expect(lateEvent()).toMatchObject({
      flag_key: 'desktop_core_beta_features',
      outcome: 'value'
    })
  })

  it('reports a late miss, and withholds it from the caller', async () => {
    const late: unknown[] = []
    await raceLostReporting((result) => late.push(result))

    posthogClientMock.deferred?.resolve(undefined)
    await flush()

    expect(lateEvent()).toMatchObject({
      flag_key: 'desktop_core_beta_features',
      outcome: 'no_result'
    })
    expect(late).toEqual([])
  })

  it('reports a late rejection with its error bucket, and withholds it from the caller', async () => {
    const late: unknown[] = []
    await raceLostReporting((result) => late.push(result))

    posthogClientMock.deferred?.reject(new Error('request timeout after 30s'))
    await flush()

    expect(lateEvent()).toMatchObject({ outcome: 'rejected', error_bucket: 'timeout' })
    expect(late).toEqual([])
  })

  it('reports how long the abandoned fetch actually ran, not how long it ran past the deadline', async () => {
    await raceLostReporting()
    await sleep(40)

    posthogClientMock.deferred?.resolve(undefined)
    await flush()

    const durationMs = lateEvent()['duration_ms']
    expect(typeof durationMs).toBe('number')
    expect(durationMs as number).toBeGreaterThanOrEqual(25)
  })

  it('reports a timed-out fetch even when no caller registered for late values', async () => {
    await raceLostReporting()

    posthogClientMock.deferred?.resolve(undefined)
    await flush()

    expect(lateEvent()).toMatchObject({ outcome: 'no_result' })
  })

  it('reports nothing when the fetch wins the race', async () => {
    setupTelemetry()
    posthogClientMock.featureFlagResult = { enabled: true, variant: 'beta', payload: null }
    captured.length = 0

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toMatchObject({ kind: 'value' })
    await flush()

    expect(lateEvents()).toEqual([])
  })

  it('reports nothing when the fetch answers IN BAND with no result for the key', async () => {
    setupTelemetry()
    posthogClientMock.featureFlagResult = undefined
    captured.length = 0

    await expect(
      telemetry.getOpsFlagResult('desktop_core_beta_features', 'installation-id', 100)
    ).resolves.toEqual({ kind: 'unreachable' })
    await flush()

    expect(lateEvents()).toEqual([])
  })

  it('does not report without consent, though the read itself still happens', async () => {
    const late: unknown[] = []
    await raceLostReporting((result) => late.push(result), { consent: 'denied' })

    posthogClientMock.deferred?.resolve({ enabled: true, variant: 'beta', payload: null })
    await flush()

    expect(lateEvents()).toEqual([])
    expect(late).toEqual([{ kind: 'value', value: 'beta', payload: null }])
  })

  it('still hands the caller its late value when the capture path throws', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const late: unknown[] = []
      await raceLostReporting((result) => late.push(result))
      posthogClientMock.failNextCaptures = 1

      posthogClientMock.deferred?.resolve({ enabled: false, variant: 'beta', payload: null })
      await flush()

      expect(late).toEqual([{ kind: 'value', value: false, payload: null }])
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('reports the outcome exactly once when the caller itself throws', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      await raceLostReporting(() => {
        throw new Error('persist failed')
      })

      posthogClientMock.deferred?.resolve({ enabled: true, variant: 'beta', payload: null })
      await flush()

      expect(lateEvent()).toMatchObject({ outcome: 'value' })
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('late ops-flag results reaching real persistence', () => {
  const EVENT = 'comfy.platform.ops_flag.late_result'
  const KEY = 'grant-flag'

  function flagsFilePath(): string {
    return path.join(testConfigDir, 'ops-flags.json')
  }

  function seedGrant(): string {
    const stored = JSON.stringify(
      { [KEY]: { value: true, payload: null, fetchedAt: Date.now() } },
      null,
      2
    )
    fs.writeFileSync(flagsFilePath(), stored, 'utf-8')
    fs.writeFileSync(flagsFilePath() + '.bak', stored, 'utf-8')
    return stored
  }

  function makeGrantFlag() {
    return makeOpsFlag<'granted' | 'revoked' | 'unknown'>({
      key: KEY,
      fallback: 'unknown',
      parse: (value) => (value === true ? 'granted' : value === false ? 'revoked' : undefined),
      persist: true
    })
  }

  async function launchLosingTheRace(): Promise<ReturnType<typeof makeGrantFlag>> {
    setupTelemetry()
    posthogClientMock.featureFlagBehavior = 'defer'
    captured.length = 0
    const flag = makeGrantFlag()
    await flag.init({ distinctId: 'installation-id', timeoutMs: 0 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    return flag
  }

  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  function lateEventOutcome(): unknown {
    const events = captured.filter((call) => call.event === EVENT)
    expect(events).toHaveLength(1)
    return events[0]!.properties?.['outcome']
  }

  beforeEach(() => {
    testConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'telemetry-ops-flag-'))
  })

  it('writes a late VALUE through to disk while reporting it', async () => {
    seedGrant()
    const flag = await launchLosingTheRace()

    const answeredAt = Date.now()
    posthogClientMock.deferred?.resolve({ enabled: false, payload: null })
    await flush()

    expect(lateEventOutcome()).toBe('value')
    const stored = JSON.parse(fs.readFileSync(flagsFilePath(), 'utf-8'))
    expect(stored).toEqual({
      [KEY]: { value: false, payload: null, fetchedAt: expect.any(Number) }
    })
    expect(stored[KEY].fetchedAt).toBeGreaterThanOrEqual(answeredAt)
    expect(stored[KEY].fetchedAt).toBeLessThanOrEqual(Date.now())
    expect(await flag.get()).toBe('revoked')
  })

  it('reports a late MISS without letting it reach the file', async () => {
    const stored = seedGrant()
    const flag = await launchLosingTheRace()

    posthogClientMock.deferred?.resolve(undefined)
    await flush()

    expect(lateEventOutcome()).toBe('no_result')
    expect(fs.readFileSync(flagsFilePath(), 'utf-8')).toBe(stored)
    expect(await flag.get()).toBe('granted')
  })

  it('reports a late REJECTION without letting it reach the file', async () => {
    const stored = seedGrant()
    const flag = await launchLosingTheRace()

    posthogClientMock.deferred?.reject(new Error('connection reset'))
    await flush()

    expect(lateEventOutcome()).toBe('rejected')
    expect(fs.readFileSync(flagsFilePath(), 'utf-8')).toBe(stored)
    expect(await flag.get()).toBe('granted')
  })
})

describe('telemetry.captureInstallCompleted', () => {
  beforeEach(() => {
    setupTelemetry({ appVersion: '1.0.0', appEnv: 'prod', bind: 'install-xyz' })
    captured.length = 0
  })

  it('fires comfy.platform.install.completed exactly once with method + express + installation_id', () => {
    telemetry.captureInstallCompleted({
      installationId: 'install-xyz',
      method: 'express',
      express: true
    })

    const completed = captured.filter((c) => c.event === 'comfy.platform.install.completed')
    expect(completed).toHaveLength(1)
    expect(completed[0]!.properties).toMatchObject({
      installation_id: 'install-xyz',
      method: 'express',
      express: true
    })
  })

  it('stamps the durable first_local_install_completed_at $set_once person marker (#1224)', () => {
    telemetry.captureInstallCompleted({
      installationId: 'install-xyz',
      method: 'manual',
      express: false
    })

    expect(captured.find((c) => c.event === 'comfy.platform.person.set')).toBeUndefined()
    telemetry.applyFirebaseUserConsensus('firebase-user')
    expect(identifies.at(-1)?.properties?.$set_once).toHaveProperty(
      'first_local_install_completed_at'
    )
  })

  it.each([
    ['express', true],
    ['manual', false],
    ['adopt', false],
    ['migrate', false]
  ] as const)('carries method=%s / express=%s for each install path', (method, express) => {
    telemetry.captureInstallCompleted({ installationId: 'i1', method, express })
    const completed = captured.filter((c) => c.event === 'comfy.platform.install.completed')
    expect(completed).toHaveLength(1)
    expect(completed[0]!.properties).toMatchObject({ method, express })
  })

  it('boot_completed is a distinct success event carrying the boot_id join key', () => {
    telemetry.capture('comfy.platform.comfyui.boot_completed', {
      installation_id: 'install-xyz',
      boot_id: 'boot-1',
      boot_time_ms: 1234
    })
    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.comfyui.boot_completed'])
    expect(captured[0]!.properties).toMatchObject({
      installation_id: 'install-xyz',
      boot_id: 'boot-1',
      boot_time_ms: 1234
    })
  })

  it('does NOT fire on boot — boot_started is a distinct, separately-emitted event', () => {
    telemetry.capture('comfy.platform.comfyui.boot_started', { installation_id: 'install-xyz' })
    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.comfyui.boot_started'])
    expect(captured.some((c) => c.event === 'comfy.platform.install.completed')).toBe(false)
  })

  it('is consent-gated: no install.completed when consent is not granted', () => {
    telemetry.setConsentState('denied')
    captured.length = 0
    telemetry.captureInstallCompleted({ installationId: 'i1', method: 'manual', express: false })
    expect(captured).toHaveLength(0)
  })

  it('mirrors install.completed to Datadog so on-call has the install success count', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.captureInstallCompleted({ installationId: 'i1', method: 'manual', express: false })

    expect(target.sends).toHaveLength(1)
    expect(target.sends[0]!.data).toMatchObject({
      event: 'comfy.platform.install.completed',
      context: { installation_id: 'i1', method: 'manual', express: false }
    })
  })
})

describe('telemetry health denominators and startup events', () => {
  beforeEach(() => {
    setupTelemetry({ bind: null })
    captured.length = 0
  })

  it('mirrors session.started to Datadog once a relay target is ready', () => {
    bindTestAnonymous('session-id')
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    const started = target.sends.filter(
      (send) => (send.data as { event?: string }).event === 'comfy.platform.session.started'
    )
    expect(started).toHaveLength(1)
    expect(started[0]?.data).toMatchObject({ context: { launch_id: telemetry.launchId } })
    telemetry.emit('comfy.platform.workspace.fallback_shown', { launch_id: telemetry.launchId })
    expect(target.sends.at(-1)?.data).toMatchObject({
      event: 'comfy.platform.workspace.fallback_shown',
      context: { launch_id: telemetry.launchId }
    })
  })

  it('sends a staged startup event to PostHog and Datadog once identity is bound', () => {
    telemetry.stageStartupEvent('comfy.platform.workspace.fallback_shown', {
      launch_id: telemetry.launchId
    })
    expect(captured.some((c) => c.event === 'comfy.platform.workspace.fallback_shown')).toBe(false)

    bindTestAnonymous('startup-id')
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    expect(
      captured.find((c) => c.event === 'comfy.platform.workspace.fallback_shown')?.properties
    ).toMatchObject({ launch_id: telemetry.launchId })
    expect(
      target.sends.some(
        (send) =>
          (send.data as { event?: string }).event === 'comfy.platform.workspace.fallback_shown'
      )
    ).toBe(true)
  })

  it('holds a staged startup event while consent is undecided and sends it once granted', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('undecided-id')
    telemetry.stageStartupEvent('comfy.platform.workspace.fallback_shown', {
      launch_id: telemetry.launchId
    })
    expect(captured.some((c) => c.event === 'comfy.platform.workspace.fallback_shown')).toBe(false)

    telemetry.setConsentState('granted')

    expect(
      captured.filter((c) => c.event === 'comfy.platform.workspace.fallback_shown')
    ).toHaveLength(1)
  })

  it('discards a staged startup event when consent is denied', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('denied-id')
    telemetry.stageStartupEvent('comfy.platform.workspace.fallback_shown', {})

    telemetry.setConsentState('denied')
    telemetry.setConsentState('granted')

    expect(captured.some((c) => c.event === 'comfy.platform.workspace.fallback_shown')).toBe(false)
  })

  it('does not stage a startup event after consent is denied', () => {
    telemetry.setConsentState('denied')
    telemetry.stageStartupEvent('comfy.platform.workspace.fallback_shown', {})
    telemetry.setConsentState('granted')
    bindTestAnonymous('late-id')

    expect(captured.some((c) => c.event === 'comfy.platform.workspace.fallback_shown')).toBe(false)
  })
})

describe('telemetry.trackedStep', () => {
  beforeEach(() => {
    setupTelemetry()
  })

  it('emits .start and .end with duration_ms on success', async () => {
    captured.length = 0
    const result = await telemetry.trackedStep('test.step', { foo: 'bar' }, async () => 42)
    expect(result).toBe(42)
    const events = captured.map((c) => c.event)
    expect(events).toEqual(['test.step.start', 'test.step.end'])
    expect(captured[0]!.properties).toMatchObject({ foo: 'bar' })
    expect(typeof captured[1]!.properties?.duration_ms).toBe('number')
    expect(captured[1]!.properties?.foo).toBe('bar')
  })

  it('emits .start and .error on failure and rethrows', async () => {
    captured.length = 0
    await expect(
      telemetry.trackedStep('install.step', { id: 'x' }, async () => {
        throw new Error('disk full')
      })
    ).rejects.toThrow('disk full')
    const events = captured.map((c) => c.event)
    expect(events).toEqual(['install.step.start', 'install.step.error'])
    expect(captured[1]!.properties).toMatchObject({
      id: 'x',
      error_bucket: 'disk',
      error_message: 'disk full'
    })
    expect(typeof captured[1]!.properties?.duration_ms).toBe('number')
  })

  it('respects consent: capture is skipped when consent is revoked', async () => {
    telemetry.setConsent(false)
    captured.length = 0
    await telemetry.trackedStep('test.step', {}, async () => 'ok')
    expect(captured).toHaveLength(0)
  })

  it('scrubs error_message before emit so user paths never leave the process', async () => {
    captured.length = 0
    await expect(
      telemetry.trackedStep('migrate.flow', { foo: 'bar' }, async () => {
        throw new Error("ENOENT 'C:\\Users\\Administrator\\ComfyUI-Installs\\ComfyUI\\__init__.py'")
      })
    ).rejects.toThrow()
    expect(captured[1]!.event).toBe('migrate.flow.error')
    const msg = captured[1]!.properties?.error_message as string
    expect(msg).toContain('[REDACTED]')
    expect(msg).not.toContain('Administrator')
  })

  it('emits one canonical error for nested steps with failed stage context', async () => {
    captured.length = 0
    await expect(
      telemetry.trackedStep(
        'migrate.flow',
        { source_installation_id: 'source-1' },
        () =>
          telemetry.trackedStep('migrate.register', { installation_id: 'target-1' }, async () => {
            throw new Error('disk full')
          }),
        { canonicalError: true }
      )
    ).rejects.toThrow('disk full')
    const errors = captured.filter((event) => event.event.endsWith('.error'))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      event: 'migrate.flow.error',
      properties: {
        failed_stage: 'migrate.register',
        source_installation_id: 'source-1',
        installation_id: 'target-1'
      }
    })
  })

  it('retains the innermost failure stage through multiple nested steps', async () => {
    captured.length = 0
    await expect(
      telemetry.trackedStep(
        'flow',
        {},
        () =>
          telemetry.trackedStep('middle', {}, () =>
            telemetry.trackedStep('inner', { installation_id: 'target-1' }, async () => {
              throw new Error('disk full')
            })
          ),
        { canonicalError: true }
      )
    ).rejects.toThrow('disk full')

    const errors = captured.filter((event) => event.event.endsWith('.error'))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      event: 'flow.error',
      properties: { failed_stage: 'inner', installation_id: 'target-1' }
    })
  })
})

describe('telemetry SDK-level privacy safety nets', () => {
  beforeEach(() => {
    setupTelemetry()
  })

  it('does not strip $ip: PostHog needs it to derive country (GeoIP enabled)', () => {
    captured.length = 0
    telemetry.capture('comfy.platform.session.started', { foo: 'bar' })
    expect(captured).toHaveLength(1)
    expect(captured[0]!.properties).not.toHaveProperty('$ip')
  })

  it('scrubs string properties as a last-resort safety net for emit sites that forget', () => {
    captured.length = 0
    telemetry.capture('comfy.platform.execution.error', {
      error_class: 'FileNotFoundError',
      error_message: "ENOENT 'C:\\Users\\64911\\Documents\\workflow.json'"
    })
    expect(captured).toHaveLength(1)
    const msg = captured[0]!.properties?.error_message as string
    expect(msg).toContain('[REDACTED]')
    expect(msg).not.toContain('64911')
  })

  it('scrubs string array entries as a last-resort safety net', () => {
    captured.length = 0
    telemetry.capture('comfy.platform.execution.error', {
      model_paths: ['C:\\Users\\64911\\Documents\\model.safetensors', 'LoadImage']
    })
    expect(captured).toHaveLength(1)
    const paths = captured[0]!.properties?.model_paths as string[]
    expect(paths[0]).toContain('[REDACTED]')
    expect(paths[0]).not.toContain('64911')
    expect(paths[1]).toBe('LoadImage')
  })

  it('leaves non-string property types untouched', () => {
    captured.length = 0
    telemetry.capture('comfy.platform.execution.session_summary', {
      completed_count: 7,
      crashed: false
    })
    const props = captured[0]!.properties
    expect(props?.completed_count).toBe(7)
    expect(props?.crashed).toBe(false)
  })
})

describe('telemetry consent state (3-state)', () => {
  beforeEach(() => {
    setupTelemetry({ consent: null, bind: null })
  })

  it('undecided suppresses regular events but allows the consent_decision event', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0

    telemetry.capture('comfy.platform.session.started', { foo: 'bar' })
    telemetry.capture('comfy.platform.first_use.consent_decision', { accepted: false })

    const events = captured.map((c) => c.event)
    expect(events).toEqual(['comfy.platform.first_use.consent_decision'])
  })

  it('denied suppresses everything EXCEPT the consent_decision allow-list entry', () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0

    telemetry.capture('comfy.platform.session.started', {})
    telemetry.capture('comfy.platform.first_use.consent_decision', {
      decision: 'decline',
      telemetry_enabled: false
    })

    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.first_use.consent_decision'])
    expect(captured[0]?.properties).toMatchObject({
      decision: 'decline',
      telemetry_enabled: false
    })
  })

  it('defers session.started while consent is undecided', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('deferred-id', { app_version: '1.2.3' })

    expect(captured).toHaveLength(0)

    telemetry.setConsentState('granted')

    const events = captured.map((c) => c.event)
    expect(events).toContain('comfy.platform.session.started')
    expect(captured.find((c) => c.event === 'comfy.platform.session.started')?.distinctId).toBe(
      'deferred-id'
    )
  })

  it('legacy setConsent(true) maps to granted; setConsent(false) maps to denied', () => {
    telemetry.setConsent(true)
    bindTestAnonymous('legacy-id')
    captured.length = 0
    telemetry.capture('any.event', {})
    expect(captured).toHaveLength(1)

    telemetry.setConsent(false)
    captured.length = 0
    telemetry.capture('any.event', {})
    expect(captured).toHaveLength(0)
  })

  it('captureException is suppressed outside granted', () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('any')
    exceptions.length = 0
    telemetry.captureException(new Error('boom'), {})
    expect(exceptions).toHaveLength(0)

    telemetry.setConsentState('undecided')
    exceptions.length = 0
    telemetry.captureException(new Error('boom'), {})
    expect(exceptions).toHaveLength(0)

    telemetry.setConsentState('granted')
    exceptions.length = 0
    telemetry.captureException(new Error('boom'), {})
    expect(exceptions).toHaveLength(1)
  })

  it('discards deferred data when consent is denied', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('anonymous-id')

    telemetry.registerPersonProperties({ plan: 'pro' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'first' })
    telemetry.captureFirstLaunch({ id_class: 'random_uuid' })
    telemetry.setConsentState('denied')

    telemetry.registerPersonProperties({ locale: 'en' })
    telemetry.captureFirstLaunch({ id_class: 'random_uuid' })
    telemetry.setConsentState('granted')
    telemetry.applyFirebaseUserConsensus('firebase-user')

    expect(captured.some((call) => call.event === 'comfy.platform.app.first_launch')).toBe(false)
    expect(identifies.at(-1)?.properties?.$set).not.toHaveProperty('plan')
    expect(identifies.at(-1)?.properties?.$set).not.toHaveProperty('locale')
    expect(identifies.at(-1)?.properties?.$set_once).toBeUndefined()
  })
})

describe('telemetry.sendSurveyResponse', () => {
  const SURVEY_KEYS = {
    $survey_id: 'survey-id',
    '$survey_response_question-id': 'An app that colors line art'
  }

  function surveyAnswer(answer: string): Record<string, string> {
    return { $survey_id: 'survey-id', '$survey_response_question-id': answer }
  }

  beforeEach(() => {
    setupTelemetry({ consent: null, bind: null })
  })

  it.each(['denied', 'undecided'] as const)(
    'sends the answer the person submitted while consent is %s, and nothing else',
    async (state) => {
      telemetry.setConsentState(state)
      bindTestAnonymous('test-distinct-id')
      captured.length = 0

      telemetry.capture('comfy.platform.session.started', {})
      const sent = await telemetry.sendSurveyResponse(SURVEY_KEYS)

      expect(sent).toBe(true)
      expect(captured.map((c) => c.event)).toEqual(['survey sent'])
      expect(captured[0]).toMatchObject({
        distinctId: 'test-distinct-id',
        properties: { ...SURVEY_KEYS, app_version: '0.0.0', $process_person_profile: false }
      })
    }
  )

  it('keeps survey answers out of the consent-gated capture path', () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0

    expect(telemetry.capture('survey sent', SURVEY_KEYS)).toBe(false)
    expect(captured).toHaveLength(0)
  })

  it('returns false and sends nothing when PostHog is turned off', async () => {
    setupTelemetry({ consent: 'granted', env: { COMFY_DESKTOP_POSTHOG_ENABLED: '0' } })

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)
    expect(posthogConstructorCalls).toHaveLength(0)
    expect(captured).toHaveLength(0)
  })

  it('returns false and sends nothing without a distinct id', async () => {
    telemetry.setConsentState('granted')

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)
    expect(captured).toHaveLength(0)
  })

  it('returns false when PostHog rejects the immediate capture', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0
    posthogClientMock.immediateCaptureOutcome = 'rejected'

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)
    expect(captured).toHaveLength(0)
  })

  it('returns false when PostHog reports that the request failed', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0
    posthogClientMock.immediateCaptureOutcome = 'reported-error'

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)

    posthogClientMock.immediateCaptureOutcome = 'sent'
    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(true)
  })

  it('stops sending once the answer hits the per-event rate limit', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0

    for (let i = 0; i < 60; i++) {
      expect(await telemetry.sendSurveyResponse(surveyAnswer(`An app ${i}`))).toBe(true)
    }

    expect(await telemetry.sendSurveyResponse(surveyAnswer('One more'))).toBe(false)
    expect(captured.filter((c) => c.event === 'survey sent')).toHaveLength(60)
    expect(captured.map((c) => c.event)).not.toContain('comfy.platform.telemetry.rate_limited')
  })

  it('returns false and sends nothing while the signed-in identity is being confirmed', async () => {
    telemetry.setConsentState('granted')
    bindTestAnonymous('test-distinct-id')
    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.applyFirebasePendingConsensus()
    captured.length = 0

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)

    telemetry.releaseFirebasePendingConsensus()
    expect(captured.filter((c) => c.event === 'survey sent')).toHaveLength(0)
  })

  it('drops a queued answer when identity confirmation starts before its turn to send', async () => {
    telemetry.setConsentState('granted')
    bindTestAnonymous('test-distinct-id')
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0
    posthogClientMock.immediateCaptureOutcome = 'deferred'

    const first = telemetry.sendSurveyResponse(surveyAnswer('First app'))
    const second = telemetry.sendSurveyResponse(surveyAnswer('Second app'))
    await vi.waitFor(() => expect(pendingImmediateCaptures).toHaveLength(1))
    telemetry.applyFirebasePendingConsensus()
    pendingImmediateCaptures[0]!.accept()

    expect(await first).toBe(true)
    expect(await second).toBe(false)
    expect(pendingImmediateCaptures).toHaveLength(1)
    expect(
      captured
        .filter((c) => c.event === 'survey sent')
        .map((c) => c.properties?.['$survey_response_question-id'])
    ).toEqual(['First app'])
  })

  it('drops a queued answer when a different user is confirmed before its turn to send', async () => {
    telemetry.setConsentState('granted')
    bindTestAnonymous('test-distinct-id')
    telemetry.applyFirebaseUserConsensus('user-a')
    captured.length = 0
    posthogClientMock.immediateCaptureOutcome = 'deferred'

    const first = telemetry.sendSurveyResponse(surveyAnswer('First app'))
    const second = telemetry.sendSurveyResponse(surveyAnswer('Second app'))
    await vi.waitFor(() => expect(pendingImmediateCaptures).toHaveLength(1))
    telemetry.applyFirebasePendingConsensus()
    telemetry.applyFirebaseUserConsensus('user-b')
    pendingImmediateCaptures[0]!.accept()

    expect(await first).toBe(true)
    expect(await second).toBe(false)
    expect(pendingImmediateCaptures).toHaveLength(1)
    expect(
      captured
        .filter((c) => c.event === 'survey sent')
        .map((c) => c.properties?.['$survey_response_question-id'])
    ).toEqual(['First app'])
  })

  it('sends answers on a PostHog client of their own, made on the first send and reused', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    expect(posthogInstances).toHaveLength(1)

    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(true)
    expect(await telemetry.sendSurveyResponse(surveyAnswer('Another app'))).toBe(true)

    expect(posthogInstances).toHaveLength(2)
    expect(posthogConstructorCalls[1]).toEqual({
      apiKey: 'test-key',
      options: { host: DEFAULT_POSTHOG_HOST, disableGeoip: false }
    })
  })

  it('still reports a sent answer when the main client fails a request meanwhile', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    posthogClientMock.immediateCaptureOutcome = 'deferred'

    const result = telemetry.sendSurveyResponse(surveyAnswer('An app'))
    await vi.waitFor(() => expect(pendingImmediateCaptures).toHaveLength(1))
    posthogInstances[0]!.emitError(new Error('flag request failed'))
    pendingImmediateCaptures[0]!.accept()

    expect(await result).toBe(true)
  })

  it('sends overlapping answers one after the other, each with its own result', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    captured.length = 0
    posthogClientMock.immediateCaptureOutcome = 'deferred'

    const first = telemetry.sendSurveyResponse(surveyAnswer('First app'))
    const second = telemetry.sendSurveyResponse(surveyAnswer('Second app'))
    await vi.waitFor(() => expect(pendingImmediateCaptures).toHaveLength(1))
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(pendingImmediateCaptures).toHaveLength(1)

    pendingImmediateCaptures[0]!.reportError()
    expect(await first).toBe(false)

    await vi.waitFor(() => expect(pendingImmediateCaptures).toHaveLength(2))
    pendingImmediateCaptures[1]!.accept()
    expect(await second).toBe(true)

    expect(
      captured
        .filter((c) => c.event === 'survey sent')
        .map((c) => c.properties?.['$survey_response_question-id'])
    ).toEqual(['Second app'])
  })

  it('shuts the survey client down with the main client', async () => {
    telemetry.setConsentState('denied')
    bindTestAnonymous('test-distinct-id')
    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(true)

    await telemetry.shutdown('quit')

    expect(posthogInstances.map((instance) => instance.shutdownCalls)).toEqual([1, 1])
    expect(await telemetry.sendSurveyResponse(surveyAnswer('An app'))).toBe(false)
  })
})

it('holds repeated quit requests until telemetry finishes draining', async () => {
  setupTelemetry({ consent: 'granted', bind: 'test-distinct-id' })
  const drain = Promise.withResolvers<void>()
  const shutdown = vi.spyOn(posthogInstances[0]!, 'shutdown').mockReturnValueOnce(drain.promise)
  telemetry.installAppHooks()
  const beforeQuit = electronAppMock.on.mock.calls.find(([event]) => event === 'before-quit')?.[1]
  if (!beforeQuit) throw new Error('Telemetry did not register a before-quit listener')

  const quit = { preventDefault: vi.fn() } as unknown as Electron.Event
  const repeatedQuit = { preventDefault: vi.fn() } as unknown as Electron.Event
  const resumedQuit = { preventDefault: vi.fn() } as unknown as Electron.Event
  try {
    beforeQuit(quit)
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce())
    beforeQuit(repeatedQuit)

    expect(quit.preventDefault).toHaveBeenCalledOnce()
    expect(repeatedQuit.preventDefault).toHaveBeenCalledOnce()
    expect(electronAppMock.quit).not.toHaveBeenCalled()
  } finally {
    drain.resolve()
    await vi.waitFor(() => expect(electronAppMock.quit).toHaveBeenCalledOnce())
  }

  beforeQuit(resumedQuit)
  expect(resumedQuit.preventDefault).not.toHaveBeenCalled()
  expect(captured.filter(({ event }) => event === 'comfy.platform.session.ended')).toHaveLength(1)
})

describe('telemetry pre-consent person properties', () => {
  beforeEach(() => {
    setupTelemetry({ consent: null, bind: null })
  })

  it('applies latest $set and first $set_once values at Firebase bind', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('id', { app_version: '1.0.0' })

    telemetry.registerPersonProperties({ gpu_tier: 'low', locale: 'en' })
    telemetry.registerPersonProperties({ gpu_tier: 'mid', theme: 'dark' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'first' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'second' })

    telemetry.setConsentState('granted')
    expect(identifies).toHaveLength(0)
    telemetry.applyFirebaseUserConsensus('firebase-user')

    expect(identifies.at(-1)?.properties?.$set).toMatchObject({
      app_version: '1.0.0',
      gpu_tier: 'mid',
      locale: 'en',
      theme: 'dark'
    })
    expect(identifies.at(-1)?.properties?.$set_once).toEqual({
      first_generation_at: 'first'
    })
  })
})

describe('telemetry.captureFirstLaunch (deferred once-ever event)', () => {
  beforeEach(() => {
    setupTelemetry({ consent: null, bind: null })
  })

  it('queues on a fresh install (undecided) and ships on the grant transition', () => {
    telemetry.setConsentState('undecided')
    bindTestAnonymous('install-id')
    captured.length = 0

    telemetry.captureFirstLaunch({ id_class: 'machine_derived', locale: 'en' })
    expect(captured).toHaveLength(0)

    telemetry.setConsentState('granted')

    const ev = captured.find((c) => c.event === 'comfy.platform.app.first_launch')
    expect(ev?.distinctId).toBe('install-id')
    expect(ev?.properties).toMatchObject({ id_class: 'machine_derived', locale: 'en' })
  })

  it('captures immediately when consent is already granted', () => {
    telemetry.setConsentState('granted')
    bindTestAnonymous('install-id')
    captured.length = 0

    telemetry.captureFirstLaunch({ id_class: 'random_uuid', locale: 'fr' })

    const ev = captured.find((c) => c.event === 'comfy.platform.app.first_launch')
    expect(ev?.properties).toMatchObject({ id_class: 'random_uuid', locale: 'fr' })
  })
})

describe('telemetry Firebase consensus identity lifecycle', () => {
  beforeEach(() => {
    setupTelemetry({ bind: null })
    telemetry.bindAnonymousId('anonymous-start', 'installation-id-fake')
    telemetry._resetTelemetryRelayTargets()
  })

  it('identifies Firebase UID with the active W/D and deferred person properties', () => {
    identifies.length = 0
    captured.length = 0
    telemetry.registerPersonProperties({ gpu_tier: 'high' })
    telemetry.registerPersonProperties({ email_domain: 'example.com' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'first' })

    expect(captured).toHaveLength(0)

    telemetry.applyFirebaseUserConsensus('user-123')

    const last = identifies.at(-1)!
    expect(last.distinctId).toBe('user-123')
    expect(last.properties?.$anon_distinct_id).toBe('anonymous-start')
    expect(last.properties?.$set).toMatchObject({
      is_authenticated: true,
      email_domain: 'example.com',
      gpu_tier: 'high',
      installation_id: 'installation-id-fake'
    })
    expect(last.properties?.$set_once).toEqual({ first_generation_at: 'first' })
    expect(captured.find((c) => c.event === 'app:user_logged_in')).toBeUndefined()
    telemetry.capture('authenticated.event')
    expect(captured.at(-1)?.properties).not.toHaveProperty('$process_person_profile')
  })

  it('keeps pre-first-login enrichment through a signed-out report while unbound', () => {
    identifies.length = 0
    telemetry.registerPersonProperties({ gpu_tier: 'high' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'first' })

    telemetry.applyFirebaseAnonymousConsensus()

    expect(anonymousIdentityMock.index).toBe(0)
    expect(captured.find((c) => c.event === 'comfy.platform.person.set')).toBeUndefined()

    telemetry.applyFirebaseUserConsensus('user-123')

    const last = identifies.at(-1)!
    expect(last.properties?.$set).toMatchObject({ gpu_tier: 'high' })
    expect(last.properties?.$set_once).toEqual({ first_generation_at: 'first' })
  })

  it('replays an unacknowledged identity merge after restart', async () => {
    posthogClientMock.autoFailNextIdentifies = 1

    telemetry.registerPersonProperties({ gpu_tier: 'high' })
    telemetry.registerPersonPropertiesOnce({ first_generation_at: 'first' })
    telemetry.applyFirebaseUserConsensus('user-123')
    await vi.waitFor(() => expect(pendingIdentityMergeMock.entries).toHaveLength(1))

    telemetry._resetForTest()
    identifies.length = 0
    telemetry.initTelemetry({ appVersion: '0.0.0', appEnv: 'test', isPackaged: true })
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('anonymous-next-1', 'installation-id-fake')

    await vi.waitFor(() => expect(pendingIdentityMergeMock.entries).toHaveLength(0))
    expect(identifies).toContainEqual({
      distinctId: 'user-123',
      properties: {
        $set: {
          gpu_tier: 'high',
          installation_id: 'installation-id-fake',
          is_authenticated: true
        },
        $set_once: { first_generation_at: 'first' },
        $anon_distinct_id: 'anonymous-start'
      }
    })
  })

  it('requeues an unacknowledged identity merge on a later same-process trigger', async () => {
    posthogClientMock.autoFailNextIdentifies = 1

    telemetry.applyFirebaseUserConsensus('user-123')
    expect(pendingIdentityMergeMock.entries).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 0))
    identifies.length = 0

    telemetry.applyFirebaseUserConsensus('user-123')

    await vi.waitFor(() => expect(pendingIdentityMergeMock.entries).toHaveLength(0))
    expect(identifies).toContainEqual(
      expect.objectContaining({
        distinctId: 'user-123',
        properties: expect.objectContaining({ $anon_distinct_id: 'anonymous-start' })
      })
    )
  })

  it('keeps repeated binds of the same Firebase UID idempotent', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    expect(identifies).toHaveLength(1)
    expect(anonymousIdentityMock.index).toBe(1)
    captured.length = 0

    telemetry.applyFirebaseUserConsensus('user-123')

    expect(identifies).toHaveLength(1)
    expect(anonymousIdentityMock.index).toBe(1)
    expect(captured).toHaveLength(0)

    telemetry.registerPersonProperties({ plan: 'pro' })
    telemetry.applyFirebaseUserConsensus('user-123')

    expect(identifies).toHaveLength(1)
    expect(anonymousIdentityMock.index).toBe(1)
    expect(captured.filter((call) => call.event === 'app:user_logged_in')).toHaveLength(0)
    expect(captured).toHaveLength(1)
    expect(captured[0]).toMatchObject({
      distinctId: 'user-123',
      event: 'comfy.platform.person.set',
      properties: { $set: { plan: 'pro' } }
    })
  })

  it('anonymous consensus adopts the fresh D reserved before bind', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    identifies.length = 0
    captured.length = 0

    telemetry.applyFirebaseAnonymousConsensus()

    expect(identifies).toHaveLength(0)
    const personSet = captured.find((c) => c.event === 'comfy.platform.person.set')
    expect(personSet?.distinctId).toBe('user-123')
    expect((personSet?.properties as { $set?: Record<string, unknown> })?.$set).toEqual({
      is_authenticated: false
    })

    telemetry.capture('any.event', { foo: 1 })
    expect(captured.at(-1)?.distinctId).toBe('anonymous-next-1')
    expect(captured.at(-1)?.properties).toMatchObject({
      installation_id: 'installation-id-fake',
      $process_person_profile: false
    })
  })

  it('quarantines authenticated writes while pending and replays them on same-user resolution', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    identifies.length = 0
    captured.length = 0
    exceptions.length = 0

    telemetry.applyFirebasePendingConsensus()
    expect(telemetry.capture('pending.event')).toBe(true)
    telemetry.captureException(new Error('pending'))
    telemetry.registerPersonProperties({ plan: 'pro' })

    expect(identifies).toHaveLength(0)
    expect(captured).toHaveLength(0)
    expect(exceptions).toHaveLength(0)
    expect(anonymousIdentityMock.index).toBe(1)

    telemetry.applyFirebaseUserConsensus('user-123')

    expect(identifies).toHaveLength(0)
    expect(captured.map((call) => call.event)).toContain('pending.event')
    expect(exceptions).toHaveLength(1)
    expect(captured.every((call) => call.distinctId === 'user-123')).toBe(true)
    expect(captured.at(-1)).toMatchObject({
      distinctId: 'user-123',
      event: 'comfy.platform.person.set',
      properties: { $set: { plan: 'pro' } }
    })
    telemetry.capture('resolved.event')
    expect(captured.at(-1)?.distinctId).toBe('user-123')
  })

  it('discards quarantined writes when pending resolves to a different user', () => {
    telemetry.applyFirebaseUserConsensus('user-a')
    captured.length = 0
    exceptions.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.capture('during.switch')
    telemetry.captureException(new Error('during switch'))
    telemetry.applyFirebaseUserConsensus('user-b')

    expect(captured.filter((call) => call.event === 'during.switch')).toHaveLength(0)
    expect(exceptions).toHaveLength(0)
  })

  it('release ends the quarantine keeping the bound identity and replays held writes', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    identifies.length = 0
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.capture('held.event')
    expect(captured).toHaveLength(0)

    telemetry.releaseFirebasePendingConsensus()

    expect(identifies).toHaveLength(0)
    expect(captured.map((call) => call.event)).toContain('held.event')
    expect(captured.every((call) => call.distinctId === 'user-123')).toBe(true)
    telemetry.capture('after.release')
    expect(captured.at(-1)?.distinctId).toBe('user-123')
  })

  it('drains quarantined writes and the session end through a mid-navigation quit', async () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.capture('before.quit')
    await telemetry.shutdown('quit')

    expect(captured.map((call) => call.event)).toContain('before.quit')
    const ended = captured.find((call) => call.event === 'comfy.platform.session.ended')
    expect(ended?.distinctId).toBe('user-123')
  })

  it('captures a still-staged login attribution during shutdown', async () => {
    telemetry.stageLoginAttribution('user-123', { via: 'desktop_login_code' })
    captured.length = 0

    await telemetry.shutdown('quit')

    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toEqual([
      expect.objectContaining({
        properties: expect.objectContaining({ via: 'desktop_login_code' })
      })
    ])
  })

  it('discards a staged attribution at shutdown while a different user is still bound', async () => {
    telemetry.applyFirebaseUserConsensus('user-a')
    telemetry.applyFirebasePendingConsensus()
    telemetry.stageLoginAttribution('user-b', { via: 'desktop_login_code' })
    captured.length = 0

    await telemetry.shutdown('quit')

    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toHaveLength(0)
    const ended = captured.find((call) => call.event === 'comfy.platform.session.ended')
    expect(ended?.distinctId).toBe('user-a')
  })

  it('rate-limits at queue time and replays without re-tripping the limiter', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    for (let i = 0; i < 60; i++) {
      expect(telemetry.capture('burst.event', { i })).toBe(true)
    }
    expect(telemetry.capture('burst.event', { i: 60 })).toBe(false)

    telemetry.applyFirebaseUserConsensus('user-123')

    expect(captured.filter((call) => call.event === 'burst.event')).toHaveLength(60)
    expect(
      captured.filter((call) => call.event === 'comfy.platform.telemetry.rate_limited')
    ).toHaveLength(0)
    expect(captured.find((call) => call.event === 'burst.event')?.timestamp).toBeInstanceOf(Date)
  })

  it('defers emit() renderer forwarding with the quarantined write until it ships', () => {
    const { wc, sends } = makeStubWebContents()
    registerReadyRelayTarget(wc)
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.emit('comfy.platform.execution.error', { variant: 'standalone' })
    expect(sends).toHaveLength(0)

    telemetry.applyFirebaseUserConsensus('user-123')

    expect(captured.map((call) => call.event)).toContain('comfy.platform.execution.error')
    expect(sends).toHaveLength(1)
  })

  it('drops the deferred Datadog mirror when a quarantined exception is discarded', () => {
    const { wc, sends } = makeStubWebContents()
    registerReadyRelayTarget(wc)
    telemetry.applyFirebaseUserConsensus('user-a')
    captured.length = 0
    exceptions.length = 0

    telemetry.applyFirebasePendingConsensus()
    expect(telemetry.captureExceptionAndForward(new Error('boom'), { source: 'test' })).toBe(true)
    expect(sends).toHaveLength(0)
    expect(exceptions).toHaveLength(0)

    telemetry.applyFirebaseUserConsensus('user-b')

    expect(exceptions).toHaveLength(0)
    expect(sends).toHaveLength(0)
  })

  it('applies $set_once markers deferred by the quarantine before a signed-out detach', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.registerPersonPropertiesOnce({ first_local_install_completed_at: 't1' })
    expect(captured).toHaveLength(0)

    telemetry.applyFirebaseAnonymousConsensus()

    const sets = captured.filter((call) => call.event === 'comfy.platform.person.set')
    expect(sets[0]).toMatchObject({
      distinctId: 'user-123',
      properties: { $set_once: { first_local_install_completed_at: 't1' } }
    })
  })

  it('keeps anonymous events flowing while first-login consensus is pending', () => {
    telemetry.applyFirebasePendingConsensus()
    telemetry.capture('anon.event')

    expect(captured.at(-1)).toMatchObject({
      distinctId: 'anonymous-start',
      event: 'anon.event',
      properties: expect.objectContaining({ $process_person_profile: false })
    })
  })

  it('emits login attribution when a same-user re-authentication resolves', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    identifies.length = 0
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.stageLoginAttribution('user-123', { via: 'desktop_login_code' })
    telemetry.bindUserId('user-123', {})

    expect(identifies).toHaveLength(0)
    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toEqual([
      expect.objectContaining({
        distinctId: 'user-123',
        properties: expect.objectContaining({ via: 'desktop_login_code' })
      })
    ])
  })

  it('attributes an account-switch login to the new UID at bind time', () => {
    telemetry.applyFirebaseUserConsensus('user-a')
    identifies.length = 0
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.stageLoginAttribution('user-b', { via: 'desktop_login_code' })
    telemetry.bindUserId('user-b', {})

    expect(identifies).toHaveLength(1)
    expect(identifies[0]).toMatchObject({
      distinctId: 'user-b',
      properties: { $anon_distinct_id: 'anonymous-next-1' }
    })
    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toEqual([
      expect.objectContaining({
        distinctId: 'user-b',
        properties: expect.objectContaining({ via: 'desktop_login_code' })
      })
    ])
  })

  it('discards a staged login attribution when consensus resolves signed out first', () => {
    telemetry.setConsentState('undecided')
    telemetry.stageLoginAttribution('user-b', { via: 'desktop_login_code' })
    telemetry.bindUserId('user-b', {})
    telemetry.applyFirebaseAnonymousConsensus()
    telemetry.setConsentState('granted')
    telemetry.applyFirebaseUserConsensus('user-b')

    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toHaveLength(0)
  })

  it('discards a staged login attribution when a different user is confirmed', () => {
    telemetry.stageLoginAttribution('user-a', { via: 'desktop_login_code' })
    telemetry.applyFirebaseUserConsensus('user-b')
    telemetry.applyFirebaseUserConsensus('user-a')

    expect(
      captured.filter((call) => call.event === 'comfy.platform.identity.login_attributed')
    ).toHaveLength(0)
  })

  it('does not flush a deferred UID while renderer consensus is pending', () => {
    telemetry.setConsentState('undecided')
    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.applyFirebasePendingConsensus()

    telemetry.setConsentState('granted')
    expect(identifies).toHaveLength(0)

    telemetry.applyFirebaseUserConsensus('user-123')
    expect(identifies).toHaveLength(1)
    expect(identifies[0]?.distinctId).toBe('user-123')
  })

  it('performs the full anonymous transition only after pending resolves signed out', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebasePendingConsensus()
    telemetry.applyFirebaseAnonymousConsensus()

    const personSet = captured.find((call) => call.event === 'comfy.platform.person.set')
    expect(personSet).toMatchObject({
      distinctId: 'user-123',
      properties: { $set: { is_authenticated: false } }
    })
    telemetry.capture('after.confirmed.logout')
    expect(captured.at(-1)?.distinctId).toBe('anonymous-next-1')
  })

  it('ends the pending quarantine when consensus resolves while consent is denied', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.applyFirebasePendingConsensus()

    telemetry.setConsentState('denied')
    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.setConsentState('granted')
    captured.length = 0

    expect(telemetry.capture('after.denied.resolution')).toBe(true)
    expect(captured.at(-1)?.distinctId).toBe('user-123')
  })

  it('detaches the stale binding when an account switch resolves during denied consent', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.applyFirebasePendingConsensus()

    telemetry.setConsentState('denied')
    telemetry.applyFirebaseUserConsensus('user-456')
    telemetry.setConsentState('granted')

    captured.length = 0
    expect(telemetry.capture('between.replays')).toBe(true)
    expect(captured.at(-1)?.distinctId).toBe('anonymous-next-1')

    telemetry.applyFirebaseUserConsensus('user-456')
    captured.length = 0
    telemetry.capture('after.switch')
    expect(captured.at(-1)?.distinctId).toBe('user-456')
  })

  it('uses a different anonymous D for an account switch', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    captured.length = 0

    telemetry.applyFirebaseUserConsensus('user-456')

    expect(identifies.at(-1)).toMatchObject({
      distinctId: 'user-456',
      properties: { $anon_distinct_id: 'anonymous-next-1' }
    })
    expect(
      captured.find(
        (call) => call.event === 'comfy.platform.person.set' && call.distinctId === 'user-123'
      )
    ).toBeDefined()

    telemetry.applyFirebaseAnonymousConsensus()
    telemetry.capture('after.switch.logout')
    expect(captured.at(-1)?.distinctId).toBe('anonymous-next-2')
  })

  it('defers Firebase UID until consent is granted', () => {
    telemetry.setConsentState('undecided')
    identifies.length = 0
    captured.length = 0
    telemetry.applyFirebaseUserConsensus('user-456')
    expect(identifies).toHaveLength(0)
    expect(captured).toHaveLength(0)

    telemetry.setConsentState('granted')

    expect(identifies.at(-1)).toMatchObject({
      distinctId: 'user-456',
      properties: { $anon_distinct_id: 'anonymous-start' }
    })
  })

  it('binds a main-verified interactive sign-in through the consensus path', () => {
    telemetry.bindUserId('bridge-user', { plan: 'pro' })

    expect(identifies).toHaveLength(1)
    expect(identifies.at(-1)).toMatchObject({
      distinctId: 'bridge-user',
      properties: expect.objectContaining({
        $anon_distinct_id: 'anonymous-start',
        $set: expect.objectContaining({ plan: 'pro' })
      })
    })
    expect(captured.find((c) => c.event === 'app:user_logged_in')).toMatchObject({
      distinctId: 'bridge-user'
    })

    telemetry.bindUserId('bridge-user', { plan: 'pro' })
    expect(identifies).toHaveLength(1)
  })

  it('fails closed without identifying when the next D cannot be persisted', () => {
    anonymousIdentityMock.fail = true
    identifies.length = 0

    telemetry.applyFirebaseUserConsensus('user-123')
    telemetry.capture('still.anonymous')

    expect(identifies).toHaveLength(0)
    expect(captured.at(-1)).toMatchObject({
      distinctId: 'anonymous-start',
      properties: { $process_person_profile: false }
    })
  })
})

describe('telemetry.forwardToRenderer + telemetry-relay registry', () => {
  beforeEach(() => {
    setupTelemetry()
    captured.length = 0
  })

  it('forwards each action to exactly one ready relay target with mainAlreadyCaptured=true', () => {
    const a = makeStubWebContents()
    const b = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    registerReadyRelayTarget(b.wc)

    telemetry.forwardToRenderer('comfy.platform.execution.error', { foo: 'bar' })

    expect(a.sends).toHaveLength(1)
    expect(a.sends[0]).toMatchObject({
      channel: 'telemetry-action-from-main',
      data: {
        event: 'comfy.platform.execution.error',
        context: { foo: 'bar' },
        mainAlreadyCaptured: true
      }
    })
    expect(b.sends).toHaveLength(0)
  })

  it('forwards each exception to exactly one ready relay target', () => {
    const a = makeStubWebContents()
    const b = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    registerReadyRelayTarget(b.wc)

    telemetry.forwardExceptionToRenderer({ origin: 'main-process' }, new Error('boom'))

    expect(a.sends.map((send) => send.channel)).toEqual(['dd-error'])
    expect(b.sends).toHaveLength(0)
  })

  it('moves to the next ready relay target when the current one is destroyed', () => {
    const a = makeStubWebContents()
    const b = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    registerReadyRelayTarget(b.wc)

    a.destroy()
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})

    expect(b.sends).toHaveLength(1)
  })

  it('holds forwarded signals until a registered relay target reports ready, then sends them in order', () => {
    const target = makeStubWebContents()
    telemetry.registerTelemetryRelayTarget(target.wc)

    telemetry.forwardToRenderer('comfy.platform.execution.error', { i: 1 })
    telemetry.forwardExceptionToRenderer({ origin: 'main-process' }, new Error('early crash'))
    expect(target.sends).toHaveLength(0)
    expect(telemetry._relayBufferLength()).toBe(2)

    expect(telemetry.markTelemetryRelayTargetReady(target.wc)).toBe(true)

    expect(target.sends.map((send) => send.channel)).toEqual([
      'telemetry-action-from-main',
      'dd-error'
    ])
    expect(telemetry._relayBufferLength()).toBe(0)
  })

  it('holds Run vitals for their own title bar while other title bars are ready', () => {
    const target = makeStubWebContents()
    const other = makeStubWebContents()
    telemetry.setConsentState('granted')
    telemetry.registerTelemetryRelayTarget(target.wc)
    registerReadyRelayTarget(other.wc)

    const started = 'app:workflow_run_image_output_started'
    const resolved = 'app:workflow_run_image_output_resolved'
    telemetry.relayRunImageOutput(target.wc, started, { duration_ms: 1 })
    telemetry.relayRunImageOutput(target.wc, resolved, { duration_ms: 30 })
    telemetry.forwardToRenderer('comfy.platform.execution.error')

    expect(target.sends).toEqual([])
    expect(other.sends).toHaveLength(1)

    expect(telemetry.markTelemetryRelayTargetReady(target.wc)).toBe(true)
    expect(target.sends).toEqual([
      {
        channel: 'telemetry-action-from-main',
        data: { event: started, context: { duration_ms: 1 }, mainAlreadyCaptured: true }
      },
      {
        channel: 'telemetry-action-from-main',
        data: { event: resolved, context: { duration_ms: 30 }, mainAlreadyCaptured: true }
      }
    ])
    expect(other.sends).toHaveLength(1)
  })

  it('discards held Run vitals when consent is revoked or the originating title bar closes', () => {
    const revoked = makeStubWebContents()
    const closed = makeStubWebContents()
    const event = 'app:workflow_run_image_output_started'
    telemetry.setConsentState('granted')
    telemetry.registerTelemetryRelayTarget(revoked.wc)
    telemetry.relayRunImageOutput(revoked.wc, event, {})
    telemetry.setConsentState('denied')
    telemetry.setConsentState('granted')
    telemetry.markTelemetryRelayTargetReady(revoked.wc)

    telemetry.registerTelemetryRelayTarget(closed.wc)
    telemetry.relayRunImageOutput(closed.wc, event, {})
    telemetry.unregisterTelemetryRelayTarget(closed.wc)
    registerReadyRelayTarget(closed.wc)

    expect(revoked.sends).toEqual([])
    expect(closed.sends).toEqual([])
  })

  it('holds forwarded signals while no relay target is registered at all', () => {
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})
    expect(telemetry._relayBufferLength()).toBe(1)

    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    expect(target.sends).toHaveLength(1)
  })

  it('ignores a ready report from a WebContents that is not a registered relay target', () => {
    const stranger = makeStubWebContents()
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})

    expect(telemetry.markTelemetryRelayTargetReady(stranger.wc)).toBe(false)

    expect(stranger.sends).toHaveLength(0)
    expect(telemetry._relayBufferLength()).toBe(1)
  })

  it('keeps only the newest signals past the buffer cap and reports how many were dropped', () => {
    for (let i = 0; i < telemetry.RELAY_BUFFER_CAP + 5; i++) {
      telemetry.forwardExceptionToRenderer({ origin: 'main-process' }, new Error(`e${i}`))
    }
    expect(telemetry._relayBufferLength()).toBe(telemetry.RELAY_BUFFER_CAP)

    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    const errors = target.sends.filter((send) => send.channel === 'dd-error')
    expect(errors).toHaveLength(telemetry.RELAY_BUFFER_CAP)
    expect((errors[0]!.data as { message: string }).message).toBe('e5')
    const dropped = target.sends.filter(
      (send) => (send.data as { event?: string }).event === 'comfy.platform.telemetry.relay_dropped'
    )
    expect(dropped).toHaveLength(1)
    expect(dropped[0]!.data).toMatchObject({
      context: { dropped_count: 5, buffer_cap: telemetry.RELAY_BUFFER_CAP }
    })
    expect(captured.map((call) => call.event)).toContain('comfy.platform.telemetry.relay_dropped')
  })

  it('never lets a new signal overtake older held ones after a failed send', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    const realSend = target.wc.send.bind(target.wc)
    let failNext = true
    target.wc.send = ((channel: string, data: unknown) => {
      if (failNext) {
        failNext = false
        throw new Error('ipc closed')
      }
      realSend(channel, data)
    }) as typeof target.wc.send

    telemetry.forwardToRenderer('comfy.platform.execution.error', { i: 1 })
    expect(target.sends).toHaveLength(0)
    expect(telemetry._relayBufferLength()).toBe(1)

    telemetry.forwardToRenderer('comfy.platform.execution.error', { i: 2 })

    expect(target.sends.map((send) => (send.data as { context: { i: number } }).context.i)).toEqual(
      [1, 2]
    )
    expect(telemetry._relayBufferLength()).toBe(0)
  })

  it('keeps the drop count while the warning cannot be admitted, then reports it once', () => {
    telemetry.applyFirebaseUserConsensus('user-123')
    for (let i = 0; i < telemetry.RELAY_BUFFER_CAP + 3; i++) {
      telemetry.forwardExceptionToRenderer({ origin: 'main-process' }, new Error(`e${i}`))
    }
    telemetry.applyFirebasePendingConsensus()
    captured.length = 0

    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    const droppedSends = (): { channel: string; data: unknown }[] =>
      target.sends.filter(
        (send) =>
          (send.data as { event?: string }).event === 'comfy.platform.telemetry.relay_dropped'
      )
    expect(droppedSends()).toHaveLength(0)
    expect(captured.map((call) => call.event)).not.toContain(
      'comfy.platform.telemetry.relay_dropped'
    )

    telemetry.releaseFirebasePendingConsensus()
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})

    expect(droppedSends()).toHaveLength(1)
    expect(droppedSends()[0]!.data).toMatchObject({
      context: { dropped_count: 3, buffer_cap: telemetry.RELAY_BUFFER_CAP }
    })
    expect(
      captured.filter((call) => call.event === 'comfy.platform.telemetry.relay_dropped')
    ).toHaveLength(1)
  })

  it('discards held signals when consent is denied', () => {
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})
    expect(telemetry._relayBufferLength()).toBe(1)

    telemetry.setConsentState('denied')

    expect(telemetry._relayBufferLength()).toBe(0)
  })

  it('forwards a bare notice to Datadog when no error is supplied', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      source: 'renderer-window-error',
      reason: 'crashed',
      error_message: 'private failure text',
      error_stack: 'private stack'
    })

    expect(target.sends).toHaveLength(1)
    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        source: 'renderer-window-error',
        message: 'Desktop application exception',
        context: { origin: 'renderer', source: 'renderer-window-error', reason: 'crashed' },
        skipPostHog: true
      }
    })
    const forwarded = target.sends[0]!.data as Record<string, unknown>
    const forwardedContext = forwarded['context'] as Record<string, unknown>
    expect(forwarded).not.toHaveProperty('stack')
    expect(forwardedContext).not.toHaveProperty('error_message')
    expect(forwardedContext).not.toHaveProperty('error_stack')
  })

  it('forwards the scrubbed message, stack and error_type so a monitor can tell failures apart', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    const scrubbed = new Error('workspace auth gate failed to initialise')
    scrubbed.stack = 'Error: workspace auth gate failed to initialise\n at gate.ts:1:1'

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        source: 'hosted-frontend',
        error_type: 'workspace_auth_gate_initialization_failure',
        error_message: 'private failure text'
      },
      scrubbed
    )

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        message: 'workspace auth gate failed to initialise',
        stack: scrubbed.stack,
        context: { error_type: 'workspace_auth_gate_initialization_failure' },
        skipPostHog: true
      }
    })
    const forwardedContext = (target.sends[0]!.data as Record<string, unknown>)[
      'context'
    ] as Record<string, unknown>
    expect(forwardedContext).not.toHaveProperty('error_message')
  })

  it('forwards stack frame paths as file URLs so Datadog can read every frame', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    const crash = new Error("Cannot read properties of undefined (reading 'isDestroyed')")
    crash.stack = [
      "TypeError: Cannot read properties of undefined (reading 'isDestroyed')",
      '    at WebContents.onCrash (C:\\Users\\[REDACTED]\\AppData\\Local\\Programs\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:33813:4)'
    ].join('\n')

    telemetry.forwardExceptionToRenderer(
      { origin: 'main-process', source: 'main-uncaught-exception' },
      crash
    )

    expect((target.sends[0]!.data as Record<string, unknown>)['stack']).toBe(
      [
        "TypeError: Cannot read properties of undefined (reading 'isDestroyed')",
        '    at WebContents.onCrash (file:///C:/Users/%5BREDACTED%5D/AppData/Local/Programs/Comfy%20Desktop/resources/app.asar/out/main/index.js:33813:4)'
      ].join('\n')
    )
  })

  it('forwards short snake_case code and outcome tokens so rejected edits can be told apart', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'error_applying_agent_widget_edit',
        code: 'opaque_widgets',
        outcome: 'host_rejected'
      },
      new Error('error_applying_agent_widget_edit')
    )

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'error_applying_agent_widget_edit',
          code: 'opaque_widgets',
          outcome: 'host_rejected'
        }
      }
    })
  })

  it('forwards the frontend credential_rail and failure_code tokens on a captured renderer exception', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'agent_consent_setting_load_failure',
        credential_rail: 'workspace_token',
        failure_code: 'session_revoked'
      },
      new Error('Comfy account authentication is required')
    )

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'agent_consent_setting_load_failure',
          credential_rail: 'workspace_token',
          failure_code: 'session_revoked'
        }
      }
    })
  })

  it('forwards the frontend surface and frontend_version and drops malformed ones', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'agent_crdt_widget_owner_unresolved',
        surface: 'agent',
        frontend_version: '1.61.13+abc123'
      },
      new Error('widget owner unresolved')
    )
    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      surface: 'Agent Panel',
      frontend_version: '1.61.13 (local build)'
    })

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'agent_crdt_widget_owner_unresolved',
          surface: 'agent',
          frontend_version: '1.61.13+abc123'
        }
      }
    })
    const rejected = (target.sends[1]!.data as Record<string, unknown>)['context'] as Record<
      string,
      unknown
    >
    expect(rejected).not.toHaveProperty('surface')
    expect(rejected).not.toHaveProperty('frontend_version')
  })

  it('forwards the frontend graph mismatch_kind token and drops a non-token one', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'graph_serialization_state_mismatch',
        outcome: 'degraded',
        mismatch_kind: 'stored_without_live_adapter'
      },
      new Error('Graph serialization state mismatch')
    )
    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      mismatch_kind: 'stored node 12 has no live adapter'
    })

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'graph_serialization_state_mismatch',
          outcome: 'degraded',
          mismatch_kind: 'stored_without_live_adapter'
        }
      }
    })
    const rejected = (target.sends[1]!.data as Record<string, unknown>)['context'] as Record<
      string,
      unknown
    >
    expect(rejected).not.toHaveProperty('mismatch_kind')
  })

  it('forwards the refused agent widget cause token and drops a non-token one', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'error_applying_agent_widget_edit',
        code: 'unknown_widget',
        widget_cause: 'undeclared_widget'
      },
      new Error('error_applying_agent_widget_edit')
    )
    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      widget_cause: 'KSampler seed'
    })

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'error_applying_agent_widget_edit',
          code: 'unknown_widget',
          widget_cause: 'undeclared_widget'
        }
      }
    })
    const rejected = (target.sends[1]!.data as Record<string, unknown>)['context'] as Record<
      string,
      unknown
    >
    expect(rejected).not.toHaveProperty('widget_cause')
  })

  it('forwards the agent slot divergence class token and drops a non-token one', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'agent_crdt_link_slot_not_in_doc',
        slot_divergence: 'any_type_rename'
      },
      new Error('agent_crdt_link_slot_not_in_doc')
    )
    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      slot_divergence: 'SetNode LATENT'
    })

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'agent_crdt_link_slot_not_in_doc',
          slot_divergence: 'any_type_rename'
        }
      }
    })
    const rejected = (target.sends[1]!.data as Record<string, unknown>)['context'] as Record<
      string,
      unknown
    >
    expect(rejected).not.toHaveProperty('slot_divergence')
  })

  it('forwards the agent attachment upload failure cause, file type and size', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer(
      {
        origin: 'renderer',
        error_type: 'agent_attachment_upload_failed',
        surface: 'agent',
        upload_failure_cause: 'http_400',
        file_type: 'image/png',
        file_size_bytes: 937412
      },
      new Error('Agent attachment upload failed')
    )

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: {
        context: {
          error_type: 'agent_attachment_upload_failed',
          surface: 'agent',
          upload_failure_cause: 'http_400',
          file_type: 'image/png',
          file_size_bytes: 937412
        }
      }
    })
  })

  it.each([
    ['free text', 'Upload failed for cat.png', 'my picture', -2],
    ['a path', '/home/someone/cat.png', '/home/someone/cat.png', 1.5],
    ['an over-long value', 'a'.repeat(65), `image/${'a'.repeat(65)}`, Number.MAX_VALUE],
    ['the wrong type', 400, 7, '937412']
  ])(
    'drops an upload failure cause, file type and size that are %s',
    (_label, upload_failure_cause, file_type, file_size_bytes) => {
      const target = makeStubWebContents()
      registerReadyRelayTarget(target.wc)

      telemetry.forwardExceptionToRenderer({
        origin: 'renderer',
        upload_failure_cause,
        file_type,
        file_size_bytes
      })

      const forwardedContext = (target.sends[0]!.data as Record<string, unknown>)[
        'context'
      ] as Record<string, unknown>
      expect(forwardedContext).not.toHaveProperty('upload_failure_cause')
      expect(forwardedContext).not.toHaveProperty('file_type')
      expect(forwardedContext).not.toHaveProperty('file_size_bytes')
    }
  )

  it('drops a credential_rail or failure_code that is not a short snake_case token', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer({
      origin: 'renderer',
      credential_rail: 'Bearer abc.def',
      failure_code: '/home/someone/token.json'
    })

    const forwardedContext = (target.sends[0]!.data as Record<string, unknown>)[
      'context'
    ] as Record<string, unknown>
    expect(forwardedContext).not.toHaveProperty('credential_rail')
    expect(forwardedContext).not.toHaveProperty('failure_code')
  })

  it.each([
    ['free text', 'Widget seed on node 12 was rejected'],
    ['a path', '/home/someone/ComfyUI/models'],
    ['an over-long token', 'a'.repeat(65)],
    ['a number', 404]
  ])('drops a code that is %s', (_label, code) => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.forwardExceptionToRenderer({ origin: 'renderer', code, outcome: 'Host Rejected' })

    const forwardedContext = (target.sends[0]!.data as Record<string, unknown>)[
      'context'
    ] as Record<string, unknown>
    expect(forwardedContext).not.toHaveProperty('code')
    expect(forwardedContext).not.toHaveProperty('outcome')
  })

  it('suppresses the PostHog exception copy unless the product-scoped flag opts in', () => {
    delete process.env['COMFY_DESKTOP_POSTHOG_EXCEPTIONS']
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.captureExceptionAndForward(new Error('boom'), {
      error_type: 'workspace_auth_gate_initialization_failure'
    })

    expect(exceptions).toHaveLength(0)
    expect(target.sends).toHaveLength(1)
    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: { message: 'boom' }
    })
  })

  it('attributes an exception main raises to desktop_main on its way to Datadog', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.captureExceptionAndForward(new Error('boom'), { source: 'main-uncaught-exception' })

    expect(target.sends[0]).toMatchObject({
      channel: 'dd-error',
      data: { context: { telemetry_origin: 'desktop_main' } }
    })
  })

  it('keeps the origin and Desktop window role an IPC sender was given', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.captureExceptionAndForward(new Error('panel broke'), {
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
    telemetry.captureExceptionAndForward(new Error('graph broke'), {
      telemetry_origin: 'hosted_frontend',
      origin_role: 'panel'
    })

    expect(target.sends[0]).toMatchObject({
      data: { context: { telemetry_origin: 'desktop_renderer', origin_role: 'panel' } }
    })
    const hosted = (target.sends[1]!.data as Record<string, unknown>)['context'] as Record<
      string,
      unknown
    >
    expect(hosted.telemetry_origin).toBe('hosted_frontend')
    expect(hosted).not.toHaveProperty('origin_role')
  })

  it('replaces an unknown origin with desktop_main rather than forwarding it', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    telemetry.captureExceptionAndForward(new Error('boom'), { telemetry_origin: 'web' })

    expect(target.sends[0]).toMatchObject({
      data: { context: { telemetry_origin: 'desktop_main' } }
    })
  })

  it('keeps the attribution on a PostHog exception that fills the property cap', () => {
    const crowded: Record<string, string> = {}
    for (let i = 0; i < 80; i++) crowded[String(i)] = 'v'

    telemetry.captureExceptionAndForward(new Error('panel broke'), {
      ...crowded,
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })

    expect(exceptions[0]!.properties).toMatchObject({
      $process_person_profile: false,
      client: 'desktop',
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
    expect(Object.keys(exceptions[0]!.properties ?? {})).toHaveLength(64)
  })

  it('attributes events main captures to desktop_main in PostHog and on the Datadog copy', () => {
    const a = makeStubWebContents()
    registerReadyRelayTarget(a.wc)

    telemetry.emit('comfy.platform.comfyui.boot_failed', { error_class: 'ImportError' })
    telemetry.emit('comfy.platform.execution.error', { telemetry_origin: 'hosted_frontend' })

    expect(captured[0]!.properties).toMatchObject({ telemetry_origin: 'desktop_main' })
    expect(captured[1]!.properties).toMatchObject({ telemetry_origin: 'hosted_frontend' })
    expect(a.sends[0]).toMatchObject({
      data: { context: { error_class: 'ImportError', telemetry_origin: 'desktop_main' } }
    })
    expect(a.sends[1]).toMatchObject({
      data: { context: { telemetry_origin: 'hosted_frontend' } }
    })
  })

  it.each([
    'comfy.platform.execution.error',
    'comfy.platform.comfyui.boot_failed',
    'comfy.platform.comfyui.exited'
  ])('sends the GPU on %s once to PostHog and once to the Datadog relay', (event) => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    const context = { device_type: 'cuda', gpu_model: 'NVIDIA RTX 4080', vram_mb: 16380 }

    telemetry.emit(event, context)

    expect(captured).toMatchObject([{ event, properties: context }])
    expect(target.sends).toMatchObject([
      {
        channel: 'telemetry-action-from-main',
        data: { event, context, mainAlreadyCaptured: true }
      }
    ])
  })

  it('only forwards the one-shot warning after the shared session cap is reached', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)
    telemetry._test_resetVolumeGuards()
    for (let i = 0; i < 5000; i++) {
      telemetry.capture('comfy.platform.execution.error', { i })
    }

    telemetry.emit('comfy.platform.execution.error', { i: 5001 })

    expect(target.sends).toHaveLength(1)
    expect(target.sends[0]).toMatchObject({
      data: { event: 'comfy.platform.telemetry.session_cap_hit', mainAlreadyCaptured: true }
    })
  })

  it('forwards with no relay targets is a no-op (event still captured by PostHog Node)', () => {
    expect(telemetry._telemetryRelayTargetCount()).toBe(0)
    telemetry.emit('comfy.platform.execution.error', {})
    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.execution.error'])
  })

  it('skips forwarding for events NOT in the Datadog mirror allow-list (provider split)', () => {
    const a = makeStubWebContents()
    registerReadyRelayTarget(a.wc)

    telemetry.emit('comfy.platform.install.flow.opened', { variant: 'standalone' })

    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.install.flow.opened'])
    expect(a.sends).toHaveLength(0)
  })

  it('respects consent on forwardToRenderer: relay is skipped when revoked', () => {
    const a = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    telemetry.setConsent(false)
    telemetry.forwardToRenderer('comfy.platform.execution.error', {})
    expect(a.sends).toHaveLength(0)
  })

  it('skips destroyed relay targets', () => {
    const a = makeStubWebContents()
    const b = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    registerReadyRelayTarget(b.wc)
    a.destroy()

    telemetry.forwardToRenderer('comfy.platform.execution.error', {})

    expect(a.sends).toHaveLength(0)
    expect(b.sends).toHaveLength(1)
  })

  it('auto-removes relay targets on the WebContents `destroyed` event', () => {
    const a = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    expect(telemetry._telemetryRelayTargetCount()).toBe(1)

    a.destroy()
    expect(telemetry._telemetryRelayTargetCount()).toBe(0)
  })

  it('unregisterTelemetryRelayTarget removes the target', () => {
    const a = makeStubWebContents()
    registerReadyRelayTarget(a.wc)
    expect(telemetry._telemetryRelayTargetCount()).toBe(1)

    telemetry.unregisterTelemetryRelayTarget(a.wc)
    expect(telemetry._telemetryRelayTargetCount()).toBe(0)

    telemetry.forwardToRenderer('comfy.platform.execution.error', {})
    expect(a.sends).toHaveLength(0)
  })

  describe('when a title bar loads, reloads or crashes', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('treats a loaded title bar that never reports ready as ready after the fallback delay', () => {
      const target = makeStubWebContents()
      telemetry.registerTelemetryRelayTarget(target.wc)
      telemetry.forwardToRenderer('comfy.platform.execution.error', { i: 1 })

      target.emit('did-finish-load')
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS - 1)
      expect(target.sends).toHaveLength(0)

      vi.advanceTimersByTime(1)
      expect(target.sends).toHaveLength(1)
      expect(telemetry._relayBufferLength()).toBe(0)
    })

    it('sends as soon as a loaded title bar reports ready, without waiting for the fallback', () => {
      const target = makeStubWebContents()
      telemetry.registerTelemetryRelayTarget(target.wc)
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})
      target.emit('did-finish-load')

      telemetry.markTelemetryRelayTargetReady(target.wc)

      expect(target.sends).toHaveLength(1)
    })

    it('never treats a title bar as ready before it has finished loading', () => {
      const target = makeStubWebContents()
      telemetry.registerTelemetryRelayTarget(target.wc)
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})

      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS * 10)

      expect(target.sends).toHaveLength(0)
      expect(telemetry._relayBufferLength()).toBe(1)
    })

    it('does not mark a closed title bar ready when its fallback would have fired', () => {
      const target = makeStubWebContents()
      telemetry.registerTelemetryRelayTarget(target.wc)
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})
      target.emit('did-finish-load')

      telemetry.unregisterTelemetryRelayTarget(target.wc)
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS)

      expect(target.sends).toHaveLength(0)
      expect(telemetry._relayBufferLength()).toBe(1)
    })

    it('moves to another ready title bar when the current one crashes', () => {
      const a = makeStubWebContents()
      const b = makeStubWebContents()
      registerReadyRelayTarget(a.wc)
      registerReadyRelayTarget(b.wc)

      a.emit('render-process-gone')
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})

      expect(a.sends).toHaveLength(0)
      expect(b.sends).toHaveLength(1)
    })

    it('holds signals while the only title bar has crashed', () => {
      const target = makeStubWebContents()
      registerReadyRelayTarget(target.wc)

      target.emit('render-process-gone')
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS * 10)

      expect(target.sends).toHaveLength(0)
      expect(telemetry._relayBufferLength()).toBe(1)
    })

    it('holds signals while a title bar reloads and sends them once it reports ready again', () => {
      const target = makeStubWebContents()
      registerReadyRelayTarget(target.wc)

      target.emit('did-start-loading')
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})
      expect(target.sends).toHaveLength(0)

      target.emit('did-finish-load')
      telemetry.markTelemetryRelayTargetReady(target.wc)
      expect(target.sends).toHaveLength(1)
    })

    it('restarts the fallback when a title bar starts loading again before it fires', () => {
      const target = makeStubWebContents()
      telemetry.registerTelemetryRelayTarget(target.wc)
      telemetry.forwardToRenderer('comfy.platform.execution.error', {})

      target.emit('did-finish-load')
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS - 1)
      target.emit('did-start-loading')
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS)
      expect(target.sends).toHaveLength(0)

      target.emit('did-finish-load')
      vi.advanceTimersByTime(telemetry.RELAY_READY_FALLBACK_MS)
      expect(target.sends).toHaveLength(1)
    })
  })
})

describe('telemetry SDK-level volume guards', () => {
  beforeEach(() => {
    setupTelemetry()
    captured.length = 0
  })

  it('per-event sliding window caps at 60/window and emits exactly one rate_limited warning', () => {
    for (let i = 0; i < 100; i++) {
      telemetry.capture('comfy.platform.test.event', { i })
    }
    const product = captured.filter((c) => c.event === 'comfy.platform.test.event')
    const warnings = captured.filter((c) => c.event === 'comfy.platform.telemetry.rate_limited')
    expect(product).toHaveLength(60)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.properties).toMatchObject({
      event_name: 'comfy.platform.test.event',
      limit: 60,
      window_ms: 60_000,
      $process_person_profile: false
    })
  })

  it('does not consume the event or process budget when the SDK capture throws', () => {
    posthogClientMock.failNextCaptures = 1
    expect(telemetry.capture('comfy.platform.test.event', { attempt: 0 })).toBe(false)

    for (let i = 0; i < 60; i++) {
      expect(telemetry.capture('comfy.platform.test.event', { attempt: i + 1 })).toBe(true)
    }
    expect(telemetry.capture('comfy.platform.test.event', { attempt: 61 })).toBe(false)

    const product = captured.filter((c) => c.event === 'comfy.platform.test.event')
    const warnings = captured.filter((c) => c.event === 'comfy.platform.telemetry.rate_limited')
    expect(product).toHaveLength(60)
    expect(warnings).toHaveLength(1)
  })

  it('warning fires once per (event-name, process) — no warning spam', () => {
    for (let i = 0; i < 200; i++) {
      telemetry.capture('comfy.platform.test.event', { i })
    }
    const warnings = captured.filter((c) => c.event === 'comfy.platform.telemetry.rate_limited')
    expect(warnings).toHaveLength(1)
  })

  it('different event names have independent windows', () => {
    for (let i = 0; i < 100; i++) {
      telemetry.capture('comfy.platform.test.a', { i })
      telemetry.capture('comfy.platform.test.b', { i })
    }
    const a = captured.filter((c) => c.event === 'comfy.platform.test.a')
    const b = captured.filter((c) => c.event === 'comfy.platform.test.b')
    expect(a).toHaveLength(60)
    expect(b).toHaveLength(60)
  })

  it('*.error events bypass the per-event rate limit', () => {
    for (let i = 0; i < 200; i++) {
      telemetry.capture('comfy.platform.execution.error', { i })
    }
    const errors = captured.filter((c) => c.event === 'comfy.platform.execution.error')
    expect(errors).toHaveLength(200)
    const warnings = captured.filter((c) => c.event === 'comfy.platform.telemetry.rate_limited')
    expect(warnings).toHaveLength(0)
  })

  it('telemetry-self events bypass the rate limit (no recursion when warning fires)', () => {
    for (let i = 0; i < 200; i++) {
      telemetry.capture('comfy.platform.telemetry.rate_limited', { i })
    }
    const selfEvents = captured.filter((c) => c.event === 'comfy.platform.telemetry.rate_limited')
    expect(selfEvents).toHaveLength(200)
  })

  it('per-process cap at 5000 stops everything (including *.error) and warns once', () => {
    for (let i = 0; i < 6000; i++) {
      telemetry.capture('comfy.platform.execution.error', { i })
    }
    const productEvents = captured.filter(
      (c) => c.event !== 'comfy.platform.telemetry.session_cap_hit'
    )
    const sessionCapWarnings = captured.filter(
      (c) => c.event === 'comfy.platform.telemetry.session_cap_hit'
    )
    expect(productEvents).toHaveLength(5000)
    expect(sessionCapWarnings).toHaveLength(1)
    expect(sessionCapWarnings[0]?.properties).toMatchObject({ cap: 5000 })
  })

  it('counts captured exceptions toward the per-process cap', () => {
    exceptions.length = 0
    for (let i = 0; i < 4999; i++) {
      telemetry.capture('comfy.platform.execution.error', { i })
    }

    telemetry.captureException(new Error('accepted'))
    telemetry.captureException(new Error('dropped'))

    expect(exceptions).toHaveLength(1)
    expect((exceptions[0]!.error as Error).message).toBe('accepted')
    expect(
      captured.filter((c) => c.event === 'comfy.platform.telemetry.session_cap_hit')
    ).toHaveLength(1)
  })

  it('caps an identical exception at the repeat cap and warns once with its source', () => {
    exceptions.length = 0
    const accepted = Array.from({ length: 50 }, () =>
      telemetry.captureException(new Error('Renderer process gone: launch-failed (exit 18)'), {
        source: 'main-render-process-gone'
      })
    )

    expect(accepted.filter(Boolean)).toHaveLength(telemetry.EXCEPTION_REPEAT_CAP)
    expect(exceptions).toHaveLength(telemetry.EXCEPTION_REPEAT_CAP)
    const warnings = captured.filter(
      (c) => c.event === 'comfy.platform.telemetry.exception_repeats_capped'
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.properties).toMatchObject({
      cap: telemetry.EXCEPTION_REPEAT_CAP,
      source: 'main-render-process-gone'
    })
  })

  it('stops forwarding a capped exception to Datadog relay targets', () => {
    const target = makeStubWebContents()
    registerReadyRelayTarget(target.wc)

    for (let i = 0; i < 20; i++) {
      telemetry.captureExceptionAndForward(new Error('Comfy window renderer process exited'), {
        source: 'comfy-window-render-process-gone'
      })
    }

    const errorSends = target.sends.filter((s) => s.channel === 'dd-error')
    expect(errorSends).toHaveLength(telemetry.EXCEPTION_REPEAT_CAP)
  })

  it('keeps a separate repeat budget for each distinct exception message', () => {
    exceptions.length = 0
    for (let i = 0; i < 20; i++) {
      telemetry.captureException(new Error('first failure'))
      telemetry.captureException(new Error('second failure'))
    }

    const messages = exceptions.map((e) => (e.error as Error).message)
    expect(messages.filter((m) => m === 'first failure')).toHaveLength(
      telemetry.EXCEPTION_REPEAT_CAP
    )
    expect(messages.filter((m) => m === 'second failure')).toHaveLength(
      telemetry.EXCEPTION_REPEAT_CAP
    )
  })

  it('treats messages that differ only in scrubbed personal data as the same exception', () => {
    exceptions.length = 0
    for (let i = 0; i < 20; i++) {
      telemetry.captureException(new Error(`failed to open /Users/user${i}/ComfyUI/models`))
    }

    expect(exceptions).toHaveLength(telemetry.EXCEPTION_REPEAT_CAP)
  })

  it('recursively scrubs PII inside shown_items arrays and nested objects before PostHog dispatch (N02)', () => {
    captured.length = 0
    const token = 'hf_' + 'AbCdEf1234567890AbCdEf1234567890'
    telemetry.capture('comfy.platform.templates.search', {
      shown_items: [
        {
          id: 'ana@example.com /Users/alice/ComfyUI/secret.json',
          pos: 0,
          rank_path: `token=${token}`
        }
      ],
      nested_meta: {
        contact: 'bob@example.org',
        path: '/Users/bob/private/model.safetensors'
      }
    })

    const event = captured.find((c) => c.event === 'comfy.platform.templates.search')
    expect(event).toBeDefined()
    const shownItems = event?.properties?.shown_items as Record<string, unknown>[]
    expect(shownItems).toHaveLength(1)
    expect(shownItems[0]?.id).not.toContain('ana@example.com')
    expect(shownItems[0]?.id).not.toContain('/Users/alice/')
    expect(shownItems[0]?.rank_path).not.toContain(token)
    expect(shownItems[0]?.pos).toBe(0)

    const nestedMeta = event?.properties?.nested_meta as Record<string, unknown>
    expect(nestedMeta.contact).not.toContain('bob@example.org')
    expect(nestedMeta.path).not.toContain('/Users/bob/')
  })
})
