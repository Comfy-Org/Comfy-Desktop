import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  captureExceptionAndForward: vi.fn((_error: unknown, _properties: unknown) => true),
  findEntryByComfySender: vi.fn(),
  getConsentState: vi.fn(() => 'granted'),
  getOpsFlagResult: vi.fn(),
  getVersion: vi.fn(() => '1.2.5-beta.1'),
  getFlag: vi.fn(),
  handle: vi.fn(),
  on: vi.fn(),
  recordExposure: vi.fn(),
  reportFirebaseAuthState: vi.fn(),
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
  findEntryByComfySender: mocks.findEntryByComfySender
}))

vi.mock('../deviceId', () => ({ getDeviceId: () => 'qa-desktop-installation' }))

vi.mock('../telemetry', () => ({
  asDeployment: (v: unknown) => (v === 'local' || v === 'cloud' || v === 'remote' ? v : null),
  getConsentState: mocks.getConsentState,
  getOpsFlagResult: mocks.getOpsFlagResult,
  emit: mocks.capture,
  captureExceptionAndForward: mocks.captureExceptionAndForward,
  registerPersonProperties: mocks.registerPersonProperties,
  relayRunImageOutput: mocks.relayRunImageOutput,
  markTelemetryRelayTargetReady: mocks.markTelemetryRelayTargetReady
}))

vi.mock('../firebaseAuthIdentity', () => ({
  reportFirebaseAuthState: mocks.reportFirebaseAuthState
}))

vi.mock('../experiments', () => ({
  getFlag: mocks.getFlag,
  recordExposure: mocks.recordExposure
}))

import { registerTelemetryHandlers } from './registerTelemetryHandlers'

type IpcListener = (_event: unknown, payload: unknown) => void

function listener(channel: string): IpcListener {
  const call = mocks.on.mock.calls.find(([name]) => name === channel)
  expect(call).toBeDefined()
  return call![1] as IpcListener
}

