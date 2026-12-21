import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appsLocation: {
    url: 'https://comfy.org/apps/',
    origin: 'https://comfy.org',
    scopePath: '/apps/'
  }
}))

vi.mock('electron', () => ({ session: {} }))
vi.mock('../cloud/config', () => ({
  CLOUD_CONFIG: { issuer: 'https://cloud.comfy.org', apiBase: 'https://cloud.comfy.org/api' }
}))
vi.mock('./appsConfig', () => ({ currentAppsLocation: () => mocks.appsLocation }))
vi.mock('../devplatform/session', () => ({ getCloudSession: vi.fn() }))
vi.mock('./draftLinks', () => ({ cloudIdentity: vi.fn(), signedInAccount: vi.fn() }))
vi.mock('./appsCatalog', () => ({ listApps: vi.fn() }))

import {
  draftForHiddenApp,
  forgetHiddenApps,
  hiddenPageUrlOf,
  hubPageForHiddenApp,
  hubPageUrlOf,
  listHiddenApps,
  pageUrlForHiddenApp,
  pictureForHiddenApp,
  titleForHiddenApp
} from './hiddenApps'
import type { HiddenAppsDeps } from './hiddenApps'
import type { SignedInAccount } from './draftApps'

const CATALOG = 'https://cloud.comfy.org/api/v1/catalog'
const STAFF_OWNER = '["staff-subject","ws-1"]'
const OTHER_OWNER = '["other-subject","ws-2"]'
const STAFF: SignedInAccount = { email: 'staff@comfy.org', signInProvider: 'google.com' }
const TOKEN = 'grant-access-token'
const UID = '0b0e6b7a-6a43-4f43-9d8e-1f2a3b4c5d6e'
const VERSION = '9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const MAX_STILL_BYTES = 2 * 1024 * 1024
const MAX_APP_JSON_BYTES = 16 * 1024
const NO_TAGS = { makes: [], industries: [], runsOn: [], paid: false }

type PageAnswer = () => Response | Promise<Response>

let account: SignedInAccount | null
let owner: string | null
let published: string[]
let clock: number
let catalogPages: Map<string, PageAnswer>
let livePages: Set<string>
let stills: Map<string, PageAnswer>
let appJsons: Map<string, PageAnswer>

const fetchMock = vi.fn(async (url: string, _init: RequestInit): Promise<Response> => {
  if (url.startsWith(`${CATALOG}/staff-apps?`)) {
    const answer = catalogPages.get(new URL(url).searchParams.get('cursor') ?? '')
    if (!answer) throw new Error(`No catalog page for ${url}`)
    return answer()
  }
  if (url.startsWith(`${CATALOG}/staff-apps/`)) {
    return (await stills.get(url)?.()) ?? new Response(null, { status: 404 })
  }
  if (url.endsWith('/app.json')) {
    return (await appJsons.get(url)?.()) ?? new Response(null, { status: 404 })
  }
  if (url.startsWith('https://comfy.org/')) {
    return new Response(null, { status: livePages.has(url) ? 200 : 404 })
  }
  throw new Error(`Unexpected request to ${url}`)
})

function deps(overrides: Partial<HiddenAppsDeps> = {}): HiddenAppsDeps {
  return {
    signedInAccount: async () => account,
    accessToken: async () => TOKEN,
    cloudIdentity: () => owner,
    publishedAppIds: async () => published,
    fetch: fetchMock,
    now: () => clock,
    ...overrides
  }
}

function row(slug: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    uid: UID,
    slug,
    title: `Title of ${slug}`,
    description: `About ${slug}`,
    enabled: true,
    status: 'live',
    on_desktop: true,
    on_hub: true,
    ...fields
  }
}

function pageOf(items: unknown[], nextCursor?: string): PageAnswer {
  return () =>
    Response.json({
      has_more: nextCursor !== undefined,
      items,
      ...(nextCursor ? { next_cursor: nextCursor } : {})
    })
}

function picturePath(): string {
  return `/staff-apps/${UID}/picture/${VERSION}`
}

function withPicture(path: string): Record<string, unknown> {
  return { picture: path }
}

function pageUrl(slug: string): string {
  return `https://comfy.org/apps/${slug}/desktop.html`
}

function appJsonUrl(slug: string, origin = 'https://comfy.org'): string {
  return `${origin}/apps/${slug}/app.json`
}

function appJsonCalls(): string[] {
  return fetchMock.mock.calls.map(([url]) => url).filter((url) => url.endsWith('/app.json'))
}

function catalogCalls(): string[] {
  return fetchMock.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith(`${CATALOG}/staff-apps?`))
}

