import { afterEach, describe, expect, it, vi } from 'vitest'
import { listWorkspaceMembers, listWorkspaces } from './workspaces'

function stub(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' }
        })
    )
  )
}

describe('listWorkspaces', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    [
      'a timed-out request',
      new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
      'REQUEST_TIMEOUT'
    ],
    [
      'a socket closed early',
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } }),
      'REQUEST_FAILED'
    ],
    [
      'a connection that timed out',
      Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'UND_ERR_CONNECT_TIMEOUT' }
      }),
      'REQUEST_TIMEOUT'
    ]
  ])('marks %s with a request code and keeps its message', async (_case, failure, code) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw failure
      })
    )

    await expect(listWorkspaces('tok', { apiBase: 'https://cloud/api' })).rejects.toMatchObject({
      message: failure.message,
      name: failure.name,
      code,
      cause: failure
    })
  })

  it('maps the ingest response to camelCase Workspace[]', async () => {
    stub(200, {
      workspaces: [
        {
          id: 'w-1',
          name: 'Personal',
          type: 'personal',
          role: 'owner',
          subscription_tier: 'FREE',
          joined_at: 't'
        }
      ]
    })
    const ws = await listWorkspaces('tok', { apiBase: 'https://cloud/api' })
    expect(ws).toEqual([
      {
        id: 'w-1',
        name: 'Personal',
        type: 'personal',
        role: 'owner',
        subscriptionTier: 'FREE',
        joinedAt: 't'
      }
    ])
  })

  it('keeps a null plan apart from a missing one, so the avatar can tell Free from unknown', async () => {
    stub(200, {
      workspaces: [
        { id: 'w-1', name: 'Personal', type: 'personal', role: 'owner', subscription_tier: null },
        { id: 'w-2', name: 'Team', type: 'team', role: 'member' }
      ]
    })
    const ws = await listWorkspaces('tok', { apiBase: 'https://cloud/api' })
    expect(ws).toEqual([
      { id: 'w-1', name: 'Personal', type: 'personal', role: 'owner', subscriptionTier: null },
      { id: 'w-2', name: 'Team', type: 'team', role: 'member' }
    ])
  })

  it('drops a plan that is not text, so it reads as unknown', async () => {
    stub(200, {
      workspaces: [
        { id: 'w-1', name: 'One', type: 'team', role: 'owner', subscription_tier: 7 },
        { id: 'w-2', name: 'Two', type: 'team', role: 'owner', subscription_tier: { tier: 'PRO' } },
        { id: 'w-3', name: 'Three', type: 'team', role: 'owner', subscription_tier: ['PRO'] }
      ]
    })
    const ws = await listWorkspaces('tok', { apiBase: 'https://cloud/api' })
    expect(ws.map((workspace) => 'subscriptionTier' in workspace)).toEqual([false, false, false])
  })

  it.each([
    { status: 404, body: {}, error: /HTTP 404/ },
    { status: 401, body: {}, error: /authorized/i },
    { status: 200, body: null, error: /invalid catalog/ },
    { status: 200, body: { workspaces: 'nope' }, error: /invalid catalog/ },
    { status: 200, body: { workspaces: {} }, error: /invalid catalog/ }
  ])(
    'rejects unavailable or malformed membership: $status $body',
    async ({ status, body, error }) => {
      stub(status, body)
      await expect(listWorkspaces('tok', { apiBase: 'https://cloud/api' })).rejects.toThrow(error)
    }
  )
})

describe('listWorkspaceMembers', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('loads every page and maps member fields', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const secondPage = String(input).includes('offset=1')
      return new Response(
        JSON.stringify(
          secondPage
            ? {
                members: [{ id: 'user-2', email: 'two@example.com' }],
                pagination: { has_more: false }
              }
            : {
                members: [
                  {
                    id: 'user-1',
                    name: 'One',
                    role: 'owner',
                    joined_at: 't',
                    is_original_owner: true
                  }
                ],
                pagination: { has_more: true }
              }
        ),
        { status: 200 }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(listWorkspaceMembers('tok', { apiBase: 'https://cloud/api' })).resolves.toEqual([
      { id: 'user-1', name: 'One', role: 'owner', joinedAt: 't', isOriginalOwner: true },
      { id: 'user-2', email: 'two@example.com' }
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'https://cloud/api/workspace/members?offset=0&limit=100'
    )
    expect(fetchMock.mock.calls[1]![0]).toBe(
      'https://cloud/api/workspace/members?offset=1&limit=100'
    )
    expect((fetchMock.mock.calls[0]![1]?.headers as Record<string, string>).Authorization).toBe(
      'Bearer tok'
    )
  })

  it('throws on unauthorized', async () => {
    stub(403, {})
    await expect(listWorkspaceMembers('tok', { apiBase: 'https://cloud/api' })).rejects.toThrow(
      /authorized/i
    )
  })
})
