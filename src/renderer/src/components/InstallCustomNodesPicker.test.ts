import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import InstallCustomNodesPicker from './InstallCustomNodesPicker.vue'
import {
  CURATED_CUSTOM_NODES,
  MAX_CUSTOM_NODE_CHOICES,
  type CustomNodeChoice
} from '../../../shared/customNodeChoices'
import type { CustomNodeSearchResult } from '../../../shared/customNodeSearch'

const searchCustomNodes = vi.fn<(query: string) => Promise<CustomNodeSearchResult[]>>()

const IMPACT_RESULTS: CustomNodeSearchResult[] = [
  {
    id: 'comfyui-impact-pack',
    name: 'ComfyUI Impact Pack',
    description: 'Detector and detailer nodes.',
    downloads: 3_700_000,
    flagged: true
  },
  {
    id: 'comfyui-impact-subpack',
    name: 'ComfyUI Impact Subpack',
    description: 'Nodes that complement the Impact Pack.',
    downloads: 2_400_000,
    flagged: false
  }
]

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

async function toggleCurated(w: Picker, id: string): Promise<void> {
  await w.get(`[data-testid="install-custom-node-${id}"] [role="checkbox"]`).trigger('click')
  await flushPromises()
}

async function addLink(w: Picker, url: string): Promise<void> {
  const open = w.find('[data-testid="install-custom-node-link-open"]')
  if (open.exists()) await open.trigger('click')
  await w.get('[data-testid="install-custom-node-link"]').setValue(url)
  await w.get('form').trigger('submit')
  await flushPromises()
}

async function search(w: Picker, text: string): Promise<void> {
  await w.get('[data-testid="install-custom-node-search"] input').setValue(text)
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
}

describe('InstallCustomNodesPicker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    searchCustomNodes.mockReset().mockResolvedValue(IMPACT_RESULTS)
    vi.stubGlobal('api', { ...window.api, searchCustomNodes })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('searches custom nodes and lists what it finds with downloads and the safety flag', async () => {
    const w = mountPicker()

    await search(w, '  impact ')

    expect(searchCustomNodes).toHaveBeenCalledWith('impact')
    expect(w.get('[data-testid="install-custom-nodes-popular"]').text()).toBe('Results')
    const pack = w.get('[data-testid="install-custom-node-comfyui-impact-pack"]')
    expect(pack.text()).toContain('ComfyUI Impact Pack')
    expect(pack.element.closest('li')?.textContent).toContain('3.7M')
    expect(w.find('[data-testid="install-custom-node-flagged-comfyui-impact-pack"]').exists()).toBe(
      true
    )
    expect(
      w.find('[data-testid="install-custom-node-flagged-comfyui-impact-subpack"]').exists()
    ).toBe(false)
  })

  it('does not search for a single letter', async () => {
    const w = mountPicker()
    await search(w, 'i')
    expect(searchCustomNodes).not.toHaveBeenCalled()
    expect(w.get('[data-testid="install-custom-nodes-popular"]').text()).toBe('Popular')
  })

  it('keeps a pack picked from search on the list after the search is cleared', async () => {
    const w = mountPicker()
    await search(w, 'impact')

    await toggleCurated(w, 'comfyui-impact-subpack')
    expect(picked(w)).toEqual([
      { kind: 'registry', id: 'comfyui-impact-subpack', name: 'ComfyUI Impact Subpack' }
    ])

    await search(w, '')
    const row = w.get('[data-testid="install-custom-node-comfyui-impact-subpack"]')
    expect(row.get('[role="checkbox"]').attributes('data-state')).toBe('checked')
  })

  it('says when nothing matches, and when the search could not run', async () => {
    const w = mountPicker()
    searchCustomNodes.mockResolvedValueOnce([])
    await search(w, 'zzzz')
    expect(w.get('[data-testid="install-custom-node-search-status"]').text()).toBe(
      'No custom nodes match “zzzz”.'
    )

    searchCustomNodes.mockRejectedValueOnce(new Error('offline'))
    await search(w, 'video')
    expect(w.get('[data-testid="install-custom-node-search-status"]').text()).toContain(
      'GitHub link'
    )
  })

  it('lists the curated nodes, none ticked, and says ComfyUI-Manager is already there', () => {
    const w = mountPicker()
    const names = CURATED_CUSTOM_NODES.map((node) =>
      w.get(`[data-testid="install-custom-node-${node.id}"]`).text()
    )
    expect(names[0]).toContain('KJNodes')
    expect(names.every((text) => text.length > 0)).toBe(true)
    expect(w.findAll('[role="checkbox"][data-state="checked"]')).toHaveLength(0)
    expect(w.text()).toContain('ComfyUI-Manager is already included')
  })

  it('picks and unpicks a curated node from the registry', async () => {
    const w = mountPicker()

    await toggleCurated(w, 'comfyui-videohelpersuite')
    expect(picked(w)).toEqual([
      { kind: 'registry', id: 'comfyui-videohelpersuite', name: 'Video Helper Suite' }
    ])

    await toggleCurated(w, 'comfyui-videohelpersuite')
    expect(picked(w)).toEqual([])
  })

  it('opens the GitHub link field when nothing is picked, and folds it behind Add from link otherwise', () => {
    expect(mountPicker().find('[data-testid="install-custom-node-link"]').exists()).toBe(true)
    const withPick = mountPicker([{ kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' }])
    expect(withPick.find('[data-testid="install-custom-node-link"]').exists()).toBe(false)
    expect(withPick.find('[data-testid="install-custom-node-link-open"]').exists()).toBe(true)
  })

  it('adds a pasted GitHub link under its repository name, and removes it again', async () => {
    const w = mountPicker()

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
        .get('[data-testid="install-custom-node-comfyui-impact-pack"] [role="checkbox"]')
        .attributes('disabled')
    ).toBeDefined()
  })
})
