import { afterEach, describe, expect, it, vi } from 'vitest'
import { stagingCloudPreviewOrigin } from './previewOrigin'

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

  it.each([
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

  it('does not enable preview handoff from the runtime OAuth override alone', async () => {
    vi.stubEnv('COMFY_CLOUD_ISSUER', FRONTEND_PREVIEW)
    const { isCloudHandoffUrl } = await import('../lib/trustedCloudUrl')
    expect(isCloudHandoffUrl(FRONTEND_PREVIEW)).toBe(false)
  })
})
