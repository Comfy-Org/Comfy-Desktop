import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { createSearchService, type BundleSource, type LocalBundle } from './service'
import type { RunningSidecar, SidecarReady } from './sidecar'

function fakeReady(): SidecarReady {
  return {
    port: 49999,
    token: 't'.repeat(40),
    partner: true,
    catalogSnapshotId: 'snap-1',
    bundleVersion: '2.0.0'
  }
}

describe('createSearchService flag gating, idle trim/stop, and Windows unlock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('spawns 0 workers and returns off when desktop_template_search_v1 is disabled', async () => {
    let flagEnabled = false
    const start = vi.fn()
    const post = vi.fn()
    const availabilities: TemplateSearchAvailability[] = []

    const bundles: BundleSource = {
      newest: vi.fn(async (): Promise<LocalBundle | null> => ({
        dir: '/cache/bundles/v1-snap-1',
        version: 'v1-snap-1',
        snapshotId: 'snap-1',
        modelVersion: 'v1'
      })),
      discard: vi.fn(async () => {}),
      prepare: vi.fn(async () => ({ kind: 'ready' as const }))
    }

    const service = createSearchService({
      pyz: () => '/lib/fta-sidecar.pyz',
      isFlagEnabled: async () => flagEnabled,
      cacheDir: '/cache/search',
      pythons: async () => [{ installationId: 'inst-1', python: '/venv/bin/python3' }],
      isBusy: () => false,
      bundles,
      start,
      post,
      onAvailability: (a) => availabilities.push(a)
    })

    expect(await service.availability()).toEqual({ kind: 'off' })
    expect(await service.prepare()).toEqual({ kind: 'off' })
    expect(await service.search(() => ({ query: 'flux' }))).toEqual({
      kind: 'unavailable',
      availability: { kind: 'off' }
    })
    expect(start).not.toHaveBeenCalled()
    expect(post).not.toHaveBeenCalled()

    flagEnabled = true
    expect((await service.availability()).kind).toBe('idle')
  })

  it('trims memory on idle, stops after 5-min idle, and stops immediately on changesBuildEnv', async () => {
    let stopped = 0
    const trimmed = vi.fn(async () => {})
    const sidecar: RunningSidecar = {
      ready: fakeReady(),
      exited: new Promise<void>(() => {}),
      stop: async () => {
        stopped++
      }
    }

    const bundles: BundleSource = {
      newest: async () => ({
        dir: '/cache/bundles/v1-snap-1',
        version: 'v1-snap-1',
        snapshotId: 'snap-1',
        modelVersion: 'v1'
      }),
      discard: async () => {},
      prepare: async () => ({ kind: 'ready' })
    }

    const availabilities: TemplateSearchAvailability[] = []
    const service = createSearchService({
      pyz: () => '/lib/fta-sidecar.pyz',
      isFlagEnabled: async () => true,
      cacheDir: '/cache/search',
      pythons: async () => [{ installationId: 'inst-1', python: '/venv/bin/python3' }],
      isBusy: () => false,
      bundles,
      start: async () => ({ ok: true, sidecar }),
      post: async () => ({ answer: 'templates', results: [] }),
      trim: trimmed,
      onAvailability: (a) => availabilities.push(a),
      idleTrimMs: 2_000,
      idleStopMs: 5_000
    })

    const ans = await service.search(() => ({ query: 'wan 2.2' }))
    expect(ans.kind).toBe('answer')

    await vi.advanceTimersByTimeAsync(2_100)
    expect(trimmed).toHaveBeenCalledOnce()
    expect(stopped).toBe(0)

    await vi.advanceTimersByTimeAsync(3_100)
    expect(stopped).toBe(1)

    await service.search(() => ({ query: 'wan 2.2 again' }))
    expect(stopped).toBe(1)

    await service.onBuildAction('inst-1')
    expect(stopped).toBe(2)
    expect(availabilities.at(-1)).toEqual({ kind: 'waiting_for_build' })
  })
})
