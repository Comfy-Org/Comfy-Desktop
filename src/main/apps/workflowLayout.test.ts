// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { MAX_LAYOUT_BYTES, readPromptId, readWorkflowLayout } from './workflowLayout'

const LAYOUT = {
  nodes: {
    load: { pos: [0, 0], size: [320, 400] },
    save: { pos: [800, -40] }
  },
  groups: [{ title: '1. Your picture', box: [-20, -80, 360, 520], color: '#3f789e' }],
  notes: [{ text: 'Drop a picture here.', box: [-20, 460, 360, 120] }]
}

describe("an app author's layout", () => {
  it('keeps the node spots, groups and notes it is given', () => {
    expect(readWorkflowLayout(LAYOUT)).toEqual(LAYOUT)
  })

  it('needs only node spots, with no groups or notes', () => {
    expect(readWorkflowLayout({ nodes: { save: { pos: [1, 2] } } })).toEqual({
      nodes: { save: { pos: [1, 2] } },
      groups: [],
      notes: []
    })
  })

  it('leaves out fields it does not know', () => {
    const layout = readWorkflowLayout({
      ...LAYOUT,
      version: 2,
      groups: [{ ...LAYOUT.groups[0], font_size: 24 }]
    })

    expect(layout).not.toHaveProperty('version')
    expect(layout?.groups[0]).not.toHaveProperty('font_size')
  })

  it('takes a node id that would name a prototype as a plain id', () => {
    const raw = JSON.parse('{"nodes":{"__proto__":{"pos":[5,6]}}}') as unknown
    const layout = readWorkflowLayout(raw)

    expect(Object.keys(layout?.nodes ?? {})).toEqual(['__proto__'])
    expect(layout?.nodes['__proto__']).toEqual({ pos: [5, 6] })
  })

  it.each([
    ['nothing', undefined],
    ['a list', []],
    ['no nodes', { groups: [] }],
    ['a spot with one number', { nodes: { a: { pos: [1] } } }],
    ['a spot that is text', { nodes: { a: { pos: ['1', '2'] } } }],
    ['a spot far off the canvas', { nodes: { a: { pos: [100_001, 0] } } }],
    ['a spot that is not a number', { nodes: { a: { pos: [Number.NaN, 0] } } }],
    ['a node with no width', { nodes: { a: { pos: [0, 0], size: [0, 10] } } }],
    ['a node wider than 20000', { nodes: { a: { pos: [0, 0], size: [20_001, 10] } } }],
    ['a node id longer than 128', { nodes: { ['n'.repeat(129)]: { pos: [0, 0] } } }],
    ['a group with no title', { nodes: {}, groups: [{ box: [0, 0, 10, 10] }] }],
    [
      'a group with a box of three numbers',
      { nodes: {}, groups: [{ title: 'a', box: [0, 0, 10] }] }
    ],
    [
      'a group colored with code',
      { nodes: {}, groups: [{ title: 'a', box: [0, 0, 10, 10], color: 'red;x' }] }
    ],
    [
      'a group title longer than 200',
      { nodes: {}, groups: [{ title: 't'.repeat(201), box: [0, 0, 10, 10] }] }
    ],
    ['a note with no text', { nodes: {}, notes: [{ box: [0, 0, 10, 10] }] }],
    [
      'a note longer than 5000',
      { nodes: {}, notes: [{ text: 't'.repeat(5001), box: [0, 0, 10, 10] }] }
    ],
    ['groups that are not a list', { nodes: {}, groups: {} }]
  ])('is dropped whole for %s', (_what, raw) => {
    expect(readWorkflowLayout(raw)).toBeNull()
  })

  it('has at most 500 nodes, 50 groups and 50 notes', () => {
    const nodes = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`n${i}`, { pos: [i, 0] }]))
    const groups = (count: number) =>
      Array.from({ length: count }, () => ({ title: 'g', box: [0, 0, 10, 10] }))
    const notes = (count: number) =>
      Array.from({ length: count }, () => ({ text: 'n', box: [0, 0, 10, 10] }))

    expect(readWorkflowLayout({ nodes: nodes(500) })).not.toBeNull()
    expect(readWorkflowLayout({ nodes: nodes(501) })).toBeNull()
    expect(readWorkflowLayout({ nodes: {}, groups: groups(50) })).not.toBeNull()
    expect(readWorkflowLayout({ nodes: {}, groups: groups(51) })).toBeNull()
    expect(readWorkflowLayout({ nodes: {}, notes: notes(50) })).not.toBeNull()
    expect(readWorkflowLayout({ nodes: {}, notes: notes(51) })).toBeNull()
  })

  it('fits in 200 KB', () => {
    const notes = Array.from({ length: 50 }, () => ({
      text: '图'.repeat(1500),
      box: [0, 0, 10, 10]
    }))

    expect(Buffer.byteLength(JSON.stringify({ nodes: {}, notes }))).toBeGreaterThan(
      MAX_LAYOUT_BYTES
    )
    expect(readWorkflowLayout({ nodes: {}, notes })).toBeNull()
  })
})

describe('the id of the run the workflow came from', () => {
  it('is the prompt id ComfyUI or Comfy Cloud gave it', () => {
    expect(readPromptId('0b8e1f3a-5c2d-4e7f-9a1b-2c3d4e5f6a7b')).toBe(
      '0b8e1f3a-5c2d-4e7f-9a1b-2c3d4e5f6a7b'
    )
  })

  it.each([undefined, '', 'a/b', '../history', 'x'.repeat(65), 7, {}])(
    'is ignored when it is %s',
    (raw) => {
      expect(readPromptId(raw)).toBeNull()
    }
  )
})
