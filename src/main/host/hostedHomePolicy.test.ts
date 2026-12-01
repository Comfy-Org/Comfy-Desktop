import { describe, expect, it } from 'vitest'
import {
  HOSTED_HOME_URL_ENV,
  apiVersionSupported,
  hostedHomeUrl,
  isAllowedHostedUrl,
  isSignInUrl,
  refusalFor,
  shouldShowHostedHome
} from './hostedHomePolicy'

describe('isAllowedHostedUrl', () => {
  it('admits platform over https, its Vercel previews and loopback over http', () => {
    expect(isAllowedHostedUrl('https://app.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://stagingplatform.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://comfy-platform-poc.comfy.org/workspace/')).toBe(true)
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
    expect(shouldShowHostedHome({ ready: true, failed: false, signingIn: false })).toBe(true)
    expect(shouldShowHostedHome({ ready: false, failed: false, signingIn: false })).toBe(false)
    expect(shouldShowHostedHome({ ready: true, failed: true, signingIn: false })).toBe(false)
  })

  it('shows the sign-in page while the user signs in', () => {
    expect(shouldShowHostedHome({ ready: false, failed: false, signingIn: true })).toBe(true)
    expect(shouldShowHostedHome({ ready: false, failed: true, signingIn: true })).toBe(false)
  })
})

describe('isSignInUrl', () => {
  it('admits Cloudflare Access and Google sign-in over https only', () => {
    expect(isSignInUrl('https://comfyorg.cloudflareaccess.com/cdn-cgi/access/login/x')).toBe(true)
    expect(isSignInUrl('https://accounts.google.com/o/oauth2/v2/auth')).toBe(true)
    expect(isSignInUrl('http://accounts.google.com/')).toBe(false)
    expect(isSignInUrl('https://cloudflareaccess.com.evil.example/')).toBe(false)
    expect(isSignInUrl('https://evil.example/accounts.google.com')).toBe(false)
    expect(isSignInUrl('not a url')).toBe(false)
  })
})

describe('apiVersionSupported', () => {
  it('accepts versions up to the one Desktop supports, and a page that reports none as 1', () => {
    expect(apiVersionSupported(undefined, 1)).toBe(true)
    expect(apiVersionSupported(1, 1)).toBe(true)
    expect(apiVersionSupported(1, 2)).toBe(true)
    expect(apiVersionSupported(2, 1)).toBe(false)
    expect(apiVersionSupported(0, 1)).toBe(false)
    expect(apiVersionSupported(1.5, 2)).toBe(false)
    expect(apiVersionSupported('1', 1)).toBe(false)
  })
})
