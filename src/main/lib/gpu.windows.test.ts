import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ChildProcessModule from 'child_process'

const wmi = vi.hoisted(() => ({ replies: [] as Array<string | null>, queries: 0 }))

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  const execFile = vi.fn((file: string, ...rest: unknown[]) => {
    const done = rest.at(-1) as (err: Error | null, stdout: string) => void
    const command = Array.isArray(rest[0]) ? (rest[0] as string[]).join(' ') : ''
    if (file !== 'powershell.exe' || !command.includes('Select-Object Name, PNPDeviceID')) {
      done(new Error(`unexpected ${file} ${command}`), '')
      return
    }
    wmi.queries++
    const reply = wmi.replies.shift() ?? null
    if (reply === null) done(new Error('WMI unavailable'), '')
    else done(null, reply)
  })
  return { ...actual, execFile, default: { ...actual, execFile } }
})

const RX_580 = JSON.stringify([
  { Name: 'Radeon RX 580 Series', PNPDeviceID: 'PCI\\VEN_1002&DEV_67DF&SUBSYS_1' },
  { Name: 'Microsoft Basic Display Adapter', PNPDeviceID: 'ROOT\\BasicDisplay\\0000' }
])

const realPlatform = process.platform

beforeEach(() => {
  vi.resetModules()
  wmi.replies = []
  wmi.queries = 0
  Object.defineProperty(process, 'platform', { value: 'win32' })
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform })
})

describe('Windows GPU detection from Win32_VideoController', () => {
  it('detects the vendor from the name and PCI id query, asking Windows afresh each time', async () => {
    const { detectGPU } = await import('./gpu')
    wmi.replies = [RX_580, RX_580]

    expect((await detectGPU())?.id).toBe('amd')
    expect((await detectGPU())?.id).toBe('amd')
    expect(wmi.queries).toBe(2)
  })

  it('shares the listing vendor detection just read, without asking Windows again', async () => {
    const { detectGPU, listWindowsVideoControllers } = await import('./gpu')
    wmi.replies = [RX_580]

    await detectGPU()
    expect((await listWindowsVideoControllers()).map((c) => c.name)).toContain(
      'Radeon RX 580 Series'
    )
    expect(wmi.queries).toBe(1)
  })

  it('lists the controllers once a query succeeds, and asks again after one fails', async () => {
    const { listWindowsVideoControllers } = await import('./gpu')
    wmi.replies = [null, RX_580]

    expect(await listWindowsVideoControllers()).toEqual([])
    const listed = await listWindowsVideoControllers()
    expect(listed.map((c) => c.name)).toEqual([
      'Radeon RX 580 Series',
      'Microsoft Basic Display Adapter'
    ])
    expect(await listWindowsVideoControllers()).toBe(listed)
    expect(wmi.queries).toBe(2)
  })
})
