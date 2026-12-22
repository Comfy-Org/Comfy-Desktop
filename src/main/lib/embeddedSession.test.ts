import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as WorkspaceTokenModule from '../cloud/workspaceToken'

const mocks = vi.hoisted(() => ({
  generation: 0,
  family: null as string | null,
  getGrantAccessToken: vi.fn<() => Promise<string | null>>(),
  mint: vi.fn(),
  partnerMint: vi.fn(),
  current: 'ws-1' as string | null,
  entries: [] as unknown[],
  appsPages: [] as unknown[],
  refusedAppsPages: [] as unknown[],
  appsAdmitGate: null as Promise<void> | null
}))

vi.mock('./telemetry', () => ({ emit: vi.fn() }))
vi.mock('../apps/appsPages', () => ({
  appsPageAdmits: async (page: unknown) => {
    if (mocks.appsAdmitGate) await mocks.appsAdmitGate
    return mocks.appsPages.includes(page) && !mocks.refusedAppsPages.includes(page)
  },
  isAppsPageSender: (sender: unknown) => mocks.appsPages.includes(sender),
  liveAppsPages: () => mocks.appsPages
}))
vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    getGrantAccessToken: mocks.getGrantAccessToken,
    currentWorkspaceId: () => mocks.current,
    currentSubject: () => (mocks.current ? 'user-1' : null),
    currentGrantFamily: () => mocks.family,
    currentAuthGeneration: () => mocks.generation,
    isWorkspaceMintAllowed: async () => true,
    endGrantFamily: () => {}
  }),
  rejectAccessToken: vi.fn()
}))
vi.mock('../cloud/workspaceToken', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkspaceTokenModule>()),
  mintWorkspaceToken: mocks.mint,
  mintPartnerNodeToken: mocks.partnerMint,
  renewPartnerNodeToken: vi.fn()
}))
vi.mock('../host/registry', () => ({
  get comfyWindows() {
    return new Map(mocks.entries.map((entry, index) => [index, entry]))
  },
  findEntryByComfySender: (wc: unknown) =>
    (mocks.entries as Array<{ comfyView: { webContents: unknown } }>).find(
      (entry) => entry.comfyView.webContents === wc
    ) ?? null
}))

import {
  _resetForTest as resetEmbeddedSession,
  billingHandoffForSender,
  cloudOriginForSender,
  cloudLaunchAccountForSender,
  EMBEDDED_SESSION_CHANNELS,
  partnerNodeTokenForSender,
  signInForSender,
  workspaceTokenForSender,
  broadcastEmbeddedSessionChanged,
  stateForSender,
  switchWorkspaceForSender,
  VIEW_SIGN_IN_REQUIRED_EVENT
} from './embeddedSession'
import type { EmbeddedSessionSender } from './embeddedSession'
import { CLOUD_CONFIG } from '../cloud/config'
import * as mainTelemetry from './telemetry'
import { rejectAccessToken } from '../devplatform/session'
import { _resetForTest as resetViewGrants } from './viewWorkspaceGrants'

