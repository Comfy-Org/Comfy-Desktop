import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ComfyDesktop2BridgeImplementation,
  ComfyDownloadProgress,
  ComfyTemplateInputAssetDownload,
  TerminalRestore
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'

const mocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn(),
  sendSync: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
  ipcRenderer: {
    invoke: mocks.invoke,
    on: mocks.on,
    removeListener: mocks.removeListener,
    send: mocks.send,
    sendSync: mocks.sendSync
  }
}))

import './comfyPreload'

type HostedFrontendBridge = Omit<ComfyDesktop2BridgeImplementation, 'Terminal'> & {
  Terminal: ComfyDesktop2BridgeImplementation['Terminal'] & {
    restore: () => Promise<TerminalRestore>
  }
}

function hostedBridge(): HostedFrontendBridge {
  return mocks.exposeInMainWorld.mock.calls[0]![1] as HostedFrontendBridge
}

function downloadProgressHandler(): (event: unknown, progress: ComfyDownloadProgress) => void {
  const call = mocks.on.mock.calls.find(([channel]) => channel === 'desktop2-download-progress')
  expect(call).toBeDefined()
  return call![1] as (event: unknown, progress: ComfyDownloadProgress) => void
}

const sampleUrl = 'https://example.com/sample.png'

function downloadSnapshot(
  downloadId: string,
  status: ComfyDownloadProgress['status'] = 'pending',
  progress = 0
): ComfyTemplateInputAssetDownload {
  return { downloadId, filename: 'sample.png', progress, status }
}

function downloadProgress(
  id: string,
  status: ComfyDownloadProgress['status'] = 'pending',
  progress = 0,
  error?: string
): ComfyDownloadProgress {
  return {
    id,
    url: sampleUrl,
    filename: 'sample.png',
    progress,
    status,
    ...(error === undefined ? {} : { error })
  }
}

