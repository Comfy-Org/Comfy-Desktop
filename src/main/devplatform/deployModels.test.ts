import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { deployModels, modelPickerOptions, unsupportedModelReason } from './deployModels'

const inventory = Array.from({ length: 70 }, (_, index) => ({
  id: String(index),
  folder: 'loras',
  name: 'nested/model-' + index + '.safetensors',
  size: 3
}))

type Jobs = Parameters<typeof deployModels>[2]

function setup() {
  const controller = new AbortController()
  const jobs = {
    searchAvailable: () => false,
    matchNames: vi.fn<Jobs['matchNames']>(async () => []),
    knownSha256: vi.fn<(id: string) => string | undefined>(() => undefined),
    checkFile: vi.fn(async () => {}),
    read: vi.fn(async function* (id: string) {
      yield Uint8Array.of(Number(id), 1, 2)
    }),
    matchHashes: vi.fn(async () => [] as { id: string; sourceUri: string }[]),
    progress: vi.fn(),
    approve: vi.fn<Parameters<typeof deployModels>[2]['approve']>(async () => ({
      action: 'cancel'
    })),
    findUploaded: vi.fn<NonNullable<Jobs['findUploaded']>>(async () => []),
    createBlob: vi.fn<Jobs['createBlob']>(async () => ({ blobId: 'saved', deduplicated: true })),
    upload: vi.fn(async () => {}),
    search: vi.fn<Jobs['search']>(async () => {})
  }
  const run = (ids: string[]) => deployModels(inventory, { ids }, jobs, controller.signal)
  return { controller, jobs, run }
}

