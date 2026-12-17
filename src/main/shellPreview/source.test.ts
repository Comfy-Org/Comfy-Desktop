import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const fixtures = vi.hoisted(() => {
  const state = {
    subject: 'staff' as string | null,
    generation: 1,
    grantGeneration: 1,
    packaged: true
  }
  return {
    state,
    grant: vi.fn(async () => state.subject),
    refreshViews: vi.fn(async () => {}),
    unpack: vi.fn(async () => ({ directory: '/fixture/shell/renderer', commit: 'd'.repeat(40) })),
    getSetting: vi.fn(),
    setSetting: vi.fn(),
    fetch: vi.fn<typeof fetch>()
  }
})

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return fixtures.state.packaged
    },
    getVersion: () => '1.2.6',
    once: vi.fn()
  }
}))
vi.mock('../cloud/claims', () => ({
  identityOf: (token: string) => ({
    email: token === 'staff' ? 'employee@comfy.org' : 'guest@example.com'
  }),
  signInProviderOf: () => 'google.com'
}))
vi.mock('../devplatform/config', () => ({ PLATFORM_WEB_BASE_URL: 'https://platform.comfy.org' }))
vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    currentSubject: () => fixtures.state.subject,
    currentAuthGeneration: () => fixtures.state.generation,
    currentGrantGeneration: () => fixtures.state.grantGeneration,
    getGrantAccessToken: fixtures.grant
  })
}))
vi.mock('../lib/paths', () => ({ cacheDir: () => '/fixture/cache' }))
vi.mock('../settings', () => ({ get: fixtures.getSetting, set: fixtures.setSetting }))
vi.mock('node:fs/promises', () => ({ rm: vi.fn(async () => {}) }))
vi.mock('./bundle', () => ({ MAX_PREVIEW_BYTES: 1024, unpackShellPreview: fixtures.unpack }))
vi.mock('./renderer', () => ({ changeShellRenderer: fixtures.refreshViews }))

const module = () => import('./source')

function failWrite(): never {
  throw new Error('disk full')
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fixtures.fetch)
  fixtures.fetch.mockReset()
  fixtures.state.subject = 'staff'
  fixtures.state.generation = 1
  fixtures.state.grantGeneration = 1
  fixtures.state.packaged = true
})

