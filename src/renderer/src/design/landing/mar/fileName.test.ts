import { describe, expect, it } from 'vitest'
import { fileNameParts } from './fileName'

describe('fileNameParts', () => {
  it('breaks after underscores and keeps the extension with the last part', () => {
    expect(fileNameParts('upscaled_fisherman_00008.png')).toEqual([
      'upscaled_',
      'fisherman_',
      '00008.png'
    ])
  })

  it('breaks after hyphens, dots and slashes', () => {
    expect(fileNameParts('a-b.c/d.mp4')).toEqual(['a-', 'b.', 'c/', 'd.mp4'])
  })

  it('leaves a name without separators whole', () => {
    expect(fileNameParts('portrait.png')).toEqual(['portrait.png'])
    expect(fileNameParts('README')).toEqual(['README'])
  })

  it('does not treat a version number in a title as an extension', () => {
    expect(fileNameParts('Qwen Image 2.1: Image Edit')).toEqual(['Qwen Image 2.', '1: Image Edit'])
  })
})
