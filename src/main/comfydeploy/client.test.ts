import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { init } from '../lib/i18n'
import { ComfyDeployClient } from './client'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function deployment(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    status: 'ready',
    releaseId: 'rel-1',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...extra
  }
}

function client(onUnauthorized = vi.fn()) {
  return new ComfyDeployClient({
    baseUrl: 'https://deploy.test/',
    auth: { getAccessToken: async () => 'tok', onUnauthorized }
  })
}

beforeEach(() => init('en'))
afterEach(() => vi.unstubAllGlobals())

describe('ComfyDeployClient', () => {
  it('localizes a missing server explanation without dropping the HTTP status', async () => {
    init('zh')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(503, {}))
    )
    await expect(client().stopDeployment('d1')).rejects.toMatchObject({
      kind: 'server',
      status: 503,
      message:
        'Comfy Cloud 无法完成此请求（HTTP 503）。请先在“构建”中检查部署状态，再决定是否重试。'
    })
  })

  it('pages through deployments of a build and drops deleted ones', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          deployments: [deployment('d1'), deployment('d2', { deletedAt: '2026-12-02T00:00:00Z' })],
          hasMore: true,
          nextCursor: 'c1'
        })
      )
      .mockResolvedValueOnce(jsonResponse(200, { deployments: [deployment('d3')], hasMore: false }))
    vi.stubGlobal('fetch', f)

    const live = await client().listLiveDeployments('build-1')

    expect(live.map((d) => d.id)).toEqual(['d1', 'd3'])
    expect(f).toHaveBeenNthCalledWith(
      1,
      'https://deploy.test/v1/deployments?buildId=build-1&limit=100',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) })
    )
    expect(f).toHaveBeenNthCalledWith(
      2,
      'https://deploy.test/v1/deployments?buildId=build-1&limit=100&after=c1',
      expect.anything()
    )
  })

  it('lists the whole workspace when no build is named', async () => {
    const f = vi.fn().mockResolvedValue(jsonResponse(200, { deployments: [deployment('d1')] }))
    vi.stubGlobal('fetch', f)

    await client().listLiveDeployments()

    expect(f).toHaveBeenCalledWith(
      'https://deploy.test/v1/deployments?limit=100',
      expect.anything()
    )
  })

  it('pages past a long history of deleted deployments to the live ones', async () => {
    const deletedPage = (index: number) =>
      jsonResponse(200, {
        deployments: Array.from({ length: 100 }, (_, row) =>
          deployment(`gone-${index}-${row}`, { deletedAt: '2026-12-02T00:00:00Z' })
        ),
        hasMore: true,
        nextCursor: `c${index}`
      })
    const f = vi.fn()
    for (let index = 0; index < 25; index++) f.mockResolvedValueOnce(deletedPage(index))
    f.mockResolvedValueOnce(
      jsonResponse(200, { deployments: [deployment('live')], hasMore: false })
    )
    vi.stubGlobal('fetch', f)

    const live = await client().listLiveDeployments()

    expect(live.map((d) => d.id)).toEqual(['live'])
    expect(f).toHaveBeenCalledTimes(26)
  })

  it('sends start, stop and delete to the deployment', async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', f)
    const c = client()

    await c.startDeployment('d 1')
    await c.stopDeployment('d1')
    await c.deleteDeployment('d1')

    expect(f.mock.calls.map((call) => [call[1].method, call[0]])).toEqual([
      ['POST', 'https://deploy.test/v1/deployments/d%201/start'],
      ['POST', 'https://deploy.test/v1/deployments/d1/stop'],
      ['DELETE', 'https://deploy.test/v1/deployments/d1']
    ])
  })

  it('refuses a list whose paging stops early, rather than returning part of it', async () => {
    const page = { deployments: [deployment('d1')], hasMore: true, nextCursor: 'same' }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(200, page))
    )

    await expect(client().listLiveDeployments('build-1')).rejects.toMatchObject({ kind: 'server' })
  })

  it('refuses a list that says it has more but gives no cursor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(200, { deployments: [deployment('d1')], hasMore: true }))
    )

    await expect(client().listLiveDeployments('build-1')).rejects.toMatchObject({ kind: 'server' })
  })

  it('ignores an oversized error body', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(500, { message: 'x'.repeat(20_000) }))
    )

    await expect(client().stopDeployment('d1')).rejects.toMatchObject({
      message: expect.stringContaining('HTTP 500')
    })
  })

  it('ignores an error body over the limit in UTF-8 bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(500, { message: '界'.repeat(6000) }))
    )

    await expect(client().stopDeployment('d1')).rejects.toMatchObject({
      message: expect.stringContaining('HTTP 500')
    })
  })

  it('leaves the API path out of a network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNRESET')
      })
    )

    const failure = client().stopDeployment('d1')
    await expect(failure).rejects.toMatchObject({ kind: 'network' })
    await expect(failure).rejects.toMatchObject({
      message: expect.not.stringContaining('/v1/')
    })
  })

  it('surfaces the server reason instead of the API path when an action fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(409, { message: 'Deployment is already stopping' }))
    )

    await expect(client().stopDeployment('d1')).rejects.toMatchObject({
      kind: 'server',
      message: 'Deployment is already stopping'
    })
  })

  it('keeps Comfy Cloud’s refusal code on a 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(403, {
          error: 'project_frozen',
          message: 'this deployment’s project is frozen; it can still be stopped or deleted'
        })
      )
    )

    await expect(client().startDeployment('d1')).rejects.toMatchObject({
      kind: 'forbidden',
      status: 403,
      code: 'project_frozen'
    })
  })

  it('reads an upper-case refusal code and never shows a bare code as the reason', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(403, { error: 'PERMISSION_DENIED' }))
    )

    await expect(client().startDeployment('d1')).rejects.toMatchObject({
      kind: 'forbidden',
      code: 'permission_denied',
      message: 'You don’t have access to this deployment.'
    })
  })

  it('reads a refusal code sent as code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(403, { code: 'project_frozen', message: 'frozen' }))
    )

    await expect(client().startDeployment('d1')).rejects.toMatchObject({
      code: 'project_frozen',
      message: 'frozen'
    })
  })

  it('treats a null refusal body as no reason', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(403, null))
    )

    await expect(client().startDeployment('d1')).rejects.toMatchObject({
      kind: 'forbidden',
      message: 'You don’t have access to this deployment.'
    })
  })

  it('reports a 401 to the token provider and throws unauthorized', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(401, {}))
    )
    const onUnauthorized = vi.fn()

    await expect(client(onUnauthorized).stopDeployment('d1')).rejects.toMatchObject({
      kind: 'unauthorized',
      message: expect.not.stringContaining('/v1/')
    })
    expect(onUnauthorized).toHaveBeenCalledWith('tok')
  })

  it('refuses to call the API when signed out', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const signedOut = new ComfyDeployClient({ auth: { getAccessToken: async () => null } })

    await expect(signedOut.listLiveDeployments('b')).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(f).not.toHaveBeenCalled()
  })

  it('moves a deployment to a release with its base revision', async () => {
    const f = vi.fn().mockResolvedValueOnce(jsonResponse(202, {}))
    vi.stubGlobal('fetch', f)

    await client().moveDeployment('d 1', 4, 'rel-2')

    expect(f).toHaveBeenCalledWith(
      'https://deploy.test/v1/deployments/d%201',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ baseRevision: 4, releaseId: 'rel-2' }),
        headers: expect.objectContaining({ 'Content-Type': 'application/json' })
      })
    )
  })

  it('reads one deployment’s charged spend, zero when it has no row', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(200, { breakdown: [{ groupKey: 'd1', chargedMicroUsd: 1500 }] })
      )
      .mockResolvedValueOnce(jsonResponse(200, { breakdown: [] }))
      .mockResolvedValueOnce(jsonResponse(200, { breakdown: [], truncated: true }))
    vi.stubGlobal('fetch', f)
    const window = {
      startingOn: '2026-12-03T00:00:00.000Z',
      endingBefore: '2026-12-10T00:00:00.000Z'
    }

    await expect(client().deploymentChargedMicroUsd('d1', window)).resolves.toBe(1500)
    await expect(client().deploymentChargedMicroUsd('d1', window)).resolves.toBe(0)
    await expect(client().deploymentChargedMicroUsd('d1', window)).rejects.toThrow('partial')
    const url = new URL(String(f.mock.calls[0]?.[0]))
    expect(url.pathname).toBe('/v1/usage/serverless')
    expect(url.searchParams.get('deploymentId')).toBe('d1')
    expect(url.searchParams.getAll('resource')).toEqual(['compute', 'container_disk'])
  })
})
