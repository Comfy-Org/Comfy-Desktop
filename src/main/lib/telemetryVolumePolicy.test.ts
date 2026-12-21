import { describe, expect, it } from 'vitest'
import {
  decideTelemetryVolume,
  DROPPED_EVENTS,
  installationSampleBucket,
  SAMPLED_EVENT_RATES
} from './telemetryVolumePolicy'

const SEEDER_SCAN_COMPLETED = 'comfy.platform.comfyui.assets.seeder.scan_completed'

function installationIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `installation-${index}`)
}

describe('installationSampleBucket', () => {
  it('gives an installation the same bucket every time', () => {
    expect(installationSampleBucket('installation-a')).toBe(
      installationSampleBucket('installation-a')
    )
  })

  it('spreads installations evenly across [0, 1)', () => {
    const buckets = installationIds(20_000).map(installationSampleBucket)
    expect(buckets.every((bucket) => bucket >= 0 && bucket < 1)).toBe(true)
    const belowTenth = buckets.filter((bucket) => bucket < 0.1).length / buckets.length
    expect(belowTenth).toBeGreaterThan(0.09)
    expect(belowTenth).toBeLessThan(0.11)
  })
})

describe('decideTelemetryVolume', () => {
  it('sends events outside the policy untouched', () => {
    expect(decideTelemetryVolume('comfy.platform.session.started', 'installation-a')).toEqual({
      send: true,
      sampleRate: null
    })
  })

  it.each([...DROPPED_EVENTS])('drops %s for every installation', (event) => {
    for (const id of installationIds(50)) {
      expect(decideTelemetryVolume(event, id)).toEqual({ send: false })
    }
  })

  it('keeps a sampled event only for installations in the sample, tagged with the rate', () => {
    const rate = SAMPLED_EVENT_RATES.get(SEEDER_SCAN_COMPLETED)!
    for (const id of installationIds(200)) {
      const decision = decideTelemetryVolume(SEEDER_SCAN_COMPLETED, id)
      if (installationSampleBucket(id) < rate) {
        expect(decision).toEqual({ send: true, sampleRate: rate })
      } else {
        expect(decision).toEqual({ send: false })
      }
    }
  })

  it('keeps or drops events with the same rate together for one installation', () => {
    const sampled = [...SAMPLED_EVENT_RATES.entries()]
    for (const id of installationIds(400)) {
      for (const [event, rate] of sampled) {
        for (const [otherEvent, otherRate] of sampled) {
          if (rate !== otherRate) continue
          expect(decideTelemetryVolume(event, id).send).toBe(
            decideTelemetryVolume(otherEvent, id).send
          )
        }
      }
    }
  })

  it('samples a lower-rate event only from installations that also send higher-rate ones', () => {
    const sampled = [...SAMPLED_EVENT_RATES.entries()]
    for (const id of installationIds(400)) {
      for (const [event, rate] of sampled) {
        if (!decideTelemetryVolume(event, id).send) continue
        for (const [otherEvent, otherRate] of sampled) {
          if (otherRate >= rate) expect(decideTelemetryVolume(otherEvent, id).send).toBe(true)
        }
      }
    }
  })

  it('drops sampled events before an installation id is known', () => {
    expect(decideTelemetryVolume(SEEDER_SCAN_COMPLETED, null)).toEqual({ send: false })
  })

  it('keeps seeder failures whole', () => {
    expect(
      decideTelemetryVolume('comfy.platform.comfyui.assets.seeder.scan_failed', 'installation-a')
    ).toEqual({ send: true, sampleRate: null })
  })
})
