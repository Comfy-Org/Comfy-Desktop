import { describe, expect, it } from 'vitest'

import { deployFailureReasonOf, isDeployFailureReason } from './deployFailureReason'

function fsError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function builderError(kind: string, message: string, code?: string): Error {
  return Object.assign(new Error(message), {
    name: 'ComfyBuilderApiError',
    kind,
    ...(code ? { code } : {})
  })
}

describe('deployFailureReasonOf', () => {
  it.each([
    [
      'a Builder build limit refusal',
      builderError('server', '/v1/builds/from-snapshot failed: HTTP 409', 'BUILD_LIMIT'),
      'build_limit'
    ],
    ['a Builder sign-in refusal', builderError('unauthorized', 'Not authorized'), 'auth'],
    ['a Builder permission refusal', builderError('forbidden', 'Forbidden'), 'auth'],
    ['an unreachable Builder', builderError('network', 'Request failed'), 'network'],
    ['any other Builder failure', builderError('server', 'HTTP 500'), 'builder'],
    [
      'a Builder failure whose message names a build limit',
      builderError('server', 'HTTP 500: build limit service down'),
      'builder'
    ],
    ['ENOSPC', fsError('ENOSPC', 'ENOSPC: no space left on device'), 'disk'],
    [
      'ENOSPC under a folder named Build limit',
      fsError('ENOSPC', "ENOSPC: no space left, write '/Users/me/Build limit/s.json'"),
      'disk'
    ],
    [
      'EACCES under a folder named Build limit',
      fsError('EACCES', "EACCES: permission denied, open '/Users/me/Build limit/s.json'"),
      'permissions'
    ],
    [
      'EACCES under a folder named workspace',
      fsError('EACCES', "EACCES: permission denied, open '/Users/me/workspace/s.json'"),
      'permissions'
    ],
    [
      'ENOENT under a folder named workspace',
      fsError('ENOENT', "ENOENT: no such file, open '/Users/me/workspace/s.json'"),
      'path'
    ],
    [
      'a code carried on the cause',
      Object.assign(new Error('write failed'), { cause: { code: 'EPERM' } }),
      'permissions'
    ],
    [
      'a known code on the cause under an unknown outer code',
      Object.assign(new Error('snapshot failed'), {
        code: 'SNAPSHOT_FAILED',
        cause: { code: 'ENOSPC' }
      }),
      'disk'
    ],
    [
      'a fetch whose socket closed early',
      Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } }),
      'network'
    ],
    [
      'a fetch that could not connect in time',
      Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'UND_ERR_CONNECT_TIMEOUT' }
      }),
      'timeout'
    ],
    [
      'a request that timed out at its source',
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
        code: 'REQUEST_TIMEOUT'
      }),
      'timeout'
    ],
    ['a refused connection', fsError('ECONNREFUSED', 'connect ECONNREFUSED'), 'network'],
    ['a code named after an Object member', fsError('constructor', 'odd'), 'other'],
    ['a Builder kind named after an Object member', builderError('toString', 'odd'), 'builder'],
    ['an error with no code naming a build limit', new Error('Build limit reached'), 'other'],
    ['an error with no code naming a workspace', new Error('workspace gone'), 'other'],
    ['a thrown string', 'ENOSPC', 'other'],
    ['nothing', undefined, 'other']
  ])('reads %s as %s', (_case, err, reason) => {
    expect(deployFailureReasonOf(err)).toBe(reason)
  })
})

describe('isDeployFailureReason', () => {
  it('accepts only listed reasons', () => {
    expect(isDeployFailureReason('build_limit')).toBe(true)
    expect(isDeployFailureReason('quota')).toBe(false)
    expect(isDeployFailureReason(undefined)).toBe(false)
  })
})
