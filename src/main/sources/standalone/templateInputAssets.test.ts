import fs from 'fs'
import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/userdata' },
  ipcMain: { handle: vi.fn() }
}))

const loadTemplateJson = vi.fn()
vi.mock('./templateModels', () => ({
  loadTemplateJson: (...a: unknown[]) => loadTemplateJson(...a)
}))

const getInstallation = vi.fn()
vi.mock('../../installations', () => ({
  get: (...a: unknown[]) => getInstallation(...a)
}))

import type * as DownloadModule from '../../lib/download'

const downloadMock = vi.hoisted(() => vi.fn())
vi.mock('../../lib/download', async (importOriginal) => {
  const orig = await importOriginal<typeof DownloadModule>()
  return { ...orig, download: downloadMock }
})

import os from 'os'
import path from 'path'
import {
  downloadTemplateInputAssets,
  missingInputFiles,
  resolveInputDir,
  resolveTemplateInputAssetAvailability,
  resolveTemplateInputAssetSnapshot,
  resolveTemplateInputAssetsFromJson,
  type TemplateInputAsset
} from './templateInputAssets'
import { TEMPLATE_INPUT_BASE } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import type { InstallationRecord } from '../../installations'

const inst = { id: 'i1' } as unknown as InstallationRecord

let snapshotSeq = 0
async function freshSnapshot(): Promise<TemplateInputAsset[]> {
  const assets = await resolveTemplateInputAssetSnapshot(inst, `fresh-${++snapshotSeq}`)
  if (assets === null) throw new Error('the template workflow did not resolve')
  return assets
}

const loadNode = (type: string, filename: unknown) => ({ type, widgets_values: [filename] })

beforeEach(() => loadTemplateJson.mockReset())

