import { afterEach, describe, expect, it, vi } from 'vitest'

const sessions = vi.hoisted(() => [] as { signedOut: (() => void) | null }[])

vi.mock('../cloud', () => ({
  CloudSession: class {
    signedOut: (() => void) | null = null
    constructor() {
      sessions.push(this)
    }
    setSignedOutHandler(handler: () => void): void {
      this.signedOut = handler
    }
  }
}))
vi.mock('../comfybuilder', () => ({ ComfyBuilderClient: class {} }))
vi.mock('../comfydeploy/client', () => ({ ComfyDeployClient: class {} }))

import { _resetForTest, getCloudSession, setUnauthorizedHandler } from './session'

afterEach(() => {
  _resetForTest()
  sessions.length = 0
})

describe('getCloudSession', () => {
  it('tells the unauthorized handler when the session signs itself out', () => {
    const unauthorized = vi.fn()
    getCloudSession()
    setUnauthorizedHandler(unauthorized)

    sessions[0]?.signedOut?.()

    expect(sessions).toHaveLength(1)
    expect(unauthorized).toHaveBeenCalledOnce()
  })
})
