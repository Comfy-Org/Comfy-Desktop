import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  catalogWorkflow3dInputs,
  catalogWorkflowInputs,
  catalogWorkflowModels,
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
