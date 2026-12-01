import { describe, expect, it } from 'vitest'
import {
  HOSTED_HOME_URL_ENV,
  hostedHomeAllowed,
  hostedHomeUrl,
  isAllowedHostedUrl,
  refusalFor,
  shouldShowHostedHome
} from './hostedHomePolicy'

describe('isAllowedHostedUrl', () => {
  it('admits platform over https, its Vercel previews and loopback over http', () => {
    expect(isAllowedHostedUrl('https://app.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://stagingplatform.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://comfy-platform-mvp.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://platform-42ftuev85-comfyui.vercel.app/workspace/')).toBe(
      true
    )
    expect(isAllowedHostedUrl('http://127.0.0.1:3410/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('http://localhost:3000/workspace/')).toBe(true)
  })

  it('refuses plain http, other hosts and look-alikes', () => {
    expect(isAllowedHostedUrl('http://app.comfy.org/workspace/')).toBe(false)
    expect(isAllowedHostedUrl('https://evil.example/workspace/')).toBe(false)
    expect(isAllowedHostedUrl('https://app.comfy.org.evil.example/')).toBe(false)
    expect(isAllowedHostedUrl('https://evil-comfyui.vercel.app/')).toBe(false)
    expect(isAllowedHostedUrl('file:///tmp/workspace.html')).toBe(false)
    expect(isAllowedHostedUrl('not a url')).toBe(false)
  })
})

describe('hostedHomeUrl', () => {
  it('is off unless the environment names an allowed URL', () => {
    expect(hostedHomeUrl({})).toBeNull()
    expect(hostedHomeUrl({ [HOSTED_HOME_URL_ENV]: 'https://evil.example/' })).toBeNull()
    expect(hostedHomeUrl({ [HOSTED_HOME_URL_ENV]: ' https://app.comfy.org/workspace/ ' })).toBe(
      'https://app.comfy.org/workspace/'
    )
  })
})

describe('refusalFor', () => {
  const base = {
    isHostedView: true,
    isMainFrame: true,
    frameUrl: 'https://app.comfy.org/workspace/',
    allowedOrigin: 'https://app.comfy.org'
  }

  it('answers only the hosted view main frame on its own origin', () => {
    expect(refusalFor(base)).toBeNull()
    expect(refusalFor({ ...base, isHostedView: false })).toBe('unknown-sender')
    expect(refusalFor({ ...base, isMainFrame: false })).toBe('subframe')
    expect(refusalFor({ ...base, frameUrl: 'https://evil.example/' })).toBe('origin')
    expect(refusalFor({ ...base, frameUrl: undefined })).toBe('origin')
  })
})

describe('shouldShowHostedHome', () => {
  it('covers the panel once the page said it is ready, until it fails', () => {
    expect(shouldShowHostedHome({ ready: true, failed: false })).toBe(true)
    expect(shouldShowHostedHome({ ready: false, failed: false })).toBe(false)
    expect(shouldShowHostedHome({ ready: true, failed: true })).toBe(false)
  })
})

describe('hostedHomeAllowed', () => {
  it('needs the ops flag in a packaged app and only the URL in development', () => {
    expect(hostedHomeAllowed({ packaged: true, flagOn: false })).toBe(false)
    expect(hostedHomeAllowed({ packaged: true, flagOn: true })).toBe(true)
    expect(hostedHomeAllowed({ packaged: false, flagOn: false })).toBe(true)
  })
})