function holdCatalog(): Promise<(response: Response) => void> {
  return new Promise((reached) => {
    catalogPages.set(
      '',
      () =>
        new Promise<Response>((answer) => {
          reached(answer)
        })
    )
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  forgetHiddenApps()
  account = STAFF
  owner = STAFF_OWNER
  published = ['remove-background']
  clock = 1_000_000
  catalogPages = new Map([['', pageOf([row('explore-worlds')])]])
  livePages = new Set()
  stills = new Map()
  appJsons = new Map()
  mocks.appsLocation = {
    url: 'https://comfy.org/apps/',
    origin: 'https://comfy.org',
    scopePath: '/apps/'
  }
})

describe('who sees hidden apps', () => {
  it.each([
    ['an account outside Comfy', { email: 'someone@gmail.com', signInProvider: 'google.com' }],
    [
      'a Comfy address signed in with a password',
      { email: 'staff@comfy.org', signInProvider: 'password' }
    ],
    ['an account with no email', { signInProvider: 'google.com' }],
    ['no account', null]
  ])('never reads the catalog for %s', async (_label, who) => {
    account = who

    expect(await listHiddenApps(deps())).toEqual({ apps: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('never asks who is signed in, or reads the catalog, while signed out of Cloud', async () => {
    owner = null
    const signedInAccount = vi.fn(async () => STAFF)

    expect(await listHiddenApps(deps({ signedInAccount }))).toEqual({ apps: [] })
    expect(signedInAccount).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reads the comfy.org staff list of app pages with the person's own Cloud token", async () => {
    await listHiddenApps(deps())

    const [url, init] = fetchMock.mock.calls[0]!
    const asked = new URL(url)
    expect(asked.origin + asked.pathname).toBe(`${CATALOG}/staff-apps`)
    expect([...asked.searchParams.keys()]).toEqual(['limit'])
    expect(asked.searchParams.get('limit')).toBe('100')
    expect(init.headers).toEqual({ Authorization: `Bearer ${TOKEN}` })
    expect(init.redirect).toBe('error')
  })

  it('reads nothing when Cloud gives no token', async () => {
    expect(await listHiddenApps(deps({ accessToken: async () => null }))).toEqual({ apps: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([401, 403])('shows no hidden apps when the catalog refuses with %i', async (status) => {
    catalogPages.set('', () => Response.json({ code: 'FORBIDDEN' }, { status }))

    expect(await listHiddenApps(deps())).toEqual({ apps: [] })
    expect(catalogCalls()).toHaveLength(1)
  })

  it.each([429, 500, 503])(
    'shows no hidden apps yet, and says to ask again, when the catalog answers %i',
    async (status) => {
      catalogPages.set('', () => Response.json({ code: 'UNAVAILABLE' }, { status }))

      expect(await listHiddenApps(deps())).toEqual({ apps: [], stale: true })
      expect(catalogCalls()).toHaveLength(1)
    }
  )

  it('says to ask again when the catalog cannot be reached or answers with no list', async () => {
    catalogPages.set('', () => Promise.reject(new Error('offline')))
    expect(await listHiddenApps(deps())).toEqual({ apps: [], stale: true })

    forgetHiddenApps()
    catalogPages.set('', () => Response.json({ items: 'none' }))
    expect(await listHiddenApps(deps())).toEqual({ apps: [], stale: true })
  })

  it('shows no hidden apps, and says not to ask again, while Cloud has no staff list route', async () => {
    catalogPages.set('', () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }))

    expect(await listHiddenApps(deps())).toEqual({ apps: [] })
    expect(catalogCalls()).toHaveLength(1)
  })

  it('asks a catalog with no staff list route again only once the person signs in again', async () => {
    catalogPages.set('', () => new Response(null, { status: 404 }))
    await listHiddenApps(deps())

    clock += 24 * 60 * 60_000
    expect(await listHiddenApps(deps())).toEqual({ apps: [] })
    expect(catalogCalls()).toHaveLength(1)

    forgetHiddenApps()
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(2)
  })

  it('asks a catalog with no staff list route again once the account changes', async () => {
    catalogPages.set('', () => new Response(null, { status: 404 }))
    await listHiddenApps(deps())

    owner = OTHER_OWNER
    await listHiddenApps(deps())

    expect(catalogCalls()).toHaveLength(2)
  })

  it('asks a refusing catalog again only after 30 seconds', async () => {
    catalogPages.set('', () => new Response(null, { status: 403 }))
    await listHiddenApps(deps())

    clock += 29_000
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(1)

    clock += 2_000
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(2)
  })
})

describe('the hidden apps listed', () => {
  it('lists every app page once, the ones on the Apps tab too', async () => {
    catalogPages.set(
      '',
      pageOf([
        row('remove-background'),
        row('explore-worlds'),
        'not a row',
        row(''),
        row('Not A Slug!'),
        row('explore-worlds', { title: 'A second row for the same page' }),
        row('relight', { status: 'not_live', enabled: false })
      ])
    )

    const { apps } = await listHiddenApps(deps())

    expect(apps.map((app) => app.id)).toEqual(['remove-background', 'explore-worlds', 'relight'])
    expect(apps[1]).toEqual({
      id: 'explore-worlds',
      title: 'Title of explore-worlds',
      description: 'About explore-worlds',
      covers: [],
      reasons: [],
      page: 'missing',
      stage: 'off',
      tags: NO_TAGS
    })
  })

  it.each([
    ['turned off', { enabled: false }, ['off']],
    ['never published', { status: 'not_live' }, ['draft']],
    ['only on the Hub', { on_desktop: false }, ['hub_only']],
    ['published with newer edits', { status: 'unpublished' }, ['unpublished']],
    [
      'off, never published and not for Desktop',
      { enabled: false, status: 'not_live', on_desktop: false },
      ['off', 'draft', 'hub_only']
    ]
  ])('says why a page %s is hidden', async (_label, fields, reasons) => {
    catalogPages.set('', pageOf([row('relight', fields)]))

    const { apps } = await listHiddenApps(deps())

    expect(apps[0]?.reasons).toEqual(reasons)
  })

  it('uses the slug as the title when a page has none', async () => {
    catalogPages.set('', pageOf([row('relight', { title: '  ' })]))

    expect((await listHiddenApps(deps())).apps[0]?.title).toBe('relight')
  })

  it('reads every page of the list by its cursor, with the same filters', async () => {
    catalogPages = new Map([
      ['', pageOf([row('first')], 'cursor-2')],
      ['cursor-2', pageOf([row('second')], 'cursor-3')],
      ['cursor-3', pageOf([row('third')])]
    ])

    const { apps } = await listHiddenApps(deps())

    expect(apps.map((app) => app.id)).toEqual(['first', 'second', 'third'])
    const asked = catalogCalls().map((url) => new URL(url).searchParams)
    expect(asked.map((params) => params.get('cursor'))).toEqual([null, 'cursor-2', 'cursor-3'])
    expect(asked.every((params) => params.get('limit') === '100')).toBe(true)
  })

  it('says to ask again when a later page of the list fails', async () => {
    catalogPages = new Map([
      ['', pageOf([row('first')], 'cursor-2')],
      ['cursor-2', () => new Response(null, { status: 409 })]
    ])

    expect(await listHiddenApps(deps())).toEqual({ apps: [], stale: true })
  })

  it('says to ask again when the published list cannot be read', async () => {
    const publishedAppIds = async (): Promise<string[]> => {
      throw new Error('offline')
    }

    expect(await listHiddenApps(deps({ publishedAppIds }))).toEqual({ apps: [], stale: true })
  })
})

describe('the page a hidden app opens', () => {
  it('opens a page only when the apps site answers 200 for it', async () => {
    catalogPages.set('', pageOf([row('explore-worlds'), row('relight')]))
    livePages.add(pageUrl('explore-worlds'))

    const { apps } = await listHiddenApps(deps())

    expect(apps.map((app) => [app.id, app.page])).toEqual([
      ['explore-worlds', 'live'],
      ['relight', 'missing']
    ])
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBe(pageUrl('explore-worlds'))
    expect(pageUrlForHiddenApp('relight', deps())).toBeNull()
    const pageCheck = fetchMock.mock.calls.find(([url]) => url === pageUrl('explore-worlds'))
    expect(pageCheck?.[1]).toMatchObject({ method: 'HEAD', redirect: 'manual' })
    expect(pageCheck?.[1].headers).toBeUndefined()
  })

  it.each([
    ['is not found', () => new Response(null, { status: 404 })],
    ['is gone', () => new Response(null, { status: 410 })],
    ['redirects', () => new Response(null, { status: 308, headers: { location: '/elsewhere' } })]
  ])('counts a page that %s as no page', async (_label, answer) => {
    const fetch = vi.fn(async (url: string, init: RequestInit) =>
      url === pageUrl('explore-worlds') ? answer() : fetchMock(url, init)
    )

    const listed = await listHiddenApps(deps({ fetch }))

    expect(listed).toEqual({ apps: [expect.objectContaining({ page: 'missing' })] })
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
  })

  it.each([
    ['times out', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['cannot be reached', () => Promise.reject(new Error('getaddrinfo ENOTFOUND comfy.org'))],
    ['is rate limited', () => new Response(null, { status: 429 })],
    ['is unavailable', () => new Response(null, { status: 503 })],
    ['fails on the server', () => new Response(null, { status: 500 })]
  ])(
    'says a page that %s could not be checked, and checks it again 30 seconds later',
    async (_label, answer) => {
      let pageAnswer: () => Response | Promise<Response> = answer
      const fetch = vi.fn(async (url: string, init: RequestInit) =>
        url === pageUrl('explore-worlds') ? pageAnswer() : fetchMock(url, init)
      )

      const listed = await listHiddenApps(deps({ fetch }))

      expect(listed).toEqual({
        apps: [expect.objectContaining({ page: 'unchecked' })],
        stale: true
      })
      expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()

      pageAnswer = () => new Response(null, { status: 200 })
      clock += 29_000
      expect((await listHiddenApps(deps({ fetch }))).apps[0]?.page).toBe('unchecked')
      clock += 2_000
      expect(await listHiddenApps(deps({ fetch }))).toEqual({
        apps: [expect.objectContaining({ page: 'live' })]
      })
      expect(pageUrlForHiddenApp('explore-worlds', deps())).toBe(pageUrl('explore-worlds'))
    }
  )

  it('keeps a page it opened before when a later check of it cannot get through', async () => {
    livePages.add(pageUrl('explore-worlds'))
    await listHiddenApps(deps())
    clock += 121_000
    const fetch = vi.fn(async (url: string, init: RequestInit) =>
      url === pageUrl('explore-worlds') ? new Response(null, { status: 503 }) : fetchMock(url, init)
    )

    const listed = await listHiddenApps(deps({ fetch }))

    expect(listed).toEqual({ apps: [expect.objectContaining({ page: 'live' })], stale: true })
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBe(pageUrl('explore-worlds'))
  })

  it('opens nothing for an app that is not on the current hidden list', async () => {
    livePages.add(pageUrl('explore-worlds'))
    await listHiddenApps(deps())

    expect(pageUrlForHiddenApp('remove-background', deps())).toBeNull()
    expect(pageUrlForHiddenApp('never-listed', deps())).toBeNull()
  })

  it('opens the comfy.org page of an app on the Apps tab from the list', async () => {
    catalogPages.set('', pageOf([row('remove-background')]))
    livePages.add(pageUrl('remove-background'))
    await listHiddenApps(deps())

    expect(pageUrlForHiddenApp('remove-background', deps())).toBe(pageUrl('remove-background'))
  })

  it('opens nothing once the page has left the apps scope Desktop uses', async () => {
    livePages.add(pageUrl('explore-worlds'))
    await listHiddenApps(deps())

    mocks.appsLocation = {
      url: 'https://example.com/apps/',
      origin: 'https://example.com',
      scopePath: '/apps/'
    }

    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
  })

  it('builds the page address inside the apps scope only', () => {
    expect(hiddenPageUrlOf('relight', mocks.appsLocation)).toBe(pageUrl('relight'))
    expect(
      hiddenPageUrlOf('relight', {
        url: 'https://comfy.org/tools/',
        origin: 'https://comfy.org',
        scopePath: '/tools/'
      })
    ).toBeNull()
  })

  it('names and pictures a running hidden app from the current list', async () => {
    stills.set(
      `${CATALOG}${picturePath()}`,
      () => new Response(PNG, { headers: { 'content-type': 'image/png' } })
    )
    catalogPages.set('', pageOf([row('explore-worlds', withPicture(picturePath()))]))
    await listHiddenApps(deps())

    expect(titleForHiddenApp('explore-worlds', deps())).toBe('Title of explore-worlds')
    expect(pictureForHiddenApp('explore-worlds', deps())).toMatch(/^data:image\/png;base64,/)
    expect(titleForHiddenApp('relight', deps())).toBeNull()
  })
})

describe('a hidden app with no page on comfy.org', () => {
  const DRAFT = 'https://comfy-website-preview-pr-445.vercel.app/apps/compose-scene/desktop.html'

  function listedOpening(): Promise<[string, string, string | undefined][]> {
    return listHiddenApps(deps()).then(({ apps }) =>
      apps.map((app) => [app.id, app.page, app.opens])
    )
  }

  it('opens its draft page on a comfy-website preview, and says so on the card', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { enabled: false, draft_page: DRAFT })]))

    expect(await listedOpening()).toEqual([['compose-scene', 'missing', 'draft']])
    expect(draftForHiddenApp('compose-scene', deps())).toEqual({
      origin: 'https://comfy-website-preview-pr-445.vercel.app',
      path: '/apps/compose-scene/desktop.html',
      slug: 'compose-scene',
      pr: 445,
      mount: '/'
    })
    expect(pageUrlForHiddenApp('compose-scene', deps())).toBeNull()
  })

  it('opens its comfy.org page, not the draft, once comfy.org has one', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { draft_page: DRAFT })]))
    livePages.add(pageUrl('compose-scene'))

    expect(await listedOpening()).toEqual([['compose-scene', 'live', undefined]])
    expect(draftForHiddenApp('compose-scene', deps())).toBeNull()
    expect(pageUrlForHiddenApp('compose-scene', deps())).toBe(pageUrl('compose-scene'))
  })

  it('opens no draft while the comfy.org page could not be checked', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { draft_page: DRAFT })]))
    const fetch = vi.fn(async (url: string, init: RequestInit) =>
      url === pageUrl('compose-scene') ? new Response(null, { status: 503 }) : fetchMock(url, init)
    )

    const { apps } = await listHiddenApps(deps({ fetch }))

    expect(apps.map((app) => [app.page, app.opens])).toEqual([['unchecked', undefined]])
    expect(draftForHiddenApp('compose-scene', deps())).toBeNull()
  })

  it.each([
    [
      'for another app',
      'https://comfy-website-preview-pr-445.vercel.app/apps/upscale/desktop.html'
    ],
    ['on another site', 'https://evil.example/apps/compose-scene/desktop.html'],
    ['on comfy.org itself', 'https://comfy.org/apps/compose-scene/desktop.html'],
    ['over plain http', 'http://comfy-website-preview-pr-445.vercel.app/apps/compose-scene/'],
    ['with a sign-in', 'https://me:pw@comfy-website-preview-pr-445.vercel.app/apps/compose-scene/'],
    ['that is not text', { href: DRAFT }]
  ])('opens no draft page %s, and says there is no page', async (_label, draftPage) => {
    catalogPages.set('', pageOf([row('compose-scene', { draft_page: draftPage })]))

    expect(await listedOpening()).toEqual([['compose-scene', 'missing', undefined]])
    expect(draftForHiddenApp('compose-scene', deps())).toBeNull()
  })

  it('opens the Hub page of a Hub-only app on comfy.org', async () => {
    catalogPages.set(
      '',
      pageOf([row('reshoot', { on_desktop: false, hub_page: '/hub/apps/reshoot/' })])
    )

    expect(await listedOpening()).toEqual([['reshoot', 'missing', 'hub']])
    expect(await hubPageForHiddenApp('reshoot', deps())).toBe('https://comfy.org/hub/apps/reshoot/')
    expect(draftForHiddenApp('reshoot', deps())).toBeNull()
  })

  it('opens the draft page of a Hub-only app that has both', async () => {
    catalogPages.set(
      '',
      pageOf([
        row('compose-scene', { on_desktop: false, draft_page: DRAFT, hub_page: '/hub/apps/x/' })
      ])
    )

    expect(await listedOpening()).toEqual([['compose-scene', 'missing', 'draft']])
    expect(await hubPageForHiddenApp('compose-scene', deps())).toBeNull()
  })

  it('opens no Hub page for an app listed for Desktop', async () => {
    catalogPages.set('', pageOf([row('reshoot', { hub_page: '/hub/apps/reshoot/' })]))

    expect(await listedOpening()).toEqual([['reshoot', 'missing', undefined]])
    expect(await hubPageForHiddenApp('reshoot', deps())).toBeNull()
  })

  it.each([
    ['a full address', 'https://evil.example/hub/apps/reshoot/'],
    ['an address on another host', '//evil.example/hub/apps/reshoot/'],
    ['a path outside the Hub', '/apps/reshoot/desktop.html'],
    ['a path that climbs out', '/hub/../admin'],
    ['a query', '/hub/apps/reshoot/?next=https://evil.example'],
    ['something that is not text', 42]
  ])('opens no Hub page given %s', async (_label, hubPage) => {
    catalogPages.set('', pageOf([row('reshoot', { on_desktop: false, hub_page: hubPage })]))

    expect(await listedOpening()).toEqual([['reshoot', 'missing', undefined]])
    expect(await hubPageForHiddenApp('reshoot', deps())).toBeNull()
  })

  it('builds the Hub address on comfy.org only from a plain Hub path', () => {
    expect(hubPageUrlOf('/hub/apps/reshoot/')).toBe('https://comfy.org/hub/apps/reshoot/')
    expect(hubPageUrlOf('/hub/apps/reshoot')).toBe('https://comfy.org/hub/apps/reshoot')
    expect(hubPageUrlOf('/hub/')).toBeNull()
    expect(hubPageUrlOf('/hub//evil.example')).toBeNull()
    expect(hubPageUrlOf(`/hub/${'a'.repeat(300)}`)).toBeNull()
  })

  it('opens no Hub page for someone who is no longer staff, or another account', async () => {
    catalogPages.set(
      '',
      pageOf([row('reshoot', { on_desktop: false, hub_page: '/hub/apps/reshoot/' })])
    )
    await listHiddenApps(deps())

    account = { email: 'someone@gmail.com', signInProvider: 'google.com' }
    expect(await hubPageForHiddenApp('reshoot', deps())).toBeNull()

    account = STAFF
    owner = OTHER_OWNER
    expect(await hubPageForHiddenApp('reshoot', deps())).toBeNull()
    expect(draftForHiddenApp('reshoot', deps())).toBeNull()
  })

  it('opens no Hub page when the account changes while Desktop checks it is staff', async () => {
    catalogPages.set(
      '',
      pageOf([row('reshoot', { on_desktop: false, hub_page: '/hub/apps/reshoot/' })])
    )
    await listHiddenApps(deps())

    const signedInAccount = vi.fn(async () => {
      owner = OTHER_OWNER
      return STAFF
    })

    expect(await hubPageForHiddenApp('reshoot', deps({ signedInAccount }))).toBeNull()
  })

  it('opens nothing for an id that is not text or not on the list', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { draft_page: DRAFT })]))
    await listHiddenApps(deps())

    expect(draftForHiddenApp(42, deps())).toBeNull()
    expect(draftForHiddenApp('never-listed', deps())).toBeNull()
    expect(await hubPageForHiddenApp(null, deps())).toBeNull()
  })
})

