import { describe, expect, it, vi } from 'vitest'

vi.mock('./i18n', () => ({
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))

import {
  appUpdateReadyMessage,
  appUpdateReadyTitle,
  localBuildsWillStop
} from './appUpdateReadyCopy'

describe('Desktop update ready copy', () => {
  it('names the version in the title', () => {
    expect(appUpdateReadyTitle('1.2.5')).toBe('appUpdate.readyTitle {"version":"1.2.5"}')
  })

  it('falls back to a title without a version', () => {
    expect(appUpdateReadyTitle(null)).toBe('appUpdate.readyTitleNoVersion')
  })

  it('says Desktop closes and opens again when no build is running', () => {
    expect(appUpdateReadyMessage(false)).toBe('appUpdate.readyMessage')
  })

  it('warns that running builds stop', () => {
    expect(appUpdateReadyMessage(true)).toBe('appUpdate.readyMessageStopsBuilds')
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
