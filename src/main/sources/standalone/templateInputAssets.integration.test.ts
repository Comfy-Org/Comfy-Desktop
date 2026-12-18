import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InstallationRecord } from '../../installations'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  }
}))

const download = vi.fn(async (_url: string, destPath: string) => {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true })
  await fs.promises.writeFile(destPath, 'bytes')
  await fs.promises.rm(`${destPath}.dl-meta`, { force: true })
})

vi.mock('../../lib/download', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  download: (...args: unknown[]) => download(...(args as [string, string]))
}))

const { downloadTemplateInputAssets, resolveInputDir, resolveTemplateInputAssetAvailability } =
  await import('./templateInputAssets')

const ASSET = 'subject.png'
const workflow = { nodes: [{ type: 'LoadImage', widgets_values: [ASSET] }] }

let installPath: string
const log = () => {}

function installation(): InstallationRecord {
  return { id: 'inst-test', installPath, useSharedInput: false } as InstallationRecord
}

function availability(name: string) {
  return resolveTemplateInputAssetAvailability(installation(), [name]).then(([entry]) => entry)
}

beforeEach(() => {
  download.mockClear()
  installPath = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-input-contract-'))
})

afterEach(() => {
  fs.rmSync(installPath, { recursive: true, force: true })
})

describe('a downloaded template input asset', () => {
  it('lands where the availability reader looks for it', async () => {
    expect(await availability(ASSET)).toEqual({
      filename: ASSET,
      status: 'missing'
    })

    const placed = await downloadTemplateInputAssets(installation(), workflow, log)

    expect(placed).toEqual([{ filename: ASSET, result: 'downloaded' }])
    expect(await availability(ASSET)).toEqual({
      filename: ASSET,
      status: 'present'
    })
  })

  it('is not fetched again when it is already there', async () => {
    await downloadTemplateInputAssets(installation(), workflow, log)
    download.mockClear()

    const placed = await downloadTemplateInputAssets(installation(), workflow, log)

    expect(placed).toEqual([{ filename: ASSET, result: 'present' }])
    expect(download).not.toHaveBeenCalled()
  })

  it('counts a download that was cut off as missing, and fetches it again', async () => {
    const inputDir = resolveInputDir(installation())
    await fs.promises.mkdir(inputDir, { recursive: true })
    await fs.promises.writeFile(path.join(inputDir, ASSET), 'by')
    await fs.promises.writeFile(path.join(inputDir, `${ASSET}.dl-meta`), '{}')

    expect(await availability(ASSET)).toEqual({ filename: ASSET, status: 'missing' })

    const placed = await downloadTemplateInputAssets(installation(), workflow, log)

    expect(placed).toEqual([{ filename: ASSET, result: 'downloaded' }])
    expect(download).toHaveBeenCalledOnce()
  })

  it('is fetched once when two launches ask for the same file at the same time', async () => {
    let finish: () => void = () => {}
    const finished = new Promise<void>((resolve) => (finish = resolve))
    download.mockImplementationOnce(async (_url: string, destPath: string) => {
      await fs.promises.writeFile(destPath, 'by')
      await fs.promises.writeFile(`${destPath}.dl-meta`, '{}')
      await finished
      await fs.promises.writeFile(destPath, 'bytes')
      await fs.promises.rm(`${destPath}.dl-meta`)
    })

    const first = downloadTemplateInputAssets(installation(), workflow, log)
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    const secondSignal = new AbortController().signal
    const secondChecked = vi.spyOn(secondSignal, 'aborted', 'get')
    const second = downloadTemplateInputAssets(installation(), workflow, log, secondSignal)
    const secondHasJoined = (): void =>
      expect(secondChecked.mock.calls.length).toBeGreaterThanOrEqual(2)
    await vi.waitFor(secondHasJoined)
    finish()

    expect(await Promise.all([first, second])).toEqual([
      [{ filename: ASSET, result: 'downloaded' }],
      [{ filename: ASSET, result: 'downloaded' }]
    ])
    expect(download).toHaveBeenCalledOnce()
    expect(
      await fs.promises.readFile(path.join(resolveInputDir(installation()), ASSET), 'utf8')
    ).toBe('bytes')
    expect(await availability(ASSET)).toEqual({ filename: ASSET, status: 'present' })
  })

  it('is fetched by the second launch when the first one is cancelled', async () => {
    let cancelled: () => void = () => {}
    const cancelling = new Promise<void>((resolve) => (cancelled = resolve))
    download.mockImplementationOnce(async (_url: string, destPath: string) => {
      await fs.promises.writeFile(destPath, 'by')
      await fs.promises.writeFile(`${destPath}.dl-meta`, '{}')
      await cancelling
      throw new Error('Download cancelled')
    })
    const controller = new AbortController()

    const first = downloadTemplateInputAssets(installation(), workflow, log, controller.signal)
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    const second = downloadTemplateInputAssets(installation(), workflow, log)
    controller.abort()
    cancelled()

    expect(await first).toEqual([])
    expect(await second).toEqual([{ filename: ASSET, result: 'downloaded' }])
    expect(download).toHaveBeenCalledTimes(2)
    expect(await availability(ASSET)).toEqual({ filename: ASSET, status: 'present' })
  })

  it('lets a cancelled launch stop at once while the launch it joined keeps downloading', async () => {
    let finish: () => void = () => {}
    const finished = new Promise<void>((resolve) => (finish = resolve))
    download.mockImplementationOnce(async (_url: string, destPath: string) => {
      await fs.promises.writeFile(destPath, 'by')
      await fs.promises.writeFile(`${destPath}.dl-meta`, '{}')
      await finished
      await fs.promises.writeFile(destPath, 'bytes')
      await fs.promises.rm(`${destPath}.dl-meta`)
    })
    const controller = new AbortController()
    const secondChecked = vi.spyOn(controller.signal, 'aborted', 'get')

    const first = downloadTemplateInputAssets(installation(), workflow, log)
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    const second = downloadTemplateInputAssets(installation(), workflow, log, controller.signal)
    await vi.waitFor(() => expect(secondChecked).toHaveBeenCalled())
    controller.abort()

    expect(await second).toEqual([])
    finish()
    expect(await first).toEqual([{ filename: ASSET, result: 'downloaded' }])
    expect(download).toHaveBeenCalledOnce()
    expect(
      await fs.promises.readFile(path.join(resolveInputDir(installation()), ASSET), 'utf8')
    ).toBe('bytes')
    expect(await availability(ASSET)).toEqual({ filename: ASSET, status: 'present' })
  })

  it('says which files could not be fetched, telling a file the repository lacks from a failed fetch', async () => {
    download
      .mockRejectedValueOnce(new Error('Download failed: HTTP 404'))
      .mockRejectedValueOnce(new Error('Download failed: HTTP 503'))
    const both = {
      nodes: [
        { type: 'LoadImage', widgets_values: ['gone.png'] },
        { type: 'LoadImage', widgets_values: [ASSET] }
      ]
    }

    expect(await downloadTemplateInputAssets(installation(), both, log)).toEqual([
      { filename: 'gone.png', result: 'not-found' },
      { filename: ASSET, result: 'failed' }
    ])
  })

  it('answers nothing for a name that escapes the input directory', async () => {
    await expect(
      resolveTemplateInputAssetAvailability(installation(), [
        '../escaped.png',
        'nested/subject.png'
      ])
    ).resolves.toEqual([])
  })
})
