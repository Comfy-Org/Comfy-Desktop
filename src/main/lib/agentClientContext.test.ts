import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => '/tmp', getVersion: () => '1.2.3', getLocale: () => 'en' }
}))

import { launchContext, setHardwareProbe } from './agentClientContext'

describe('launchContext', () => {
  afterEach(() => {
    setHardwareProbe(null)
    vi.useRealTimers()
  })

  it('is undefined without telemetry consent and never runs the probe', async () => {
    const probe = vi.fn(async () => ({ gpu_tier: 'high' }))
    setHardwareProbe(probe)
    expect(await launchContext(false, '1.2.3')).toBeUndefined()
    expect(probe).not.toHaveBeenCalled()
  })

  it('keeps the system model separate from the agent channel and tier', async () => {
    setHardwareProbe(async () => ({ gpu_tier: 'mid', gpu_model: 'NVIDIA RTX 4080' }))
    expect(await launchContext(true, '1.2.3-beta.1')).toEqual({
      agent: { channel: 'beta', gpuTier: 'mid' },
      systemGpuModel: 'NVIDIA RTX 4080'
    })
  })

  it('sends the channel alone when the probe fails or is not registered', async () => {
    setHardwareProbe(async () => {
      throw new Error('nvidia-smi')
    })
    expect(await launchContext(true, '1.2.3')).toEqual({ agent: { channel: 'stable' } })
    setHardwareProbe(null)
    expect(await launchContext(true, '1.2.3')).toEqual({ agent: { channel: 'stable' } })
  })

  it('never fails the launch on a probe that throws or returns no usable tier', async () => {
    for (const probe of [
      () => {
        throw new Error('sync')
      },
      async () => null,
      async () => ({ gpu_tier: { not: 'a tier' } }),
      async () => ({ gpu_tier: '', gpu_model: 'Microsoft Basic Display Adapter' })
    ]) {
      setHardwareProbe(probe as never)
      expect(await launchContext(true, '1.2.3'), String(probe)).toEqual({
        agent: { channel: 'stable' }
      })
    }
  })

  it('does not hold the launch past the wait on a slow probe', async () => {
    vi.useFakeTimers()
    setHardwareProbe(() => new Promise(() => {}))
    const ctx = launchContext(true, '1.2.3')
    await vi.advanceTimersByTimeAsync(1999)
    let settled = false
    void ctx.then(() => (settled = true))
    await Promise.resolve()
    expect(settled, 'still waiting just under the cap').toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await ctx).toEqual({ agent: { channel: 'stable' } })
  })
})
