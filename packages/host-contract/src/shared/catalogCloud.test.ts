import { describe, expect, it } from 'vitest'
import { needsCustomNodes, runsOnCloud } from './catalogCloud'

describe('the catalog rules Web and Desktop share', () => {
  it('runs a workflow on Comfy Cloud when the catalog marks it as working there or ticks Cloud', () => {
    expect(runsOnCloud({ works_on_cloud: true })).toBe(true)
    expect(runsOnCloud({ works_on_cloud: false })).toBe(false)
    expect(runsOnCloud({})).toBe(false)
    expect(runsOnCloud({ works_on_cloud: 'true' })).toBe(false)
    expect(
      runsOnCloud({
        works_on_cloud: false,
        available_surfaces: ['desktop_starters', 'cloud_templates']
      })
    ).toBe(true)
    expect(runsOnCloud({ available_surfaces: ['desktop_starters', 'hub'] })).toBe(false)
  })

  it('needs custom nodes only when the catalog names some', () => {
    expect(needsCustomNodes({ requires_custom_nodes: ['comfyui-kjnodes'] })).toBe(true)
    expect(needsCustomNodes({ requires_custom_nodes: 'comfyui-kjnodes' })).toBe(true)
    expect(needsCustomNodes({ requires_custom_nodes: [] })).toBe(false)
    expect(needsCustomNodes({ requires_custom_nodes: null })).toBe(false)
    expect(needsCustomNodes({})).toBe(false)
  })
})
