import { describe, expect, it, vi } from 'vitest'

vi.mock('./i18n', () => ({
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))

import {
  appUpdateReadyMessage,
  appUpdateReadyTitle,
  appUpdateVersionLabel,
  installsWillStop,
  localBuildsWillStop
} from './appUpdateReadyCopy'

describe('Desktop update ready copy', () => {
  it('names the version in the title', () => {
    expect(appUpdateReadyTitle('1.2.5')).toBe('appUpdate.readyTitle {"version":"v1.2.5"}')
  })

  it('falls back to a title without a version', () => {
    expect(appUpdateReadyTitle(null)).toBe('appUpdate.readyTitleNoVersion')
  })

  it.each([
    ['1.2.5', 'v1.2.5'],
    ['v1.2.5', 'v1.2.5']
  ])('labels version %s as %s', (version, label) => {
    expect(appUpdateVersionLabel(version)).toBe(label)
  })

  it.each([
    [{ builds: false, installs: false }, 'appUpdate.readyMessage'],
    [{ builds: true, installs: false }, 'appUpdate.readyMessageStopsBuilds'],
    [{ builds: false, installs: true }, 'appUpdate.readyMessageStopsInstalls'],
    [{ builds: true, installs: true }, 'appUpdate.readyMessageStopsBuildsAndInstalls']
  ])('picks the message for %o', (stopped, key) => {
    expect(appUpdateReadyMessage(stopped)).toBe(key)
  })
})

describe('localBuildsWillStop', () => {
  it('is true for a running build with its own process', () => {
    expect(localBuildsWillStop([{ proc: {} }], [])).toBe(true)
  })

  it('is false for a remote ComfyUI connection, which has no process', () => {
    expect(localBuildsWillStop([{ proc: null }], [])).toBe(false)
  })

  it('is true while a local build is starting', () => {
    expect(localBuildsWillStop([], ['remote', 'local'])).toBe(true)
  })

  it('is false while only a remote ComfyUI is connecting', () => {
    expect(localBuildsWillStop([], ['remote', undefined])).toBe(false)
  })
})

describe('installsWillStop', () => {
  it('is true while an install runs', () => {
    expect(installsWillStop([], true)).toBe(true)
  })

  it('is true while a build updates', () => {
    expect(installsWillStop([{ actionId: 'update-comfyui' }], false)).toBe(true)
  })

  it('ignores launches and remote connection attempts', () => {
    expect(installsWillStop([{ actionId: 'launch' }], false)).toBe(false)
  })

  it('ignores restarts of a build', () => {
    expect(installsWillStop([{ actionId: 'restart' }], false)).toBe(false)
  })

  it('ignores update checks, which leave the build alone', () => {
    expect(installsWillStop([{ actionId: 'check-update' }], false)).toBe(false)
  })

  it('is false when nothing is in progress', () => {
    expect(installsWillStop([], false)).toBe(false)
  })
})
