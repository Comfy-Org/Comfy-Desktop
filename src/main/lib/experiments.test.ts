import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

let testUserData = ''

vi.mock('./paths', () => ({
  configDir: () => testUserData
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => testUserData,
    isPackaged: true,
    on: () => {}
  }
}))

interface CapturedCall {
  distinctId: string
  event: string
  properties?: Record<string, unknown>
}
const captured: CapturedCall[] = []

let mockFlags: Record<string, string | boolean> = {}
let mockPayloads: Record<string, unknown> = {}
let mockFlagsDelayMs = 0

vi.mock('posthog-node', () => ({
  PostHog: class {
    on(): () => void {
      return () => {}
    }
    capture(call: CapturedCall): void {
      captured.push(call)
    }
    identify(): void {}
    captureException(): void {}
    flush(): Promise<void> {
      return Promise.resolve()
    }
    shutdown(): Promise<void> {
      return Promise.resolve()
    }
    getFeatureFlag(): Promise<undefined> {
      return Promise.resolve(undefined)
    }
    getAllFlags(_distinctId: string, _opts: unknown): Promise<Record<string, string | boolean>> {
      if (mockFlagsDelayMs > 0) {
        return new Promise((resolve) =>
          setTimeout(() => resolve({ ...mockFlags }), mockFlagsDelayMs)
        )
      }
      return Promise.resolve({ ...mockFlags })
    }
    getAllFlagsAndPayloads(
      _distinctId: string,
      _opts: unknown
    ): Promise<{
      featureFlags: Record<string, string | boolean>
      featureFlagPayloads: Record<string, unknown>
    }> {
      const payload = {
        featureFlags: { ...mockFlags },
        featureFlagPayloads: { ...mockPayloads }
      }
      if (mockFlagsDelayMs > 0) {
        return new Promise((resolve) => setTimeout(() => resolve(payload), mockFlagsDelayMs))
      }
      return Promise.resolve(payload)
    }
  }
}))

import type * as ExperimentsModule from './experiments'
import type * as TelemetryModule from './telemetry'