function jwt(claims: Record<string, unknown>): string {
  const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${b64({ alg: 'ES256' })}.${b64({ scope: CLOUD_CONFIG.scope, ...claims })}.sig`
}

const ACCESS = jwt({ sub: 'user-1', email: 'a@example.com', workspace_id: 'ws-1' })
function mintedFor(workspaceId: string, jti?: string): string {
  return jwt({
    sub: 'user-1',
    workspace_id: workspaceId,
    auth_method: 'cloud',
    scope: undefined,
    jti
  })
}

const MINTED = mintedFor('ws-1')

function partnerNodeFor(workspaceId: string): string {
  return jwt({ sub: 'user-1', workspace_id: workspaceId, aud: 'comfy-partner-node', sid: 's-1' })
}

interface ViewOptions {
  frameUrl?: string
  installationId?: string | null
  sourceCategory?: string | null
  subframe?: boolean
}

function view(comfyUrl: string, options: ViewOptions = {}) {
  const frameUrl = options.frameUrl ?? comfyUrl
  const mainFrame = { processId: 1, routingId: 1, url: frameUrl }
  const webContents = {
    mainFrame,
    isDestroyed: () => false,
    getURL: () => frameUrl,
    send: vi.fn()
  }
  mocks.entries.push({
    installationId: options.installationId === undefined ? 'inst-1' : options.installationId,
    sourceCategory: options.sourceCategory === undefined ? 'local' : options.sourceCategory,
    comfyUrl,
    comfyView: { webContents }
  })
  const senderFrame = options.subframe ? { processId: 1, routingId: 2, url: frameUrl } : mainFrame
  const event = { sender: webContents, senderFrame } as unknown as EmbeddedSessionSender
  return { event, webContents }
}

function appsPage() {
  const mainFrame = { processId: 9, routingId: 1, url: 'https://comfy.org/apps/' }
  const webContents = {
    mainFrame,
    isDestroyed: () => false,
    getURL: () => mainFrame.url,
    send: vi.fn()
  }
  mocks.appsPages.push(webContents)
  const event = { sender: webContents, senderFrame: mainFrame } as unknown as EmbeddedSessionSender
  return { event, webContents }
}

beforeEach(() => {
  mocks.generation = 0
  mocks.family = null
  mocks.entries = []
  mocks.appsPages = []
  mocks.refusedAppsPages = []
  mocks.appsAdmitGate = null
  mocks.getGrantAccessToken.mockReset().mockResolvedValue(ACCESS)
  mocks.mint.mockReset().mockImplementation(async (_grant: string, workspaceId: string) => ({
    kind: 'minted',
    token: mintedFor(workspaceId),
    expiresAt: Date.now() + 900_000
  }))
  mocks.partnerMint.mockReset().mockImplementation(async (_grant: string, workspaceId: string) => ({
    kind: 'minted',
    token: partnerNodeFor(workspaceId),
    expiresAt: Date.now() + 90 * 60_000
  }))
  mocks.current = 'ws-1'
  resetViewGrants()
  resetEmbeddedSession()
  vi.mocked(mainTelemetry.emit).mockClear()
  vi.mocked(rejectAccessToken).mockClear()
})

describe('Cloud launch account', () => {
  const launch = new URL('/?desktop_open_cloud=1', CLOUD_CONFIG.issuer).href

  it('identifies the Desktop account to an explicit Cloud launch', () => {
    const { event } = view(launch, { sourceCategory: 'cloud' })
    expect(cloudLaunchAccountForSender(event)).toBe('user-1')
  })

  it.each([
    ['a passive Cloud load', new URL('/', CLOUD_CONFIG.issuer).href, {}],
    ['a subframe', launch, { subframe: true }],
    ['an untrusted page', 'https://example.com/?desktop_open_cloud=1', {}]
  ] as const)('does not disclose the Desktop account to %s', (_name, url, options) => {
    const { event } = view(url, { sourceCategory: 'cloud', ...options })
    expect(cloudLaunchAccountForSender(event)).toBeNull()
  })
})

describe('embeddedSession', () => {
  it('shares the account name with local ComfyUI on load and on session changes', async () => {
    const { event, webContents } = view('http://127.0.0.1:8000')
    mocks.getGrantAccessToken.mockResolvedValue(
      jwt({ sub: 'user-1', email: 'a@example.com', name: 'Ada Lovelace', workspace_id: 'ws-1' })
    )
    const state = {
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      name: 'Ada Lovelace',
      workspaceId: 'ws-1'
    }

    await expect(stateForSender(event)).resolves.toEqual(state)
    await broadcastEmbeddedSessionChanged()
    expect(webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, state)
  })

  it.each([
    ['local ComfyUI on 127.0.0.1', 'http://127.0.0.1:8000', {}],
    ['local ComfyUI on localhost', 'http://localhost:8188', {}],
    ['local ComfyUI on [::1]', 'http://[::1]:8188', {}]
  ])('shares the session with %s', async (_name, comfyUrl, options) => {
    const { event } = view(comfyUrl, options)

    await expect(stateForSender(event)).resolves.toEqual({
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-1'
    })
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(MINTED)
    await expect(partnerNodeTokenForSender(event, 'ws-1')).resolves.toBe(partnerNodeFor('ws-1'))
  })

  it.each([
    ['a numeric rejected token', { rejectedToken: 42 }],
    ['a bare token', MINTED],
    ['an empty rejected token', { rejectedToken: '' }],
    ['null options', null]
  ] as const)('keeps the held workspace token for %s', async (_name, options) => {
    const { event } = view('http://127.0.0.1:8000')
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(MINTED)
    await expect(workspaceTokenForSender(event, 'ws-1', options)).resolves.toBe(MINTED)
    expect(mocks.mint).toHaveBeenCalledTimes(1)
  })

  it('mints again when the sender reports the held workspace token as rejected', async () => {
    const { event } = view('http://127.0.0.1:8000')
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(MINTED)
    const replacement = mintedFor('ws-1', 'replacement')
    mocks.mint.mockResolvedValueOnce({
      kind: 'minted',
      token: replacement,
      expiresAt: Date.now() + 900_000
    })
    await expect(workspaceTokenForSender(event, 'ws-1', { rejectedToken: MINTED })).resolves.toBe(
      replacement
    )
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(replacement)
    expect(mocks.mint).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a remote ComfyUI', 'http://192.168.1.20:8188', {}],
    ['an https host', 'https://cloud.comfy.org', {}],
    ['a view that navigated away', 'http://127.0.0.1:8000', { frameUrl: 'https://evil.example' }],
    ['a subframe', 'http://127.0.0.1:8000', { subframe: true }],
    ['a view with no installation', 'http://127.0.0.1:8000', { installationId: null }],
    ['a Remote Connection on 127.0.0.1', 'http://127.0.0.1:8000', { sourceCategory: 'remote' }],
    ['a Remote Connection on localhost', 'http://localhost:8188', { sourceCategory: 'remote' }],
    ['an install of unknown source', 'http://127.0.0.1:8000', { sourceCategory: null }]
  ])('refuses %s', async (_name, comfyUrl, options: ViewOptions) => {
    const { event } = view(comfyUrl, options)

    await expect(stateForSender(event)).resolves.toEqual({ status: 'disabled' })
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBeNull()
    await expect(partnerNodeTokenForSender(event, 'ws-1')).resolves.toBeNull()
    expect(mocks.getGrantAccessToken).not.toHaveBeenCalled()
  })

  it.each([
    ['its own workspace', 'ws-1', partnerNodeFor('ws-1')],
    ['no workspace', undefined, null],
    ['an empty workspace', '', null],
    ['another workspace', 'ws-2', null],
    ['a non-string workspace', 42, null]
  ])(
    'releases the partner-node token for %s only on an exact match',
    async (_name, workspaceId, expected) => {
      const { event } = view('http://127.0.0.1:8000')

      await expect(partnerNodeTokenForSender(event, workspaceId)).resolves.toBe(expected)
    }
  )

  it('T-V6: hands a view switched to B a partner-node token for B, and a bystander none', async () => {
    const switcher = view('http://127.0.0.1:8000')
    const bystander = view('http://127.0.0.1:8001')
    await switchWorkspaceForSender(switcher.event, 'ws-2', async () => {
      mocks.current = 'ws-2'
      return { status: { signedIn: true, workspaceId: 'ws-2' }, reached: true }
    })

    await expect(partnerNodeTokenForSender(switcher.event, 'ws-2')).resolves.toBe(
      partnerNodeFor('ws-2')
    )
    await expect(partnerNodeTokenForSender(bystander.event, 'ws-2')).resolves.toBeNull()
    expect(mocks.partnerMint).toHaveBeenCalledExactlyOnceWith(ACCESS, 'ws-2')
  })

  it.each([
    ['its own workspace', 'ws-1', MINTED],
    ['no workspace', undefined, null],
    ['an empty workspace', '', null],
    ['another workspace', 'ws-2', null],
    ['a non-string workspace', 42, null]
  ])(
    'releases the workspace token for %s only on an exact match',
    async (_name, workspaceId, expected) => {
      const { event } = view('http://127.0.0.1:8000')

      await expect(workspaceTokenForSender(event, workspaceId)).resolves.toBe(expected)
    }
  )

  it('switches a signed-in view to the workspace it names and returns the new state', async () => {
    const { event } = view('http://127.0.0.1:8000')
    const switchWorkspace = vi.fn(async (workspaceId: string) => {
      mocks.current = workspaceId
      return { status: { signedIn: true, workspaceId }, reached: true }
    })

    await expect(switchWorkspaceForSender(event, 'ws-2', switchWorkspace)).resolves.toEqual({
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-2'
    })
    expect(switchWorkspace).toHaveBeenCalledWith('ws-2')
  })

  it('releases the workspace a view switched to only to that view', async () => {
    const switcher = view('http://127.0.0.1:8000')
    const bystander = view('http://127.0.0.1:8001')
    const switchWorkspace = vi.fn(async (workspaceId: string) => {
      mocks.current = workspaceId
      return { status: { signedIn: true, workspaceId }, reached: true }
    })

    await switchWorkspaceForSender(switcher.event, 'ws-2', switchWorkspace)

    await expect(workspaceTokenForSender(switcher.event, 'ws-2')).resolves.toBe(mintedFor('ws-2'))
    await expect(workspaceTokenForSender(bystander.event, 'ws-2')).resolves.toBeNull()
  })

  it.each([
    ['failed', 'ws-1'],
    ['did not reach although the session already names', 'ws-2']
  ])('does not let a view hold a workspace its switch %s it', async (_name, reportedWorkspace) => {
    const switcher = view('http://127.0.0.1:8000')
    const unreachedSwitch = vi.fn(async () => ({
      status: { signedIn: true, workspaceId: reportedWorkspace },
      reached: false
    }))

    await switchWorkspaceForSender(switcher.event, 'ws-2', unreachedSwitch)
    mocks.current = 'ws-2'

    await expect(workspaceTokenForSender(switcher.event, 'ws-2')).resolves.toBeNull()
  })

  it.each([
    ['a remote view', 'http://192.168.1.20:8188', 'ws-2', ACCESS, { status: 'disabled' }],
    ['a signed-out session', 'http://127.0.0.1:8000', 'ws-2', null, { status: 'signed_out' }],
    ['an empty workspace', 'http://127.0.0.1:8000', '', ACCESS, undefined],
    ['a non-string workspace', 'http://127.0.0.1:8000', 42, ACCESS, undefined]
  ])('does not switch for %s', async (_name, comfyUrl, workspaceId, token, expected) => {
    mocks.getGrantAccessToken.mockResolvedValue(token)
    const { event } = view(comfyUrl)
    const switchWorkspace = vi.fn(async () => ({ status: { signedIn: true }, reached: true }))

    const state = await switchWorkspaceForSender(event, workspaceId, switchWorkspace)

    expect(switchWorkspace).not.toHaveBeenCalled()
    if (expected) expect(state).toEqual(expected)
    else expect(state).toMatchObject({ status: 'signed_in', workspaceId: 'ws-1' })
  })

  it('does not switch for a Remote Connection on a loopback URL', async () => {
    const { event } = view('http://localhost:8188', { sourceCategory: 'remote' })
    const switchWorkspace = vi.fn(async () => ({ status: { signedIn: true }, reached: true }))

    await expect(switchWorkspaceForSender(event, 'ws-2', switchWorkspace)).resolves.toEqual({
      status: 'disabled'
    })
    expect(switchWorkspace).not.toHaveBeenCalled()
  })

  it('refuses an unregistered sender', async () => {
    const event = {
      sender: { mainFrame: { processId: 1, routingId: 1 } },
      senderFrame: { processId: 1, routingId: 1, url: 'http://127.0.0.1:8000' }
    } as unknown as EmbeddedSessionSender

    await expect(stateForSender(event)).resolves.toEqual({ status: 'disabled' })
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBeNull()
  })

  describe('a stored grant Cloud issued without the workspace-mint scope', () => {
    const UNMINTABLE = jwt({
      sub: 'user-1',
      email: 'a@example.com',
      workspace_id: 'ws-1',
      scope: 'comfy-cloud:user:read'
    })

    beforeEach(() => {
      mocks.getGrantAccessToken.mockResolvedValue(UNMINTABLE)
    })

    it('reads signed_out, so the view offers sign-in instead of failing every Cloud read', async () => {
      const { event } = view('http://127.0.0.1:8000')

      await expect(stateForSender(event)).resolves.toEqual({ status: 'signed_out' })
      await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBeNull()
      expect(mocks.mint).not.toHaveBeenCalled()
    })

    it('reads signed_out on the hosted Apps page too', async () => {
      const { event } = appsPage()

      await expect(stateForSender(event)).resolves.toEqual({ status: 'signed_out' })
    })

    it('broadcasts signed_out to local views and Apps pages', async () => {
      const local = view('http://127.0.0.1:8000')
      const page = appsPage()

      await broadcastEmbeddedSessionChanged()

      expect(local.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
        status: 'signed_out'
      })
      expect(page.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
        status: 'signed_out'
      })
    })

    it('reports once per process that a view needs a fresh sign-in', async () => {
      const { event } = view('http://127.0.0.1:8000')

      await stateForSender(event)
      await stateForSender(event)
      await broadcastEmbeddedSessionChanged()

      expect(mainTelemetry.emit).toHaveBeenCalledOnce()
      expect(mainTelemetry.emit).toHaveBeenCalledWith(VIEW_SIGN_IN_REQUIRED_EVENT, {
        reason: 'mint_scope_missing'
      })
    })

    it('reports nothing when a broadcast reaches no view', async () => {
      const page = appsPage()
      mocks.refusedAppsPages.push(page.webContents)

      await broadcastEmbeddedSessionChanged()

      expect(page.webContents.send).not.toHaveBeenCalled()
      expect(mainTelemetry.emit).not.toHaveBeenCalled()
    })

    it('reports once a broadcast tells an Apps page', async () => {
      const page = appsPage()

      await broadcastEmbeddedSessionChanged()

      expect(mainTelemetry.emit).toHaveBeenCalledExactlyOnceWith(VIEW_SIGN_IN_REQUIRED_EVENT, {
        reason: 'mint_scope_missing'
      })
      expect(page.webContents.send).toHaveBeenCalledOnce()
    })

    it('gives no partner-node token to a local view or Apps page it reads as signed out', async () => {
      const local = view('http://127.0.0.1:8000')
      const page = appsPage()

      await expect(partnerNodeTokenForSender(local.event, 'ws-1')).resolves.toBeNull()
      await expect(partnerNodeTokenForSender(page.event, 'ws-1')).resolves.toBeNull()
      expect(mocks.partnerMint).not.toHaveBeenCalled()
    })

    it('reads signed_in with the workspace once a fresh sign-in grants the scope', async () => {
      const { event } = view('http://127.0.0.1:8000')
      await expect(stateForSender(event)).resolves.toEqual({ status: 'signed_out' })

      mocks.getGrantAccessToken.mockResolvedValue(ACCESS)

      await expect(stateForSender(event)).resolves.toEqual({
        status: 'signed_in',
        userId: 'user-1',
        email: 'a@example.com',
        workspaceId: 'ws-1'
      })
      await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(MINTED)
    })

    it('blames the missing scope when the sign-in stored a new grant without it', async () => {
      const { event } = view('http://127.0.0.1:8000')
      mocks.family = 'fam-old'

      await expect(
        signInForSender(event, async () => {
          mocks.family = 'fam-new'
        })
      ).resolves.toEqual({
        state: { status: 'signed_out' },
        notSignedInReason: 'mint_scope_missing'
      })
    })

    it('calls a sign-in that stored no new grant superseded, not a missing scope', async () => {
      const { event } = view('http://127.0.0.1:8000')
      mocks.family = 'fam-old'

      await expect(signInForSender(event, async () => undefined)).resolves.toEqual({
        state: { status: 'signed_out' },
        notSignedInReason: 'superseded'
      })
    })

    it('does not switch the workspace for a view it reads as signed out', async () => {
      const { event } = view('http://127.0.0.1:8000')
      const switchWorkspace = vi.fn()

      await expect(switchWorkspaceForSender(event, 'ws-2', switchWorkspace)).resolves.toEqual({
        status: 'signed_out'
      })
      expect(switchWorkspace).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['a grant with the workspace-mint scope', ACCESS],
    ['no grant', null]
  ])('reports no fresh sign-in needed for %s', async (_name, grant) => {
    mocks.getGrantAccessToken.mockResolvedValue(grant)
    const { event } = view('http://127.0.0.1:8000')

    await stateForSender(event)

    expect(mainTelemetry.emit).not.toHaveBeenCalledWith(
      VIEW_SIGN_IN_REQUIRED_EVENT,
      expect.anything()
    )
  })

  it('reports the active workspace, not the workspace the grant is anchored on', async () => {
    mocks.current = 'ws-2'
    const { event } = view('http://127.0.0.1:8000')

    await expect(stateForSender(event)).resolves.toEqual({
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-2'
    })
  })

  it('reads signed_out when Desktop has no session', async () => {
    mocks.getGrantAccessToken.mockResolvedValue(null)
    const { event } = view('http://127.0.0.1:8000')

    await expect(stateForSender(event)).resolves.toEqual({ status: 'signed_out' })
  })

  it('broadcasts only to views it would serve', async () => {
    const local = view('http://127.0.0.1:8000')
    const remote = view('http://192.168.1.20:8188')
    const loopbackRemote = view('http://localhost:8188', { sourceCategory: 'remote' })

    await broadcastEmbeddedSessionChanged()

    expect(local.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-1'
    })
    expect(remote.webContents.send).not.toHaveBeenCalled()
    expect(loopbackRemote.webContents.send).not.toHaveBeenCalled()
  })

  it('reads no session for a change no local view or Apps page will hear', async () => {
    await broadcastEmbeddedSessionChanged()

    expect(mocks.getGrantAccessToken).not.toHaveBeenCalled()
  })

  it('reads no session when only ineligible views are registered', async () => {
    view('http://192.168.1.20:8188')
    view('http://localhost:8188', { sourceCategory: 'remote' })

    await broadcastEmbeddedSessionChanged()

    expect(mocks.getGrantAccessToken).not.toHaveBeenCalled()
  })

  it('uses the current local views after the session read completes', async () => {
    let finishRead: (token: string | null) => void = () => {}
    mocks.getGrantAccessToken.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve
      })
    )
    const navigated = view('http://127.0.0.1:8000')
    const destroyed = view('http://127.0.0.1:8001')
    const unregistered = view('http://127.0.0.1:8002')

    const pending = broadcastEmbeddedSessionChanged()

    navigated.webContents.getURL = () => 'https://example.com'
    destroyed.webContents.isDestroyed = () => true
    mocks.entries.splice(2, 1)
    const newlyOpened = view('http://127.0.0.1:8003')

    finishRead(ACCESS)
    await pending

    expect(navigated.webContents.send).not.toHaveBeenCalled()
    expect(destroyed.webContents.send).not.toHaveBeenCalled()
    expect(unregistered.webContents.send).not.toHaveBeenCalled()
    expect(newlyOpened.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
      status: 'signed_in',
      userId: 'user-1',
      email: 'a@example.com',
      workspaceId: 'ws-1'
    })
  })

  it('drops an older broadcast that finishes after a newer one', async () => {
    const local = view('http://127.0.0.1:8000')
    let finishOlder: (token: string | null) => void = () => {}
    mocks.getGrantAccessToken.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOlder = resolve
      })
    )
    const newer = jwt({ sub: 'user-1', workspace_id: 'ws-1' })
    mocks.getGrantAccessToken.mockResolvedValueOnce(newer)
    mocks.current = 'ws-2'

    const older = broadcastEmbeddedSessionChanged()
    await broadcastEmbeddedSessionChanged()
    finishOlder(null)
    await older

    expect(local.webContents.send).toHaveBeenCalledOnce()
    expect(local.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
      status: 'signed_in',
      userId: 'user-1',
      workspaceId: 'ws-2'
    })
  })
})

describe('EMBEDDED_SESSION_CHANNELS', () => {
  it('names the billing handoff channel the preload invokes', () => {
    expect(EMBEDDED_SESSION_CHANNELS.issueBillingHandoff).toBe(
      'desktop2-auth:issue-billing-handoff'
    )
  })
})

describe('billingHandoffForSender', () => {
  const ENTRY_URL = 'https://billing.comfy.org/handoff?code=abc'

  function respond(status: number, body: unknown): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status }))
    )
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function sentBody(): unknown {
    return JSON.parse(String(vi.mocked(fetch).mock.lastCall?.[1]?.body))
  }

  function issue(
    workspaceId: unknown = 'ws-1',
    receiver: unknown = 'billing_web',
    intent: unknown = undefined,
    amountCents: unknown = undefined
  ) {
    const { event } = view('http://127.0.0.1:8000')
    return billingHandoffForSender(event, workspaceId, receiver, intent, amountCents, '1.2.3')
  }

  it('posts the handoff request with the grant access token as Bearer', async () => {
    respond(201, { entry_url: ENTRY_URL, expires_at: '2026-11-12T12:00:00Z', request_id: 'r-1' })

    await expect(issue('ws-1', 'platform')).resolves.toEqual({
      status: 'issued',
      entryUrl: ENTRY_URL
    })
    expect(fetch).toHaveBeenCalledWith(`${CLOUD_CONFIG.apiBase}/auth/handoffs`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ACCESS}`
      },
      body: JSON.stringify({
        workspace_id: 'ws-1',
        receiver: 'platform',
        surface: 'desktop',
        client_version: '1.2.3'
      }),
      signal: expect.any(AbortSignal)
    })
  })

  it.each([
    ['a 401', 401, { code: 'unauthorized', message: 'expired' }, { status: 'sign_in_again' }],
    [
      'a disabled handoff',
      403,
      { code: 'HANDOFF_DISABLED', message: 'Handoff is disabled' },
      { status: 'refused', code: 'HANDOFF_DISABLED', message: 'Handoff is disabled' }
    ],
    ['an error without a body', 500, null, { status: 'refused' }],
    ['a 201 without an entry url', 201, { request_id: 'r-1' }, { status: 'refused' }],
    ['a 201 with an unparseable entry url', 201, { entry_url: 'not a url' }, { status: 'refused' }],
    [
      'a 201 with an http entry url',
      201,
      { entry_url: 'http://billing.comfy.org/handoff' },
      { status: 'refused' }
    ],
    [
      'a 201 with a javascript entry url',
      201,
      { entry_url: 'javascript:alert(1)' },
      { status: 'refused' }
    ]
  ])('resolves %s', async (_name, status, body, expected) => {
    respond(status, body)

    const result = await issue()

    expect(result).toEqual(expected)
    expect(JSON.stringify(result)).not.toContain(ACCESS)
    expect(fetch).toHaveBeenCalledWith(
      `${CLOUD_CONFIG.apiBase}/auth/handoffs`,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: `Bearer ${ACCESS}` }),
        body: expect.stringContaining('"surface":"desktop"')
      })
    )
  })

  it('refuses without a code when the request never reaches Cloud', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      })
    )

    await expect(issue()).resolves.toEqual({ status: 'refused' })
  })

  it('asks to sign in again without calling Cloud when Desktop is signed out', async () => {
    respond(201, { entry_url: ENTRY_URL })
    mocks.getGrantAccessToken.mockResolvedValue(null)

    await expect(issue()).resolves.toEqual({ status: 'sign_in_again' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['top-up', 'subscription'])('sends the %s landing intent to Cloud', async (intent) => {
    respond(201, { entry_url: ENTRY_URL })

    await expect(issue('ws-1', 'billing_web', intent)).resolves.toEqual({
      status: 'issued',
      entryUrl: ENTRY_URL
    })
    expect(sentBody()).toEqual({
      workspace_id: 'ws-1',
      receiver: 'billing_web',
      surface: 'desktop',
      client_version: '1.2.3',
      intent
    })
  })

  it('leaves intent out of the request when the view sends none', async () => {
    respond(201, { entry_url: ENTRY_URL })

    await issue('ws-1', 'billing_web')

    expect(sentBody()).not.toHaveProperty('intent')
  })

  it('sends the top-up amount to Cloud', async () => {
    respond(201, { entry_url: ENTRY_URL })

    await issue('ws-1', 'billing_web', 'top-up', 5000)

    expect(sentBody()).toEqual({
      workspace_id: 'ws-1',
      receiver: 'billing_web',
      surface: 'desktop',
      client_version: '1.2.3',
      intent: 'top-up',
      amount_cents: 5000
    })
  })

  it('leaves amount_cents out of the request when the view sends none', async () => {
    respond(201, { entry_url: ENTRY_URL })

    await issue('ws-1', 'billing_web', 'top-up')

    expect(sentBody()).not.toHaveProperty('amount_cents')
  })

  it.each([
    ['an empty workspace', '', 'billing_web', undefined, undefined],
    ['a non-string workspace', 42, 'billing_web', undefined, undefined],
    ['an unknown receiver', 'ws-1', 'checkout', undefined, undefined],
    ['a null receiver', 'ws-1', null, undefined, undefined],
    ['an unknown intent', 'ws-1', 'billing_web', 'refund', undefined],
    ['a null intent', 'ws-1', 'billing_web', null, undefined],
    ['a non-string intent', 'ws-1', 'billing_web', 1, undefined],
    ['a non-integer amount', 'ws-1', 'billing_web', 'top-up', 50.5],
    ['a negative amount', 'ws-1', 'billing_web', 'top-up', -5000],
    ['a zero amount', 'ws-1', 'billing_web', 'top-up', 0],
    ['a string amount', 'ws-1', 'billing_web', 'top-up', '5000'],
    ['an amount with subscription', 'ws-1', 'billing_web', 'subscription', 5000],
    ['an amount with no intent', 'ws-1', 'billing_web', undefined, 5000]
  ])('is disabled for %s', async (_name, workspaceId, receiver, intent, amountCents) => {
    respond(201, { entry_url: ENTRY_URL })

    await expect(issue(workspaceId, receiver, intent, amountCents)).resolves.toEqual({
      status: 'disabled'
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['a remote ComfyUI', 'http://192.168.1.20:8188', {}],
    ['a view that navigated away', 'http://127.0.0.1:8000', { frameUrl: 'https://evil.example' }],
    ['a subframe', 'http://127.0.0.1:8000', { subframe: true }],
    ['a view with no installation', 'http://127.0.0.1:8000', { installationId: null }],
    ['a Remote Connection on 127.0.0.1', 'http://127.0.0.1:8000', { sourceCategory: 'remote' }],
    ['a Remote Connection on localhost', 'http://localhost:8188', { sourceCategory: 'remote' }],
    ['an install of unknown source', 'http://127.0.0.1:8000', { sourceCategory: null }]
  ])('is disabled for %s', async (_name, comfyUrl, options: ViewOptions) => {
    respond(201, { entry_url: ENTRY_URL })
    const { event } = view(comfyUrl, options)

    await expect(
      billingHandoffForSender(event, 'ws-1', 'billing_web', undefined, undefined, '1.2.3')
    ).resolves.toEqual({
      status: 'disabled'
    })
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.getGrantAccessToken).not.toHaveBeenCalled()
  })

  it('rejects the grant access token when Cloud answers 401', async () => {
    respond(401, { code: 'unauthorized' })

    await expect(issue()).resolves.toEqual({ status: 'sign_in_again' })
    expect(rejectAccessToken).toHaveBeenCalledWith(ACCESS)
  })

  it('asks to sign in again when rejecting the grant signs Desktop out', async () => {
    respond(401, { code: 'unauthorized' })
    vi.mocked(rejectAccessToken).mockImplementationOnce(() => {
      mocks.current = null
    })

    await expect(issue()).resolves.toEqual({ status: 'sign_in_again' })
  })

  it.each([
    ['a 201', 201, { entry_url: ENTRY_URL }],
    ['a refusal', 403, { code: 'HANDOFF_DISABLED' }]
  ])('keeps the grant after %s', async (_name, status, body) => {
    respond(status, body)

    await issue()

    expect(rejectAccessToken).not.toHaveBeenCalled()
  })

  it('is disabled for a workspace that is not Desktop current workspace', async () => {
    respond(201, { entry_url: ENTRY_URL })

    await expect(issue('ws-2')).resolves.toEqual({ status: 'disabled' })
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.getGrantAccessToken).not.toHaveBeenCalled()
  })

  it('withholds the entry url when Desktop switches workspace while Cloud issues it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        mocks.current = 'ws-2'
        return new Response(JSON.stringify({ entry_url: ENTRY_URL }), { status: 201 })
      })
    )

    await expect(issue()).resolves.toEqual({ status: 'disabled' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('withholds the entry url when Desktop signs out while Cloud issues it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        mocks.current = null
        return new Response(JSON.stringify({ entry_url: ENTRY_URL }), { status: 201 })
      })
    )

    await expect(issue()).resolves.toEqual({ status: 'disabled' })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('still issues a billing handoff when the grant has billing scope without workspace-mint scope', async () => {
    respond(201, { entry_url: ENTRY_URL })
    mocks.getGrantAccessToken.mockResolvedValue(
      jwt({
        sub: 'user-1',
        workspace_id: 'ws-1',
        scope: 'comfy-cloud:user:read comfy-cloud:billing:write'
      })
    )

    await expect(issue()).resolves.toEqual({ status: 'issued', entryUrl: ENTRY_URL })
    expect(fetch).toHaveBeenCalledOnce()
  })
})

