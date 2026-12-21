import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  stagingCloudPreviewOrigin,
  stagingPreviewPlatformApiOrigin,
  stagingPreviewPlatformWebOrigin
} from './previewOrigin'

const FRONTEND_PREVIEW = 'https://fe-pr-25330.testenvs.comfy.org'
const STACK_PREVIEW = 'https://pr-42.testenvs.comfy.org'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('staging Cloud preview', () => {
  it('omits a preview origin in production even when the build variable is set', () => {
    expect(stagingCloudPreviewOrigin('production', FRONTEND_PREVIEW)).toBeNull()
  })

  it('pairs the stable staging sign-in only with the staging API in preview builds', () => {
    const issuer = 'https://stagingcloud.comfy.org'
    const api = 'https://stagingplatformapi.comfy.org'
    expect(stagingCloudPreviewOrigin('production', issuer)).toBeNull()
    expect(stagingCloudPreviewOrigin('staging-preview', issuer)).toBe(issuer)
    expect(stagingPreviewPlatformApiOrigin(issuer, api)).toBe(api)
    expect(() => stagingPreviewPlatformApiOrigin(issuer, issuer)).toThrow()
    expect(() => stagingPreviewPlatformApiOrigin(issuer, FRONTEND_PREVIEW)).toThrow()
    expect(() => stagingPreviewPlatformApiOrigin(issuer, 'https://platformapi.comfy.org')).toThrow()
  })

  it.each([
    'https://cloud.comfy.org',
    'https://stagingcloud.comfy.org.evil.example',
    undefined,
    'http://fe-pr-25330.testenvs.comfy.org',
    'https://fe-pr-25330.testenvs.comfy.org/',
    'https://fe-pr-25330.testenvs.comfy.org.attacker.example',
    'https://pr-42.app-previews.comfy.org',
    'https://pr-42.platform-previews.comfy.org',
    'https://pr-42.testenvs.comfy.org\n'
  ])('rejects %s as a staging build origin', (origin) => {
    expect(() => stagingCloudPreviewOrigin('staging-preview', origin)).toThrow(
      'must be a Cloud PR preview HTTPS origin'
    )
  })

  it.each([FRONTEND_PREVIEW, STACK_PREVIEW])(
    'uses %s for OAuth and trusts it only for Cloud handoff',
    async (origin) => {
      vi.stubGlobal(
        '__STAGING_CLOUD_PREVIEW_ORIGIN__',
        stagingCloudPreviewOrigin('staging-preview', origin)
      )
      vi.stubEnv('COMFY_CLOUD_ISSUER', 'https://testcloud.comfy.org')
      const { CLOUD_CONFIG } = await import('./config')
      const { isCloudHandoffUrl, isTrustedCloudUrl } = await import('../lib/trustedCloudUrl')
      const other = origin === FRONTEND_PREVIEW ? STACK_PREVIEW : FRONTEND_PREVIEW

      expect(CLOUD_CONFIG.issuer).toBe(origin)
      expect(isCloudHandoffUrl(`${origin}/?desktop_open_cloud=1`)).toBe(true)
      expect(isCloudHandoffUrl(other)).toBe(false)
      expect(isCloudHandoffUrl(`blob:${origin}/1234`)).toBe(false)
      expect(isCloudHandoffUrl(origin.replace('https://', 'https://user@'))).toBe(false)
      expect(isTrustedCloudUrl(origin)).toBe(false)
    }
  )

  it.each([
    undefined,
    'https://platformapi.comfy.org',
    'https://stagingplatformapi.comfy.org/builder',
    'https://pr-99.testenvs.comfy.org'
  ])('rejects %s as the staging platform API origin', (origin) => {
    expect(() => stagingPreviewPlatformApiOrigin(STACK_PREVIEW, origin)).toThrow(
      'COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN'
    )
  })

  it.each(['https://stagingplatformapi.comfy.org', STACK_PREVIEW])(
    'binds both managed API clients to %s for a preview build',
    async (origin) => {
      vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', STACK_PREVIEW)
      vi.stubGlobal(
        '__STAGING_PREVIEW_PLATFORM_API_ORIGIN__',
        stagingPreviewPlatformApiOrigin(STACK_PREVIEW, origin)
      )
      vi.stubEnv('COMFY_BUILDER_BASE_URL', 'https://platformapi.comfy.org/builder')
      vi.stubEnv('COMFY_DEPLOY_BASE_URL', 'https://platformapi.comfy.org/deploy')
      const { BUILDER_BASE_URL, DEPLOY_BASE_URL } = await import('../devplatform/config')
      expect(BUILDER_BASE_URL).toBe(`${origin}/builder`)
      expect(DEPLOY_BASE_URL).toBe(`${origin}/deploy`)
    }
  )

  it.each([
    ['https://stagingplatformapi.comfy.org', undefined, 'https://stagingplatform.comfy.org'],
    [STACK_PREVIEW, STACK_PREVIEW, STACK_PREVIEW]
  ])('keeps Platform links with the pinned %s API', async (api, override, expected) => {
    const website = stagingPreviewPlatformWebOrigin(api, override)
    vi.stubGlobal('__STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__', website)
    vi.stubEnv('COMFY_PLATFORM_WEB_BASE_URL', 'https://platform.comfy.org')
    const { PLATFORM_WEB_BASE_URL } = await import('../devplatform/config')

    expect(PLATFORM_WEB_BASE_URL).toBe(expected)
  })

  it.each([
    ['https://stagingplatformapi.comfy.org', 'https://platform.comfy.org'],
    [STACK_PREVIEW, undefined],
    [STACK_PREVIEW, 'https://stagingplatform.comfy.org'],
    [STACK_PREVIEW, 'https://pr-99.testenvs.comfy.org']
  ])('rejects %s paired with website %s', (api, website) => {
    expect(() => stagingPreviewPlatformWebOrigin(api, website)).toThrow(
      'COMFY_PLATFORM_WEB_BASE_URL'
    )
  })

  it('continues to honor the runtime Platform website for a regular app', async () => {
    vi.stubGlobal(
      '__STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__',
      stagingPreviewPlatformWebOrigin(null, STACK_PREVIEW)
    )
    vi.stubEnv('COMFY_PLATFORM_WEB_BASE_URL', 'https://platform.comfy.org')
    const { PLATFORM_WEB_BASE_URL } = await import('../devplatform/config')
    expect(PLATFORM_WEB_BASE_URL).toBe('https://platform.comfy.org')
  })

  it('omits the staging platform API origin when building a regular app', () => {
    expect(stagingPreviewPlatformApiOrigin(null, 'https://stagingplatformapi.comfy.org')).toBeNull()
  })

  it('does not enable preview handoff from the runtime OAuth override alone', async () => {
    vi.stubEnv('COMFY_CLOUD_ISSUER', FRONTEND_PREVIEW)
    const { isCloudHandoffUrl } = await import('../lib/trustedCloudUrl')
    expect(isCloudHandoffUrl(FRONTEND_PREVIEW)).toBe(false)
  })
})