describe('comfyPreload model access bridge', () => {
  beforeEach(() => {
    mocks.invoke.mockReset()
    mocks.on.mockClear()
    mocks.removeListener.mockClear()
    mocks.send.mockReset()
  })

  it('queries current host enrollment eligibility and forwards identity proof when requested', async () => {
    const admission = hostedBridge().Telemetry.getProactiveGreetingAdmission!
    mocks.invoke.mockResolvedValueOnce('verify-firebase').mockResolvedValueOnce('allowed')
    expect(await admission('user-a')).toBe('verify-firebase')
    expect(await admission('user-a', 'id-token')).toBe('allowed')
    expect(mocks.invoke).toHaveBeenNthCalledWith(
      1,
      'telemetry:get-proactive-greeting-admission',
      'user-a',
      undefined
    )
    expect(mocks.invoke).toHaveBeenNthCalledWith(
      2,
      'telemetry:get-proactive-greeting-admission',
      'user-a',
      'id-token'
    )
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('advertises acknowledged enrollment and preserves the ordinary capture channel', async () => {
    const bridge = hostedBridge()
    expect(bridge.Telemetry.proactiveGreetingExperimentVersion).toBe(2)
    const properties = {
      proactive_greeting_user_id: 'user-a',
      proactive_greeting_workspace_id: 'workspace-a',
      proactive_greeting_group_key: '["user-a","workspace-a"]',
      proactive_greeting_variant: 'control',
      canvas_state: 'empty'
    }
    mocks.invoke.mockResolvedValue(true)
    expect(await bridge.Telemetry.enrollProactiveGreeting!(properties)).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith('telemetry:enroll-proactive-greeting', properties)
    expect(mocks.send).not.toHaveBeenCalled()
    bridge.Telemetry.capture('app:agent_message_sent', properties)
    expect(mocks.send).toHaveBeenCalledWith('telemetry:capture', {
      event: 'app:agent_message_sent',
      properties
    })
  })

  it('relays admission invalidations without exposing IPC data and unsubscribes', () => {
    const callback = vi.fn()
    const unsubscribe = hostedBridge().Telemetry.onProactiveGreetingAdmissionChanged!(callback)
    const channel = 'telemetry:proactive-greeting-admission-changed'
    const handler = mocks.on.mock.calls.find(([name]) => name === channel)?.[1] as (
      event: unknown
    ) => void
    handler({ sender: 'internal' })
    expect(callback).toHaveBeenCalledExactlyOnceWith()
    unsubscribe()
    expect(mocks.removeListener).toHaveBeenCalledWith(channel, handler)
  })

  it('tells Desktop whether the page is waiting on the user', () => {
    const bridge = hostedBridge()

    bridge.setAttentionNeeded(true)
    bridge.setAttentionNeeded(false)

    expect(mocks.send.mock.calls).toEqual([
      ['desktop2-attention-needed', true],
      ['desktop2-attention-needed', false]
    ])
  })

  it('asks Desktop to show Home', () => {
    hostedBridge().showHome()

    expect(mocks.send.mock.calls).toEqual([['desktop2-show-home']])
  })

  it('reads the local Run image flag through its dedicated preload API', async () => {
    mocks.invoke.mockResolvedValue(true)
    await expect(hostedBridge().Telemetry.isLocalRunImageOutputEnabled!()).resolves.toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith('telemetry:localRunImageOutputEnabled')
  })

  it('sends Run image vitals through the dedicated editor channel', () => {
    const name = 'app:workflow_run_image_output_started'
    const properties = { started_at_unix_ms: 1000, duration_ms: 1 } as const
    hostedBridge().Telemetry.captureRunImageOutput!(name, properties)
    expect(mocks.send).toHaveBeenCalledWith('telemetry:runImageOutput', { name, properties })
  })

  it('forwards hosted frontend exceptions through the scrubbed Desktop telemetry channel', () => {
    const bridge = hostedBridge()
    const error = new Error('boom')
    error.stack = 'Error: boom\n at app.ts:1:1'

    bridge.Telemetry.captureException!(error, {
      error_type: 'workspace_auth_gate_initialization_failure',
      level: 'error'
    })

    expect(mocks.send).toHaveBeenCalledWith('telemetry:captureException', {
      message: error.message,
      stack: error.stack,
      properties: {
        error_type: 'workspace_auth_gate_initialization_failure',
        level: 'error'
      }
    })
  })

  it('forwards the repository URL through the desktop2 IPC contract', async () => {
    const bridge = hostedBridge()
    const url = 'https://huggingface.co/black-forest-labs/FLUX.1-dev'
    mocks.invoke.mockResolvedValueOnce(true)

    await expect(bridge.openModelAccessPage(url)).resolves.toBe(true)

    expect(mocks.exposeInMainWorld).toHaveBeenCalledWith('__comfyDesktop2', expect.any(Object))
    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-open-model-access-page', { url })
  })

  it('lists the model download snapshot through the desktop2 IPC contract', async () => {
    const snapshot = [downloadProgress('job-1', 'paused', 0.4)]
    mocks.invoke.mockResolvedValueOnce(snapshot)

    await expect(hostedBridge().listModelDownloads()).resolves.toEqual(snapshot)

    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-list-model-downloads')
  })

  it('exposes only a navigation request for the hosted terminal', async () => {
    const bridge = hostedBridge()
    mocks.invoke.mockResolvedValueOnce(true)

    await expect(bridge.openTerminal()).resolves.toBe(true)

    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-open-terminal')
  })

  it('redirects legacy terminal calls without invoking PTY channels', async () => {
    const bridge = hostedBridge()
    mocks.invoke.mockResolvedValue(true)

    await bridge.Terminal.subscribe()
    await bridge.Terminal.write('whoami\r')
    await bridge.Terminal.resize(120, 40)
    await bridge.Terminal.restart()
    await bridge.Terminal.restore()
    await bridge.Terminal.openPopout()
    expect(bridge.Terminal.onOutput(() => {})).toEqual(expect.any(Function))
    expect(bridge.Terminal.onExited(() => {})).toEqual(expect.any(Function))

    const invokedChannels = mocks.invoke.mock.calls.map(([channel]) => channel)
    expect(invokedChannels).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^terminal-/)])
    )
    expect(mocks.invoke).toHaveBeenCalledTimes(3)
    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-open-terminal')
    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-open-terminal-popout')
  })
})