describe('the hosted Apps page', () => {
  const SIGNED_IN = {
    status: 'signed_in',
    userId: 'user-1',
    email: 'a@example.com',
    workspaceId: 'ws-1'
  }

  it('gets the session and minted tokens', async () => {
    const { event } = appsPage()

    await expect(stateForSender(event)).resolves.toEqual(SIGNED_IN)
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBe(MINTED)
    await expect(partnerNodeTokenForSender(event, 'ws-1')).resolves.toBe(partnerNodeFor('ws-1'))
  })

  it('gets no token for a workspace Desktop is not in', async () => {
    const { event } = appsPage()

    await expect(workspaceTokenForSender(event, 'ws-2')).resolves.toBeNull()
    await expect(partnerNodeTokenForSender(event, 'ws-2')).resolves.toBeNull()
  })

  it('cannot move Desktop to another workspace', async () => {
    const { event } = appsPage()
    const switchWorkspace = vi.fn()

    await expect(switchWorkspaceForSender(event, 'ws-2', switchWorkspace)).resolves.toEqual(
      SIGNED_IN
    )
    expect(switchWorkspace).not.toHaveBeenCalled()
  })

  it('gets no billing handoff, which only a local ComfyUI view may ask for', async () => {
    vi.stubGlobal('fetch', vi.fn())
    const { event } = appsPage()

    await expect(
      billingHandoffForSender(event, 'ws-1', 'billing_web', undefined, undefined, '1.2.3')
    ).resolves.toEqual({ status: 'disabled' })
    expect(fetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('hears about a sign-in alongside local views with a single grant read', async () => {
    const page = appsPage()
    const local = view('http://127.0.0.1:8000')

    await broadcastEmbeddedSessionChanged()

    expect(mocks.getGrantAccessToken).toHaveBeenCalledOnce()
    expect(page.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, SIGNED_IN)
    expect(local.webContents.send).toHaveBeenCalledWith(
      EMBEDDED_SESSION_CHANNELS.changed,
      SIGNED_IN
    )
  })

  it('gets nothing once its draft app is no longer allowed', async () => {
    const { event, webContents } = appsPage()
    mocks.refusedAppsPages.push(webContents)

    await expect(stateForSender(event)).resolves.toEqual({ status: 'disabled' })
    await expect(workspaceTokenForSender(event, 'ws-1')).resolves.toBeNull()
    await expect(partnerNodeTokenForSender(event, 'ws-1')).resolves.toBeNull()
    await expect(cloudOriginForSender(event)).resolves.toBeNull()
    expect(mocks.mint).not.toHaveBeenCalled()
    expect(mocks.partnerMint).not.toHaveBeenCalled()
  })

  it('hears nothing about the account once its draft app is no longer allowed', async () => {
    const allowed = appsPage()
    const refused = appsPage()
    mocks.refusedAppsPages.push(refused.webContents)

    await broadcastEmbeddedSessionChanged()

    expect(allowed.webContents.send).toHaveBeenCalledWith(
      EMBEDDED_SESSION_CHANNELS.changed,
      SIGNED_IN
    )
    expect(refused.webContents.send).not.toHaveBeenCalled()
  })

  it('hears about sign-out when no local views are open', async () => {
    mocks.getGrantAccessToken.mockResolvedValue(null)
    const page = appsPage()

    await broadcastEmbeddedSessionChanged()

    expect(page.webContents.send).toHaveBeenCalledWith(EMBEDDED_SESSION_CHANNELS.changed, {
      status: 'signed_out'
    })
  })

  it('drops an Apps broadcast superseded during admission, even when the newer call has no targets', async () => {
    let releaseAdmit: () => void = () => {}
    mocks.appsAdmitGate = new Promise<void>((resolve) => {
      releaseAdmit = resolve
    })
    const page = appsPage()

    const older = broadcastEmbeddedSessionChanged()
    await vi.waitFor(() => expect(mocks.getGrantAccessToken).toHaveBeenCalledOnce())
    mocks.appsPages = []
    await broadcastEmbeddedSessionChanged()
    releaseAdmit()
    await older

    expect(page.webContents.send).not.toHaveBeenCalled()
  })
})
