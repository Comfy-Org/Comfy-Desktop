import { EventEmitter } from 'events'
import { describe, expect, it, vi } from 'vitest'
import type { ComfyWindowEntry } from './registry'

const splash = vi.hoisted(() => ({
  show: vi.fn<(contents: unknown, theme: unknown, copy?: unknown) => Promise<void>>()
}))

vi.mock('../lib/relaunchPage', () => ({ showSplashPage: splash.show }))

import { navigatorFor } from './buildNavigator'
import { forgetPagesOfStoppedBuilds, forgetStoppedBuildPage } from './stoppedBuildPage'

const BUILD_URL = 'http://127.0.0.1:8188'

function buildWindow(comfyUrl: string, destroyed = false) {
  const loadURL = vi.fn((_url: string) => Promise.resolve())
  const entry = {
    comfyUrl,
    window: { isDestroyed: () => destroyed },
    comfyView: { webContents: { loadURL, stop: vi.fn(), isDestroyed: () => destroyed } }
  } as unknown as ComfyWindowEntry
  return { entry, loadURL }
}

describe('forgetStoppedBuildPage', () => {
  it('forgets the stopped build page so the next start opens ComfyUI without a splash', () => {
    const { entry, loadURL } = buildWindow(BUILD_URL)

    forgetStoppedBuildPage(entry)

    expect(entry.comfyUrl).toBe('')
    expect(loadURL).toHaveBeenCalledExactlyOnceWith('about:blank')
    expect(splash.show).not.toHaveBeenCalled()
  })

  it('leaves a window that is already waiting for its build alone', () => {
    const { entry, loadURL } = buildWindow('')

    forgetStoppedBuildPage(entry)

    expect(loadURL).not.toHaveBeenCalled()
  })

  it('leaves a closed window alone', () => {
    const { entry, loadURL } = buildWindow(BUILD_URL, true)

    forgetStoppedBuildPage(entry)

    expect(entry.comfyUrl).toBe(BUILD_URL)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('stops a page load that was still going for the stopped build', async () => {
    const { entry, loadURL } = buildWindow(BUILD_URL)
    const navigator = navigatorFor(entry)
    navigator.attach({ reloadUrl: () => BUILD_URL, mayReload: () => true })
    const opening = navigator.open(BUILD_URL)

    forgetStoppedBuildPage(entry)

    await expect(opening).resolves.toBe('superseded')
    expect(loadURL.mock.calls.map(([url]) => url)).toEqual([BUILD_URL, 'about:blank'])
  })
})

describe('forgetPagesOfStoppedBuilds', () => {
  const STOPPED = 'stopped'

  it('forgets the page of a build however it stopped, so an update or crash restart shows no old splash', () => {
    const events = new EventEmitter()
    const { entry, loadURL } = buildWindow(BUILD_URL)
    forgetPagesOfStoppedBuilds(events, STOPPED, (id) => (id === 'build-a' ? entry : undefined))

    events.emit(STOPPED, 'build-a')

    expect(entry.comfyUrl).toBe('')
    expect(loadURL).toHaveBeenCalledExactlyOnceWith('about:blank')
    expect(splash.show).not.toHaveBeenCalled()
  })

  it('leaves windows of other builds alone', () => {
    const events = new EventEmitter()
    const { entry, loadURL } = buildWindow(BUILD_URL)
    forgetPagesOfStoppedBuilds(events, STOPPED, (id) => (id === 'build-a' ? entry : undefined))

    events.emit(STOPPED, 'build-b')

    expect(entry.comfyUrl).toBe(BUILD_URL)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('stops listening once it is undone', () => {
    const events = new EventEmitter()
    const { entry } = buildWindow(BUILD_URL)
    const undo = forgetPagesOfStoppedBuilds(events, STOPPED, () => entry)

    undo()
    events.emit(STOPPED, 'build-a')

    expect(entry.comfyUrl).toBe(BUILD_URL)
  })
})
