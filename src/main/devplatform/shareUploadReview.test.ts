import { expect, it, vi } from 'vitest'
import { deployModels } from './deployModels'
import { shareUploadReview } from './shareUploadReview'

const inventory = ['vae', 'loras', 'checkpoints'].map((folder, index) => ({
  id: String(index),
  folder,
  name: 'nested/model.safetensors',
  size: 3
}))

function setup() {
  const controller = new AbortController()
  const { signal } = controller
  const shown = Promise.withResolvers<void>()
  const show = vi.fn(() => shown.resolve())
  const review = shareUploadReview(signal, show)
  const createBlob = vi.fn(async () => ({ blobId: 'reused', deduplicated: true }))
  const run = () =>
    deployModels(
      inventory,
      { ids: ['0', '1'] },
      {
        matchNames: async () => [],
        matchHashes: async () => [],
        checkFile: vi.fn(),
        read: async function* () {
          yield Uint8Array.of(1, 2, 3)
        },
        progress: vi.fn(),
        approve: review.approve,
        search: vi.fn(),
        createBlob,
        upload: vi.fn()
      },
      signal
    )
  return { run, controller, review, show, shown: shown.promise, createBlob }
}

it('requests reuse only for the exact folder and nested name confirmed by the user', async () => {
  const { run, review, show, shown, createBlob } = setup()
  const result = run()
  await shown
  expect(show).toHaveBeenCalledWith([
    { name: 'vae/nested/model.safetensors', folder: 'vae', sizeBytes: 3 },
    { name: 'loras/nested/model.safetensors', folder: 'loras', sizeBytes: 3 }
  ])
  expect(createBlob).not.toHaveBeenCalled()
  review.approveUpload(['loras/nested/model.safetensors'])
  expect(() => review.skipUpload()).toThrow('No upload decision')
  expect(await result).toMatchObject({ uploaded: [{ id: '1' }], leftOut: ['0'] })
  expect(createBlob).toHaveBeenCalledOnce()
})

it('rejects missing, repeated or unreviewed names and still lets the user skip', async () => {
  const { run, review, shown, createBlob } = setup()
  expect(() => review.approveUpload([])).toThrow('No upload decision')
  const result = run()
  await shown
  const name = 'vae/nested/model.safetensors'
  for (const names of [undefined, name, [name, name], ['checkpoints/nested/model.safetensors']]) {
    expect(() => review.approveUpload(names)).toThrow('Invalid upload selection')
  }
  review.skipUpload()
  expect(await result).toMatchObject({ uploaded: [], leftOut: ['0', '1'] })
  expect(createBlob).not.toHaveBeenCalled()
})

it('drops pending confirmation on cancellation and refuses a late answer', async () => {
  const { run, review, shown, controller, createBlob } = setup()
  const result = run()
  await shown
  controller.abort(new Error('Cancelled share'))
  expect(() => review.approveUpload(['vae/nested/model.safetensors'])).toThrow('No upload decision')
  await expect(result).rejects.toThrow('Cancelled share')
  expect(createBlob).not.toHaveBeenCalled()
})