describe('the stage of each app', () => {
  const PREVIEW = 'https://comfy-website-preview-pr-445.vercel.app'
  const DRAFT = `${PREVIEW}/apps/compose-scene/desktop.html`

  function stages(): Promise<[string, string][]> {
    return listHiddenApps(deps()).then(({ apps }) => apps.map((app) => [app.id, app.stage]))
  }

  it('puts an app on the Apps tab in Production, whatever its page or draft', async () => {
    const draft = `${PREVIEW}/apps/remove-background/desktop.html`
    catalogPages.set('', pageOf([row('remove-background', { draft_page: draft })]))

    expect(await stages()).toEqual([['remove-background', 'production']])
    livePages.add(pageUrl('remove-background'))
    forgetHiddenApps()
    expect(await stages()).toEqual([['remove-background', 'production']])
  })

  it('puts an app on the Apps tab by its catalog id, not its slug, in Production', async () => {
    published = [UID]
    catalogPages.set('', pageOf([row('story-maker')]))

    expect(await stages()).toEqual([['story-maker', 'production']])
  })

  it('puts an app in Production only by its own catalog id', async () => {
    published = ['7d1c2b3a-4e5f-4a6b-9c8d-0e1f2a3b4c5d']
    catalogPages.set('', pageOf([row('relight', { enabled: false })]))

    expect(await stages()).toEqual([['relight', 'off']])
  })

  it('puts an app with no comfy.org page and a preview in Test', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { enabled: false, draft_page: DRAFT })]))

    expect(await stages()).toEqual([['compose-scene', 'test']])
  })

  it.each([
    ['turned off', { enabled: false }],
    ['never published', { status: 'not_live' }],
    ['only on the Hub', { on_desktop: false }],
    ['live in the catalog', {}]
  ])(
    'puts an app %s with a comfy.org page, not on the Apps tab, in Staging',
    async (_label, fields) => {
      catalogPages.set('', pageOf([row('compose-scene', { ...fields, draft_page: DRAFT })]))
      livePages.add(pageUrl('compose-scene'))

      expect(await stages()).toEqual([['compose-scene', 'staging']])
    }
  )

  it('puts an app with no comfy.org page and no preview in Off', async () => {
    catalogPages.set('', pageOf([row('relight', { enabled: false })]))

    expect(await stages()).toEqual([['relight', 'off']])
  })

  it('puts an app whose comfy.org page could not be checked in Off', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { draft_page: DRAFT })]))
    const fetch = vi.fn(async (url: string, init: RequestInit) =>
      url === pageUrl('compose-scene') ? new Response(null, { status: 503 }) : fetchMock(url, init)
    )

    const { apps } = await listHiddenApps(deps({ fetch }))

    expect(apps.map((app) => [app.page, app.stage])).toEqual([['unchecked', 'off']])
  })
})

