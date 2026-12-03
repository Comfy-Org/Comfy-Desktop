import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import InstallCustomNodesPicker from './InstallCustomNodesPicker.vue'
import {
  CURATED_CUSTOM_NODES,
  MAX_CUSTOM_NODE_CHOICES,
  type CustomNodeChoice
} from '../../../shared/customNodeChoices'

function mountPicker(initial: CustomNodeChoice[] = []) {
  const wrapper = mount(InstallCustomNodesPicker, {
    props: {
      modelValue: initial,
      'onUpdate:modelValue': (value: CustomNodeChoice[]) => wrapper.setProps({ modelValue: value })
    }
  })
  return wrapper
}

type Picker = ReturnType<typeof mountPicker>

const picked = (w: Picker): CustomNodeChoice[] => w.props('modelValue')
const summary = (w: Picker): string => w.get('[data-testid="install-custom-nodes-summary"]').text()

async function expand(w: Picker): Promise<void> {
  await w.get('[data-testid="install-custom-nodes-toggle"]').trigger('click')
}

async function toggleCurated(w: Picker, id: string): Promise<void> {
  await w.get(`[data-testid="install-custom-node-${id}"] [role="checkbox"]`).trigger('click')
  await flushPromises()
}

async function addLink(w: Picker, url: string): Promise<void> {
  await w.get('[data-testid="install-custom-node-link"]').setValue(url)
  await w.get('form').trigger('submit')
  await flushPromises()
}

describe('InstallCustomNodesPicker', () => {
  it('starts folded with nothing picked, and lists the curated nodes once opened', async () => {
    const w = mountPicker()
    expect(summary(w)).toBe('None')
    expect(w.find('[data-testid="install-custom-nodes-body"]').exists()).toBe(false)
    expect(w.get('[data-testid="install-custom-nodes-toggle"]').attributes('aria-expanded')).toBe(
      'false'
    )

    await expand(w)

    const names = CURATED_CUSTOM_NODES.map((node) =>
      w.get(`[data-testid="install-custom-node-${node.id}"]`).text()
    )
    expect(names[0]).toContain('rgthree-comfy')
    expect(names.every((text) => text.length > 0)).toBe(true)
    expect(w.text()).toContain('ComfyUI-Manager is already included')
  })

  it('opens already unfolded when choices were made before', () => {
    const w = mountPicker([{ kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' }])
    expect(summary(w)).toBe('1 selected')
    expect(w.find('[data-testid="install-custom-nodes-body"]').exists()).toBe(true)
  })

  it('picks and unpicks a curated node from the registry', async () => {
    const w = mountPicker()
    await expand(w)

    await toggleCurated(w, 'comfyui-videohelpersuite')
    expect(picked(w)).toEqual([
      { kind: 'registry', id: 'comfyui-videohelpersuite', name: 'Video Helper Suite' }
    ])
    expect(summary(w)).toBe('1 selected')

    await toggleCurated(w, 'comfyui-videohelpersuite')
    expect(picked(w)).toEqual([])
  })

  it('adds a pasted GitHub link under its repository name, and removes it again', async () => {
    const w = mountPicker()
    await expand(w)

    await addLink(w, 'https://github.com/someone/ComfyUI-Linked.git')

    expect(picked(w)).toEqual([
      { kind: 'git', url: 'https://github.com/someone/ComfyUI-Linked', name: 'ComfyUI-Linked' }
    ])
    expect(
      (w.get('[data-testid="install-custom-node-link"]').element as HTMLInputElement).value
    ).toBe('')
    const row = w.get('[data-testid="install-custom-node-linked"]')
    expect(row.text()).toContain('ComfyUI-Linked')

    await row.get('button[aria-label="Remove ComfyUI-Linked"]').trigger('click')
    expect(picked(w)).toEqual([])
  })

  it('says what is wrong with a link it cannot use, and clears that once the user types', async () => {
    const w = mountPicker()
    await expand(w)

    await addLink(w, 'git@github.com:someone/ComfyUI-Linked.git')
    expect(w.get('[data-testid="install-custom-node-link-error"]').text()).toContain(
      'https://github.com/owner/repo'
    )
    expect(picked(w)).toEqual([])

    await w.get('[data-testid="install-custom-node-link"]').setValue('https://github.com/a/b')
    expect(w.find('[data-testid="install-custom-node-link-error"]').exists()).toBe(false)
  })

  it('refuses the same link twice', async () => {
    const w = mountPicker()
    await expand(w)
    await addLink(w, 'https://github.com/a/b')
    await addLink(w, 'https://github.com/A/b.git')
    expect(picked(w)).toHaveLength(1)
    expect(w.get('[data-testid="install-custom-node-link-error"]').text()).toBe(
      'That one is already on the list.'
    )
  })

  it(`stops at ${MAX_CUSTOM_NODE_CHOICES} nodes`, async () => {
    const full: CustomNodeChoice[] = Array.from({ length: MAX_CUSTOM_NODE_CHOICES }, (_, i) => ({
      kind: 'git',
      url: `https://github.com/owner/repo-${i}`,
      name: `repo-${i}`
    }))
    const w = mountPicker(full)

    await addLink(w, 'https://github.com/owner/one-more')
    expect(picked(w)).toHaveLength(MAX_CUSTOM_NODE_CHOICES)
    expect(w.get('[data-testid="install-custom-node-link-error"]').text()).toContain(
      String(MAX_CUSTOM_NODE_CHOICES)
    )
    expect(
      w
        .get('[data-testid="install-custom-node-rgthree-comfy"] [role="checkbox"]')
        .attributes('disabled')
    ).toBeDefined()
  })
})