describe('resolveTemplateInputAssetSnapshot', () => {
  it('derives trusted preview metadata from a declared LoadImage input', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [loadNode('LoadImage', 'white-hotel-on-rocky-island.png')]
    })
    const assets = await freshSnapshot()
    expect(assets).toEqual([
      {
        assetId: 'white-hotel-on-rocky-island.png',
        filename: 'white-hotel-on-rocky-island.png',
        mediaType: 'image',
        previewUrl: `${TEMPLATE_INPUT_BASE}/white-hotel-on-rocky-island.png`,
        url: `${TEMPLATE_INPUT_BASE}/white-hotel-on-rocky-island.png`
      }
    ])
  })

  it('scans nodes inside subgraph definitions', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [],
      definitions: { subgraphs: [{ nodes: [loadNode('LoadImage', 'subject.png')] }] }
    })
    const assets = await freshSnapshot()
    expect(assets.map((a) => a.filename)).toEqual(['subject.png'])
  })

  it('covers video and audio loaders, not just images', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [loadNode('LoadVideo', 'clip.mp4'), loadNode('LoadAudio', 'voice.mp3')]
    })
    expect(await freshSnapshot()).toMatchObject([
      { filename: 'clip.mp4', mediaType: 'video' },
      { filename: 'voice.mp3', mediaType: 'audio' }
    ])
  })

  it('uses the safe filename extension when a loader type and media disagree', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [
        loadNode('LoadImage', 'clip.mp4'),
        loadNode('LoadVideo', 'still.webp'),
        loadNode('LoadAudio', 'voice.wav')
      ]
    })

    expect(await freshSnapshot()).toMatchObject([
      { filename: 'clip.mp4', mediaType: 'video' },
      { filename: 'still.webp', mediaType: 'image' },
      { filename: 'voice.wav', mediaType: 'audio' }
    ])
  })

  it('de-duplicates a filename referenced by multiple nodes', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [loadNode('LoadImage', 'dup.png'), loadNode('LoadImage', 'dup.png')]
    })
    expect(await freshSnapshot()).toHaveLength(1)
  })

  it('rejects path-traversal and absolute names', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [
        loadNode('LoadImage', '../escape.png'),
        loadNode('LoadImage', 'sub/dir.png'),
        loadNode('LoadImage', 'C:\\evil.png')
      ]
    })
    expect(await freshSnapshot()).toEqual([])
  })

  it('rejects non-media extensions (no arbitrary payloads through input/)', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [loadNode('LoadImage', 'weights.safetensors'), loadNode('LoadImage', 'script.py')]
    })
    expect(await freshSnapshot()).toEqual([])
  })

  it('ignores non-loader nodes and non-string widget values', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [loadNode('KSampler', 'not-an-input.png'), loadNode('LoadImage', 42)]
    })
    expect(await freshSnapshot()).toEqual([])
  })

  it('strips query params before validating + naming', async () => {
    loadTemplateJson.mockResolvedValue({ nodes: [loadNode('LoadImage', 'a.png?v=2')] })
    expect((await freshSnapshot())[0]!.filename).toBe('a.png')
  })

  it('resolves the workflow once across a burst for the same template', async () => {
    loadTemplateJson.mockResolvedValue({
      nodes: [{ type: 'LoadImage', widgets_values: ['subject.png'] }]
    })

    const [a, b, c] = await Promise.all([
      resolveTemplateInputAssetSnapshot(inst, 'burst'),
      resolveTemplateInputAssetSnapshot(inst, 'burst'),
      resolveTemplateInputAssetSnapshot(inst, 'burst')
    ])

    expect(loadTemplateJson).toHaveBeenCalledOnce()
    expect(a).toEqual(b)
    expect(b).toEqual(c)
  })

  it('evicts only its own entry when a slow resolution fails late', async () => {
    let settleFirst!: (value: unknown) => void
    loadTemplateJson
      .mockImplementationOnce(() => new Promise((resolve) => (settleFirst = resolve)))
      .mockResolvedValue({ nodes: [{ type: 'LoadImage', widgets_values: ['subject.png'] }] })

    const slow = resolveTemplateInputAssetSnapshot(inst, 'slow')
    vi.setSystemTime(Date.now() + 31_000)
    const second = resolveTemplateInputAssetSnapshot(inst, 'slow')
    settleFirst(null)

    await expect(slow).resolves.toBeNull()
    await expect(second).resolves.toHaveLength(1)

    await expect(resolveTemplateInputAssetSnapshot(inst, 'slow')).resolves.toHaveLength(1)
    expect(loadTemplateJson).toHaveBeenCalledTimes(2)
  })

  it('retries after an unresolved template rather than caching the failure', async () => {
    loadTemplateJson.mockResolvedValueOnce(null).mockResolvedValue({
      nodes: [{ type: 'LoadImage', widgets_values: ['subject.png'] }]
    })

    await expect(resolveTemplateInputAssetSnapshot(inst, 'retry')).resolves.toBeNull()
    await expect(resolveTemplateInputAssetSnapshot(inst, 'retry')).resolves.toHaveLength(1)
    expect(loadTemplateJson).toHaveBeenCalledTimes(2)
  })

  it('keeps unresolved metadata distinct from a resolved template with no inputs', async () => {
    loadTemplateJson.mockResolvedValueOnce(null).mockResolvedValueOnce({ nodes: [] })

    await expect(resolveTemplateInputAssetSnapshot(inst, 'unresolved')).resolves.toBeNull()
    await expect(resolveTemplateInputAssetSnapshot(inst, 'no-inputs')).resolves.toEqual([])
  })
})

describe('resolveTemplateInputAssetsFromJson', () => {
  it('skips the files of bypassed and muted Load nodes, which never run', () => {
    const assets = resolveTemplateInputAssetsFromJson({
      nodes: [
        { ...loadNode('LoadImage', 'kept.png'), mode: 0 },
        { ...loadNode('LoadImage', 'bypassed.png'), mode: 4 },
        { ...loadNode('LoadImage', 'muted.png'), mode: 2 }
      ],
      definitions: {
        subgraphs: [{ nodes: [{ ...loadNode('LoadImage', 'muted-inside.png'), mode: 2 }] }]
      }
    })

    expect(assets.map(({ filename }) => filename)).toEqual(['kept.png'])
  })
})

describe('resolveInputDir', () => {
  it('uses the per-install dir when input is not shared', () => {
    const rec = {
      useSharedInput: false,
      inputDir: '/custom/in'
    } as unknown as InstallationRecord
    expect(resolveInputDir(rec)).toBe('/custom/in')
  })

  it('falls back to <installPath>/ComfyUI/input when isolated with no override', () => {
    const rec = {
      useSharedInput: false,
      installPath: '/apps/c'
    } as unknown as InstallationRecord
    expect(resolveInputDir(rec)).toMatch(/[/\\]apps[/\\]c[/\\]ComfyUI[/\\]input$/)
  })
})