describe('local model deployment', () => {
  it('marks incompatible files before lookup and rejects a forced selection', async () => {
    const { jobs, controller } = setup()
    const files = [
      inventory[0]!,
      ...['bad:name.safetensors', 'a'.repeat(201), 'aux/one.safetensors'].map((name, index) => ({
        ...inventory[index + 1]!,
        name
      }))
    ]
    expect(modelPickerOptions(files).map((item) => item.unsupported)).toEqual([
      false,
      true,
      true,
      true
    ])
    await expect(deployModels(files, { ids: ['1'] }, jobs, controller.signal)).rejects.toThrow(
      'Unsupported'
    )
    expect(jobs.matchNames).not.toHaveBeenCalled()
  })

  it('does not blame the folder characters for a Windows device name before a dot', () => {
    expect(unsupportedModelReason({ ...inventory[0]!, name: 'con .old/file.safetensors' })).toBe(
      'other'
    )
  })

  it.each([
    ' leading/file.safetensors',
    'trailing /file.safetensors',
    'con .old/file.safetensors',
    'a\u00a0b/file.safetensors',
    '.hidden',
    '-option',
    ' leading',
    'trailing ',
    'a..b',
    'a\u202eb',
    'a\u00a0b',
    'a\nb',
    '模'.repeat(67)
  ])('keeps %s out of the model picker selection', (name) => {
    expect(modelPickerOptions([{ ...inventory[0]!, name }])[0]?.unsupported).toBe(true)
  })

  it('takes spaces in a subfolder and refuses them in the top folder', () => {
    const file = { ...inventory[0]!, name: 'my best loras/SDXL 1.0/file.safetensors' }
    const options = modelPickerOptions([file, { ...file, folder: 'my loras' }])
    expect(options.map(({ unsupported }) => unsupported)).toEqual([false, true])
  })

  it('saves a model under its folder with spaces unchanged', async () => {
    const { jobs, controller } = setup()
    const file = { ...inventory[0]!, name: 'my best loras/file.safetensors' }
    jobs.findUploaded.mockResolvedValue([{ id: '0', blobId: 'saved' }])
    const result = await deployModels([file], { ids: ['0'] }, jobs, controller.signal)
    expect(result?.resolvedModels).toEqual([
      { type: `${file.folder}/my best loras`, filename: 'file.safetensors', blobId: 'saved' }
    ])
  })

  it('rejects excess choices and duplicate destinations before sending a filename', async () => {
    const { jobs, controller } = setup()
    const selection = { ids: ['0', '1'] }
    await expect(
      deployModels(inventory, selection, { ...jobs, maxModels: 1 }, controller.signal)
    ).rejects.toThrow('Too many')
    await expect(
      deployModels(
        [inventory[0]!, { ...inventory[0]!, id: '1' }],
        selection,
        jobs,
        controller.signal
      )
    ).rejects.toThrow('same destination')
    expect(jobs.matchNames).not.toHaveBeenCalled()
    expect(jobs.read).not.toHaveBeenCalled()
  })

  it('reads only selected name misses and requests approval only for hash misses', async () => {
    const { jobs, run } = setup()
    jobs.knownSha256.mockImplementation((id) => (id === '0' ? 'a'.repeat(64) : undefined))
    jobs.matchNames.mockResolvedValue([
      { id: '0', sourceUri: 'https://example.invalid/a', sha256: 'a'.repeat(64), sizeBytes: 3 }
    ])
    jobs.matchHashes.mockResolvedValue([{ id: '1', sourceUri: 'https://example.invalid/b' }])
    expect(await run(['0', '1', '2'])).toBeNull()
    expect(jobs.read.mock.calls.map(([id]) => id)).toEqual(['1', '2'])
    expect(jobs.matchHashes).toHaveBeenCalledWith(
      [1, 2].map((index) => ({
        ...inventory[index],
        name: 'model-' + index + '.safetensors',
        sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
      }))
    )
    expect(jobs.approve).toHaveBeenCalledWith([inventory[2]], {
      attemptedNames: [],
      remaining: 0,
      beforeUpload: 'idle'
    })
    expect(jobs.createBlob).not.toHaveBeenCalled()
    expect(jobs.search).not.toHaveBeenCalled()
  })

  it('keeps a verified name match local and strips nested paths from requests', async () => {
    const { jobs, run } = setup()
    const sha256 = createHash('sha256')
      .update(Uint8Array.of(0, 1, 2))
      .digest('hex')
    jobs.matchNames.mockResolvedValue([
      { id: '0', sourceUri: 'https://example.invalid/exact', sha256, sizeBytes: 3 }
    ])
    const result = await run(['0'])
    expect(jobs.matchNames).toHaveBeenCalledWith([{ id: '0', name: 'model-0.safetensors' }])
    expect(result?.matches).toEqual([
      { id: '0', sourceUri: 'https://example.invalid/exact', sha256 }
    ])
    expect(result?.resolvedModels).toEqual([
      {
        type: 'loras/nested',
        filename: 'model-0.safetensors',
        sourceUri: 'https://example.invalid/exact',
        sha256
      }
    ])
    expect(jobs.matchHashes).not.toHaveBeenCalled()
    expect(jobs.approve).not.toHaveBeenCalled()
  })

  it('keeps a same-name candidate unresolved if the size or fingerprint differs', async () => {
    const { jobs, run } = setup()
    const sha256 = createHash('sha256')
      .update(Uint8Array.of(0, 1, 2))
      .digest('hex')
    jobs.matchNames.mockResolvedValue([
      { id: '0', sourceUri: 'https://example.invalid/size', sha256, sizeBytes: 4 },
      { id: '1', sourceUri: 'https://example.invalid/digest', sha256, sizeBytes: 3 }
    ])
    await run(['0', '1'])
    expect(jobs.approve).toHaveBeenCalledWith(inventory.slice(0, 2), expect.anything())
    expect(jobs.createBlob).not.toHaveBeenCalled()
  })

  it('reuses the approved file and uploads only the other approved file after searching', async () => {
    const { jobs, run } = setup()
    jobs.searchAvailable = () => true
    jobs.approve.mockResolvedValue({
      action: 'continue',
      uploadIds: ['0', '1']
    })
    jobs.createBlob
      .mockResolvedValueOnce({ blobId: 'saved', deduplicated: true })
      .mockResolvedValueOnce({
        blobId: 'new',
        deduplicated: false,
        parts: []
      })

    const result = await run(inventory.map((file) => file.id))
    expect(jobs.matchNames).toHaveBeenCalledTimes(3)
    expect(jobs.matchHashes).toHaveBeenCalledTimes(3)
    expect(jobs.createBlob).toHaveBeenCalledTimes(2)
    expect(jobs.createBlob).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'model-0.safetensors',
        reuse: true,
        sizeBytes: 3,
        kind: 'model'
      })
    )
    expect(jobs.upload).toHaveBeenCalledOnce()
    expect(result?.uploaded).toEqual([
      { id: '0', blobId: 'saved' },
      { id: '1', blobId: 'new' }
    ])
    expect(jobs.search).toHaveBeenCalledBefore(jobs.approve)
    expect(jobs.search).toHaveBeenCalledExactlyOnceWith(
      inventory.slice(0, 12).map((file) => file.name.slice(7)),
      expect.any(AbortSignal)
    )
    expect(result?.leftOut).toHaveLength(68)
  })

  it('does nothing on an empty selection and rejects an unselected upload', async () => {
    const { jobs, run } = setup()
    await run([])
    expect(jobs.matchNames).not.toHaveBeenCalled()
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['1'] })
    await expect(run(['0'])).rejects.toThrow('selection changed')
    expect(jobs.createBlob).not.toHaveBeenCalled()
    expect(jobs.search).not.toHaveBeenCalled()
  })

  it('does not search or upload if search is off and upload is declined', async () => {
    const { jobs, run } = setup()
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
    const result = await run(['0'])
    expect(result?.leftOut).toEqual(['0'])
    expect(jobs.createBlob).not.toHaveBeenCalled()
    expect(jobs.search).not.toHaveBeenCalled()
  })

  it('neither asks for nor uploads a file the workspace already has', async () => {
    const { jobs, run } = setup()
    jobs.searchAvailable = () => true
    jobs.findUploaded.mockResolvedValue([{ id: '0', blobId: 'earlier' }])
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['1'] })
    const result = await run(['0', '1'])
    expect(jobs.approve).toHaveBeenCalledWith([inventory[1]], expect.anything())
    expect(jobs.search).toHaveBeenCalledWith(['model-1.safetensors'], expect.anything())
    expect(jobs.createBlob).toHaveBeenCalledOnce()
    expect(result?.uploaded).toEqual([
      { id: '0', blobId: 'earlier' },
      { id: '1', blobId: 'saved' }
    ])
    expect(result?.resolvedModels).toHaveLength(2)
  })

  it.each([true, false])(
    'shows a file the workspace already has as found when online search is available: %s',
    async (searchable) => {
      const { jobs, controller } = setup()
      const onCheck = vi.fn<NonNullable<Jobs['onCheck']>>()
      jobs.searchAvailable = () => searchable
      jobs.findUploaded.mockResolvedValue([{ id: '0', blobId: 'earlier' }])
      await deployModels(inventory, { ids: ['0'] }, { ...jobs, onCheck }, controller.signal)
      const checks = onCheck.mock.calls.map(([check]) => check)
      expect(checks.at(-1)).toEqual({
        pass: 'fingerprint',
        name: 'loras/nested/model-0.safetensors',
        result: 'verified',
        settled: true
      })
      expect(checks.filter(({ result }) => result === 'verified')).toHaveLength(1)
    }
  )

  it('skips the upload question when the workspace already has every file', async () => {
    const { jobs, run } = setup()
    jobs.findUploaded.mockResolvedValue([{ id: '0', blobId: 'earlier' }])
    const result = await run(['0'])
    expect(jobs.approve).not.toHaveBeenCalled()
    expect(result?.resolvedModels).toEqual([
      { type: 'loras/nested', filename: 'model-0.safetensors', blobId: 'earlier' }
    ])
  })

  it('does not turn a failed upload into consent for an online search', async () => {
    const { jobs, run } = setup()
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['0'] })
    jobs.createBlob.mockRejectedValue(new Error('Offline'))
    await expect(run(['0', '1'])).rejects.toThrow('Offline')
    expect(jobs.search).not.toHaveBeenCalled()
  })

  it('checks the approved file again before attempting upload reuse', async () => {
    const { jobs, run } = setup()
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['0'] })
    jobs.checkFile.mockRejectedValueOnce(new Error('File replaced'))
    await expect(run(['0', '1'])).rejects.toThrow('File replaced')
    expect(jobs.checkFile).toHaveBeenCalledWith('0', expect.any(AbortSignal))
    expect(jobs.createBlob).not.toHaveBeenCalled()
    expect(jobs.upload).not.toHaveBeenCalled()
  })

  it('stops on cancellation during approval', async () => {
    const { jobs, run, controller } = setup()
    jobs.approve.mockImplementation(async () => {
      controller.abort()
      return { action: 'continue', uploadIds: ['0'] }
    })
    await expect(run(['0', '1'])).rejects.toMatchObject({ name: 'AbortError' })
    expect(jobs.createBlob).not.toHaveBeenCalled()
    expect(jobs.search).not.toHaveBeenCalled()
  })
})

