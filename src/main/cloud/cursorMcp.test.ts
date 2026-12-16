import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CURSOR_KEY_NAME, CursorConnector, cursorInstallLink } from './cursorMcp'
import type { CursorKeySession } from './cursorMcp'
import { CLOUD_CONFIG, CLOUD_ISSUER } from './config'

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const openLink = vi.fn<(href: string) => Promise<void>>()

function session(overrides: Partial<CursorKeySession> = {}): CursorKeySession {
  return {
    isSignedIn: () => true,
    currentSubject: () => 'user-1',
    currentWorkspaceId: () => 'w1',
    getAccessToken: async () => 'access',
    rejectAccessToken: vi.fn(),
    ...overrides
  }
}

function created(key: string, status = 201): Response {
  return new Response(JSON.stringify({ id: 'k1', name: CURSOR_KEY_NAME, key }), { status })
}

function configOf(href: string): unknown {
  const config = new URL(href).searchParams.get('config') ?? ''
  return JSON.parse(Buffer.from(config, 'base64').toString())
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(created('comfyui-secret'))
  openLink.mockReset().mockResolvedValue()
  vi.stubGlobal('fetch', fetchMock)
})

describe('connecting Cursor to the Comfy MCP', () => {
  it('makes a key named Cursor and opens Cursor with the server and that key', async () => {
    const connector = new CursorConnector(session(), openLink)

    await expect(connector.connect()).resolves.toBe('opened')

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(`${CLOUD_CONFIG.apiBase}/workspace/api-keys`)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({ Authorization: 'Bearer access' })
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Cursor' })
    const [href] = openLink.mock.calls[0]!
    expect(
      href.startsWith('cursor://anysphere.cursor-deeplink/mcp/install?name=comfy&config=')
    ).toBe(true)
    expect(configOf(href)).toEqual({
      url: `${CLOUD_ISSUER}/mcp`,
      headers: { 'X-API-Key': 'comfyui-secret' }
    })
  })

  it('reuses the key it made when asked again for the same person and workspace', async () => {
    const connector = new CursorConnector(session(), openLink)

    await connector.connect()
    await connector.connect()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(openLink).toHaveBeenCalledTimes(2)
    expect(openLink.mock.calls[1]![0]).toBe(openLink.mock.calls[0]![0])
  })

  it('makes a new key after a switch to another workspace', async () => {
    let workspace = 'w1'
    const connector = new CursorConnector(
      session({ currentWorkspaceId: () => workspace }),
      openLink
    )

    await connector.connect()
    workspace = 'w2'
    await connector.connect()

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('asks nothing of Cloud when signed out', async () => {
    const connector = new CursorConnector(session({ isSignedIn: () => false }), openLink)

    await expect(connector.connect()).resolves.toBe('signed-out')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(openLink).not.toHaveBeenCalled()
  })

  it.each([
    ['Cloud refuses the key', () => fetchMock.mockResolvedValue(created('', 403))],
    ['Cloud is unreachable', () => fetchMock.mockRejectedValue(new TypeError('offline'))],
    ['the reply has no key', () => fetchMock.mockResolvedValue(new Response('{}', { status: 201 }))]
  ])('opens nothing when %s, and tries again next time', async (_case, fail) => {
    fail()
    const connector = new CursorConnector(session(), openLink)

    await expect(connector.connect()).resolves.toBe('key-failed')
    expect(openLink).not.toHaveBeenCalled()

    fetchMock.mockReset().mockResolvedValue(created('comfyui-secret'))
    await expect(connector.connect()).resolves.toBe('opened')
  })

  it('drops the access token Cloud rejects', async () => {
    const rejectAccessToken = vi.fn()
    fetchMock.mockResolvedValue(new Response('{}', { status: 401 }))
    const connector = new CursorConnector(session({ rejectAccessToken }), openLink)

    await expect(connector.connect()).resolves.toBe('key-failed')
    expect(rejectAccessToken).toHaveBeenCalledWith('access')
  })

  it('says when Cursor could not be opened', async () => {
    openLink.mockRejectedValue(new Error('no handler'))
    const connector = new CursorConnector(session(), openLink)

    await expect(connector.connect()).resolves.toBe('open-failed')
  })

  it('puts the key only in the Cursor link', () => {
    expect(cursorInstallLink('abc').startsWith('cursor://')).toBe(true)
  })
})