describe('installed shell UI source selection', () => {
  it('offers the bundled source to staff without downloading until opt-in', async () => {
    const { shellPreviewStatus } = await module()
    expect(await shellPreviewStatus()).toEqual({ source: 'bundled' })
    expect(fixtures.fetch).not.toHaveBeenCalled()
  })

  it('does not reuse consent from the signed preview feed', async () => {
    fixtures.getSetting.mockImplementation((key) =>
      key === 'desktopShellUiPreviewOwner' ? 'staff' : undefined
    )
    onTestFinished(() => {
      fixtures.getSetting.mockReset()
    })
    const { initializeShellPreview } = await module()
    initializeShellPreview()
    expect(fixtures.grant).not.toHaveBeenCalled()
  })

  it('hides source selection in unpackaged builds', async () => {
    fixtures.state.packaged = false
    const { shellPreviewStatus, selectShellPreview } = await module()
    expect(await shellPreviewStatus()).toBeNull()
    expect(await selectShellPreview('main')).toBe('unavailable')
    expect(fixtures.fetch).not.toHaveBeenCalled()
  })

  it.each(['guest', null])('blocks changing source for account %s', async (account) => {
    fixtures.state.subject = account
    const { selectShellPreview, shellPreviewStatus } = await module()
    expect(await shellPreviewStatus()).toBeNull()
    expect(await selectShellPreview('main')).toBe('unavailable')
    expect(fixtures.fetch).not.toHaveBeenCalled()
  })

  it('downloads the exact version via the Platform API and switches back to bundled', async () => {
    const asset = 'https://release-assets.githubusercontent.com/preview.tar.gz'
    fixtures.fetch
      .mockResolvedValueOnce(Response.redirect(asset))
      .mockResolvedValueOnce(new Response('preview-archive'))
    const { selectShellPreview, shellPreviewStatus } = await module()

    expect(await selectShellPreview('main')).toBe('ready')
    expect(await shellPreviewStatus()).toEqual({ source: 'main', commit: 'd'.repeat(40) })
    expect(fixtures.fetch.mock.calls[0]?.[0].toString()).toBe(
      'https://platform.comfy.org/api/desktop/shell-ui?desktopVersion=1.2.6'
    )
    expect(fixtures.fetch.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: 'Bearer staff' })
    expect(fixtures.fetch.mock.calls[1]?.[0].toString()).toBe(asset)
    expect(fixtures.fetch.mock.calls[1]?.[1]?.headers).toBeUndefined()
    expect(fixtures.unpack).toHaveBeenCalledWith(
      Buffer.from('preview-archive'),
      '1.2.6',
      '/fixture/cache/shell-ui-preview',
      expect.any(AbortSignal)
    )
    expect(await selectShellPreview('bundled')).toBe('ready')
    expect(await shellPreviewStatus()).toEqual({ source: 'bundled' })
    expect(fixtures.refreshViews).toHaveBeenLastCalledWith(undefined)
  })

  it('keeps the preview across workspace changes but drops it on a new grant', async () => {
    fixtures.fetch.mockResolvedValueOnce(new Response('preview-archive'))
    const { initializeShellPreview, selectShellPreview, shellPreviewStatus } = await module()
    initializeShellPreview()
    expect(await selectShellPreview('main')).toBe('ready')
    const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
    fixtures.state.generation += 1
    cloudAuthEvents.emit('changed')
    expect(await shellPreviewStatus()).toMatchObject({ source: 'main' })
    expect(fixtures.refreshViews).toHaveBeenCalledOnce()
    expect(fixtures.setSetting).toHaveBeenCalledOnce()
    fixtures.state.grantGeneration += 1
    cloudAuthEvents.emit('grant-changed')
    expect(await shellPreviewStatus()).toEqual({ source: 'bundled' })
  })

  it.each([200, 404])(
    'drops the previous grant’s preview during a new refresh (%i)',
    async (status) => {
      const { initializeShellPreview, selectShellPreview, shellPreviewStatus } = await module()
      const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
      initializeShellPreview()
      fixtures.fetch.mockResolvedValueOnce(new Response('old-bundle'))
      expect(await selectShellPreview('main')).toBe('ready')
      fixtures.state.grantGeneration += 1
      let duringRefresh
      fixtures.fetch.mockImplementationOnce(async () => {
        cloudAuthEvents.emit('changed')
        duringRefresh = await shellPreviewStatus()
        return new Response('new-bundle', { status })
      })
      const result = await selectShellPreview('main')
      expect(duringRefresh).toEqual({ source: 'bundled' })
      expect(result).toBe(status === 200 ? 'ready' : 'no-build')
      expect(await shellPreviewStatus()).toMatchObject({
        source: status === 200 ? 'main' : 'bundled'
      })
    }
  )

  it('clears the remembered choice when sign-out cancels a startup download', async () => {
    const { initializeShellPreview, selectShellPreview } = await module()
    const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
    initializeShellPreview()
    fixtures.fetch.mockImplementationOnce(async () => {
      fixtures.state.subject = null
      cloudAuthEvents.emit('changed')
      return new Response('old-bundle')
    })
    expect(await selectShellPreview('main')).toBe('unavailable')
    expect(fixtures.setSetting).toHaveBeenCalledWith(
      'desktopShellUiUnsignedPreviewOwner',
      undefined
    )
    expect(fixtures.refreshViews).not.toHaveBeenCalled()
  })

  it('continues downloading when only the workspace changes', async () => {
    const { initializeShellPreview, selectShellPreview } = await module()
    const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
    initializeShellPreview()
    fixtures.fetch.mockImplementationOnce(async () => {
      fixtures.state.generation += 1
      cloudAuthEvents.emit('changed')
      return new Response('preview-archive')
    })
    expect(await selectShellPreview('main')).toBe('ready')
  })

  it.each([true, false])(
    'signs out after no build when preference writes succeed = %s',
    async (writable) => {
      fixtures.getSetting.mockReturnValue('staff')
      onTestFinished(() => {
        fixtures.getSetting.mockReset()
      })
      fixtures.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
      const { initializeShellPreview } = await module()
      const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
      initializeShellPreview()
      await vi.waitFor(() => expect(fixtures.fetch).toHaveBeenCalledOnce())
      fixtures.state.generation += 1
      cloudAuthEvents.emit('changed')
      expect(fixtures.setSetting).not.toHaveBeenCalled()
      if (!writable) fixtures.setSetting.mockImplementationOnce(failWrite)
      fixtures.state.subject = null
      const signedOut = vi.fn()
      cloudAuthEvents.once('changed', signedOut)
      cloudAuthEvents.emit('changed')
      expect(signedOut).toHaveBeenCalledOnce()
      expect(fixtures.setSetting).toHaveBeenCalledWith(
        'desktopShellUiUnsignedPreviewOwner',
        undefined
      )
    }
  )

  it('switches to main and back to bundled even when both preference writes fail', async () => {
    fixtures.fetch.mockResolvedValueOnce(new Response('preview-archive'))
    const { selectShellPreview, shellPreviewStatus } = await module()
    fixtures.setSetting.mockImplementationOnce(failWrite).mockImplementationOnce(failWrite)
    expect(await selectShellPreview('main')).toBe('ready')
    expect(fixtures.refreshViews).toHaveBeenLastCalledWith(
      '/fixture/shell/renderer',
      expect.any(Function)
    )
    expect(await shellPreviewStatus()).toEqual({ source: 'main', commit: 'd'.repeat(40) })
    expect(await selectShellPreview('bundled')).toBe('ready')
    expect(fixtures.setSetting).toHaveBeenCalledTimes(2)
    expect(fixtures.refreshViews).toHaveBeenLastCalledWith(undefined)
    expect(await shellPreviewStatus()).toEqual({ source: 'bundled' })
  })

  it('returns to bundled when the employee signs out', async () => {
    fixtures.fetch.mockResolvedValueOnce(new Response('preview-archive'))
    const { initializeShellPreview, selectShellPreview, shellPreviewStatus } = await module()
    initializeShellPreview()
    expect(await selectShellPreview('main')).toBe('ready')
    fixtures.state.subject = null
    fixtures.state.generation += 1
    const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
    cloudAuthEvents.emit('changed')
    expect(await shellPreviewStatus()).toBeNull()
    expect(fixtures.refreshViews).toHaveBeenLastCalledWith(undefined)
  })

  it('keeps the bundled UI when no compatible build is available', async () => {
    fixtures.fetch.mockResolvedValueOnce(new Response(null, { status: 404 }))
    const { selectShellPreview, shellPreviewStatus } = await module()
    expect(await selectShellPreview('main')).toBe('no-build')
    expect(await shellPreviewStatus()).toEqual({ source: 'bundled' })
    expect(fixtures.refreshViews).not.toHaveBeenCalled()
  })
})
