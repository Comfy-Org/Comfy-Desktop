import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  catalogWorkflow3dInputs,
  catalogWorkflowInputs,
  catalogWorkflowModels,
  resolveTemplateInputAssetsFromJson,
  resolveTemplateModelsFromJson,
  sanitizeModelPath,
  TEMPLATE_INPUT_BASE
} from './catalogWorkflowGraph'

const MODEL_URL = 'https://huggingface.co/Comfy-Org/repo/resolve/main/vae/vae.safetensors'

describe('sanitizeModelPath', () => {
  it.each([
    'checkpoints',
    'models/loras/',
    'a//b',
    'a/./b',
    'a/b/..',
    'a/../b',
    'a/../../b',
    '../etc',
    '..',
    '/abs',
    '/..',
    '',
    '.',
    './',
    'x/../..'
  ])('keeps or refuses %j the way a POSIX path normalize would', (directory) => {
    const normalized = path.posix.normalize(directory)
    const refused =
      normalized.replace(/\/+$/, '') === '' ||
      normalized.replace(/\/+$/, '') === '.' ||
      path.posix.isAbsolute(normalized) ||
      normalized === '..' ||
      normalized.startsWith('../') ||
      normalized.includes('/../')
    expect(sanitizeModelPath(directory, 'm.safetensors')).toEqual(
      refused ? null : { directory: normalized, filename: 'm.safetensors' }
    )
  })

  it('accepts a clean relative dir + bare filename', () => {
    expect(sanitizeModelPath('checkpoints', 'm.safetensors')).toEqual({
      directory: 'checkpoints',
      filename: 'm.safetensors'
    })
  })

  it('normalizes backslashes and nested clean dirs', () => {
    expect(sanitizeModelPath('models\\loras', 'm.safetensors')).toEqual({
      directory: 'models/loras',
      filename: 'm.safetensors'
    })
  })

  it('rejects a traversing directory', () => {
    expect(sanitizeModelPath('../etc', 'm.safetensors')).toBeNull()
    expect(sanitizeModelPath('a/../../b', 'm.safetensors')).toBeNull()
    expect(sanitizeModelPath('..', 'm.safetensors')).toBeNull()
  })

  it('rejects an absolute directory', () => {
    expect(sanitizeModelPath('/abs', 'm.safetensors')).toBeNull()
  })

  it('rejects an empty or current (".") directory (would land in the models root)', () => {
    expect(sanitizeModelPath('', 'm.safetensors')).toBeNull()
    expect(sanitizeModelPath('.', 'm.safetensors')).toBeNull()
    expect(sanitizeModelPath('./', 'm.safetensors')).toBeNull()
  })

  it('rejects a filename with separators or traversal', () => {
    expect(sanitizeModelPath('checkpoints', '../m.safetensors')).toBeNull()
    expect(sanitizeModelPath('checkpoints', 'sub/m.safetensors')).toBeNull()
    expect(sanitizeModelPath('checkpoints', 'sub\\m.safetensors')).toBeNull()
  })

  it('strips query params from the filename', () => {
    expect(sanitizeModelPath('checkpoints', 'm.safetensors?token=abc')).toEqual({
      directory: 'checkpoints',
      filename: 'm.safetensors'
    })
  })
})

describe('reading what a workflow graph needs', () => {
  const graph = {
    nodes: [
      {
        type: 'VAELoader',
        widgets_values: ['vae.safetensors'],
        properties: {
          models: [{ name: 'vae.safetensors', url: MODEL_URL, directory: 'vae' }]
        }
      },
      { type: 'LoadImage', widgets_values: ['photo.png?type=input', 'image'] },
      { type: 'LoadImage', mode: 4, widgets_values: ['bypassed.png'] },
      { type: 'Load3D', widgets_values: ['chair.glb'] }
    ]
  }

  it('lists the models the active nodes pick', () => {
    expect(catalogWorkflowModels(graph)).toEqual([
      { filename: 'vae.safetensors', url: MODEL_URL, directory: 'vae' }
    ])
  })

  it('lists the media inputs of active Load nodes, with their template links', () => {
    expect(catalogWorkflowInputs(graph)).toEqual([
      {
        assetId: 'photo.png',
        filename: 'photo.png',
        mediaType: 'image',
        previewUrl: `${TEMPLATE_INPUT_BASE}/photo.png`,
        url: `${TEMPLATE_INPUT_BASE}/photo.png`
      }
    ])
  })

  it('counts the 3D inputs', () => {
    expect(catalogWorkflow3dInputs(graph)).toBe(1)
  })
})

const model = (over: Record<string, unknown>) => ({
  name: 'm.safetensors',
  url: 'https://huggingface.co/x/m.safetensors',
  directory: 'checkpoints',
  ...over
})

describe('resolveTemplateModelsFromJson — URL + path guards', () => {
  const resolveWith = (models: unknown[]) => resolveTemplateModelsFromJson({ models })

  it('accepts a whitelisted HTTPS model', () => {
    const out = resolveWith([model({})])
    expect(out).toEqual([
      { filename: 'm.safetensors', url: model({}).url, directory: 'checkpoints' }
    ])
  })

  it('rejects plain http:// (insecure transport)', () => {
    const out = resolveWith([model({ url: 'http://huggingface.co/x/m.safetensors' })])
    expect(out).toEqual([])
  })

  it('rejects a non-whitelisted host', () => {
    const out = resolveWith([model({ url: 'https://evil.example.com/m.safetensors' })])
    expect(out).toEqual([])
  })

  it('rejects a non-model extension', () => {
    const out = resolveWith([model({ url: 'https://huggingface.co/x/m.zip' })])
    expect(out).toEqual([])
  })

  it('drops an entry whose directory traverses out of the models dir', () => {
    const out = resolveWith([model({ directory: '../../etc' })])
    expect(out).toEqual([])
  })

  it('drops an entry whose filename carries a path separator', () => {
    const out = resolveWith([model({ name: 'sub/m.safetensors' })])
    expect(out).toEqual([])
  })
})

const loadNode = (type: string, filename: unknown) => ({ type, widgets_values: [filename] })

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