describe('comfyPreload template input asset bridge', () => {
  beforeEach(() => {
    mocks.invoke.mockReset()
    mocks.on.mockClear()
    mocks.removeListener.mockClear()
  })

  it('uses the admission snapshot when pending progress races ahead of the invoke response', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke.mockImplementationOnce(async () => {
      downloadProgressHandler()({}, downloadProgress('download-1'))
      return {
        status: 'accepted',
        download: downloadSnapshot('download-1')
      }
    })

    await expect(bridge.downloadTemplateInputAsset('template-a', 'asset-a')).resolves.toMatchObject(
      { status: 'accepted' }
    )

    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-download-template-input-asset', {
      templateId: 'template-a',
      assetId: 'asset-a'
    })
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('download-1'),
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    unsubscribe()
  })

  it('follows a retry onto its new job id', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke.mockResolvedValueOnce({
      status: 'accepted',
      download: downloadSnapshot('download-1')
    })
    await bridge.downloadTemplateInputAsset('template-a', 'asset-a')

    downloadProgressHandler()({}, downloadProgress('download-1', 'error'))
    const callsBeforeRetry = callback.mock.calls.length

    downloadProgressHandler()(
      {},
      {
        ...downloadProgress('download-2', 'completed', 1),
        templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
      }
    )

    expect(callback.mock.calls.length).toBe(callsBeforeRetry + 1)
    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('download-2', 'completed', 1),
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    unsubscribe()
  })

  it('reports an already-present file, which no job will announce', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke.mockResolvedValueOnce({
      status: 'already-present',
      filename: 'sample.png'
    })

    await expect(bridge.downloadTemplateInputAsset('template-a', 'asset-a')).resolves.toMatchObject(
      { status: 'already-present' }
    )

    expect(callback).toHaveBeenCalledExactlyOnceWith({
      downloadId: 'already-present:template-a:asset-a',
      filename: 'sample.png',
      progress: 1,
      status: 'completed',
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    unsubscribe()
  })

  it('replays terminal progress that races ahead of the invoke response', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke.mockImplementationOnce(async () => {
      downloadProgressHandler()({}, downloadProgress('download-1', 'completed', 1))
      return {
        status: 'accepted',
        download: downloadSnapshot('download-1')
      }
    })

    await bridge.downloadTemplateInputAsset('template-a', 'asset-a')

    expect(callback).toHaveBeenCalledExactlyOnceWith({
      ...downloadSnapshot('download-1', 'completed', 1),
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    const callsAfterCompletion = callback.mock.calls.length
    downloadProgressHandler()({}, downloadProgress('download-1', 'downloading', 0.5))
    expect(callback).toHaveBeenCalledTimes(callsAfterCompletion)
    unsubscribe()
  })

  it('keeps every template consumer on a shared download through completion, then cleans it up', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke
      .mockResolvedValueOnce({
        status: 'accepted',
        download: downloadSnapshot('shared-download')
      })
      .mockResolvedValueOnce({
        status: 'joined',
        download: downloadSnapshot('shared-download', 'downloading', 0.4)
      })

    await bridge.downloadTemplateInputAsset('template-a', 'asset-a')
    await bridge.downloadTemplateInputAsset('template-b', 'asset-b')

    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('shared-download', 'downloading', 0.4),
      templateInputs: [
        { templateId: 'template-a', assetId: 'asset-a' },
        { templateId: 'template-b', assetId: 'asset-b' }
      ]
    })

    const progress = downloadProgressHandler()
    progress({}, downloadProgress('shared-download', 'completed', 1))
    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('shared-download', 'completed', 1),
      templateInputs: [
        { templateId: 'template-a', assetId: 'asset-a' },
        { templateId: 'template-b', assetId: 'asset-b' }
      ]
    })
    const callsAfterCompletion = callback.mock.calls.length
    progress({}, downloadProgress('shared-download', 'downloading', 0.5))
    expect(callback).toHaveBeenCalledTimes(callsAfterCompletion)
    unsubscribe()
  })

  it('binds a domain retry to its new download id and ignores the completed attempt', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke
      .mockResolvedValueOnce({
        status: 'accepted',
        download: downloadSnapshot('failed-download', 'downloading', 0.6)
      })
      .mockResolvedValueOnce({
        status: 'accepted',
        download: downloadSnapshot('retry-download')
      })

    await bridge.downloadTemplateInputAsset('template-a', 'asset-a')
    const progress = downloadProgressHandler()
    progress({}, downloadProgress('failed-download', 'error', 0.6, 'network error'))
    await bridge.downloadTemplateInputAsset('template-a', 'asset-a')
    const callsAfterRetry = callback.mock.calls.length
    progress({}, downloadProgress('failed-download', 'completed', 1))
    expect(callback).toHaveBeenCalledTimes(callsAfterRetry)

    progress({}, downloadProgress('retry-download', 'downloading', 0.25))
    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('retry-download', 'downloading', 0.25),
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    unsubscribe()
  })

  it('reconnects progress identity from the active snapshots returned on reopen', async () => {
    const bridge = hostedBridge()
    const callback = vi.fn()
    const unsubscribe = bridge.onTemplateInputDownloadProgress(callback)
    mocks.invoke.mockResolvedValueOnce([
      {
        assetId: 'asset-a',
        filename: 'sample.png',
        mediaType: 'image',
        previewUrl: 'https://example.com/sample.png',
        availability: 'missing',
        activeDownload: {
          ...downloadSnapshot('active-download', 'downloading', 0.2)
        }
      }
    ])

    await expect(bridge.getTemplateInputAssets('template-a')).resolves.toHaveLength(1)
    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-get-template-input-assets', {
      templateId: 'template-a'
    })

    downloadProgressHandler()({}, downloadProgress('active-download', 'downloading', 0.5))
    expect(callback).toHaveBeenLastCalledWith({
      ...downloadSnapshot('active-download', 'downloading', 0.5),
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    unsubscribe()
  })

  it('shares one IPC listener and removes it when the last subscriber leaves', () => {
    const bridge = hostedBridge()
    const unsubscribeA = bridge.onTemplateInputDownloadProgress(() => {})
    const unsubscribeB = bridge.onTemplateInputDownloadProgress(() => {})
    const registration = mocks.on.mock.calls.find(
      ([channel]) => channel === 'desktop2-download-progress'
    )

    expect(registration).toBeDefined()
    expect(
      mocks.on.mock.calls.filter(([channel]) => channel === 'desktop2-download-progress')
    ).toHaveLength(1)
    unsubscribeA()
    expect(mocks.removeListener).not.toHaveBeenCalled()
    unsubscribeB()
    expect(mocks.removeListener).toHaveBeenCalledWith(
      'desktop2-download-progress',
      registration![1]
    )
  })
})

