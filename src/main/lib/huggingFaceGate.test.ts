import { describe, expect, it } from 'vitest'
import {
  gatedRepoUrl,
  huggingFaceFileListing,
  huggingFaceRepoUrl,
  isGatedDownloadError,
  isTrustedHuggingFaceUrl,
  refusedDownloadMessage
} from './huggingFaceGate'

const KLEIN =
  'https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy/resolve/main/split_files/vae/flux3_vae.safetensors'
const KLEIN_REPO = 'https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy'

describe('isTrustedHuggingFaceUrl', () => {
  it('trusts only the HTTPS huggingface.co origin', () => {
    expect(isTrustedHuggingFaceUrl(KLEIN)).toBe(true)
    for (const url of [
      'http://huggingface.co/o/r/resolve/main/m.safetensors',
      'https://huggingface.co.example.test/o/r/resolve/main/m.safetensors',
      'https://cdn-lfs.huggingface.co/o/r/m.safetensors',
      'https://huggingface.co:8443/o/r/resolve/main/m.safetensors',
      'not a url'
    ]) {
      expect(isTrustedHuggingFaceUrl(url), url).toBe(false)
    }
  })
})

describe('huggingFaceRepoUrl', () => {
  it('turns a model file URL into its repository page', () => {
    expect(huggingFaceRepoUrl(KLEIN)).toBe(KLEIN_REPO)
    expect(huggingFaceRepoUrl(`${KLEIN_REPO}/blob/main/README.md`)).toBe(KLEIN_REPO)
  })

  it('answers nothing for a URL that is not a model file on huggingface.co', () => {
    for (const url of [
      'https://huggingface.co/datasets/o/r/resolve/main/data.parquet',
      'https://huggingface.co/spaces/o/app',
      'https://huggingface.co/o/r',
      'https://example.com/o/r/resolve/main/m.safetensors'
    ]) {
      expect(huggingFaceRepoUrl(url), url).toBeNull()
    }
  })
})

describe('huggingFaceFileListing', () => {
  it('points a model file at the public file list of its folder', () => {
    expect(huggingFaceFileListing(KLEIN)).toEqual({
      url: 'https://huggingface.co/api/models/black-forest-labs/flux-3-image-klein-comfy/tree/main/split_files/vae',
      path: 'split_files/vae/flux3_vae.safetensors'
    })
  })

  it('lists the repository root for a file at the top, and reads an encoded name', () => {
    expect(
      huggingFaceFileListing(
        'https://huggingface.co/o/r/resolve/v1/my%20model.safetensors?download=true'
      )
    ).toEqual({
      url: 'https://huggingface.co/api/models/o/r/tree/v1',
      path: 'my model.safetensors'
    })
  })

  it('answers nothing for a URL that is not a downloadable file on huggingface.co', () => {
    for (const url of [
      'https://huggingface.co/o/r',
      'https://huggingface.co/o/r/blob/main/m.safetensors',
      'https://huggingface.co/o/r/resolve/main',
      'https://huggingface.co/o/r/resolve/main/bad%zz.safetensors',
      'https://cdn.example.test/o/r/resolve/main/m.safetensors'
    ]) {
      expect(huggingFaceFileListing(url), url).toBeNull()
    }
  })
})

describe('gatedRepoUrl', () => {
  it.each([401, 403, 451])(
    'reads HTTP %i with the GatedRepo error code as gated, like ComfyUI does',
    (status) => {
      expect(gatedRepoUrl(KLEIN, status, 'GatedRepo')).toBe(KLEIN_REPO)
    }
  )

  it('needs both a gated status and the GatedRepo error code', () => {
    expect(gatedRepoUrl(KLEIN, 200, 'GatedRepo')).toBeNull()
    expect(gatedRepoUrl(KLEIN, 404, 'GatedRepo')).toBeNull()
    expect(gatedRepoUrl(KLEIN, 401, 'RepoNotFound')).toBeNull()
    expect(gatedRepoUrl(KLEIN, 401, undefined)).toBeNull()
  })

  it('never calls a file gated off huggingface.co', () => {
    expect(
      gatedRepoUrl('https://example.com/o/r/resolve/main/m.safetensors', 401, 'GatedRepo')
    ).toBeNull()
  })
})

describe('refusedDownloadMessage', () => {
  it.each([401, 403])(
    'says a Hugging Face model is gated and how to get it for HTTP %i with GatedRepo',
    (status) => {
      const message = refusedDownloadMessage(KLEIN, status, 'GatedRepo')
      expect(message).toBe(
        `Download failed: this model is gated on Hugging Face (HTTP ${status}). Sign in to Hugging Face and accept its license, then try again.`
      )
      expect(isGatedDownloadError(message)).toBe(true)
    }
  )

  it.each([
    [401, 'RepoNotFound'],
    [403, 'RepoNotFound'],
    [401, undefined],
    [403, undefined]
  ])(
    'keeps the plain HTTP failure for a Hugging Face HTTP %i refusal with error code %s',
    (status, errorCode) => {
      const message = refusedDownloadMessage(KLEIN, status, errorCode)
      expect(message).toBe(`Download failed: HTTP ${status}`)
      expect(isGatedDownloadError(message)).toBe(false)
    }
  )

  it('keeps the plain HTTP failure for other statuses and other hosts', () => {
    const elsewhere = 'https://example.com/o/r/resolve/main/m.safetensors'
    expect(refusedDownloadMessage(KLEIN, 503, 'GatedRepo')).toBe('Download failed: HTTP 503')
    expect(refusedDownloadMessage(elsewhere, 401, 'GatedRepo')).toBe('Download failed: HTTP 401')
    expect(isGatedDownloadError('Download failed: HTTP 401')).toBe(false)
  })
})
