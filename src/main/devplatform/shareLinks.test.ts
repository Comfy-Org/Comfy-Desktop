import { afterEach, expect, it, vi } from 'vitest'
import { liveMatches } from './shareLinks'

afterEach(() => vi.unstubAllGlobals())

const match = (id: string) => ({ id, sourceUri: `https://models.example/${id}` })

function hosts(answers: Record<string, number | Error>) {
  const calls = vi.fn(async (url: string, _init: RequestInit) => {
    const answer = answers[new URL(url).pathname.slice(1)]!
    if (answer instanceof Error) throw answer
    return new Response(null, { status: answer })
  })
  vi.stubGlobal('fetch', calls)
  return calls
}

it('drops only the matches whose host says the file is gone', async () => {
  hosts({
    ok: 200,
    missing: 404,
    removed: 410,
    gated: 401,
    signed: 403,
    busy: 503,
    offline: new TypeError()
  })
  const live = liveMatches(new AbortController().signal)
  const kept = await live(
    ['ok', 'missing', 'removed', 'gated', 'signed', 'busy', 'offline'].map(match)
  )
  expect(kept.map(({ id }) => id)).toEqual(['ok', 'gated', 'signed', 'busy', 'offline'])
})

it('asks each host once, without downloading the file or sending credentials', async () => {
  const calls = hosts({ missing: 404 })
  const live = liveMatches(new AbortController().signal)
  expect(await live([match('missing'), { ...match('missing'), id: 'copy' }])).toEqual([])
  expect(await live([match('missing')])).toEqual([])
  expect(calls).toHaveBeenCalledExactlyOnceWith(
    'https://models.example/missing',
    expect.objectContaining({ method: 'HEAD', credentials: 'omit' })
  )
})

it('stops when the share is canceled', async () => {
  const stop = new AbortController()
  hosts({ ok: 200 }).mockImplementation(async () => {
    stop.abort()
    throw stop.signal.reason
  })
  await expect(liveMatches(stop.signal)([match('ok')])).rejects.toThrow()
})

it.each([
  ['a repository Hugging Face does not show', {}, []],
  ['a gated repository', { 'x-error-code': 'GatedRepo' }, ['one']]
])('tells %s from the rest by its 401 answer', async (_label, headers, kept) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 401, headers }))
  )
  const live = liveMatches(new AbortController().signal)
  const matches = [{ id: 'one', sourceUri: 'https://huggingface.co/a/b/resolve/main/one.pt' }]
  expect((await live(matches)).map(({ id }) => id)).toEqual(kept)
})
