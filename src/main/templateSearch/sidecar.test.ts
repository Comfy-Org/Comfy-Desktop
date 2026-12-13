import { EventEmitter } from 'events'
import http from 'http'
import { PassThrough } from 'stream'
import type { ChildProcess } from 'child_process'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/process', () => ({
  killProcessTree: vi.fn(async () => {})
}))

import { killProcessTree } from '../lib/process'
import {
  OTHER_PROTOCOL,
  SIDECAR_PROTOCOL,
  parseReadyLine,
  problemForExit,
  sidecarArgs,
  sidecarEnv,
  startSidecar
} from './sidecar'
import { SidecarRequestError, postToSidecar } from './sidecarClient'

function fakeProc(): ChildProcess & {
  stdinStream: PassThrough
  stdoutStream: PassThrough
  finish(code: number | null): void
} {
  const emitter = new EventEmitter()
  const stdinStream = new PassThrough()
  const stdoutStream = new PassThrough()
  const proc = Object.assign(emitter, {
    stdin: stdinStream,
    stdout: stdoutStream,
    stderr: null,
    pid: 4242,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    killed: false,
    stdinStream,
    stdoutStream,
    finish(code: number | null) {
      proc.exitCode = code
      emitter.emit('exit', code, null)
    }
  })
  return proc as unknown as ChildProcess & {
    stdinStream: PassThrough
    stdoutStream: PassThrough
    finish(code: number | null): void
  }
}

describe('sidecar protocol 2 launcher and loopback client', () => {
  it('constructs isolated python -I -B args and single-threaded BLAS env', () => {
    const args = sidecarArgs({
      python: '/venv/bin/python3',
      pyz: '/resources/lib/fta-sidecar.pyz',
      dataDir: '/cache/bundles/v1-snap',
      cacheDir: '/cache/template-search-cache',
      verify: true
    })
    expect(args).toEqual([
      '-I',
      '-B',
      '/resources/lib/fta-sidecar.pyz',
      '--data',
      '/cache/bundles/v1-snap',
      '--cache-dir',
      '/cache/template-search-cache',
      '--threads',
      '1',
      '--idle-trim',
      '120',
      '--verify'
    ])

    const env = sidecarEnv({ PATH: '/usr/bin' })
    expect(env.OPENBLAS_NUM_THREADS).toBe('1')
    expect(env.OMP_NUM_THREADS).toBe('1')
    expect(env.PYTHONDONTWRITEBYTECODE).toBe('1')
  })

  it('parses SIDECAR_PROTOCOL=2 ready lines and maps exit codes 3, 4, 5, 6', () => {
    const token = 'a'.repeat(40)
    expect(
      parseReadyLine(
        JSON.stringify({
          event: 'ready',
          protocol: SIDECAR_PROTOCOL,
          port: 51234,
          token,
          partner: true,
          bundle: { version: '2.0.0', catalog: '3b201711f123b9f1' }
        })
      )
    ).toEqual({
      port: 51234,
      token,
      partner: true,
      bundleVersion: '2.0.0',
      catalogSnapshotId: '3b201711f123b9f1'
    })

    expect(parseReadyLine(JSON.stringify({ event: 'ready', protocol: 99, port: 1, token }))).toBe(
      OTHER_PROTOCOL
    )
    expect(parseReadyLine('not json')).toBeNull()

    expect(problemForExit(3)).toBe('runtime_unsupported')
    expect(problemForExit(4)).toBe('incompatible')
    expect(problemForExit(5)).toBe('bundle_invalid')
    expect(problemForExit(6)).toBe('cache_unwritable')
    expect(problemForExit(1)).toBe('failed')
  })

  it('closes stdin first on stop and escalates to killProcessTree (taskkill /F /T on Windows) after grace', async () => {
    vi.mocked(killProcessTree).mockClear()
    const proc = fakeProc()
    const token = 't'.repeat(40)
    queueMicrotask(() => {
      proc.stdoutStream.write(
        `${JSON.stringify({ event: 'ready', protocol: 2, port: 40123, token, partner: true })}\n`
      )
    })

    const started = await startSidecar(
      {
        python: '/bin/python3',
        pyz: '/lib/fta-sidecar.pyz',
        dataDir: '/data',
        cacheDir: '/cache',
        verify: false
      },
      { spawnSidecar: () => proc, stopGraceMs: 25 }
    )
    expect(started.ok).toBe(true)
    if (!started.ok) return

    let stdinEnded = false
    proc.stdinStream.on('finish', () => {
      stdinEnded = true
    })
    await started.sidecar.stop()
    expect(stdinEnded).toBe(true)
    expect(killProcessTree).toHaveBeenCalledWith(proc)
  })

  it('posts authenticated loopback JSON requests and marks closed sockets unreachable', async () => {
    const token = 'secret-token-'.padEnd(40, 'x')
    const server = http.createServer((req, res) => {
      expect(req.headers.authorization).toBe(`Bearer ${token}`)
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        const parsed = JSON.parse(body) as { query?: string }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ answer: 'templates', echo: parsed.query, results: [] }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    const ready = {
      port: address.port,
      token,
      partner: true,
      catalogSnapshotId: null,
      bundleVersion: null
    }

    try {
      const reply = await postToSidecar(ready, '/api/search', { query: 'wan 2.2' }, 2000)
      expect(reply).toEqual({ answer: 'templates', echo: 'wan 2.2', results: [] })
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }

    await expect(
      postToSidecar(ready, '/api/search', { query: 'after-close' }, 1000)
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof SidecarRequestError && err.unreachable === true
    )
  })
})
