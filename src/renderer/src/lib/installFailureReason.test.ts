import { describe, expect, it } from 'vitest'
import { installFailureCause, installFailureReasonKey } from './installFailureReason'

describe('installFailureCause', () => {
  it.each([
    ["ERROR: ConnectionResetError(54, 'Connection reset by peer')", 'network'],
    ['Error: read ECONNRESET', 'network'],
    ['getaddrinfo ENOTFOUND github.com', 'network'],
    ["ReadTimeoutError: HTTPSConnectionPool(host='pypi.org'): Read timed out.", 'network'],
    ['ENOSPC: no space left on device, write', 'disk'],
    ['OSError: [Errno 28] No space left on device', 'disk'],
    ["EPERM: operation not permitted, rename 'C:\\ComfyUI\\python'", 'permission'],
    ['PermissionError: [WinError 5] Access is denied', 'permission'],
    ["EBUSY: resource busy or locked, rename 'C:\\ComfyUI'", 'locked'],
    [
      'PermissionError: [WinError 32] The process cannot access the file because it is being used by another process',
      'locked'
    ],
    ['pip exited with code 1', 'unknown']
  ] as const)('reads %j as %s', (line, cause) => {
    expect(installFailureCause('', line)).toBe(cause)
  })

  it('looks at the error message as well as the log', () => {
    expect(installFailureCause('ENOSPC: no space left on device', 'pip exited with code 2')).toBe(
      'disk'
    )
  })

  it('prefers a full disk over the network error it caused', () => {
    expect(installFailureCause('', 'ECONNRESET\nNo space left on device')).toBe('disk')
  })

  it('only reads the end of a long log', () => {
    const early = 'ECONNRESET, retrying\n'
    const filler = 'Collecting package\n'.repeat(1000)
    expect(installFailureCause('pip exited with code 1', early + filler)).toBe('unknown')
  })

  it('names the locale key for the cause', () => {
    expect(installFailureReasonKey('', 'ECONNRESET')).toBe('installProgress.failedReason.network')
  })
})
