import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir()
  }
}))

import { modelFolder, readBuildTemplates } from './buildTemplates'

describe('modelFolder normalization', () => {
  it('strips a leading models/ prefix and maps canonical folder aliases', () => {
    expect(modelFolder('checkpoints')).toBe('checkpoints')
    expect(modelFolder('models/checkpoints')).toBe('checkpoints')
    expect(modelFolder('/models/clip/')).toBe('text_encoders')
    expect(modelFolder('models/unet')).toBe('diffusion_models')
    expect(modelFolder('models/t2i_adapter')).toBe('controlnet')
    expect(modelFolder('models')).toBeNull()
    expect(modelFolder('models/checkpoints/nested')).toBeNull()
    expect(modelFolder('../checkpoints')).toBeNull()
  })
})

describe('readBuildTemplates honest missing-model inspection', () => {
  let tempRoot: string

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'build-templates-test-'))
  })

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('does not record missingCount === 0 when a workflow declares zero inspectable models', async () => {
    const templatesDir = path.join(tempRoot, 'comfyui_workflow_templates', 'templates')
    fs.mkdirSync(templatesDir, { recursive: true })
    fs.writeFileSync(
      path.join(templatesDir, 'index.json'),
      JSON.stringify([
        {
          title: 'Image',
          templates: [
            { name: 'uninspectable_graph', title: 'Uninspectable Graph' },
            { name: 'ready_graph', title: 'Ready Graph' },
            { name: 'missing_graph', title: 'Missing Graph' }
          ]
        }
      ])
    )
    fs.writeFileSync(
      path.join(templatesDir, 'uninspectable_graph.json'),
      JSON.stringify({ nodes: [{ id: 1, type: 'CustomWrapper', properties: {} }] })
    )
    fs.writeFileSync(
      path.join(templatesDir, 'ready_graph.json'),
      JSON.stringify({
        nodes: [
          {
            id: 1,
            type: 'CheckpointLoaderSimple',
            widgets_values: ['flux_ready.safetensors'],
            properties: {
              models: [
                {
                  name: 'flux_ready.safetensors',
                  url: 'https://huggingface.co/org/repo/resolve/main/flux_ready.safetensors',
                  directory: 'checkpoints'
                }
              ]
            }
          }
        ]
      })
    )
    fs.writeFileSync(
      path.join(templatesDir, 'missing_graph.json'),
      JSON.stringify({
        nodes: [
          {
            id: 1,
            type: 'CheckpointLoaderSimple',
            widgets_values: ['flux_missing.safetensors'],
            properties: {
              models: [
                {
                  name: 'flux_missing.safetensors',
                  url: 'https://huggingface.co/org/repo/resolve/main/flux_missing.safetensors',
                  directory: 'checkpoints'
                }
              ]
            }
          }
        ]
      })
    )

    const result = await readBuildTemplates(
      tempRoot,
      async (_dir, filename) => filename === 'flux_ready.safetensors'
    )

    expect(result.missingModelsByTemplate.has('uninspectable_graph')).toBe(false)
    expect(result.missingModelsByTemplate.get('ready_graph')).toBe(0)
    expect(result.missingModelsByTemplate.get('missing_graph')).toBe(1)
  })
})
