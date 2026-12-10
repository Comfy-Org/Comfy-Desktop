import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  ComfyDesktop2AuthState,
  ComfyDesktop2SignInFailure
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { SignInFailure } from '../../cloud/signInFailure'
import type { HostSignInResult } from '../hostSignInTelemetry'

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  handle: vi.fn(),
  signInToCloud: vi.fn(),
  signOutOfCloud: vi.fn(),
  isTrustedSender: vi.fn(),
  stateForSender: vi.fn(),
  switchWorkspaceForSender: vi.fn(),
  switchCloudWorkspace: vi.fn(),
  signInResult: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.2.3' },
  ipcMain: { handle: mocks.handle }
}))

vi.mock('../telemetry', () => ({ emit: mocks.emit }))

vi.mock('../../host/registry', () => ({ findEntryByComfySender: vi.fn() }))

vi.mock('../embeddedSession', () => ({
  EMBEDDED_SESSION_CHANNELS: {
    getState: 'desktop2-auth:get-state',
    getWorkspaceToken: 'desktop2-auth:get-workspace-token',
    getPartnerNodeToken: 'desktop2-auth:get-partner-node-token',
    getCloudOrigin: 'desktop2-auth:get-cloud-origin',
    requestSignIn: 'desktop2-auth:request-sign-in',
    signOut: 'desktop2-auth:sign-out',
    switchWorkspace: 'desktop2-auth:switch-workspace',
    issueBillingHandoff: 'desktop2-auth:issue-billing-handoff'
  },
  billingHandoffForSender: vi.fn(),
  cloudOriginForSender: vi.fn(),
  isTrustedSender: mocks.isTrustedSender,
  partnerNodeTokenForSender: vi.fn(),
  signInForSender: async (_event: unknown, signIn: () => Promise<unknown>) => {
    await signIn()
    return mocks.signInResult()
  },
  stateForSender: mocks.stateForSender,
  switchWorkspaceForSender: mocks.switchWorkspaceForSender,
  workspaceTokenForSender: vi.fn()
}))

vi.mock('./registerDevPlatformHandlers', () => ({
  signInToCloud: mocks.signInToCloud,
  signOutOfCloud: mocks.signOutOfCloud,
  switchCloudWorkspace: mocks.switchCloudWorkspace
}))

import { billingHandoffForSender } from '../embeddedSession'
import { registerEmbeddedSessionHandlers } from './registerEmbeddedSessionHandlers'

const SIGNED_IN: ComfyDesktop2AuthState = {
  status: 'signed_in',
  userId: 'user-1',
  email: 'person@example.com',
  workspaceId: 'ws-1'
}
const SIGNED_OUT: ComfyDesktop2AuthState = { status: 'signed_out' }

const COMPLETED: HostSignInResult = { state: SIGNED_IN, notSignedInReason: 'superseded' }
const SUPERSEDED: HostSignInResult = { state: SIGNED_OUT, notSignedInReason: 'superseded' }
const ISSUED_WITHOUT_MINT_SCOPE: HostSignInResult = {
  state: SIGNED_OUT,
  notSignedInReason: 'mint_scope_missing'
}

type RequestSignIn = (event: unknown) => Promise<ComfyDesktop2AuthState>

function requestSignIn(): RequestSignIn {
  const call = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'desktop2-auth:request-sign-in'
  )
  expect(call).toBeDefined()
  return call![1] as RequestSignIn
}

