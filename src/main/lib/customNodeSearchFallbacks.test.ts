import { describe, expect, it } from 'vitest'
import { packSearchFallbacks } from './customNodeSearchFallbacks'

describe('packSearchFallbacks', () => {
  it.each([
    ['https://github.com/kijai/ComfyUI-KJNodes.git/', ['ComfyUI-KJNodes', 'ComfyUI KJNodes']],
    ['git@github.com:kijai/ComfyUI-KJNodes.git', ['ComfyUI-KJNodes', 'ComfyUI KJNodes']],
    ['kijai/ComfyUI-KJNodes', ['ComfyUI-KJNodes', 'ComfyUI KJNodes']],
    ['comfyui_controlnet_aux', ['comfyui controlnet aux']],
    ['video helper', []],
    ['minimax h3', []]
  ])('turns %s into %j', (query, fallbacks) => {
    expect(packSearchFallbacks(query)).toEqual(fallbacks)
  })
})
