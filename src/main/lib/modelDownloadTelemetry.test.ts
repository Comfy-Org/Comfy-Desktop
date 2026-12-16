import { beforeEach, describe, expect, it, vi } from 'vitest'

const capture = vi.fn()

vi.mock('./telemetry', () => ({
  capture: (event: string, properties: Record<string, unknown>) => capture(event, properties)
}))

import { ModelDownloadTelemetry } from './modelDownloadTelemetry'

function newTelemetry(): ModelDownloadTelemetry {
  return new ModelDownloadTelemetry({
    url: 'https://huggingface.co/org/repo/resolve/main/model.safetensors',
    source: 'template',
    filename: 'model.safetensors',
    directory: 'diffusion_models',
    installationId: 'install-1'
  })
}

beforeEach(() => {
  capture.mockReset()
})

describe('sparse staging property', () => {
  it('says whether the staging file was marked sparse', () => {
    const telemetry = newTelemetry()
    telemetry.report({ status: 'downloading' })
    telemetry.noteSparseStaging(false)
    telemetry.report({ status: 'cancelled' })
    expect(capture).toHaveBeenLastCalledWith(
      'comfy.platform.model_download.result',
      expect.objectContaining({ result: 'cancelled', sparse_staging: false })
    )
  })

  it('leaves the property out when no sparse step ran', () => {
    const telemetry = newTelemetry()
    telemetry.report({ status: 'downloading' })
    telemetry.report({ status: 'completed', receivedBytes: 10, totalBytes: 10 })
    expect(capture.mock.calls.at(-1)?.[1]).not.toHaveProperty('sparse_staging')
  })
})