function reported(): unknown[] {
  return mocks.emit.mock.calls.map(([name, properties]) => {
    expect(name).toBe('comfy.desktop.auth.host_sign_in')
    return properties
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  mocks.handle.mockReset()
  mocks.signInResult.mockReset()
  registerEmbeddedSessionHandlers()
})

describe('desktop2-auth:request-sign-in telemetry', () => {
  it.for<{
    name: string
    signIn: () => Promise<unknown>
    after: HostSignInResult
    outcome: Record<string, unknown>
  }>([
    {
      name: 'a completed sign-in',
      signIn: async () => undefined,
      after: COMPLETED,
      outcome: { stage: 'completed', host: 'desktop' }
    },
    {
      name: 'a sign-in replaced by a sign-out',
      signIn: async () => undefined,
      after: SUPERSEDED,
      outcome: { stage: 'failed', host: 'desktop', reason: 'superseded' }
    },
    {
      name: 'a sign-in Cloud granted without the workspace-mint scope',
      signIn: async () => undefined,
      after: ISSUED_WITHOUT_MINT_SCOPE,
      outcome: { stage: 'failed', host: 'desktop', reason: 'mint_scope_missing' }
    },
    {
      name: 'a declined consent',
      signIn: async () => {
        throw new SignInFailure('access_denied', 'cancelled')
      },
      after: SUPERSEDED,
      outcome: { stage: 'failed', host: 'desktop', reason: 'cancelled' }
    },
    {
      name: 'a token exchange the server refused',
      signIn: async () => {
        throw new SignInFailure('OAuth token request failed: 503 down', 'server_error', {
          httpStatus: 503
        })
      },
      after: SUPERSEDED,
      outcome: { stage: 'failed', host: 'desktop', reason: 'server_error', http_status: 503 }
    },
    {
      name: 'an unclassified error',
      signIn: async () => {
        throw new Error('person@example.com broke it')
      },
      after: SUPERSEDED,
      outcome: { stage: 'failed', host: 'desktop', reason: 'unknown' }
    }
  ])(
    'reports the request and $name, and nothing that identifies the person',
    async ({ signIn, after, outcome }) => {
      mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
      mocks.signInResult.mockResolvedValue(after)
      mocks.signInToCloud.mockImplementation(signIn)

      await requestSignIn()({}).catch(() => undefined)

      expect(reported()).toEqual([{ stage: 'requested', host: 'desktop' }, outcome])
    }
  )

  it.for<{ name: string; failure: Error; signInFailure: ComfyDesktop2SignInFailure }>([
    {
      name: 'a cancelled sign-in',
      failure: new SignInFailure('access_denied', 'cancelled'),
      signInFailure: 'cancelled'
    },
    {
      name: 'a timed-out sign-in',
      failure: new SignInFailure('Loopback OAuth callback timed out', 'timeout'),
      signInFailure: 'timeout'
    },
    {
      name: 'a refused token exchange',
      failure: new SignInFailure('OAuth token request failed: 503 down', 'server_error', {
        httpStatus: 503,
        oauthError: 'temporarily_unavailable'
      }),
      signInFailure: 'server_error'
    },
    { name: 'an unclassified error', failure: new Error('boom'), signInFailure: 'unknown' }
  ])('resolves $name with the view state and why it failed', async ({ failure, signInFailure }) => {
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
    mocks.signInToCloud.mockRejectedValue(failure)

    await expect(requestSignIn()({})).resolves.toStrictEqual({
      status: 'signed_out',
      signInFailure
    })
  })

  it.for<{ name: string; failure: Error; error: boolean }>([
    {
      name: 'a cancelled sign-in',
      failure: new SignInFailure('access_denied', 'cancelled'),
      error: false
    },
    {
      name: 'a sign-in a sign-out cut short',
      failure: new SignInFailure('Signed out while signing in', 'superseded'),
      error: false
    },
    {
      name: 'a timed-out sign-in',
      failure: new SignInFailure('Loopback OAuth callback timed out', 'timeout'),
      error: true
    },
    {
      name: 'a sign-in with no network',
      failure: new SignInFailure('fetch failed', 'network'),
      error: true
    },
    {
      name: 'a sign-in with no browser to open',
      failure: new SignInFailure('no browser', 'browser_unavailable'),
      error: true
    },
    {
      name: 'a sign-in the identity provider refused',
      failure: new SignInFailure('missing authorization code', 'idp_error'),
      error: true
    },
    {
      name: 'a sign-in the server refused',
      failure: new SignInFailure('OAuth token request failed: 503', 'server_error'),
      error: true
    },
    { name: 'an unclassified error', failure: new Error('boom'), error: true }
  ])('logs $name as an error only when it is one ($error)', async ({ failure, error }) => {
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
    mocks.signInToCloud.mockRejectedValue(failure)

    await requestSignIn()({})

    expect(vi.mocked(console.error).mock.calls).toEqual(
      error ? [[expect.any(String), failure]] : []
    )
    expect(vi.mocked(console.info).mock.calls).toEqual(
      error ? [] : [[expect.any(String), (failure as SignInFailure).reason]]
    )
  })

  it.for<{ name: string; after: ComfyDesktop2AuthState }>([
    { name: 'still signed in', after: SIGNED_IN },
    { name: 'refused as a page no longer allowed', after: { status: 'disabled', reason: 'off' } }
  ])('resolves a cancel with the view $name when that is its state by then', async ({ after }) => {
    mocks.stateForSender.mockResolvedValueOnce(SIGNED_IN).mockResolvedValue(after)
    mocks.signInToCloud.mockRejectedValue(new SignInFailure('access_denied', 'cancelled'))

    await expect(requestSignIn()({})).resolves.toStrictEqual({
      ...after,
      signInFailure: 'cancelled'
    })
  })

  it('re-reads the state of the view that asked after a failed sign-in', async () => {
    const event = { sender: { id: 7 } }
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
    mocks.signInToCloud.mockRejectedValue(new SignInFailure('access_denied', 'cancelled'))

    await requestSignIn()(event)

    expect(mocks.stateForSender.mock.calls).toEqual([[event], [event]])
  })

  it('resolves a sign-in a sign-out overtook without an error as plain signed-out', async () => {
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
    mocks.signInToCloud.mockResolvedValue(undefined)
    mocks.signInResult.mockResolvedValue(SUPERSEDED)

    await expect(requestSignIn()({})).resolves.toStrictEqual({ status: 'signed_out' })
  })

  it('resolves a sign-in a sign-out cut short with the state the view is in by then', async () => {
    mocks.stateForSender.mockResolvedValueOnce(SIGNED_IN).mockResolvedValue(SIGNED_OUT)
    mocks.signInToCloud.mockRejectedValue(
      new SignInFailure('Signed out while signing in', 'superseded')
    )

    await expect(requestSignIn()({})).resolves.toStrictEqual({
      status: 'signed_out',
      signInFailure: 'superseded'
    })
  })

  it.for<ComfyDesktop2AuthState>([
    { status: 'disabled', reason: 'not_local' },
    { status: 'disabled', reason: 'off' }
  ])('reports nothing while the embedded session is disabled ($reason)', async (disabled) => {
    mocks.stateForSender.mockResolvedValue(disabled)

    await expect(requestSignIn()({})).resolves.toEqual(disabled)

    expect(mocks.signInToCloud).not.toHaveBeenCalled()
    expect(mocks.emit).not.toHaveBeenCalled()
  })

  it('counts a repeat request during a pending sign-in as the same attempt', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => (finish = resolve))
    mocks.signInToCloud.mockReturnValue(pending)
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)
    mocks.signInResult.mockResolvedValue(COMPLETED)

    const first = requestSignIn()({})
    await vi.waitFor(() => expect(mocks.signInToCloud).toHaveBeenCalledTimes(1))
    const repeat = requestSignIn()({})
    await vi.waitFor(() => expect(mocks.signInToCloud).toHaveBeenCalledTimes(2))
    finish()
    await Promise.all([first, repeat])

    expect(reported()).toEqual([
      { stage: 'requested', host: 'desktop' },
      { stage: 'completed', host: 'desktop' }
    ])
  })

  it('resolves both a request and its repeat when the shared sign-in is cancelled', async () => {
    let cancel!: (failure: SignInFailure) => void
    const pending = new Promise<void>((_resolve, reject) => (cancel = reject))
    mocks.signInToCloud.mockReturnValue(pending)
    mocks.stateForSender.mockResolvedValue(SIGNED_OUT)

    const first = requestSignIn()({})
    await vi.waitFor(() => expect(mocks.signInToCloud).toHaveBeenCalledTimes(1))
    const repeat = requestSignIn()({})
    await vi.waitFor(() => expect(mocks.signInToCloud).toHaveBeenCalledTimes(2))
    cancel(new SignInFailure('access_denied', 'cancelled'))

    const cancelled = { status: 'signed_out', signInFailure: 'cancelled' }
    await expect(Promise.all([first, repeat])).resolves.toStrictEqual([cancelled, cancelled])
  })
})