describe('resolveTemplateInputAssetAvailability', () => {
  it('distinguishes exact files already present in the active input directory', async () => {
    const access = vi.fn(async (filePath: string) => {
      if (filePath.endsWith('present.png')) return
      const error = new Error('missing') as NodeJS.ErrnoException
      error.code = 'ENOENT'
      throw error
    })

    await expect(
      resolveTemplateInputAssetAvailability(
        {
          useSharedInput: false,
          inputDir: '/inputs'
        } as unknown as InstallationRecord,
        ['present.png', 'missing.png'],
        { access }
      )
    ).resolves.toEqual([
      { filename: 'present.png', status: 'present' },
      { filename: 'missing.png', status: 'missing' }
    ])
  })

  it('rejects unsafe and duplicate declarations without probing outside input', async () => {
    const access = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }))

    await expect(
      resolveTemplateInputAssetAvailability(
        {
          useSharedInput: false,
          inputDir: '/inputs'
        } as unknown as InstallationRecord,
        ['safe.png', '../escape.png', 'safe.png', 'weights.safetensors'],
        { access }
      )
    ).resolves.toEqual([{ filename: 'safe.png', status: 'missing' }])
    expect(access).toHaveBeenCalledTimes(1)
  })

  it('counts a file whose download never finished as missing', async () => {
    const access = vi.fn(async (filePath: string) => {
      if (filePath.endsWith('partial.png') || filePath.endsWith('partial.png.dl-meta')) return
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })

    await expect(
      resolveTemplateInputAssetAvailability(
        {
          useSharedInput: false,
          inputDir: '/inputs'
        } as unknown as InstallationRecord,
        ['partial.png'],
        { access }
      )
    ).resolves.toEqual([{ filename: 'partial.png', status: 'missing' }])
  })

  it('keeps non-ENOENT filesystem failures unknown instead of claiming missing', async () => {
    const access = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('permission denied'), { code: 'EACCES' }))

    await expect(
      resolveTemplateInputAssetAvailability(
        {
          useSharedInput: false,
          inputDir: '/inputs'
        } as unknown as InstallationRecord,
        ['private.png'],
        { access }
      )
    ).resolves.toEqual([{ filename: 'private.png', status: 'unknown' }])
  })
})

describe('missingInputFiles', () => {
  it('cannot say what a build lacks when its input folder cannot be read', async () => {
    getInstallation.mockResolvedValue({ id: 'i1', useSharedInput: false, inputDir: '/inputs' })
    const access = vi
      .spyOn(fs.promises, 'access')
      .mockRejectedValue(Object.assign(new Error('permission denied'), { code: 'EACCES' }))

    try {
      await expect(missingInputFiles('i1', [{ filename: 'private.png' }])).resolves.toBeNull()
    } finally {
      access.mockRestore()
    }
  })
})

describe('downloadTemplateInputAssets URL policy', () => {
  it('downloads template input assets under the HTTPS policy', async () => {
    const inputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'template-input-policy-'))
    downloadMock.mockReset().mockImplementation(async (_url: string, dest: string) => dest)
    try {
      const rec = {
        id: 'i-policy',
        useSharedInput: false,
        inputDir
      } as unknown as InstallationRecord
      await downloadTemplateInputAssets(
        rec,
        { nodes: [loadNode('LoadImage', 'policy-example.png')] },
        () => {}
      )
      expect(downloadMock).toHaveBeenCalledTimes(1)
      const [url, , , options] = downloadMock.mock.calls[0]!
      expect(url).toBe(`${TEMPLATE_INPUT_BASE}/policy-example.png`)
      expect(options.validateUrl(url)).toBe(true)
      expect(options.validateUrl('http://169.254.169.254/latest/meta-data/')).toBe(false)
      expect(options.validateUrl(url.replace('https:', 'http:'))).toBe(false)
    } finally {
      fs.rmSync(inputDir, { recursive: true, force: true })
    }
  })
})
