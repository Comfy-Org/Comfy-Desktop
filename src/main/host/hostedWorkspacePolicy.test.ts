import { describe, expect, it } from 'vitest'
import {
  allowsHostedSessionToken,
  hostedWorkspaceUrl,
  isHostedWorkspaceOrigin
} from './hostedWorkspacePolicy'

describe('hosted workspace URL', () => {
  it('uses the canonical workspace URL when enabled', () => {
    expect(hostedWorkspaceUrl({}, true, undefined)).toBeNull()
    expect(hostedWorkspaceUrl({ COMFY_HOSTED_WORKSPACE: '1' }, true, false)).toBeNull()
    expect(
      hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: 'https://app.comfy.org/' }, true, false)
    ).toBeNull()
    expect(hostedWorkspaceUrl({}, true, 'enabled')).toBeNull()
    expect(hostedWorkspaceUrl({}, true, true)?.href).toBe('https://app.comfy.org/')
  })

  it.each(['https://stagingapp.comfy.org/', 'https://platform-branch-example-comfyui.vercel.app/'])(
    'accepts the configured development workspace at %s only with explicit opt-in',
    (url) => {
      expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url }, true, true)?.href).toBe(
        'https://app.comfy.org/'
      )
      expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url }, false, false)).toBeNull()
      expect(
        hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url, COMFY_HOSTED_WORKSPACE: '1' }, false, false)
          ?.href
      ).toBe(url)
    }
  )

  it.each([
    'https://stagingplatform.comfy.org/',
    'https://app.comfy.org/workspace',
    'https://app.comfy.org/workspace/',
    'https://app.comfy.org/elsewhere/',
    'https://app.comfy.org.evil.test/',
    'https://approver@app.comfy.org/',
    'https://app.comfy.org:444/',
    'https://app.comfy.org/?q=value',
    'http://app.comfy.org/',
    'https://example.vercel.app/'
  ])('rejects %s', (url) => {
    expect(
      hostedWorkspaceUrl({ COMFY_HOSTED_WORKSPACE: '1', COMFY_WORKSPACE_URL: url }, false, false)
    ).toBeNull()
  })

  it('limits the loopback override to unpackaged E2E', () => {
    const url = 'http://127.0.0.1:4321/'
    expect(
      hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url, COMFY_HOSTED_WORKSPACE: '1' }, false, false)
    ).toBeNull()
    expect(
      hostedWorkspaceUrl(
        { COMFY_WORKSPACE_URL: url, E2E: '1', COMFY_HOSTED_WORKSPACE: '1' },
        true,
        false
      )
    ).toBeNull()
    expect(
      hostedWorkspaceUrl(
        { COMFY_WORKSPACE_URL: url, E2E: '1', COMFY_HOSTED_WORKSPACE: '1' },
        false,
        false
      )?.href
    ).toBe(url)
  })
})

describe('hosted workspace navigation', () => {
  it('uses the selected HTTPS origin exactly', () => {
    const origin = 'https://stagingapp.comfy.org'
    expect(isHostedWorkspaceOrigin(origin + '/?tab=builds', origin)).toBe(true)
    expect(isHostedWorkspaceOrigin('https://app.comfy.org/', origin)).toBe(false)
    expect(isHostedWorkspaceOrigin('blob:' + origin + '/id', origin)).toBe(false)
    expect(isHostedWorkspaceOrigin('about:blank', origin)).toBe(false)
  })
})

describe('hosted session token destinations', () => {
  it.each([
    ['https://app.comfy.org', 'https://cloud.comfy.org', true],
    ['https://stagingapp.comfy.org', 'https://stagingcloud.comfy.org', true],
    ['https://stagingplatform.comfy.org', 'https://stagingcloud.comfy.org', false],
    ['https://app.comfy.org', 'https://stagingcloud.comfy.org', false],
    ['https://testplatform.comfy.org', 'https://testcloud.comfy.org', true],
    ['https://stagingapp.comfy.org', 'https://cloud.comfy.org', false],
    ['https://platform-feature-comfyui.vercel.app', 'https://cloud.comfy.org', false],
    ['http://127.0.0.1:1234', 'https://cloud.comfy.org', false]
  ] as const)('checks %s against %s', (origin, issuer, allowed) => {
    expect(allowsHostedSessionToken(origin, issuer, false)).toBe(allowed)
  })
})
