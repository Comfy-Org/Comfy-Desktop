import { beforeEach, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  subject: 'staff' as string | null,
  choose: vi.fn(async () => ({ canceled: false, filePaths: ['/test/Desktop'] })),
  load: vi.fn(async () => {}),
  resolveBuild: vi.fn(async () => '/test/Desktop/out/renderer' as string | null)
}))

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.2.5' },
  dialog: { showOpenDialog: fixtures.choose }
}))
vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    currentSubject: () => fixtures.subject,
    getGrantAccessToken: async () => fixtures.subject
  })
}))
vi.mock('../cloud/claims', () => ({
  identityOf: (token: string) => ({
    email: token === 'staff' ? 'employee@comfy.org' : 'guest@example.com'
  }),
  signInProviderOf: () => 'google.com'
}))
vi.mock('../lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('./localBuild', () => ({ resolveLocalShellBuild: fixtures.resolveBuild }))
vi.mock('./renderer', () => ({ changeShellRenderer: fixtures.load }))

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  fixtures.subject = 'staff'
})

it.each([null, 'guest'])(
  'hides the control and blocks the checkout picker for %s',
  async (subject) => {
    fixtures.subject = subject
    const { selectShellPreview, shellPreviewStatus } = await import('./source')
    expect(await shellPreviewStatus()).toBeNull()
    expect(await selectShellPreview('local')).toBe('unavailable')
    expect(fixtures.choose).not.toHaveBeenCalled()
  }
)

it('opens a matching local build, then restores Bundled on request', async () => {
  const { selectShellPreview, shellPreviewStatus } = await import('./source')
  expect(await selectShellPreview('local')).toBe('ready')
  expect(fixtures.resolveBuild).toHaveBeenCalledWith('/test/Desktop', '1.2.5')
  expect(await shellPreviewStatus()).toBe('local')
  expect(await selectShellPreview('bundled')).toBe('ready')
  expect(fixtures.load).toHaveBeenLastCalledWith(undefined)
})

it('keeps Bundled if the chooser is cancelled or the checkout is incompatible', async () => {
  const { selectShellPreview, shellPreviewStatus } = await import('./source')
  fixtures.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] })
  expect(await selectShellPreview('local')).toBe('cancelled')
  fixtures.resolveBuild.mockResolvedValueOnce(null)
  expect(await selectShellPreview('local')).toBe('no-build')
  expect(await shellPreviewStatus()).toBe('bundled')
  expect(fixtures.load).not.toHaveBeenCalled()
})

it('restores Bundled and hides the selector on sign-out', async () => {
  const { initializeShellPreview, selectShellPreview, shellPreviewStatus } =
    await import('./source')
  const { cloudAuthEvents } = await import('../lib/cloudAuthEvents')
  initializeShellPreview()
  expect(await selectShellPreview('local')).toBe('ready')
  fixtures.subject = null
  cloudAuthEvents.emit('changed')
  expect(await shellPreviewStatus()).toBeNull()
  expect(fixtures.load).toHaveBeenLastCalledWith(undefined)
})