describe('badges from the staff catalog', () => {
  const crown = { id: 'pro', style: 'crown', text: { en: 'Pro' } }
  const chip = { id: 'new', style: 'chip', text: { en: 'New' } }

  it('keeps the draft crown and chip even when app.json says paid is false', async () => {
    catalogPages.set('', pageOf([row('explore-worlds', { badges: [crown, chip] })]))
    livePages.add(pageUrl('explore-worlds'))
    appJsons.set(appJsonUrl('explore-worlds'), () => Response.json({ paid: false }))

    const { apps } = await listHiddenApps(deps())

    expect(apps[0]?.tags.paid).toBe(false)
    expect(apps[0]?.badges).toEqual([crown, chip])
  })

  it('drops malformed badges and preserves an empty list', async () => {
    const relight = row('relight', { badges: [null, chip, { id: 'bad' }] })
    const reshoot = row('reshoot', { badges: [] })
    catalogPages.set('', pageOf([relight, reshoot]))

    const { apps } = await listHiddenApps(deps())

    expect(apps.map((app) => app.badges)).toEqual([[chip], []])
  })

  it.each([
    ['missing', {}],
    ['not a list', { badges: crown }]
  ])('omits badges when the field is %s', async (_label, fields) => {
    catalogPages.set('', pageOf([row('relight', fields)]))

    const { apps } = await listHiddenApps(deps())

    expect(apps[0]).not.toHaveProperty('badges')
  })
})

