import { describe, expect, it } from 'vitest'
import { hostedWorkspaceUrl, isHostedWorkspaceOrigin } from './hostedWorkspacePolicy'

describe('hosted workspace URL', () => {
  it('uses the canonical workspace URL when enabled', () => {
    expect(hostedWorkspaceUrl({}, true)).toBeNull()
    expect(hostedWorkspaceUrl({ COMFY_HOSTED_WORKSPACE: '1' }, true)?.href).toBe(
      'https://app.comfy.org/workspace/'
    )
  })

  it.each([
    'https://stagingplatform.comfy.org/workspace/',
    'https://platform-branch-example-comfyui.vercel.app/workspace/'
  ])('accepts the configured workspace from %s', (url) => {
    expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url }, true)?.href).toBe(url)
  })

  it.each([
    'https://app.comfy.org/workspace',
    'https://app.comfy.org/workspace/elsewhere/',
    'https://app.comfy.org.evil.test/workspace/',
    'https://approver@app.comfy.org/workspace/',
    'https://app.comfy.org:444/workspace/',
    'https://app.comfy.org/workspace/?q=value',
    'http://app.comfy.org/workspace/',
    'https://example.vercel.app/workspace/'
  ])('rejects %s', (url) => {
    expect(
      hostedWorkspaceUrl({ COMFY_HOSTED_WORKSPACE: '1', COMFY_WORKSPACE_URL: url }, true)
    ).toBeNull()
  })

  it('limits the loopback override to unpackaged E2E', () => {
    const url = 'http://127.0.0.1:4321/workspace/'
    expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url }, false)).toBeNull()
    expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url, E2E: '1' }, true)).toBeNull()
    expect(hostedWorkspaceUrl({ COMFY_WORKSPACE_URL: url, E2E: '1' }, false)?.href).toBe(url)
  })
})

describe('hosted workspace navigation', () => {
  it('uses the selected HTTPS origin exactly', () => {
    const origin = 'https://stagingplatform.comfy.org'
    expect(isHostedWorkspaceOrigin(origin + '/workspace/?tab=builds', origin)).toBe(true)
    expect(isHostedWorkspaceOrigin('https://app.comfy.org/workspace/', origin)).toBe(false)
    expect(isHostedWorkspaceOrigin('blob:' + origin + '/id', origin)).toBe(false)
    expect(isHostedWorkspaceOrigin('about:blank', origin)).toBe(false)
  })
})
