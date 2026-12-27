import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const captureMock = vi.hoisted(() => vi.fn())

vi.mock('../lib/telemetry', () => ({
  capture: captureMock
}))

import { createBundleStore, type BundleDownload } from './bundles'
import { reportBundleDownload, reportStartAttempt } from './searchTelemetry'
import {
  createSearchService,
  type BundleSource,
  type LocalBundle,
  type StartAttempt
} from './service'
import type { RunningSidecar, SidecarReady } from './sidecar'

function fakeReady(): SidecarReady {
  return {
    port: 49123,
    token: 't'.repeat(40),
    partner: true,
    catalogSnapshotId: 'snap-tel-1',
    bundleVersion: 'v1-snap-tel-1'
  }
}

describe('template search telemetry reporting', () => {
  let tempRoot: string

  beforeEach(async () => {
    captureMock.mockReset()
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'd1-search-telemetry-test-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tempRoot, { recursive: true, force: true })
  })

  it('emits comfy.platform.template_search.process_started for ready and terminal failure starts', async () => {
    const bundle: LocalBundle = {
      dir: path.join(tempRoot, 'bundle'),
      version: 'v1-snap-tel-1',
      snapshotId: 'snap-tel-1',
      modelVersion: 'v1'
    }
    const bundles: BundleSource = {
      newest: async () => bundle,
      discard: async () => {},
      prepare: async () => ({ kind: 'ready' })
    }
    const sidecar: RunningSidecar = {
      ready: fakeReady(),
      exited: new Promise<void>(() => {}),
      stop: async () => {}
    }

    let clock = 1000
    const readyService = createSearchService({
      pyz: () => '/lib/fta-sidecar.pyz',
      isFlagEnabled: async () => true,
      cacheDir: path.join(tempRoot, 'cache'),
      pythons: async () => [{ installationId: 'inst-1', python: '/venv/bin/python3' }],
      isBusy: () => false,
      bundles,
      start: async () => {
        clock += 240
        return { ok: true, sidecar }
      },
      post: async () => ({ answer: 'templates', results: [] }),
      onAvailability: () => {},
      onStartAttempt: reportStartAttempt,
      now: () => clock
    })

    const ans = await readyService.search(() => ({ query: 'flux' }))
    expect(ans.kind).toBe('answer')
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(captureMock).toHaveBeenCalledWith('comfy.platform.template_search.process_started', {
      result: 'ready',
      start_ms: 240,
      bundle_version: 'v1-snap-tel-1',
      snapshot_id: 'snap-tel-1',
      is_verified: false
    })
    await readyService.stop()

    captureMock.mockReset()
    const failedService = createSearchService({
      pyz: () => '/lib/fta-sidecar.pyz',
      isFlagEnabled: async () => true,
      cacheDir: path.join(tempRoot, 'cache-fail'),
      pythons: async () => [{ installationId: 'inst-1', python: '/venv/bin/python3' }],
      isBusy: () => false,
      bundles,
      start: async () => ({ ok: false, problem: 'failed' }),
      post: async () => ({ answer: 'templates', results: [] }),
      onAvailability: () => {},
      onStartAttempt: reportStartAttempt
    })

    const failAns = await failedService.search(() => ({ query: 'flux' }))
    expect(failAns.kind).toBe('unavailable')
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(captureMock).toHaveBeenCalledWith(
      'comfy.platform.template_search.process_start_failed',
      {
        result: 'failed',
        start_ms: expect.any(Number),
        bundle_version: 'v1-snap-tel-1',
        snapshot_id: 'snap-tel-1',
        is_verified: false
      }
    )

    captureMock.mockReset()
    const nonSuccessAttempts: StartAttempt['result'][] = [
      'failed',
      'aborted',
      'runtime_unsupported',
      'incompatible',
      'bundle_invalid'
    ]
    for (const result of nonSuccessAttempts) {
      reportStartAttempt({
        result,
        startMs: 50,
        bundleVersion: 'v1-snap-tel-1',
        snapshotId: 'snap-tel-1',
        verified: false
      })
    }
    expect(captureMock).toHaveBeenCalledTimes(4)
    expect(captureMock.mock.calls.map((call) => [call[0], call[1].result])).toEqual([
      ['comfy.platform.template_search.process_start_failed', 'failed'],
      ['comfy.platform.template_search.process_start_failed', 'runtime_unsupported'],
      ['comfy.platform.template_search.process_start_failed', 'incompatible'],
      ['comfy.platform.template_search.process_start_failed', 'bundle_invalid']
    ])
  })

  it('emits bundle_downloaded on success and bundle_download_failed on failure while skipping up_to_date checks', async () => {
    const files = ['weights.bin', 'tokenizer.model', 'search_bank.npz']
    const payloads = new Map(files.map((name) => [name, Buffer.from(`telemetry-payload-${name}`)]))
    const totalBytes = [...payloads.values()].reduce((sum, buf) => sum + buf.byteLength, 0)
    const manifestBody = JSON.stringify({
      snapshot_id: 'snap-dl-1',
      model_version: 'v1',
      files: files.map((filePath) => {
        const buf = payloads.get(filePath)!
        return {
          path: filePath,
          url: `https://catalog-assets.comfy.org/search/${filePath}`,
          mirror_url: null,
          sha256: crypto.createHash('sha256').update(buf).digest('hex'),
          bytes: buf.byteLength
        }
      })
    })

    let clock = 5000
    const okStore = createBundleStore({
      root: path.join(tempRoot, 'store-ok'),
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"dl-1"',
        snapshotId: 'snap-dl-1'
      }),
      transfer: async (file) => {
        clock += 100
        const name = file.url.split('/').at(-1)!
        await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
        await fs.promises.writeFile(file.tempPath, payloads.get(name)!)
        return { ok: true }
      },
      check: async () => 'ok',
      onAvailability: () => {},
      onDownloaded: reportBundleDownload,
      isOnline: () => true,
      now: () => clock
    })

    await okStore.download({ trigger: 'retry' })
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(captureMock).toHaveBeenCalledWith('comfy.platform.template_search.bundle_downloaded', {
      result: 'completed',
      size_bytes: totalBytes,
      duration_ms: 300,
      trigger: 'retry',
      bundle_version: expect.stringMatching(/^v1-snap-dl-1-[0-9a-f]{8}$/),
      snapshot_id: 'snap-dl-1',
      used_mirror: false
    })

    captureMock.mockReset()
    const failedStore = createBundleStore({
      root: path.join(tempRoot, 'store-fail'),
      base: () => 'https://cloud.comfy.org',
      fetchManifest: async () => ({
        kind: 'ok',
        body: manifestBody,
        etag: '"dl-fail"',
        snapshotId: 'snap-dl-1'
      }),
      transfer: async () => ({ ok: false, error: 'HTTP 503' }),
      check: async () => 'ok',
      onAvailability: () => {},
      onDownloaded: reportBundleDownload,
      isOnline: () => true
    })

    await failedStore.download({ trigger: 'retry' })
    expect(captureMock).toHaveBeenCalledTimes(1)
    expect(captureMock).toHaveBeenCalledWith(
      'comfy.platform.template_search.bundle_download_failed',
      {
        result: 'failed',
        size_bytes: 0,
        duration_ms: expect.any(Number),
        trigger: 'retry',
        bundle_version: null,
        snapshot_id: null,
        used_mirror: false,
        has_cached_bundle: false,
        failure_reason: 'download_failed'
      }
    )

    captureMock.mockReset()
    const outcomes: BundleDownload['result'][] = ['failed', 'no_readable_version', 'up_to_date']
    for (const result of outcomes) {
      reportBundleDownload({
        result,
        bytes: 0,
        durationMs: 12,
        trigger: 'update_check',
        version: null,
        snapshotId: null,
        usedMirror: false,
        hasCachedBundle: true,
        failureReason:
          result === 'failed'
            ? 'download_failed'
            : result === 'no_readable_version'
              ? 'update_desktop'
              : null
      })
    }
    expect(captureMock).toHaveBeenCalledTimes(2)
    expect(captureMock.mock.calls.map((call) => [call[0], call[1].result])).toEqual([
      ['comfy.platform.template_search.bundle_download_failed', 'failed'],
      ['comfy.platform.template_search.bundle_download_failed', 'no_readable_version']
    ])
    expect(captureMock.mock.calls[0]?.[1]).toMatchObject({
      has_cached_bundle: true,
      failure_reason: 'download_failed'
    })
  })
})
