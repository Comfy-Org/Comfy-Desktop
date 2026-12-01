import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))
vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn() }))

import { modelFolder, readBuildTemplates, type ModelOnDisk } from './buildTemplates'

function filesIn(root: string): ModelOnDisk {
  return async (directory, filename) =>
    fs.statSync(path.join(root, directory, filename), { throwIfNoEntry: false })?.isFile() ?? false
}

let root: string
let sitePackages: string
let models: string

function write(file: string, content: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
}

function model(name: string, directory = 'checkpoints') {
  return { name, url: `https://huggingface.co/org/repo/resolve/main/${name}`, directory }
}

function index(...templates: { name: string; title?: string; mediaSubtype?: string }[]) {
  return [{ moduleName: 'default', title: 'Image', templates }]
}

function templatesDir(pkg = 'comfyui_workflow_templates_json'): string {
  return path.join(sitePackages, pkg, 'templates')
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-templates-'))
  sitePackages = path.join(root, 'site-packages')
  models = path.join(root, 'models')
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('modelFolder', () => {
  it.each([
    ['checkpoints', 'checkpoints'],
    ['clip', 'text_encoders'],
    ['unet', 'diffusion_models'],
    ['t2i_adapter', 'controlnet'],
    ['text_encoders/', 'text_encoders']
  ])('names %s by its canonical folder, %s', (directory, folder) => {
    expect(modelFolder(directory)).toBe(folder)
  })

  it('names no folder for a model in a subfolder, which the search does not count', () => {
    expect(modelFolder('loras/wan')).toBeNull()
  })
})

describe('readBuildTemplates', () => {
  it("lists the model files the build's templates declare that are on disk, once each", async () => {
    write(path.join(templatesDir(), 'index.json'), index({ name: 'poster' }, { name: 'video' }))
    write(path.join(templatesDir(), 'poster.json'), {
      models: [model('sdxl.safetensors'), model('vae.safetensors', 'vae')]
    })
    write(path.join(templatesDir(), 'video.json'), {
      models: [model('wan.safetensors', 'diffusion_models'), model('vae.safetensors', 'vae')]
    })
    write(path.join(models, 'checkpoints', 'sdxl.safetensors'), 'x')
    write(path.join(models, 'vae', 'vae.safetensors'), 'x')

    expect((await readBuildTemplates(sitePackages, filesIn(models))).models).toEqual([
      { tags: ['model_type:checkpoints'], loader_path: 'sdxl.safetensors' },
      { tags: ['model_type:vae'], loader_path: 'vae.safetensors' }
    ])
  })

  it('tags a file found under an older folder name with the canonical one', async () => {
    write(path.join(templatesDir(), 'index.json'), index({ name: 'video' }))
    write(path.join(templatesDir(), 'video.json'), {
      models: [model('umt5.safetensors', 'clip'), model('wan.safetensors', 'unet')]
    })
    write(path.join(models, 'clip', 'umt5.safetensors'), 'x')
    write(path.join(models, 'unet', 'wan.safetensors'), 'x')

    expect((await readBuildTemplates(sitePackages, filesIn(models))).models).toEqual([
      { tags: ['model_type:text_encoders'], loader_path: 'umt5.safetensors' },
      { tags: ['model_type:diffusion_models'], loader_path: 'wan.safetensors' }
    ])
  })

  it('leaves out a model its template declares in a subfolder, even when it is on disk', async () => {
    write(path.join(templatesDir(), 'index.json'), index({ name: 'video' }))
    write(path.join(templatesDir(), 'video.json'), {
      models: [model('style.safetensors', 'loras/wan')]
    })
    write(path.join(models, 'loras', 'wan', 'style.safetensors'), 'x')
    const onDisk = vi.fn(filesIn(models))

    expect((await readBuildTemplates(sitePackages, onDisk)).models).toEqual([])
    expect(onDisk).not.toHaveBeenCalled()
  })

  it('sends the folder that holds the index, so the search reads the templates itself', async () => {
    write(path.join(templatesDir(), 'index.json'), index({ name: 'poster' }))
    expect((await readBuildTemplates(sitePackages, filesIn(models))).templatesDir).toBe(
      templatesDir()
    )
  })

  it('labels each template with its title and a picture thumbnail, none for audio', async () => {
    write(
      path.join(templatesDir(), 'index.json'),
      index(
        { name: 'poster', title: 'Bake sale poster', mediaSubtype: 'png' },
        { name: 'song', title: 'A song', mediaSubtype: 'mp3' },
        { name: 'untitled' }
      )
    )
    const { labels } = await readBuildTemplates(sitePackages, filesIn(models))
    expect(labels.get('poster')).toEqual({
      title: 'Bake sale poster',
      thumbnailUrl: expect.stringMatching(/\/poster-1\.png$/),
      category: 'Image'
    })
    expect(labels.get('song')).toEqual({ title: 'A song', thumbnailUrl: null, category: 'Image' })
    expect(labels.get('untitled')?.title).toBe('untitled')
  })

  it('labels a template with no category title in its index with no category', async () => {
    write(path.join(templatesDir(), 'index.json'), [
      { moduleName: 'default', templates: [{ name: 'poster' }] }
    ])
    const { labels } = await readBuildTemplates(sitePackages, filesIn(models))
    expect(labels.get('poster')?.category).toBeNull()
  })

  it('reads the older layout, with the index and workflows in the main template package', async () => {
    const dir = templatesDir('comfyui_workflow_templates')
    write(path.join(dir, 'index.json'), index({ name: 'poster' }))
    write(path.join(dir, 'poster.json'), { models: [model('sdxl.safetensors')] })
    write(path.join(models, 'checkpoints', 'sdxl.safetensors'), 'x')

    expect(await readBuildTemplates(sitePackages, filesIn(models))).toMatchObject({
      templatesDir: dir,
      models: [{ tags: ['model_type:checkpoints'], loader_path: 'sdxl.safetensors' }]
    })
  })

  it('knows no templates, and leaves the install state unknown, in a build without a template package', async () => {
    expect(await readBuildTemplates(sitePackages, filesIn(models))).toEqual({
      templatesDir: null,
      labels: new Map(),
      models: null
    })
  })
})
