import { describe, expect, it } from 'vitest'
import {
  CURATED_CUSTOM_NODES,
  MAX_CUSTOM_NODE_CHOICES,
  customNodeStepPhase,
  normalizeCustomNodeChoices,
  parseCustomNodeGitUrl
} from './customNodeChoices'

describe('parseCustomNodeGitUrl', () => {
  it.each([
    ['https://github.com/kijai/ComfyUI-KJNodes', 'https://github.com/kijai/ComfyUI-KJNodes'],
    ['https://github.com/kijai/ComfyUI-KJNodes.git', 'https://github.com/kijai/ComfyUI-KJNodes'],
    ['  https://GitHub.com/kijai/ComfyUI-KJNodes/  ', 'https://github.com/kijai/ComfyUI-KJNodes'],
    ['https://gitlab.com/someone/my-nodes', 'https://gitlab.com/someone/my-nodes']
  ])('accepts %s', (raw, url) => {
    expect(parseCustomNodeGitUrl(raw)?.url).toBe(url)
  })

  it('names the node after the repository', () => {
    expect(parseCustomNodeGitUrl('https://github.com/kijai/ComfyUI-KJNodes.git')?.name).toBe(
      'ComfyUI-KJNodes'
    )
  })

  it.each([
    'http://github.com/kijai/ComfyUI-KJNodes',
    'git@github.com:kijai/ComfyUI-KJNodes.git',
    'file:///etc/passwd',
    'https://github.com/kijai',
    'https://github.com/kijai/ComfyUI-KJNodes/tree/main',
    'https://user:token@github.com/kijai/ComfyUI-KJNodes',
    'https://github.com/kijai/..',
    'https://github.com/kijai/ComfyUI-KJNodes?x=1',
    'not a url',
    ''
  ])('rejects %s', (raw) => {
    expect(parseCustomNodeGitUrl(raw)).toBeNull()
  })
})

describe('normalizeCustomNodeChoices', () => {
  it('keeps valid choices, names curated ones, and drops the rest', () => {
    expect(
      normalizeCustomNodeChoices([
        { kind: 'registry', id: 'comfyui-kjnodes' },
        { kind: 'registry', id: '../escape' },
        { kind: 'git', url: 'https://github.com/a/b.git' },
        { kind: 'git', url: 'ssh://github.com/a/c' },
        { kind: 'other' },
        'comfyui-kjnodes',
        null
      ])
    ).toEqual([
      { kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' },
      { kind: 'git', url: 'https://github.com/a/b', name: 'b' }
    ])
  })

  it('drops duplicates, comparing git links without case', () => {
    expect(
      normalizeCustomNodeChoices([
        { kind: 'registry', id: 'rgthree-comfy' },
        { kind: 'registry', id: 'rgthree-comfy' },
        { kind: 'git', url: 'https://github.com/A/B' },
        { kind: 'git', url: 'https://github.com/a/b.git' }
      ])
    ).toHaveLength(2)
  })

  it('drops a later choice that would install into a folder already taken', () => {
    const choices = normalizeCustomNodeChoices([
      { kind: 'git', url: 'https://github.com/a/b' },
      { kind: 'git', url: 'https://github.com/c/b' },
      { kind: 'registry', id: 'comfyui-kjnodes' },
      { kind: 'git', url: 'https://github.com/kijai/ComfyUI-KJNodes' },
      { kind: 'git', url: 'https://github.com/d/B' }
    ])
    expect(choices).toEqual([
      { kind: 'git', url: 'https://github.com/a/b', name: 'b' },
      { kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' }
    ])
    expect(choices.map(customNodeStepPhase)).toEqual([
      'custom-node:b',
      'custom-node:comfyui-kjnodes'
    ])
  })

  it(`stops at ${MAX_CUSTOM_NODE_CHOICES} choices`, () => {
    const many = Array.from({ length: MAX_CUSTOM_NODE_CHOICES + 5 }, (_, i) => ({
      kind: 'git',
      url: `https://github.com/owner/repo-${i}`
    }))
    expect(normalizeCustomNodeChoices(many)).toHaveLength(MAX_CUSTOM_NODE_CHOICES)
  })

  it('reads anything that is not a list as no choices', () => {
    expect(normalizeCustomNodeChoices(undefined)).toEqual([])
    expect(normalizeCustomNodeChoices({ kind: 'registry', id: 'x' })).toEqual([])
  })
})

describe('curated custom nodes', () => {
  it('each has a registry id that the normalizer accepts and a distinct install step', () => {
    const choices = normalizeCustomNodeChoices(
      CURATED_CUSTOM_NODES.map((node) => ({ kind: 'registry', id: node.id }))
    )
    expect(choices).toHaveLength(CURATED_CUSTOM_NODES.length)
    expect(new Set(choices.map(customNodeStepPhase)).size).toBe(choices.length)
  })
})
