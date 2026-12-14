import { describe, expect, it } from 'vitest'
import { needsCustomNodes, runsOnCloud } from './catalogCloud'

describe('the catalog rules Web and Desktop share', () => {
  it('runs a workflow on Comfy Cloud only when the catalog marks it as working there', () => {
    expect(runsOnCloud({ works_on_cloud: true })).toBe(true)
    expect(runsOnCloud({ works_on_cloud: false })).toBe(false)
    expect(runsOnCloud({})).toBe(false)
    expect(runsOnCloud({ works_on_cloud: 'true' })).toBe(false)
  })

  it('needs custom nodes only when the catalog names some', () => {
    expect(needsCustomNodes({ requires_custom_nodes: ['comfyui-kjnodes'] })).toBe(true)
    expect(needsCustomNodes({ requires_custom_nodes: 'comfyui-kjnodes' })).toBe(true)
    expect(needsCustomNodes({ requires_custom_nodes: [] })).toBe(false)
    expect(needsCustomNodes({ requires_custom_nodes: null })).toBe(false)
    expect(needsCustomNodes({})).toBe(false)
  })
})