describe('the tags from app.json', () => {
  const PREVIEW = 'https://comfy-website-preview-pr-445.vercel.app'
  const DRAFT = `${PREVIEW}/apps/compose-scene/desktop.html`
  const SAYS_TOO_BIG = { headers: { 'content-length': String(MAX_APP_JSON_BYTES + 1) } }
  const TOO_MUCH = 'x'.repeat(MAX_APP_JSON_BYTES)

  function appJson(body: unknown, init: ResponseInit = {}): PageAnswer {
    return () => new Response(JSON.stringify(body), init)
  }

  async function tagsOf(slug: string): Promise<unknown> {
    const { apps } = await listHiddenApps(deps())
    return apps.find((app) => app.id === slug)?.tags
  }

  it('reads the tags of a Staging app from its comfy.org app.json, with no sign-in and no redirects', async () => {
    livePages.add(pageUrl('explore-worlds'))
    appJsons.set(
      appJsonUrl('explore-worlds'),
      appJson({ makes: ['video', 'picture'], industries: ['vfx'], runs_on: ['cloud'], paid: true })
    )

    expect(await tagsOf('explore-worlds')).toEqual({
      makes: ['picture', 'video'],
      industries: ['vfx'],
      runsOn: ['cloud'],
      paid: true
    })
    const asked = fetchMock.mock.calls.find(([url]) => url === appJsonUrl('explore-worlds'))
    expect(asked?.[1].redirect).toBe('error')
    expect(asked?.[1].headers).toBeUndefined()
    expect(asked?.[1].signal).toBeInstanceOf(AbortSignal)
  })

  it('reads the tags of a Production app from its comfy.org app.json', async () => {
    catalogPages.set('', pageOf([row('remove-background')]))
    livePages.add(pageUrl('remove-background'))
    appJsons.set(appJsonUrl('remove-background'), appJson({ makes: ['picture'] }))

    expect(await tagsOf('remove-background')).toEqual({ ...NO_TAGS, makes: ['picture'] })
  })

  it('reads the tags of a Test app from its preview, not from comfy.org', async () => {
    catalogPages.set('', pageOf([row('compose-scene', { enabled: false, draft_page: DRAFT })]))
    appJsons.set(appJsonUrl('compose-scene', PREVIEW), appJson({ industries: ['architecture'] }))

    expect(await tagsOf('compose-scene')).toEqual({ ...NO_TAGS, industries: ['architecture'] })
    expect(appJsonCalls()).toEqual([appJsonUrl('compose-scene', PREVIEW)])
  })

  it('reads no app.json for an Off app', async () => {
    catalogPages.set('', pageOf([row('relight', { enabled: false })]))

    expect(await tagsOf('relight')).toEqual(NO_TAGS)
    expect(appJsonCalls()).toEqual([])
  })

  it('reads no app.json from an apps site that is not https', async () => {
    mocks.appsLocation = {
      url: 'http://localhost:4321/apps/',
      origin: 'http://localhost:4321',
      scopePath: '/apps/'
    }
    const fetch = vi.fn(async (url: string, init: RequestInit) =>
      url.startsWith('http://localhost:4321/apps/') && url.endsWith('desktop.html')
        ? new Response(null, { status: 200 })
        : fetchMock(url, init)
    )

    const { apps } = await listHiddenApps(deps({ fetch }))

    expect(apps.map((app) => [app.stage, app.tags])).toEqual([['staging', NO_TAGS]])
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/app.json'))).toBe(false)
  })

  it('keeps only the values on the fixed lists, once each, in list order', async () => {
    livePages.add(pageUrl('explore-worlds'))
    appJsons.set(
      appJsonUrl('explore-worlds'),
      appJson({
        makes: ['3d', 'music', 'picture', '3d', 7, null],
        industries: ['social', 'gaming', 'VFX', 'photography'],
        runs_on: ['local', 'phone'],
        paid: 'yes',
        title: 'Ignored'
      })
    )

    expect(await tagsOf('explore-worlds')).toEqual({
      makes: ['picture', '3d'],
      industries: ['photography', 'social'],
      runsOn: ['local'],
      paid: false
    })
  })

  it.each([
    ['is missing', () => new Response(null, { status: 404 })],
    ['fails on the server', () => new Response(null, { status: 500 })],
    ['is not JSON', () => new Response('<html>not json</html>')],
    ['is a list', appJson(['picture'])],
    ['is null', appJson(null)],
    ['has lists that are not lists', appJson({ makes: 'picture', industries: { vfx: true } })],
    ['says it is too big', appJson({ makes: ['picture'] }, SAYS_TOO_BIG)],
    ['turns out too big', appJson({ makes: ['picture'], filler: TOO_MUCH })],
    ['is empty', () => new Response('')],
    ['redirects', () => Promise.reject(new TypeError('fetch failed'))],
    ['times out', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))]
  ])('shows the card with no tags when app.json %s', async (_label, answer) => {
    livePages.add(pageUrl('explore-worlds'))
    appJsons.set(appJsonUrl('explore-worlds'), answer)

    const listed = await listHiddenApps(deps())

    expect(listed).toEqual({
      apps: [expect.objectContaining({ id: 'explore-worlds', stage: 'staging', tags: NO_TAGS })]
    })
  })

  it('reads an app.json right at the size cap', async () => {
    livePages.add(pageUrl('explore-worlds'))
    const body = JSON.stringify({ makes: ['sound'], filler: '' })
    const padded = JSON.stringify({
      makes: ['sound'],
      filler: 'x'.repeat(MAX_APP_JSON_BYTES - body.length)
    })
    expect(padded).toHaveLength(MAX_APP_JSON_BYTES)
    appJsons.set(appJsonUrl('explore-worlds'), () => new Response(padded))

    expect(await tagsOf('explore-worlds')).toEqual({ ...NO_TAGS, makes: ['sound'] })
  })
})

