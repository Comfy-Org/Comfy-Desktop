import { describe, expect, it, vi } from 'vitest'
import { resolveChassisType } from './chassis'

describe('resolveChassisType', () => {
  it.each([
    ['MacBook Pro', 'Notebook'],
    ['MacBook Air', 'Notebook'],
    ['Mac Studio', 'Other']
  ])('uses the macOS model name for an unrecognized %s', async (name, expected) => {
    const readHardware = async () =>
      JSON.stringify({ SPHardwareDataType: [{ machine_name: name }] })
    expect(await resolveChassisType('Other', 'darwin', readHardware)).toBe(expected)
  })

  it.each([
    ['darwin', 'Desktop'],
    ['darwin', 'Notebook'],
    ['win32', 'Other'],
    ['linux', 'Other']
  ] as const)('skips System Profiler for %s reporting %s', async (platform, type) => {
    const readHardware = vi.fn()
    expect(await resolveChassisType(type, platform, readHardware)).toBe(type)
    expect(readHardware).not.toHaveBeenCalled()
  })

  it.each(['invalid JSON', '{}'])('preserves Other for unusable output %s', async (output) => {
    expect(await resolveChassisType('Other', 'darwin', async () => output)).toBe('Other')
  })

  it('preserves Other if System Profiler times out', async () => {
    const readHardware = vi.fn().mockRejectedValue(new Error('timeout'))
    expect(await resolveChassisType('Other', 'darwin', readHardware)).toBe('Other')
  })
})
