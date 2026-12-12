import fs from 'fs'
import { isDiskFull } from './modelDownloadSpace'
import type { StagedSegment } from './modelDownloadStaging'

const MIB = 1024 * 1024

export interface SegmentTuning {
  minBytes: number
  maxSegments: number
  minSegmentBytes: number
  persistEveryBytes: number
  maxAttempts: number
}

export const DEFAULT_SEGMENT_TUNING: SegmentTuning = {
  minBytes: 64 * MIB,
  maxSegments: 8,
  minSegmentBytes: 16 * MIB,
  persistEveryBytes: 64 * MIB,
  maxAttempts: 3
}

const WRITE_HIGH_WATER_BYTES = 8 * MIB
const WRITE_LOW_WATER_BYTES = 2 * MIB
const THROTTLE_BASE_DELAY_MS = 1000
const THROTTLE_MAX_DELAY_MS = 30_000

export function planSegments(totalBytes: number, tuning: SegmentTuning): StagedSegment[] | null {
  if (!Number.isSafeInteger(totalBytes) || totalBytes < tuning.minBytes) return null
  const count = Math.min(
    tuning.maxSegments,
    Math.floor(totalBytes / Math.max(1, tuning.minSegmentBytes))
  )
  if (count < 2) return null
  const base = Math.floor(totalBytes / count)
  const segments: StagedSegment[] = []
  for (let i = 0; i < count; i++) {
    const start = i * base
    const end = i === count - 1 ? totalBytes - 1 : start + base - 1
    segments.push({ start, end, done: 0 })
  }
  return segments
}

export function segmentLength(segment: StagedSegment): number {
  return segment.end - segment.start + 1
}

export function segmentsFinished(segments: readonly StagedSegment[]): boolean {
  return segments.every((segment) => segment.done === segmentLength(segment))
}

export interface SegmentResponse {
  statusCode: number
  headers: Record<string, string | string[]>
  on(event: 'data', listener: (chunk: Buffer) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (err: Error) => void): unknown
  pause(): void
  resume(): void
}

export interface SegmentRequestHandlers {
  onResponse(response: SegmentResponse): void
  onError(err: Error): void
}

export interface SegmentRequest {
  abort(): void
}

export type SegmentFailure =
  | { kind: 'retain'; message: string }
  | { kind: 'discard'; message: string }
  | { kind: 'ranges-ignored' }

export interface SegmentValidator {
  kind: 'etag' | 'last-modified'
  value: string
}

export interface SegmentedRunOptions {
  fd: number
  totalBytes: number
  segments: readonly StagedSegment[]
  validator: SegmentValidator
  idleTimeoutMs: number
  tuning: SegmentTuning
  openRange(
    range: string,
    ifRange: string,
    handlers: SegmentRequestHandlers,
    slot: number
  ): SegmentRequest
  persist(segments: StagedSegment[]): void
  onProgress(receivedBytes: number): void
  onComplete(): void
  onFailure(failure: SegmentFailure): void
  onDiskFull(): void
}

export interface SegmentedRun {
  start(): void
  halt(opts: { persist: boolean }): Promise<void>
}

interface SegmentState {
  slot: number
  segment: StagedSegment
  received: number
  queued: number
  tail: Promise<void>
  request: SegmentRequest | null
  idle: ReturnType<typeof setTimeout> | null
  wait: ReturnType<typeof setTimeout> | null
  parked: boolean
  retryNotBefore: number
  awaitingResponse: boolean
  failures: number
  gen: number
  networkDone: boolean
  paused: { response: SegmentResponse; gen: number } | null
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value[0] : value
}

function isThrottled(status: number): boolean {
  return status === 429 || status === 503
}

function retryAfterMs(retryAfter: string | undefined): number | null {
  if (retryAfter === undefined) return null
  const value = retryAfter.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return null
  return Math.max(0, at - Date.now())
}

