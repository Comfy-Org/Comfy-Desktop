import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({
  app: {
    getPath: () => path.join(os.tmpdir(), 'launcher-test'),
    isPackaged: false,
    on: () => {}
  },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { createHardwareTap, parseDeviceLine, parseVramLine } = await import('./hardwareTap')
const telemetry = await import('./telemetry')

describe('parseDeviceLine', () => {
  it('parses the cuda format with backend suffix', () => {
    expect(parseDeviceLine('Device: cuda:0 NVIDIA GeForce RTX 4090 : native')).toEqual({
      deviceType: 'cuda',
      deviceIndex: 0,
      deviceName: 'NVIDIA GeForce RTX 4090',
      backend: 'native'
    })
  })

  it('parses the cudaMallocAsync backend', () => {
    expect(parseDeviceLine('Device: cuda:1 NVIDIA RTX A6000 : cudaMallocAsync')).toMatchObject({
      deviceIndex: 1,
      deviceName: 'NVIDIA RTX A6000',
      backend: 'cudaMallocAsync'
    })
  })

  it('parses the legacy "CUDA cuda:0: name" fallback format', () => {
    expect(parseDeviceLine('Device: CUDA cuda:0: NVIDIA GeForce GTX 1080')).toEqual({
      deviceType: 'cuda',
      deviceIndex: 0,
      deviceName: 'NVIDIA GeForce GTX 1080',
      backend: null
    })
  })

  it('parses the xpu format without a backend suffix', () => {
    expect(parseDeviceLine('Device: xpu:0 Intel(R) Arc(TM) A770 Graphics')).toEqual({
      deviceType: 'xpu',
      deviceIndex: 0,
      deviceName: 'Intel(R) Arc(TM) A770 Graphics',
      backend: null
    })
  })

  it('parses bare device types (cpu / mps)', () => {
    expect(parseDeviceLine('Device: cpu')).toEqual({
      deviceType: 'cpu',
      deviceIndex: null,
      deviceName: null,
      backend: null
    })
    expect(parseDeviceLine('Device: mps')).toMatchObject({ deviceType: 'mps', deviceName: null })
  })

  it('returns null for non-device lines', () => {
    expect(parseDeviceLine('Total VRAM 24576 MB, total RAM 65461 MB')).toBeNull()
    expect(parseDeviceLine('')).toBeNull()
  })
})

describe('parseVramLine', () => {
  it('parses VRAM/RAM amounts', () => {
    expect(parseVramLine('Total VRAM 24576 MB, total RAM 65461 MB')).toEqual({
      vramMb: 24576,
      ramMb: 65461
    })
    expect(parseVramLine('nope')).toBeNull()
  })
})

describe('createHardwareTap', () => {
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>
  let personProps: Array<Record<string, unknown>>

  beforeEach(() => {
    captured = []
    personProps = []
    vi.spyOn(telemetry, 'emit').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
    })
    vi.spyOn(telemetry, 'registerPersonProperties').mockImplementation((p) => {
      personProps.push(p as Record<string, unknown>)
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('emits a single accelerator_detected for the whole Device run, merging earlier lines', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Set cuda device to: 0\n', 'stdout')
    tap.ingest('Total VRAM 24576 MB, total RAM 65461 MB\n', 'stdout')
    tap.ingest('pytorch version: 2.10.0+cu130\n', 'stdout')
    tap.ingest('xformers version: 0.0.31\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('Device: cuda:1 NVIDIA GeForce RTX 5090 : native\n', 'stdout')
    tap.ingest('Using xformers attention\n', 'stdout')

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({
      installation_id: 'inst-1',
      device_type: 'cuda',
      device_index: 0,
      gpu_model: 'NVIDIA GeForce RTX 4090',
      backend: 'native',
      device_count: 2,
      vram_mb: 24576,
      vram_gb: 24,
      ram_mb: 65461,
      pytorch_version: '2.10.0+cu130',
      xformers_version: '0.0.31',
      cuda_device_set: 0
    })
    expect(accel[0]!.ctx['device_types']).toEqual(['cuda', 'cuda'])
    expect(accel[0]!.ctx['device_indices']).toEqual([0, 1])
    expect(accel[0]!.ctx['gpu_models']).toEqual([
      'NVIDIA GeForce RTX 4090',
      'NVIDIA GeForce RTX 5090'
    ])
    expect(accel[0]!.ctx['device_backends']).toEqual(['native', 'native'])
  })

  it('parses current ComfyUI log lines carrying a colored [LEVEL] prefix', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('\u001b[32m[INFO]\u001b[0m Total VRAM 32607 MB, total RAM 97430 MB\n', 'stdout')
    tap.ingest('\u001b[32m[INFO]\u001b[0m pytorch version: 2.10.0+cu130\n', 'stdout')
    tap.ingest(
      '\u001b[32m[INFO]\u001b[0m Device: cuda:0 NVIDIA GeForce RTX 5090 : cudaMallocAsync\n',
      'stdout'
    )
    tap.ingest('\u001b[32m[INFO]\u001b[0m Using xformers attention\n', 'stdout')

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({
      device_type: 'cuda',
      device_index: 0,
      gpu_model: 'NVIDIA GeForce RTX 5090',
      backend: 'cudaMallocAsync',
      vram_mb: 32607,
      pytorch_version: '2.10.0+cu130'
    })
  })

  it('tags its events with the session kind it was given', () => {
    const tap = createHardwareTap({ installationId: 'inst-1', sessionKind: 'performance_test' })
    tap.ingest(
      '[WARNING] Asset scan error: phase=discovery_stat error_type=permission_denied\n',
      'stderr'
    )

    expect(captured).toEqual([
      expect.objectContaining({
        ctx: expect.objectContaining({ session_kind: 'performance_test' })
      })
    ])
  })

  it('forwards a typed asset scanner error without its raw path', () => {
    const tap = createHardwareTap({ installationId: 'inst-1', release: 'v0.4.0' })
    tap.ingest(
      '[WARNING] Asset scan error: phase=discovery_stat error_type=permission_denied path=/private/user/models/locked.safetensors\n',
      'stderr'
    )
    expect(captured).toHaveLength(0)

    tap.ingest(
      '[WARNING] Asset scan error: phase=discovery_stat error_type=permission_denied\n',
      'stderr'
    )
    tap.ingest(
      '[WARNING] Asset scan error: phase=discovery_stat error_type=permission_denied\n',
      'stderr'
    )

    const errors = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.asset_scan_error'
    )
    expect(errors).toEqual([
      {
        event: 'comfy.platform.comfyui.asset_scan_error',
        ctx: {
          installation_id: 'inst-1',
          variant: null,
          release: 'v0.4.0',
          core_beta_flags: [],
          core_commit: null,
          core_version_label: null,
          session_kind: 'normal',
          scan_phase: 'discovery_stat',
          error_type: 'permission_denied'
        }
      }
    ])
    expect(JSON.stringify(errors)).not.toContain('private')
    expect(JSON.stringify(errors)).not.toContain('locked.safetensors')
  })

  it('restores every model log signal in one array-backed delta', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-18T12:00:00Z'))
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stderr')
    tap.ingest('\u001b[32m[INFO]\u001b[0m Requested to load MiniMaxH3\n', 'stderr')
    tap.ingest('[INFO] Requested to load MiniMaxH3\n', 'stderr')
    tap.ingest(
      '[INFO] Model MiniMaxH3TEModel_ prepared for dynamic VRAM loading. 7671MB Staged.\n',
      'stderr'
    )
    tap.ingest('[INFO] Creating deepclone of MiniMaxH3 for cuda:1.\n', 'stderr')
    tap.flushSummary()

    expect(
      captured.filter((entry) => entry.event === 'comfy.platform.comfyui.accelerator_detected')
    ).toHaveLength(1)
    expect(captured.map((entry) => entry.event)).not.toContain('comfy.platform.comfyui.model_usage')
    const summary = captured.find(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summary?.ctx).toMatchObject({
      installation_id: 'inst-1',
      model_summary_interval_seconds: 3600,
      model_usage_schema_version: 1,
      model_observation_semantics: 'runtime_load_log_v1',
      model_observation_dates: ['2026-08-18', '2026-08-18', '2026-08-18'],
      model_classes: ['MiniMaxH3', 'MiniMaxH3', 'MiniMaxH3TEModel_'],
      model_load_triggers: ['deepclone', 'requested', 'dynamic_prepare'],
      model_target_devices: ['cuda:1', null, null],
      model_load_counts: [1, 2, 1],
      model_usage_truncated: false
    })
  })

  it('flushes non-empty rolling hourly deltas with their UTC observation dates', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-18T23:30:00Z'))
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Requested to load MiniMaxH3\n', 'stderr')

    vi.advanceTimersByTime(30 * 60_000)
    tap.ingest('Requested to load MiniMaxH3\n', 'stderr')
    vi.advanceTimersByTime(30 * 60_000)

    let summaries = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summaries).toHaveLength(1)
    expect(summaries[0]?.ctx).toMatchObject({
      model_observation_dates: ['2026-08-18', '2026-08-19'],
      model_classes: ['MiniMaxH3', 'MiniMaxH3'],
      model_load_counts: [1, 1]
    })

    vi.advanceTimersByTime(60 * 60_000)
    summaries = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summaries).toHaveLength(1)

    tap.ingest('Requested to load Flux\n', 'stderr')
    tap.flushSummary()
    tap.flushSummary()
    summaries = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summaries).toHaveLength(2)
    expect(summaries[1]?.ctx).toMatchObject({
      model_observation_dates: ['2026-08-19'],
      model_classes: ['Flux'],
      model_load_counts: [1]
    })
  })

  it('flushes a trailing model line without leaving its hourly timer armed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-18T12:00:00Z'))
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Requested to load MiniMaxH3', 'stderr')
    tap.flushSummary()

    vi.advanceTimersByTime(60 * 60_000)
    const summaries = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summaries).toHaveLength(1)
    expect(summaries[0]?.ctx).toMatchObject({
      model_observation_dates: ['2026-08-18'],
      model_classes: ['MiniMaxH3'],
      model_load_counts: [1]
    })
  })

  it('continues parsing later complete lines when one telemetry sink throws', () => {
    vi.mocked(telemetry.emit).mockImplementationOnce(() => {
      throw new Error('sink failed')
    })
    const tap = createHardwareTap({ installationId: 'inst-1' })

    tap.ingest(
      'Asset scan error: phase=discovery_stat error_type=os_error\n' +
        'Asset scan error: phase=hashing error_type=permission_denied\n',
      'stderr'
    )

    expect(captured).toContainEqual({
      event: 'comfy.platform.comfyui.asset_scan_error',
      ctx: expect.objectContaining({ scan_phase: 'hashing', error_type: 'permission_denied' })
    })
  })

  it('processes the second pending stream and clears the timer after the first throws', () => {
    vi.useFakeTimers()
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Requested to load Existing\n', 'stdout')
    expect(vi.getTimerCount()).toBe(1)
    tap.ingest('Asset scan error: phase=discovery_stat error_type=os_error', 'stdout')
    tap.ingest('Asset scan error: phase=hashing error_type=permission_denied', 'stderr')
    vi.mocked(telemetry.emit).mockImplementationOnce(() => {
      throw new Error('stdout sink failed')
    })

    tap.flushSummary()

    expect(vi.getTimerCount()).toBe(0)
    expect(captured).toContainEqual({
      event: 'comfy.platform.comfyui.asset_scan_error',
      ctx: expect.objectContaining({ scan_phase: 'hashing', error_type: 'permission_denied' })
    })
  })

  it('attempts the model summary even when the accelerator summary throws', () => {
    vi.useFakeTimers()
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Requested to load Existing\n', 'stdout')
    tap.ingest('Requested to load Pending', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA RTX 4090 : native', 'stderr')
    vi.mocked(telemetry.emit).mockImplementationOnce(() => {
      throw new Error('accelerator sink failed')
    })

    tap.flushSummary()
    vi.advanceTimersByTime(60 * 60_000)

    const summaries = captured.filter(
      (entry) => entry.event === 'comfy.platform.comfyui.model_usage_summary'
    )
    expect(summaries).toHaveLength(1)
    expect(summaries[0]?.ctx).toMatchObject({
      model_classes: ['Existing', 'Pending'],
      model_load_counts: [1, 1]
    })
  })

  it('detects a complete Device line even in an oversized chunk', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    const hugeTail = 'x'.repeat(64 * 1024)
    tap.ingest(
      'Total VRAM 24576 MB, total RAM 65461 MB\n' +
        'Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n' +
        'startup continues\n' +
        hugeTail,
      'stdout'
    )

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({ gpu_model: 'NVIDIA GeForce RTX 4090', vram_mb: 24576 })
  })

  it('promotes the compute GPU to comfyui_* person properties', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Total VRAM 24576 MB, total RAM 65461 MB\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.flushSummary()
    expect(personProps).toContainEqual({
      comfyui_gpu_model: 'NVIDIA GeForce RTX 4090',
      comfyui_gpu_vram_gb: 24,
      comfyui_device_type: 'cuda',
      comfyui_gpu_count: 1
    })
  })

  it('exposes the same accelerator details parsed for telemetry', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Total VRAM 24576 MB, total RAM 65461 MB\n', 'stdout')
    tap.ingest('pytorch version: 2.10.0+cu130\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')

    expect(tap.getAcceleratorInfo()).toEqual({
      deviceType: 'cuda',
      deviceIndex: 0,
      deviceName: 'NVIDIA GeForce RTX 4090',
      backend: 'native',
      devices: [
        {
          deviceType: 'cuda',
          deviceIndex: 0,
          deviceName: 'NVIDIA GeForce RTX 4090',
          backend: 'native'
        }
      ],
      vramMb: 24576,
      ramMb: 65461,
      pytorchVersion: '2.10.0+cu130',
      xformersVersion: null,
      cudaDeviceSet: null
    })
  })

  it('does not attribute a CPU run to the system GPU', () => {
    const tap = createHardwareTap({ installationId: 'inst-1', systemGpuModel: 'NVIDIA RTX 4080' })
    tap.ingest('Device: cpu\n', 'stdout')
    tap.flushSummary()
    expect(tap.getFailureGpuContext()).toEqual({ device_type: 'cpu' })
    expect(personProps).toHaveLength(0)
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({ device_type: 'cpu', gpu_model: null })
  })

  it('keeps the machine model separate when MPS reports no model', () => {
    const tap = createHardwareTap({ installationId: 'inst-1', systemGpuModel: 'Apple M4 Pro' })
    tap.ingest('Device: mps\n', 'stdout')
    expect(tap.getFailureGpuContext()).toMatchObject({
      device_type: 'mps',
      gpu_model: null,
      system_gpu_model: 'Apple M4 Pro'
    })
  })

  it.each(['/private/user/models', 'a'.repeat(129)])(
    'keeps paths and oversized device names out of failure events (%#)',
    (name) => {
      const tap = createHardwareTap({ installationId: 'inst-1', systemGpuModel: name })
      tap.ingest(`Device: cuda:0 ${name}\n`, 'stderr')
      expect(tap.getFailureGpuContext().gpu_model).toBeNull()
      expect(tap.getFailureGpuContext()).not.toHaveProperty('system_gpu_model')
    }
  )

  it('recovers the DirectML GPU name from the separate "Using directml" line', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Using directml with device: AMD Radeon RX 6800\n', 'stdout')
    tap.ingest('Total VRAM 16384 MB, total RAM 32768 MB\n', 'stdout')
    tap.ingest('Device: privateuseone\n', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({
      device_type: 'privateuseone',
      gpu_model: 'AMD Radeon RX 6800'
    })
    expect(tap.getFailureGpuContext()).toMatchObject({
      device_type: 'privateuseone',
      gpu_model: 'AMD Radeon RX 6800'
    })
    expect(personProps).toContainEqual({
      comfyui_gpu_model: 'AMD Radeon RX 6800',
      comfyui_gpu_vram_gb: 16,
      comfyui_device_type: 'privateuseone',
      comfyui_gpu_count: 1
    })
  })

  it('emits non-cuda accelerators (Intel xpu) without requiring a cuda device', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Total VRAM 16384 MB, total RAM 32768 MB\n', 'stdout')
    tap.ingest('Device: xpu:0 Intel(R) Arc(TM) A770 Graphics\n', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({
      device_type: 'xpu',
      device_index: 0,
      gpu_model: 'Intel(R) Arc(TM) A770 Graphics',
      device_count: 1
    })
    expect(personProps).toContainEqual({
      comfyui_gpu_model: 'Intel(R) Arc(TM) A770 Graphics',
      comfyui_gpu_vram_gb: 16,
      comfyui_device_type: 'xpu',
      comfyui_gpu_count: 1
    })
  })

  it('re-emits accelerator_detected after beginBoot (ComfyUI restart in one launch)', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Total VRAM 24576 MB, total RAM 65461 MB\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('startup continues\n', 'stdout')
    expect(
      captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    ).toHaveLength(1)

    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('more logs\n', 'stdout')
    expect(
      captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    ).toHaveLength(1)

    tap.beginBoot()
    tap.ingest('Total VRAM 16384 MB, total RAM 32768 MB\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4080 : native\n', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(2)
    expect(accel[1]!.ctx).toMatchObject({ gpu_model: 'NVIDIA GeForce RTX 4080', vram_mb: 16384 })
  })

  it('handles lines split across chunk boundaries', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Device: cuda:0 NVIDIA GeForce ', 'stdout')
    tap.ingest('RTX 4090 : native\n', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({ gpu_model: 'NVIDIA GeForce RTX 4090' })
  })

  it('keeps stdout and stderr partial lines from splicing together', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Device: cuda:0 NVIDIA GeForce ', 'stdout')
    tap.ingest('some unrelated stderr noise\n', 'stderr')
    tap.ingest('RTX 4090 : native\n', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({ gpu_model: 'NVIDIA GeForce RTX 4090' })
  })

  it('flushes a trailing unterminated Device line on session end', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Total VRAM 24576 MB, total RAM 65461 MB\n', 'stdout')
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native', 'stdout')
    tap.flushSummary()
    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx).toMatchObject({ gpu_model: 'NVIDIA GeForce RTX 4090', vram_mb: 24576 })
  })

  it('stamps the launch-injected core beta flags onto every emitted event', () => {
    const tap = createHardwareTap({
      installationId: 'inst-1',
      coreBetaFlags: ['--enable-assets']
    })
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('Using xformers attention\n', 'stdout')

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel).toHaveLength(1)
    expect(accel[0]!.ctx['core_beta_flags']).toEqual(['--enable-assets'])
  })

  it('reports an empty core beta list when the launch injected nothing', () => {
    const tap = createHardwareTap({ installationId: 'inst-1' })
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('Using xformers attention\n', 'stdout')

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel[0]!.ctx['core_beta_flags']).toEqual([])
  })
  it('stamps the Core commit and version label onto every emitted event', () => {
    const tap = createHardwareTap({
      installationId: 'inst-1',
      coreCommit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
      coreVersionLabel: 'v0.37.0+15'
    })
    tap.ingest('Device: cuda:0 NVIDIA GeForce RTX 4090 : native\n', 'stdout')
    tap.ingest('Using xformers attention\n', 'stdout')

    const accel = captured.filter((c) => c.event === 'comfy.platform.comfyui.accelerator_detected')
    expect(accel[0]!.ctx).toMatchObject({
      core_commit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
      core_version_label: 'v0.37.0+15'
    })
  })
})