describe('desktop2-auth:switch-workspace', () => {
  it('switches as a view request, which never mints a new workspace silently', async () => {
    const call = mocks.handle.mock.calls.find(
      ([channel]) => channel === 'desktop2-auth:switch-workspace'
    )
    const event = {}
    await (call![1] as (event: unknown, id: unknown) => Promise<unknown>)(event, 'ws-2')
    const [sender, workspaceId, switchWorkspace] = mocks.switchWorkspaceForSender.mock.calls[0]!

    await switchWorkspace('ws-2')

    expect([sender, workspaceId]).toEqual([event, 'ws-2'])
    expect(mocks.switchCloudWorkspace).toHaveBeenCalledExactlyOnceWith('ws-2', 'requested')
  })
})

describe('desktop2-auth:issue-billing-handoff', () => {
  it('issues for the sender with the view arguments in order and the Desktop version', async () => {
    const call = mocks.handle.mock.calls.find(
      ([channel]) => channel === 'desktop2-auth:issue-billing-handoff'
    )
    const event = {}
    vi.mocked(billingHandoffForSender).mockResolvedValue({ status: 'disabled' })

    await expect(
      (call![1] as (event: unknown, ...args: unknown[]) => Promise<unknown>)(
        event,
        'ws-1',
        'billing_web',
        'top-up',
        2500
      )
    ).resolves.toEqual({ status: 'disabled' })

    expect(billingHandoffForSender).toHaveBeenCalledExactlyOnceWith(
      event,
      'ws-1',
      'billing_web',
      'top-up',
      2500,
      '1.2.3'
    )
  })
})

