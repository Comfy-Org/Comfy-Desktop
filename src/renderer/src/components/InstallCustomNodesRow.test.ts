import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import InstallCustomNodesRow from './InstallCustomNodesRow.vue'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'

function mountRow(choices: CustomNodeChoice[]) {
  return mount(InstallCustomNodesRow, { props: { choices } })
}

describe('InstallCustomNodesRow', () => {
  it('shows None and an Add button when nothing is picked', () => {
    const w = mountRow([])
    expect(w.get('[data-testid="install-custom-nodes-summary"]').text()).toBe('None')
    expect(w.get('[data-testid="install-custom-nodes-toggle"]').text()).toBe('Add')
  })

  it('names the picks, folds the rest into a count, and offers Edit', () => {
    const w = mountRow([
      { kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' },
      { kind: 'registry', id: 'rgthree-comfy', name: 'rgthree-comfy' },
      { kind: 'git', url: 'https://github.com/a/b', name: 'b' }
    ])
    const summary = w.get('[data-testid="install-custom-nodes-summary"]')
    expect(summary.text()).toBe('KJNodes, rgthree-comfy +1 more')
    expect(summary.attributes('title'), 'the full list on hover').toBe('KJNodes, rgthree-comfy, b')
    expect(w.get('[data-testid="install-custom-nodes-toggle"]').text()).toBe('Edit')
  })

  it('asks to edit when the button is pressed', async () => {
    const w = mountRow([])
    await w.get('[data-testid="install-custom-nodes-toggle"]').trigger('click')
    expect(w.emitted('edit')).toHaveLength(1)
  })
})