function identityEvent(
  url: string,
  mainFrame: boolean = true,
  equivalentWrapper: boolean = false
): unknown {
  const senderMainFrame = { url, processId: 100, routingId: 200 }
  const sender = { mainFrame: senderMainFrame }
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
    registerTelemetryHandlers()
  })

  describe('local editor Run image enrollment', () => {
    const channel = 'telemetry:localRunImageOutputEnabled'

    function query(sender = identityEvent('http://localhost:8188')) {
      const call = mocks.handle.mock.calls.find(([name]) => name === channel)
      expect(call).toBeDefined()
      const handle = call![1] as (event: unknown) => Promise<boolean>
      return handle(sender)
    }

    beforeEach(() => {
      mocks.getConsentState.mockReturnValue('granted')
      mocks.findEntryByComfySender.mockReturnValue({
        installationId: 'install',
        sourceCategory: 'local'
      })
      mocks.getOpsFlagResult.mockResolvedValue({ kind: 'value', value: true })
    })

    it('returns a boolean grant from the native installation flag', async () => {
      await expect(query()).resolves.toBe(true)
      expect(mocks.getOpsFlagResult).toHaveBeenCalledWith(
        'desktop_workflow_run_image_output_enabled',
        'qa-desktop-installation',
        2_000
      )
    })

    it.each([
      ['disabled', { kind: 'value', value: false }],
      ['string variant', { kind: 'value', value: 'true' }],
      ['offline', { kind: 'unreachable' }]
    ])('returns false when the native flag is %s', async (_label, result) => {
      mocks.getOpsFlagResult.mockResolvedValue(result)
      await expect(query()).resolves.toBe(false)
    })

    it.each(['cloud', 'remote'])(
      'does not evaluate flags for a %s editor',
      async (sourceCategory) => {
        mocks.findEntryByComfySender.mockReturnValue({ installationId: 'install', sourceCategory })
        await expect(query()).resolves.toBe(false)
        expect(mocks.getOpsFlagResult).not.toHaveBeenCalled()
      }
    )

    it('does not evaluate flags before consent or in editor subframes', async () => {
      mocks.getConsentState.mockReturnValue('denied')
      await expect(query()).resolves.toBe(false)
      mocks.getConsentState.mockReturnValue('granted')
      await expect(query(identityEvent('http://localhost:8188', false))).resolves.toBe(false)
      expect(mocks.getOpsFlagResult).not.toHaveBeenCalled()
    })

    it('fails closed when consent is revoked during evaluation', async () => {
      mocks.getOpsFlagResult.mockImplementation(async () => {
        mocks.getConsentState.mockReturnValue('denied')
        return { kind: 'value', value: true }
      })
      await expect(query()).resolves.toBe(false)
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

    it.each(['denied', 'undecided'])('drops events when consent is %s', (consent) => {
      mocks.getConsentState.mockReturnValue(consent)
      listener(channel)(identityEvent('https://cloud.comfy.org'), {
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

    listener('telemetry:capture')(null, { event: 'comfy.desktop.test', properties })

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    expect(Object.keys(sent)).toHaveLength(128)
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
    listener('telemetry:capture')(null, {
      event: 'comfy.desktop.session.system_info',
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
    listener('telemetry:capture')(null, {
      event: 'comfy.desktop.session.installs_inventory',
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
      (signedInEvent as { sender: unknown }).sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_in', userId: 'firebase-uid-123' }
    )
    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      2,
      (signedOutEvent as { sender: unknown }).sender,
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
      (equivalentMainFrame as { sender: unknown }).sender,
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

  it('forwards main frames for auth-scope validation and rejects subframes or malformed payloads', () => {
    const fileEvent = identityEvent('file:///launcher/index.html')
    const remoteEvent = identityEvent('https://attacker.example/')
    listener('telemetry:firebaseAuthState')(fileEvent, {
      status: 'signed_in',
      userId: 'local-user'
    })
    listener('telemetry:firebaseAuthState')(remoteEvent, {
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
      (fileEvent as { sender: unknown }).sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_in', userId: 'local-user' }
    )
    expect(mocks.reportFirebaseAuthState).toHaveBeenNthCalledWith(
      2,
      (remoteEvent as { sender: unknown }).sender,
      { processId: 100, routingId: 200 },
      { status: 'signed_out' }
    )
  })

  it.each([
    [
      'tags relayed events with the deployment of the sender comfyView install',
      { sourceCategory: 'cloud' },
      { a: 1 },
      { deployment: 'cloud', a: 1 }
    ],
    [
      'leaves events untagged when the sender is not an attached comfyView',
      null,
      { a: 1 },
      { a: 1 }
    ],
    [
      'overwrites a payload deployment with the sender-derived value',
      { sourceCategory: 'local' },
      { deployment: 'cloud' },
      { deployment: 'local' }
    ],
    [
      'keeps a payload deployment when the sender is not an attached comfyView',
      null,
      { deployment: 'local' },
      { deployment: 'local' }
    ],
    [
      'ignores unknown source categories rather than emitting a junk tag',
      { sourceCategory: null },
      {},
      {}
    ],
    [
      'strips an invalid payload deployment even from non-comfyView senders',
      null,
      { deployment: 'banana' },
      {}
    ]
  ])('%s', (_case, entry, properties, expectedSent) => {
    const sender = { id: 1 }
    mocks.findEntryByComfySender.mockReturnValue(entry)

    listener('telemetry:capture')({ sender }, { event: 'execution_start', properties })

    expect(mocks.findEntryByComfySender).toHaveBeenCalledWith(sender)
    expect(mocks.capture.mock.calls[0]![1]).toEqual(expectedSent)
  })

  it('strips a payload client so the SDK default (desktop) applies', () => {
    mocks.findEntryByComfySender.mockReturnValue(null)

    listener('telemetry:capture')(
      { sender: { id: 6 } },
      { event: 'execution_start', properties: { client: 'web', a: 1 } }
    )

    const sent = mocks.capture.mock.calls[0]![1] as Record<string, unknown>
    expect(sent.client).toBeUndefined()
    expect(sent.a).toBe(1)
  })

  it('applies the same platform-axes handling to relayed exceptions', () => {
    mocks.findEntryByComfySender.mockReturnValue({ sourceCategory: 'local' })

    listener('telemetry:captureException')(
      { sender: { id: 8 } },
      {
        message: 'boom',
        stack: 'Error: boom\n at app.ts:1:1',
        properties: {
          client: 'web',
          deployment: 'cloud',
          error_type: 'workspace_auth_gate_initialization_failure'
        }
      }
    )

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

  it('scrubs exception properties before applying string limits', () => {
    const secret = `password="${'private words '.repeat(200)}"`
    listener('telemetry:captureException')(
      { sender: { id: 8 } },
      { message: 'boom', properties: { detail: secret, nested: { secret } } }
    )

    const [, sent] = mocks.captureExceptionAndForward.mock.calls[0]! as [
      Error,
      Record<string, unknown>
    ]
    expect(sent.detail).toBe('password=[REDACTED]')
    expect(sent.nested).toBeUndefined()
  })
})
