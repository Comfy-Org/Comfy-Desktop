import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appListeners: new Map<string, (...args: unknown[]) => void>(),
  captureExceptionAndForward: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      mocks.appListeners.set(event, listener)
    }
  }
}))
vi.mock('./telemetry', () => ({
  captureExceptionAndForward: mocks.captureExceptionAndForward
}))
vi.mock('./appLog', () => ({
  writeAppLogSync: vi.fn(),
  flushOperationOutput: vi.fn()
}))

import type { WebContents } from 'electron'
import { claimRenderCrashReporting, registerProcessErrorHandlers } from './processErrorHandlers'

registerProcessErrorHandlers()

function rendererGone(contents: WebContents, reason = 'launch-failed'): void {
  mocks.appListeners.get('render-process-gone')!({}, contents, { reason, exitCode: 18 })
}

const forwardedSources = (): unknown[] =>
  mocks.captureExceptionAndForward.mock.calls.map(([, context]) => context.source)

beforeEach(() => {
  mocks.captureExceptionAndForward.mockClear()
})

describe('reporting a renderer that is gone', () => {
  it('reports a renderer no window has claimed', () => {
    rendererGone({} as WebContents)

    expect(mocks.captureExceptionAndForward).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        source: 'main-render-process-gone',
        telemetry_origin: 'desktop_main'
      })
    )
  })

  it('leaves a claimed renderer to the window that reports its own crashes', () => {
    const contents = {} as WebContents
    claimRenderCrashReporting(contents)

    rendererGone(contents)

    expect(forwardedSources()).toEqual([])
  })

  it('reports the renderer again once the window releases its claim', () => {
    const contents = {} as WebContents
    const release = claimRenderCrashReporting(contents)
    release()

    rendererGone(contents)

    expect(forwardedSources()).toEqual(['main-render-process-gone'])
  })

  it('leaves native renderer and child crashes to the Electron SDK', () => {
    rendererGone({} as WebContents, 'crashed')
    mocks.appListeners.get('child-process-gone')!({}, { reason: 'crashed', type: 'GPU' })
    expect(forwardedSources()).toEqual([])
  })

  it('reports non-crash child exits such as an out-of-memory kill', () => {
    mocks.appListeners.get('child-process-gone')!({}, { reason: 'oom', type: 'GPU' })
    expect(forwardedSources()).toEqual(['main-child-process-gone'])
  })

  it('ignores a renderer that exited cleanly', () => {
    rendererGone({} as WebContents, 'clean-exit')

    expect(forwardedSources()).toEqual([])
  })
})