describe('desktop2-auth:sign-out', () => {
  type SignOut = (event: unknown) => Promise<ComfyDesktop2AuthState>

  function signOut(): SignOut {
    const call = mocks.handle.mock.calls.find(([channel]) => channel === 'desktop2-auth:sign-out')
    expect(call).toBeDefined()
    return call![1] as SignOut
  }

  it('signs Desktop out for a local ComfyUI view', async () => {
    mocks.isTrustedSender.mockReturnValue(true)
    mocks.stateForSender.mockResolvedValueOnce(SIGNED_IN).mockResolvedValueOnce(SIGNED_OUT)

    await expect(signOut()({ sender: {} })).resolves.toEqual(SIGNED_OUT)
    expect(mocks.signOutOfCloud).toHaveBeenCalledTimes(1)
  })

  it('leaves Desktop signed in when the hosted Apps page asks', async () => {
    mocks.isTrustedSender.mockReturnValue(false)
    mocks.stateForSender.mockResolvedValue(SIGNED_IN)

    await expect(signOut()({ sender: {} })).resolves.toEqual(SIGNED_IN)
    expect(mocks.signOutOfCloud).not.toHaveBeenCalled()
  })

  it('does nothing for a view Desktop does not share its session with', async () => {
    mocks.isTrustedSender.mockReturnValue(false)
    mocks.stateForSender.mockResolvedValue({ status: 'disabled', reason: 'not_local' })

    await expect(signOut()({ sender: {} })).resolves.toEqual({
      status: 'disabled',
      reason: 'not_local'
    })
    expect(mocks.signOutOfCloud).not.toHaveBeenCalled()
  })

  it('keeps Desktop signed in when the view is refused the session, whatever its sender', async () => {
    mocks.isTrustedSender.mockReturnValue(true)
    mocks.stateForSender.mockResolvedValue({ status: 'disabled', reason: 'off' })

    await expect(signOut()({ sender: {} })).resolves.toEqual({ status: 'disabled', reason: 'off' })
    expect(mocks.signOutOfCloud).not.toHaveBeenCalled()
  })
})
