import { describe, expect, it } from 'vitest'
import {
  HOSTED_HOME_URL_ENV,
  hostedHomeUrl,
  isAllowedHostedUrl,
  isOpenablePage,
  refusalFor,
  shouldShowHostedHome,
  toHostBuild
} from './hostedHomePolicy'

describe('isAllowedHostedUrl', () => {
  it('admits platform over https, its Vercel previews and loopback over http', () => {
    expect(isAllowedHostedUrl('https://app.comfy.org/workspace/')).toBe(true)
    expect(isAllowedHostedUrl('https://stagingplatform.comfy.org/workspace/')).toBe(true)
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
  const ready = { bodyMode: 'chooser', dashboardPage: 'home', ready: true, failed: false }

  it('covers only the dashboard Home once the page said it is ready', () => {
    expect(shouldShowHostedHome(ready)).toBe(true)
    expect(shouldShowHostedHome({ ...ready, ready: false })).toBe(false)
    expect(shouldShowHostedHome({ ...ready, failed: true })).toBe(false)
    expect(shouldShowHostedHome({ ...ready, dashboardPage: 'workflows' })).toBe(false)
    expect(shouldShowHostedHome({ ...ready, dashboardPage: null })).toBe(false)
    expect(shouldShowHostedHome({ ...ready, bodyMode: 'new-install' })).toBe(false)
  })
})

describe('isOpenablePage', () => {
  it('lets the hosted Home open the other dashboard pages only', () => {
    expect(isOpenablePage('apps')).toBe(true)
    expect(isOpenablePage('workflows')).toBe(false)
    expect(isOpenablePage('chooser')).toBe(true)
    expect(isOpenablePage('home')).toBe(false)
    expect(isOpenablePage('benchmarks')).toBe(false)
  })
})

describe('toHostBuild', () => {
  it('sends the fields the Home card reads and nothing else', () => {
    expect(
      toHostBuild({
        id: 'b1',
        name: 'Standalone',
        sourceCategory: 'local',
        sourceLabel: 'Standalone',
        version: 'v0.47.0',
        statusTag: { label: 'Folder not found', style: 'danger', detail: 'C:\\secret' },
        lastLaunchedAt: 10,
        lastStoppedAt: 20,
        installPath: '/Users/someone/ComfyUI',
        launchArgs: '--listen'
      })
    ).toEqual({
      id: 'b1',
      name: 'Standalone',
      sourceCategory: 'local',
      sourceLabel: 'Standalone',
      version: 'v0.47.0',
      statusTag: { label: 'Folder not found', style: 'danger' },
      lastLaunchedAt: 10,
      lastStoppedAt: 20
    })
  })

  it('drops empty and malformed fields', () => {
    expect(
      toHostBuild({ id: 'c', name: 'Comfy Cloud', sourceCategory: 'cloud', lastLaunchedAt: NaN })
    ).toEqual({ id: 'c', name: 'Comfy Cloud', sourceCategory: 'cloud', sourceLabel: '' })
  })
})