function throttleDelayMs(retryAfter: string | undefined, failures: number): number {
  const delay = retryAfterMs(retryAfter) ?? THROTTLE_BASE_DELAY_MS * 2 ** Math.max(0, failures - 1)
  return Math.min(delay, THROTTLE_MAX_DELAY_MS)
}

function writeAt(fd: number, chunk: Buffer, position: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const step = (offset: number): void => {
      fs.write(fd, chunk, offset, chunk.length - offset, position + offset, (err, written) => {
        if (err) {
          reject(err)
          return
        }
        if (written <= 0) {
          reject(new Error('disk accepted no bytes'))
          return
        }
        if (offset + written < chunk.length) step(offset + written)
        else resolve()
      })
    }
    step(0)
  })
}

function syncData(fd: number): Promise<void> {
  return new Promise((resolve, reject) =>
    fs.fdatasync(fd, (err) => (err ? reject(err) : resolve()))
  )
}

export function startSegmentedRun(opts: SegmentedRunOptions): SegmentedRun {
  const { fd, totalBytes, validator, idleTimeoutMs, tuning } = opts
  const states: SegmentState[] = opts.segments.map((segment, slot) => ({
    slot,
    segment: { ...segment },
    received: segment.done,
    queued: 0,
    tail: Promise.resolve(),
    request: null,
    idle: null,
    wait: null,
    parked: false,
    retryNotBefore: 0,
    awaitingResponse: false,
    failures: 0,
    gen: 0,
    networkDone: false,
    paused: null
  }))

  let stopped = false
  let reported = false
  let writeFailed = false
  let syncFailed = false
  let bytesSincePersist = 0
  let persistTail: Promise<void> = Promise.resolve()
  let haltPromise: Promise<void> | null = null

  const report = (failure: SegmentFailure): void => {
    if (reported || stopped) return
    reported = true
    opts.onFailure(failure)
  }

  const totalReceived = (): number => states.reduce((sum, state) => sum + state.received, 0)

  const snapshot = (): StagedSegment[] => states.map((state) => ({ ...state.segment }))

  const persistNow = async (): Promise<void> => {
    if (syncFailed) return
    const segments = snapshot()
    try {
      await syncData(fd)
      opts.persist(segments)
    } catch (err) {
      if (isDiskFull(err)) {
        syncFailed = true
        opts.onDiskFull()
      }
    }
  }

  const maybePersist = (): void => {
    if (stopped || bytesSincePersist < tuning.persistEveryBytes) return
    bytesSincePersist = 0
    persistTail = persistTail.then(persistNow)
  }

  const clearIdle = (state: SegmentState): void => {
    if (state.idle) {
      clearTimeout(state.idle)
      state.idle = null
    }
  }

  const dropRequest = (state: SegmentState): void => {
    clearIdle(state)
    if (state.wait) {
      clearTimeout(state.wait)
      state.wait = null
    }
    const request = state.request
    state.request = null
    if (request) {
      try {
        request.abort()
      } catch {}
    }
  }

  const checkComplete = (): void => {
    if (reported || stopped || writeFailed) return
    const finished = states.every(
      (state) =>
        state.networkDone &&
        state.queued === 0 &&
        state.segment.done === segmentLength(state.segment)
    )
    if (!finished) return
    reported = true
    for (const state of states) dropRequest(state)
    opts.onComplete()
  }

  const retry = (state: SegmentState, message: string): void => {
    if (stopped || reported) return
    dropRequest(state)
    state.gen++
    state.failures++
    if (state.failures >= tuning.maxAttempts) {
      report({ kind: 'retain', message })
      return
    }
    startSegment(state)
  }

  const othersRunning = (state: SegmentState): boolean =>
    states.some((other) => other !== state && other.request !== null && !other.networkDone)

  const othersReceiving = (state: SegmentState): boolean =>
    states.some(
      (other) =>
        other !== state && other.request !== null && !other.awaitingResponse && !other.networkDone
    )

  const throttle = (state: SegmentState, status: number, retryAfter: string | undefined): void => {
    if (stopped || reported) return
    dropRequest(state)
    state.gen++
    if (othersRunning(state)) {
      const serverDelay = retryAfterMs(retryAfter)
      state.parked = true
      state.retryNotBefore =
        serverDelay === null ? 0 : Date.now() + Math.min(serverDelay, THROTTLE_MAX_DELAY_MS)
      return
    }
    state.failures++
    if (state.failures >= tuning.maxAttempts) {
      report({ kind: 'retain', message: `Download failed: HTTP ${status}` })
      return
    }
    state.wait = setTimeout(
      () => {
        state.wait = null
        startSegment(state)
      },
      throttleDelayMs(retryAfter, state.failures)
    )
  }

  const unparkAll = (): void => {
    for (const state of states) {
      if (!state.parked) continue
      state.parked = false
      const waitMs = state.retryNotBefore - Date.now()
      state.retryNotBefore = 0
      if (waitMs <= 0) {
        startSegment(state)
        continue
      }
      state.wait = setTimeout(() => {
        state.wait = null
        startSegment(state)
      }, waitMs)
    }
  }

  const releaseRequest = (state: SegmentState): void => {
    clearIdle(state)
    state.request = null
  }

  const finishNetwork = (state: SegmentState): void => {
    state.networkDone = true
    clearIdle(state)
    if (state.request) {
      state.idle = setTimeout(() => {
        state.idle = null
        dropRequest(state)
      }, idleTimeoutMs)
    }
    if (state.queued === 0) checkComplete()
    const heir = states.find((other) => other.parked)
    if (heir) heir.slot = state.slot
    unparkAll()
  }

  const armIdle = (state: SegmentState, gen: number): void => {
    clearIdle(state)
    state.idle = setTimeout(() => {
      if (stopped || gen !== state.gen) return
      if (state.awaitingResponse && othersReceiving(state)) {
        armIdle(state, gen)
        return
      }
      retry(state, `Download stalled: no data for ${Math.round(idleTimeoutMs / 1000)}s`)
    }, idleTimeoutMs)
  }

  const enqueueWrite = (
    state: SegmentState,
    gen: number,
    response: SegmentResponse,
    chunk: Buffer,
    position: number
  ): void => {
    state.queued += chunk.length
    if (state.paused?.gen !== gen && state.queued >= WRITE_HIGH_WATER_BYTES) {
      state.paused = { response, gen }
      clearIdle(state)
      response.pause()
    }
    state.tail = state.tail
      .then(async () => {
        if (writeFailed) return
        await writeAt(fd, chunk, position)
        state.segment.done += chunk.length
        state.queued -= chunk.length
        bytesSincePersist += chunk.length
        const paused = state.paused
        if (paused && state.queued <= WRITE_LOW_WATER_BYTES) {
          state.paused = null
          if (!stopped && paused.gen === state.gen && !state.networkDone) {
            paused.response.resume()
            armIdle(state, paused.gen)
          }
        }
        maybePersist()
        if (state.networkDone && state.queued === 0) checkComplete()
      })
      .catch((err: Error) => {
        writeFailed = true
        if (isDiskFull(err)) opts.onDiskFull()
        else report({ kind: 'retain', message: `Write failed: ${err.message}` })
      })
  }

  const acceptResponse = (
    state: SegmentState,
    gen: number,
    from: number,
    response: SegmentResponse
  ): void => {
    const stale = (): boolean => stopped || gen !== state.gen
    state.awaitingResponse = false
    const status = response.statusCode
    if (status === 200) {
      report({ kind: 'ranges-ignored' })
      return
    }
    if (status === 416) {
      report({ kind: 'ranges-ignored' })
      return
    }
    if (isThrottled(status)) {
      throttle(state, status, headerString(response.headers['retry-after']))
      return
    }
    if (status !== 206) {
      retry(state, `Download failed: HTTP ${status}`)
      return
    }
    const contentRange = headerString(response.headers['content-range'])?.trim()
    const parsed = contentRange ? /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange) : null
    const lengthHeader = headerString(response.headers['content-length'])
    const length = lengthHeader !== undefined ? parseInt(lengthHeader, 10) : 0
    const end = state.segment.end
    if (
      !parsed ||
      Number(parsed[1]) !== from ||
      Number(parsed[2]) !== end ||
      Number(parsed[3]) !== totalBytes ||
      (length > 0 && length !== end - from + 1)
    ) {
      report({ kind: 'ranges-ignored' })
      return
    }
    const etag = headerString(response.headers['etag'])
    const lastModified = headerString(response.headers['last-modified'])
    if (
      (validator.kind === 'etag' && etag && etag !== validator.value) ||
      (validator.kind === 'last-modified' && lastModified && lastModified !== validator.value)
    ) {
      report({
        kind: 'discard',
        message: 'Download failed: content changed on the server during resume'
      })
      return
    }

    response.on('data', (chunk: Buffer) => {
      if (stale() || state.networkDone) {
        if (!stale() && chunk.length > 0) {
          report({
            kind: 'retain',
            message: 'Download failed: server sent more bytes than requested'
          })
        }
        return
      }
      const room = end + 1 - (state.segment.start + state.received)
      if (chunk.length > room) {
        report({
          kind: 'retain',
          message: 'Download failed: server sent more bytes than requested'
        })
        return
      }
      if (chunk.length === 0) return
      state.failures = 0
      const position = state.segment.start + state.received
      state.received += chunk.length
      enqueueWrite(state, gen, response, chunk, position)
      opts.onProgress(totalReceived())
      if (state.segment.start + state.received > end) {
        finishNetwork(state)
      } else if (state.paused?.gen !== gen) {
        armIdle(state, gen)
      }
    })
    response.on('end', () => {
      if (stale()) return
      if (state.networkDone) {
        releaseRequest(state)
        return
      }
      retry(state, 'Download failed: connection closed before the byte range finished')
    })
    response.on('error', (err: Error) => {
      if (stale()) return
      if (state.networkDone) {
        dropRequest(state)
        return
      }
      retry(state, `Download failed: ${err.message}`)
    })
    armIdle(state, gen)
  }

  const startSegment = (state: SegmentState): void => {
    if (stopped || reported) return
    const from = state.segment.start + state.received
    const end = state.segment.end
    if (from > end) {
      finishNetwork(state)
      return
    }
    const gen = ++state.gen
    const stale = (): boolean => stopped || gen !== state.gen
    state.awaitingResponse = true
    let request: SegmentRequest
    try {
      request = opts.openRange(
        `bytes=${from}-${end}`,
        validator.value,
        {
          onResponse: (response) => {
            if (stale()) return
            acceptResponse(state, gen, from, response)
          },
          onError: (err) => {
            if (stale() || state.networkDone) return
            retry(state, `Download failed: ${err.message}`)
          }
        },
        state.slot
      )
    } catch (err) {
      report({ kind: 'retain', message: `Download failed: ${(err as Error).message}` })
      return
    }
    if (stale()) {
      try {
        request.abort()
      } catch {}
      return
    }
    state.request = request
    armIdle(state, gen)
  }

  return {
    start: () => {
      for (const state of states) startSegment(state)
    },
    halt: ({ persist }) => {
      if (haltPromise) return haltPromise
      stopped = true
      for (const state of states) {
        dropRequest(state)
        state.gen++
      }
      haltPromise = (async () => {
        await Promise.all(states.map((state) => state.tail))
        await persistTail
        if (persist) await persistNow()
        try {
          fs.closeSync(fd)
        } catch (err) {
          if (isDiskFull(err)) opts.onDiskFull()
        }
      })()
      return haltPromise
    }
  }
}