describe('the still on a hidden app card', () => {
  it("loads the card picture with the person's token and hands it over as a data URL", async () => {
    stills.set(
      `${CATALOG}${picturePath()}`,
      () => new Response(PNG, { headers: { 'content-type': 'image/png; charset=binary' } })
    )
    catalogPages.set('', pageOf([row('explore-worlds', withPicture(picturePath()))]))

    const { apps } = await listHiddenApps(deps())

    const still = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`
    expect(apps[0]?.covers).toEqual([{ url: still, stillUrl: still }])
    const asked = fetchMock.mock.calls.find(([url]) => url.includes('/picture/'))
    expect(asked?.[1].headers).toEqual({ Authorization: `Bearer ${TOKEN}` })
    expect(asked?.[1].redirect).toBe('error')
  })

  it.each([
    [
      'a web page',
      () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
    ],
    [
      'an SVG drawing',
      () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })
    ],
    ['a file with no type', () => new Response(PNG)],
    ['a refusal', () => new Response(null, { status: 403 })],
    [
      'a picture that says it is too big',
      () =>
        new Response(PNG, {
          headers: { 'content-type': 'image/png', 'content-length': String(MAX_STILL_BYTES + 1) }
        })
    ],
    [
      'a picture that turns out too big',
      () =>
        new Response(new Uint8Array(MAX_STILL_BYTES + 1), {
          headers: { 'content-type': 'image/png' }
        })
    ],
    [
      'an empty picture',
      () => new Response(new Uint8Array(0), { headers: { 'content-type': 'image/png' } })
    ],
    ['a failed download', () => Promise.reject(new Error('offline'))]
  ])('shows the card with no picture when the still is %s', async (_label, answer) => {
    stills.set(`${CATALOG}${picturePath()}`, answer)
    catalogPages.set('', pageOf([row('explore-worlds', withPicture(picturePath()))]))

    const { apps } = await listHiddenApps(deps())

    expect(apps.map((app) => [app.id, app.covers])).toEqual([['explore-worlds', []]])
  })

  it.each([
    ['a path outside the staff pictures', withPicture('/preview-media/121/' + UID + '/' + VERSION)],
    ['a picture path with more after it', withPicture(picturePath() + '/../raw')],
    ['an address on another site', withPicture('https://example.com/picture.png')],
    ['a picture that is not a path', { picture: { src: picturePath() } }],
    ['no picture at all', {}]
  ])('downloads nothing for %s', async (_label, fields) => {
    catalogPages.set('', pageOf([row('explore-worlds', fields)]))

    const { apps } = await listHiddenApps(deps())

    expect(apps[0]?.covers).toEqual([])
    expect(fetchMock.mock.calls.some(([url]) => url.startsWith(`${CATALOG}/staff-apps/`))).toBe(
      false
    )
  })
})

describe('keeping the hidden list', () => {
  it('reads the list once for asks that come together', async () => {
    await Promise.all([listHiddenApps(deps()), listHiddenApps(deps())])

    expect(catalogCalls()).toHaveLength(1)
  })

  it('keeps the list for two minutes, then reads it again', async () => {
    await listHiddenApps(deps())
    clock += 119_000
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(1)

    clock += 2_000
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(2)
  })

  it.each([
    ['answers 503', () => new Response(null, { status: 503 })],
    ['answers 500', () => new Response(null, { status: 500 })],
    ['cannot be reached', () => Promise.reject(new Error('offline'))],
    ['answers with no list', () => Response.json({ items: 'none' })]
  ])(
    'keeps the last good list, and the page a running app uses, when a refresh %s',
    async (_label, answer) => {
      livePages.add(pageUrl('explore-worlds'))
      const good = await listHiddenApps(deps())
      clock += 121_000
      catalogPages.set('', answer)

      expect(await listHiddenApps(deps())).toEqual({ ...good, stale: true })
      expect(pageUrlForHiddenApp('explore-worlds', deps())).toBe(pageUrl('explore-worlds'))
      expect(titleForHiddenApp('explore-worlds', deps())).toBe('Title of explore-worlds')
    }
  )

  it('asks the catalog again 30 seconds after a failed refresh, and is fresh once it answers', async () => {
    await listHiddenApps(deps())
    clock += 121_000
    catalogPages.set('', () => new Response(null, { status: 503 }))
    await listHiddenApps(deps())

    clock += 29_000
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(2)

    clock += 2_000
    catalogPages.set('', pageOf([row('explore-worlds')]))
    expect(await listHiddenApps(deps())).toEqual({
      apps: [expect.objectContaining({ id: 'explore-worlds' })]
    })
    expect(catalogCalls()).toHaveLength(3)
  })

  it.each([401, 403, 404])(
    'drops the last good list when a refresh is refused with %i',
    async (status) => {
      livePages.add(pageUrl('explore-worlds'))
      await listHiddenApps(deps())
      clock += 121_000
      catalogPages.set('', () => new Response(null, { status }))

      expect(await listHiddenApps(deps())).toEqual({ apps: [] })
      expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
    }
  )

  it('reads the list again, and opens nothing from the old one, once the account changes', async () => {
    livePages.add(pageUrl('explore-worlds'))
    await listHiddenApps(deps())

    owner = OTHER_OWNER
    account = { email: 'someone@gmail.com', signInProvider: 'google.com' }

    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
    expect(titleForHiddenApp('explore-worlds', deps())).toBeNull()
    expect(await listHiddenApps(deps())).toEqual({ apps: [] })
    expect(catalogCalls()).toHaveLength(1)

    owner = STAFF_OWNER
    account = STAFF
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
  })

  it('drops the list and its stills when Desktop forgets them', async () => {
    livePages.add(pageUrl('explore-worlds'))
    stills.set(
      `${CATALOG}${picturePath()}`,
      () => new Response(PNG, { headers: { 'content-type': 'image/png' } })
    )
    catalogPages.set('', pageOf([row('explore-worlds', withPicture(picturePath()))]))
    await listHiddenApps(deps())

    forgetHiddenApps()

    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
    expect(pictureForHiddenApp('explore-worlds', deps())).toBeNull()
    await listHiddenApps(deps())
    expect(catalogCalls()).toHaveLength(2)
  })

  it('throws away a list that arrives after the account changed', async () => {
    const held = holdCatalog()
    livePages.add(pageUrl('explore-worlds'))

    const asked = listHiddenApps(deps())
    const answer = await held
    owner = OTHER_OWNER
    answer(await pageOf([row('explore-worlds')])())

    expect(await asked).toEqual({ apps: [] })
    owner = STAFF_OWNER
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
  })

  it('throws away a list that arrives after Desktop forgot the hidden apps', async () => {
    const held = holdCatalog()
    livePages.add(pageUrl('explore-worlds'))

    const asked = listHiddenApps(deps())
    const answer = await held
    forgetHiddenApps()
    answer(await pageOf([row('explore-worlds')])())

    expect(await asked).toEqual({ apps: [] })
    expect(pageUrlForHiddenApp('explore-worlds', deps())).toBeNull()
  })

  it('hands no cards to an ask when Desktop forgets the hidden apps just as the list lands', async () => {
    livePages.add(pageUrl('explore-worlds'))
    let forgetOnNextStamp = false
    const forgettingDeps = deps({
      now: () => {
        if (forgetOnNextStamp) {
          forgetOnNextStamp = false
          queueMicrotask(forgetHiddenApps)
        }
        return clock
      }
    })
    const held = holdCatalog()

    const asked = listHiddenApps(forgettingDeps)
    const answer = await held
    forgetOnNextStamp = true
    answer(await pageOf([row('explore-worlds')])())

    expect(await asked).toEqual({ apps: [] })
  })
})