describe('comfyPreload auth bridge', () => {
  beforeEach(() => {
    mocks.invoke.mockReset().mockResolvedValue(null)
    mocks.on.mockClear()
    mocks.removeListener.mockClear()
  })

  it('reads the session over the desktop2-auth channels', async () => {
    const { Auth } = hostedBridge()

    await Auth.getState()
    await Auth.getWorkspaceToken('ws-1')
    await Auth.getPartnerNodeToken?.('ws-1')
    await Auth.requestSignIn()
    await Auth.signOut()
    await Auth.switchWorkspace('ws-2')

    expect(mocks.invoke.mock.calls).toEqual([
      ['desktop2-auth:get-state'],
      ['desktop2-auth:get-workspace-token', 'ws-1', undefined],
      ['desktop2-auth:get-partner-node-token', 'ws-1'],
      ['desktop2-auth:request-sign-in'],
      ['desktop2-auth:sign-out'],
      ['desktop2-auth:switch-workspace', 'ws-2']
    ])
  })

  it('passes the refused workspace token so Desktop mints a new one', async () => {
    await hostedBridge().Auth.getWorkspaceToken('ws-1', { rejectedToken: 'refused' })

    expect(mocks.invoke).toHaveBeenCalledWith('desktop2-auth:get-workspace-token', 'ws-1', {
      rejectedToken: 'refused'
    })
  })

  it('asks Desktop for a billing handoff with the workspace, receiver, intent and amount in order', async () => {
    const answer = { status: 'issued', entryUrl: 'https://billing.comfy.org/handoff' }
    mocks.invoke.mockResolvedValue(answer)

    await expect(
      hostedBridge().Auth.issueBillingHandoff?.('ws-1', 'billing_web', 'top-up', 2500)
    ).resolves.toBe(answer)

    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
      'desktop2-auth:issue-billing-handoff',
      'ws-1',
      'billing_web',
      'top-up',
      2500
    )
  })

  it('delivers session changes until unsubscribed', () => {
    const { Auth } = hostedBridge()
    const callback = vi.fn()

    const stop = Auth.onChanged(callback)
    const [channel, handler] = mocks.on.mock.calls.find(
      ([name]) => name === 'desktop2-auth:changed'
    )!
    handler({}, { status: 'signed_out' })
    stop()

    expect(channel).toBe('desktop2-auth:changed')
    expect(callback).toHaveBeenCalledWith({ status: 'signed_out' })
    expect(mocks.removeListener).toHaveBeenCalledWith('desktop2-auth:changed', handler)
  })
})