function setupSearch(sizes: number[]) {
  const { controller, jobs } = setup()
  const skip = new AbortController()
  const files = sizes.map((size, index) => ({
    id: String(index),
    folder: 'loras',
    name: 'local/file-' + index,
    size
  }))
  jobs.read.mockImplementation(async function* (id) {
    yield new Uint8Array(files[Number(id)]!.size).fill(Number(id))
  })
  const run = (online = true) =>
    deployModels(
      files,
      { ids: files.map((file) => file.id) },
      { ...jobs, searchAvailable: () => online, skipSearch: skip.signal },
      controller.signal
    )
  return { controller, jobs, files, run, skip }
}

describe('search before uploading large models', () => {
  it('keeps original upload names and searches only eligible misses', async () => {
    const names = [
      'lcm sdxl.safetensors',
      'epicrealism (1).safetensors',
      'Anything-V3.2++.safetensors',
      '画 [LoRA].safetensors',
      'placeholder.pt',
      'None.pt',
      'simple.pt'
    ]
    const { jobs, run, files } = setupSearch(names.map(() => 3))
    for (const file of files) file.name = 'local/' + names[Number(file.id)]
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: files.map((file) => file.id) })
    const result = await run()
    expect(jobs.matchNames).toHaveBeenCalledWith(
      names.map((name, index) => ({ id: String(index), name }))
    )
    expect(jobs.search).toHaveBeenCalledExactlyOnceWith(['simple.pt'], expect.any(AbortSignal))
    expect(result?.resolvedModels.map((model) => model.filename)).toEqual(names)
  })

  it('searches the largest misses first, then checks the local hashes before offering uploads', async () => {
    const { jobs, run, files } = setupSearch([5, 4, 7, 9, 12])
    const known = { id: '4', sourceUri: 'https://example.invalid/known' }
    const found = { id: '2', sourceUri: 'https://example.invalid/exact' }
    jobs.matchNames.mockResolvedValue([
      {
        ...known,
        sha256: createHash('sha256').update(new Uint8Array(12).fill(4)).digest('hex'),
        sizeBytes: 12
      }
    ])
    jobs.matchHashes
      .mockResolvedValueOnce([{ id: '3', sourceUri: 'https://example.invalid/hash' }])
      .mockResolvedValueOnce([found])
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['0'] })
    const result = await run()
    expect(jobs.search).toHaveBeenNthCalledWith(
      1,
      ['file-2', 'file-0', 'file-1'],
      expect.any(AbortSignal)
    )
    expect(jobs.matchHashes).toHaveBeenNthCalledWith(2, [
      expect.objectContaining({ id: '0' }),
      expect.objectContaining({ id: '1' }),
      expect.objectContaining({ id: '2' })
    ])
    expect(jobs.approve).toHaveBeenCalledWith([files[0], files[1]], {
      attemptedNames: ['file-2', 'file-0', 'file-1'],
      remaining: 9,
      beforeUpload: 'finished'
    })
    expect(jobs.search.mock.invocationCallOrder[0]).toBeLessThan(
      jobs.approve.mock.invocationCallOrder[0]!
    )
    expect(jobs.search).toHaveBeenCalledOnce()
    expect(result?.matches).toContainEqual(expect.objectContaining(found))
    expect(result?.leftOut).toEqual(['1'])
    expect(result?.uploaded).toEqual([{ id: '0', blobId: 'saved' }])
  })

  it('honors unavailable search and uses spare slots for small files', async () => {
    const { jobs, run } = setupSearch([5])
    await run(false)
    expect(jobs.search).not.toHaveBeenCalled()
    const small = setupSearch([4])
    await small.run()
    expect(small.jobs.search).toHaveBeenCalledOnce()
  })

  it('deduplicates filenames and shares the twelve-name cap before upload review', async () => {
    const { jobs, files, run } = setupSearch([5, 6, 7, ...Array<number>(15).fill(4)])
    files[1]!.name = 'other/file-0'
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
    await run()
    const names = jobs.search.mock.calls.flatMap(([batch]) => batch)
    expect(names).toEqual(['file-2', 'file-0', ...files.slice(3, 13).map((f) => f.name.slice(6))])
  })

  it('keeps a same-name file in the prompt when only the other copy matches', async () => {
    const { jobs, files, run } = setupSearch([8, 8])
    files[1]!.name = 'private\\file-0'
    jobs.matchHashes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: '1', sourceUri: 'https://example.invalid/second' }])
    await run()
    expect(jobs.search).toHaveBeenCalledExactlyOnceWith(['file-0'], expect.any(AbortSignal))
    expect(jobs.approve).toHaveBeenCalledWith([files[0]], {
      attemptedNames: ['file-0'],
      remaining: 11,
      beforeUpload: 'finished'
    })
  })

  it('keeps an approved workspace copy when the online search fails', async () => {
    const { jobs, run } = setupSearch([3, 4])
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: ['0'] })
    jobs.search.mockRejectedValue(new Error('Offline'))
    expect(await run()).toMatchObject({
      uploaded: [{ id: '0', blobId: 'saved' }],
      leftOut: ['1'],
      search: 'failed'
    })
  })

  it('uses no more than twelve early searches and never repeats a miss', async () => {
    const { jobs, run } = setupSearch(Array<number>(14).fill(5))
    jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
    await run()
    expect(jobs.search).toHaveBeenCalledOnce()
    expect(jobs.search.mock.calls[0]?.[0]).toHaveLength(12)
  })

  it('bypasses the upload prompt only when the new source matches the fingerprint', async () => {
    const { jobs, run } = setupSearch([5])
    jobs.matchHashes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: '0', sourceUri: 'https://example.invalid/verified' }])
    const result = await run()
    expect(result?.matches).toHaveLength(1)
    expect(jobs.approve).not.toHaveBeenCalled()
    expect(jobs.createBlob).not.toHaveBeenCalled()
  })

  it('skips a pending search without approving a transfer or accepting late results', async () => {
    const { jobs, run, skip, files } = setupSearch([5])
    const pending = Promise.withResolvers<void>()
    jobs.search.mockImplementation(async () => {
      skip.abort()
      await pending.promise
    })
    await run()
    expect(jobs.search.mock.calls[0]?.[1].aborted).toBe(true)
    expect(jobs.approve).toHaveBeenCalledWith(files, {
      attemptedNames: ['file-0'],
      remaining: 11,
      beforeUpload: 'skipped'
    })
    pending.resolve()
    await pending.promise
    expect(jobs.matchHashes).toHaveBeenCalledOnce()
    expect(jobs.createBlob).not.toHaveBeenCalled()
  })

  it('keeps the upload optional if the search fails', async () => {
    const { jobs, run, files } = setupSearch([5])
    jobs.search.mockRejectedValue(new Error('Offline'))
    await run()
    expect(jobs.approve).toHaveBeenCalledWith(
      files,
      expect.objectContaining({ beforeUpload: 'failed' })
    )
    expect(jobs.createBlob).not.toHaveBeenCalled()
  })

  it('cancels the whole flow when the parent stops during search', async () => {
    const { jobs, run, controller } = setupSearch([5])
    jobs.search.mockImplementation(async () => controller.abort())
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' })
    expect(jobs.approve).not.toHaveBeenCalled()
    expect(jobs.createBlob).not.toHaveBeenCalled()
  })
})

it('does not retry a failed search or start another after an upload is skipped', async () => {
  const { jobs, run } = setupSearch([8, 4])
  jobs.search.mockRejectedValue(new Error('Offline'))
  jobs.approve.mockResolvedValue({ action: 'continue', uploadIds: [] })
  const result = await run()
  expect(jobs.search).toHaveBeenCalledExactlyOnceWith(['file-0', 'file-1'], expect.any(AbortSignal))
  expect(jobs.createBlob).not.toHaveBeenCalled()
  expect(result?.leftOut).toEqual(['0', '1'])
})