describe('experiments', () => {
  let experiments: typeof ExperimentsModule
  let telemetry: typeof TelemetryModule
  const postHogEnvNames = [
    'POSTHOG_API_KEY',
    'POSTHOG_HOST',
    'POSTHOG_ENABLED',
    'COMFY_DESKTOP_POSTHOG_API_KEY',
    'COMFY_DESKTOP_POSTHOG_HOST',
    'COMFY_DESKTOP_POSTHOG_ENABLED'
  ] as const
  let previousPostHogEnv: Partial<Record<(typeof postHogEnvNames)[number], string>> = {}

  beforeEach(async () => {
    testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'experiments-test-'))
    captured.length = 0
    mockFlags = {}
    mockPayloads = {}
    mockFlagsDelayMs = 0
    previousPostHogEnv = Object.fromEntries(
      postHogEnvNames.flatMap((name) =>
        process.env[name] === undefined ? [] : [[name, process.env[name]!]]
      )
    )
    for (const name of postHogEnvNames) {
      delete process.env[name]
    }
    process.env['COMFY_DESKTOP_POSTHOG_API_KEY'] = 'test-key'
    process.env['COMFY_DESKTOP_POSTHOG_ENABLED'] = '1'

    vi.resetModules()
    experiments = await import('./experiments')
    telemetry = await import('./telemetry')
    telemetry._resetForTest()
    experiments._resetForTest()
    telemetry.initTelemetry({ appVersion: '0.0.0', appEnv: 'test', isPackaged: true })
    telemetry.setConsentState('granted')
    telemetry.bindAnonymousId('test-distinct-id', 'test-installation-id')
  })

  afterEach(() => {
    for (const name of postHogEnvNames) {
      const previous = previousPostHogEnv[name]
      if (previous === undefined) delete process.env[name]
      else process.env[name] = previous
    }
    try {
      fs.rmSync(testUserData, { recursive: true, force: true })
    } catch {}
  })

  describe('initExperiments', () => {
    it('loads cache synchronously on init even before the background fetch resolves', async () => {
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ 'flag.a': 'treatment', 'flag.b': true })
      )

      mockFlagsDelayMs = 100
      const refresh = experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      expect(experiments.getFlag('flag.a')).toBe('treatment')
      expect(experiments.getFlag('flag.b')).toBe(true)
      await refresh
    })

    it('returns undefined for unknown flags', async () => {
      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      expect(experiments.getFlag('nope.flag')).toBeUndefined()
    })

    it('keeps boot-cached keys locked this session but back-fills new ones, and writes all to disk', async () => {
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ 'flag.x': 'control', 'flag.y': true })
      )
      mockFlags = { 'flag.x': 'variant_a', 'flag.y': false, 'flag.z': 'treatment' }

      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })

      expect(experiments.getFlag('flag.x')).toBe('control')
      expect(experiments.getFlag('flag.y')).toBe(true)
      expect(experiments.getFlag('flag.z')).toBe('treatment')

      const onDisk = JSON.parse(
        fs.readFileSync(path.join(testUserData, 'experiment-flags.json'), 'utf-8')
      )
      expect(onDisk).toEqual({ 'flag.x': 'variant_a', 'flag.y': false, 'flag.z': 'treatment' })
    })

    it('first-boot users (no on-disk cache) get their real variant for the session once the refresh resolves', async () => {
      mockFlags = { 'flag.x': 'treatment' }

      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })

      expect(experiments.getFlag('flag.x')).toBe('treatment')

      const onDisk = JSON.parse(
        fs.readFileSync(path.join(testUserData, 'experiment-flags.json'), 'utf-8')
      )
      expect(onDisk).toEqual({ 'flag.x': 'treatment' })
    })

    it('keeps the previous cache when the refresh returns an empty map (treats empty as ambiguous)', async () => {
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ 'flag.a': 'treatment' })
      )
      mockFlags = {}
      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      expect(experiments.getFlag('flag.a')).toBe('treatment')
    })

    it('is idempotent within a process — repeated init is a no-op', async () => {
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ 'flag.a': 'treatment' })
      )
      mockFlags = { 'flag.a': 'control' }
      const first = experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      const second = experiments.initExperiments({
        distinctId: 'whatever-else',
        personProperties: {}
      })
      await Promise.all([first, second])
      expect(experiments.getFlag('flag.a')).toBe('treatment')
    })
  })

  describe('getFlagAsync', () => {
    it('awaits the in-flight fetch so a first-boot query gets the real variant, not control', async () => {
      mockFlags = { 'flag.x': 'treatment' }
      mockFlagsDelayMs = 50
      const refresh = experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })

      expect(experiments.getFlag('flag.x')).toBeUndefined()
      await expect(experiments.getFlagAsync('flag.x')).resolves.toBe('treatment')
      await refresh
    })

    it('resolves immediately from the synchronous cache for a boot-cached flag', async () => {
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ 'flag.a': 'control' })
      )
      experiments.initExperiments({ distinctId: 'test-distinct-id', personProperties: {} })
      await expect(experiments.getFlagAsync('flag.a')).resolves.toBe('control')
    })

    it('fetches, caches, and restores PostHog flag payloads alongside flags with flat-file backwards compatibility', async () => {
      mockFlags = { desktop_template_search_v1: 'split_preview' }
      mockPayloads = {
        desktop_template_search_v1: {
          popover_layout: 'split_preview',
          prompt_prefill: true,
          bad_hw_fit_mode: 'hide'
        }
      }
      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })

      expect(experiments.getFlag('desktop_template_search_v1')).toBe('split_preview')
      expect(experiments.getFlagPayload('desktop_template_search_v1')).toEqual({
        popover_layout: 'split_preview',
        prompt_prefill: true,
        bad_hw_fit_mode: 'hide'
      })
      await expect(experiments.getFlagPayloadAsync('desktop_template_search_v1')).resolves.toEqual({
        popover_layout: 'split_preview',
        prompt_prefill: true,
        bad_hw_fit_mode: 'hide'
      })

      experiments._resetForTest()
      mockFlags = {}
      mockPayloads = {}
      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      expect(experiments.getFlag('desktop_template_search_v1')).toBe('split_preview')
      expect(experiments.getFlagPayload('desktop_template_search_v1')).toEqual({
        popover_layout: 'split_preview',
        prompt_prefill: true,
        bad_hw_fit_mode: 'hide'
      })

      experiments._resetForTest()
      fs.writeFileSync(
        path.join(testUserData, 'experiment-flags.json'),
        JSON.stringify({ legacy_flag: 'treatment' })
      )
      await experiments.initExperiments({
        distinctId: 'test-distinct-id',
        personProperties: {}
      })
      expect(experiments.getFlag('legacy_flag')).toBe('treatment')
      expect(experiments.getFlagPayload('legacy_flag')).toBeUndefined()
    })

    it('writes cache atomically and preserves prior valid cache on rename failure (P2-1)', async () => {
      const cachePath = path.join(testUserData, 'experiment-flags.json')
      fs.writeFileSync(cachePath, JSON.stringify({ 'flag.existing': 'control' }))
      mockFlags = { 'flag.existing': 'treatment', 'flag.new': true }
      const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
        throw new Error('ENOSPC')
      })
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      try {
        await experiments.initExperiments({
          distinctId: 'test-distinct-id',
          personProperties: {}
        })
        expect(warnSpy).toHaveBeenCalledWith(
          '[experiments] Failed to persist flag cache:',
          'ENOSPC'
        )
      } finally {
        renameSpy.mockRestore()
        warnSpy.mockRestore()
      }

      expect(JSON.parse(fs.readFileSync(cachePath, 'utf-8'))).toEqual({
        'flag.existing': 'control'
      })
      expect(fs.readdirSync(testUserData).filter((name) => name.endsWith('.tmp'))).toEqual([])
    })
  })

  describe('recordExposure', () => {
    it('fires comfy.platform.experiment.exposed once per (experiment, variant) per session', () => {
      experiments.recordExposure('auth_banner_smoketest_v1', 'treatment', 'cache')
      experiments.recordExposure('auth_banner_smoketest_v1', 'treatment', 'cache')
      experiments.recordExposure('auth_banner_smoketest_v1', 'treatment', 'remote')

      const events = captured.filter((c) => c.event === 'comfy.platform.experiment.exposed')
      expect(events).toHaveLength(1)
      expect(events[0]?.properties).toMatchObject({
        experiment_key: 'auth_banner_smoketest_v1',
        variant: 'treatment',
        source: 'cache'
      })
    })

    it('fires once per variant per session — different variants of the same experiment fire separately', () => {
      experiments.recordExposure('auth_banner_smoketest_v1', 'control', 'cache')
      experiments.recordExposure('auth_banner_smoketest_v1', 'treatment', 'cache')

      const events = captured.filter((c) => c.event === 'comfy.platform.experiment.exposed')
      expect(events).toHaveLength(2)
    })

    it('sends a split worked out on this machine once, with source shard', () => {
      experiments.recordExposure('t2i-2026-12', 'comfy', 'shard')
      experiments.recordExposure('t2i-2026-12', 'comfy', 'shard')

      const events = captured.filter((c) => c.event === 'comfy.platform.experiment.exposed')
      expect(events.map((event) => event.properties)).toEqual([
        expect.objectContaining({
          experiment_key: 't2i-2026-12',
          variant: 'comfy',
          source: 'shard'
        })
      ])
    })

    it('does not burn session dedup when capture declines pre-consent and fires once consent is granted (N04)', () => {
      telemetry.setConsentState('undecided')
      experiments.recordExposure('desktop_template_search_v1', 'off', 'remote')
      expect(captured.filter((c) => c.event === 'comfy.platform.experiment.exposed')).toHaveLength(
        0
      )

      telemetry.setConsentState('granted')
      experiments.recordExposure('desktop_template_search_v1', 'off', 'remote')
      experiments.recordExposure('desktop_template_search_v1', 'off', 'remote')

      const events = captured.filter((c) => c.event === 'comfy.platform.experiment.exposed')
      expect(events).toHaveLength(1)
      expect(events[0]?.properties).toMatchObject({
        experiment_key: 'desktop_template_search_v1',
        variant: 'off',
        source: 'remote'
      })
    })
  })
})
