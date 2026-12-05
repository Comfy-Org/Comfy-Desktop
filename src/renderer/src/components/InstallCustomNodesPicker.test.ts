import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import InstallCustomNodesPicker from './InstallCustomNodesPicker.vue'
import {
  CURATED_CUSTOM_NODES,
  MAX_CUSTOM_NODE_CHOICES
} from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeChoice } from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { CustomNodeSearchResult } from '@comfyorg/desktop-host-contract/src/shared/customNodeSearch'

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
  },
  {
    id: 'comfyui-impact-risky-fork',
    name: 'Impact Risky Fork',
    description: 'A fork the registry flagged.',
    downloads: 1_000,
    flagged: true
  }
]

function mountPicker(initial: CustomNodeChoice[] = []) {
  const wrapper = mount(InstallCustomNodesPicker, {
    props: {
      modelValue: initial,
      'onUpdate:modelValue': (value: CustomNodeChoice[]) => wrapper.setProps({ modelValue: value }),
      details: {},
      'onUpdate:details': (value: Record<string, CustomNodeSearchResult>) =>
        wrapper.setProps({ details: value })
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

  it('shows only the answer to the latest search when an earlier one comes back late', async () => {
    let answerFirst: (found: CustomNodeSearchResult[]) => void = () => {}
    searchCustomNodes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerFirst = resolve
        })
    )
    const w = mountPicker()
    await search(w, 'impact')
    searchCustomNodes.mockResolvedValueOnce([IMPACT_RESULTS[1]!])
    await search(w, 'subpack')
    answerFirst(IMPACT_RESULTS)
    await flushPromises()

    expect(w.find('[data-testid="install-custom-node-comfyui-impact-pack"]').exists()).toBe(false)
    expect(w.find('[data-testid="install-custom-node-comfyui-impact-subpack"]').exists()).toBe(true)
  })

  it('does not show a late answer for the previous query as the result of the new one', async () => {
    let answerFirst: (found: CustomNodeSearchResult[]) => void = () => {}
    searchCustomNodes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerFirst = resolve
        })
    )
    const w = mountPicker()
    await search(w, 'zzzz')
    expect(searchCustomNodes).toHaveBeenCalledWith('zzzz')

    await w.get('[data-testid="install-custom-node-search"] input').setValue('impact')
    answerFirst([])
    await flushPromises()

    expect(w.get('[data-testid="install-custom-node-search-status"]').text()).toBe('Searching…')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(searchCustomNodes).toHaveBeenLastCalledWith('impact')
    expect(w.find('[data-testid="install-custom-node-comfyui-impact-pack"]').exists()).toBe(true)
  })

  it('hides the previous results while the next query waits to be searched', async () => {
    const w = mountPicker()
    await search(w, 'impact')
    expect(w.find('[data-testid="install-custom-node-comfyui-impact-pack"]').exists()).toBe(true)

    await w.get('[data-testid="install-custom-node-search"] input').setValue('video')

    expect(w.find('[data-testid="install-custom-node-comfyui-impact-pack"]').exists()).toBe(false)
    expect(w.get('[data-testid="install-custom-node-search-status"]').text()).toBe('Searching…')
  })

  it('keeps the safety flag on picked search results after the search is cleared and the picker reopens', async () => {
    const w = mountPicker()
    await search(w, 'impact')
    await toggleCurated(w, 'comfyui-impact-pack')
    await toggleCurated(w, 'comfyui-impact-risky-fork')
    await search(w, '')

    const flags = [
      '[data-testid="install-custom-node-flagged-comfyui-impact-pack"]',
      '[data-testid="install-custom-node-flagged-comfyui-impact-risky-fork"]'
    ]
    expect(flags.map((flag) => w.find(flag).exists())).toEqual([true, true])

    const reopened = mount(InstallCustomNodesPicker, {
      props: { modelValue: picked(w), details: w.props('details') }
    })
    expect(flags.map((flag) => reopened.find(flag).exists())).toEqual([true, true])
  })

  it('keeps the safety flag a search shows for a Popular pack picked before searching', async () => {
    const w = mountPicker()
    await toggleCurated(w, 'comfyui-impact-pack')
    await search(w, 'impact')
    await search(w, '')

    expect(w.find('[data-testid="install-custom-node-flagged-comfyui-impact-pack"]').exists()).toBe(
      true
    )
  })

  it('drops a safety flag once a newer search no longer shows it', async () => {
    const w = mountPicker()
    await search(w, 'impact')
    await toggleCurated(w, 'comfyui-impact-risky-fork')
    searchCustomNodes.mockResolvedValueOnce(
      IMPACT_RESULTS.map((result) => ({ ...result, flagged: false }))
    )
    await search(w, 'impact fork')
    await search(w, '')

    expect(
      w.find('[data-testid="install-custom-node-flagged-comfyui-impact-risky-fork"]').exists()
    ).toBe(false)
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

  it('lists the four Popular packs, none ticked, and says ComfyUI-Manager is already there', () => {
    const w = mountPicker()
    const rows = w.findAll('[data-testid^="install-custom-node-comfyui"]')
    expect(rows.map((row) => row.attributes('data-testid'))).toEqual(
      CURATED_CUSTOM_NODES.map((node) => `install-custom-node-${node.id}`)
    )
    expect(rows.map((row) => row.find('span span').text())).toEqual([
      'KJNodes',
      'Video Helper Suite',
      'Impact Pack',
      'ControlNet Auxiliary Preprocessors'
    ])
    expect(w.text()).not.toContain('rgthree')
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

  it('refuses a fork whose repository name would install into the same folder as a link already picked', async () => {
    const w = mountPicker()
    await addLink(w, 'https://github.com/alice/nodes')
    await addLink(w, 'https://github.com/bob/Nodes')

    expect(picked(w)).toEqual([
      { kind: 'git', url: 'https://github.com/alice/nodes', name: 'nodes' }
    ])
    expect(w.findAll('[data-testid="install-custom-node-linked"]')).toHaveLength(1)
    expect(w.get('[data-testid="install-custom-node-link-error"]').text()).toBe(
      'It would install into the same folder as nodes, which is already on the list.'
    )
  })

  it('refuses a GitHub link that would install into the same folder as a ticked registry pack', async () => {
    const w = mountPicker()
    await toggleCurated(w, 'comfyui-kjnodes')
    await addLink(w, 'https://github.com/someone/ComfyUI-KJNodes')

    expect(picked(w)).toEqual([{ kind: 'registry', id: 'comfyui-kjnodes', name: 'KJNodes' }])
    expect(w.get('[data-testid="install-custom-node-link-error"]').text()).toBe(
      'It would install into the same folder as KJNodes, which is already on the list.'
    )
  })

  it('refuses to tick a registry pack that would install into the same folder as a GitHub link', async () => {
    const w = mountPicker()
    await addLink(w, 'https://github.com/someone/ComfyUI-KJNodes')
    await toggleCurated(w, 'comfyui-kjnodes')

    expect(picked(w)).toEqual([
      { kind: 'git', url: 'https://github.com/someone/ComfyUI-KJNodes', name: 'ComfyUI-KJNodes' }
    ])
    expect(
      w
        .get('[data-testid="install-custom-node-comfyui-kjnodes"] [role="checkbox"]')
        .attributes('data-state')
    ).not.toBe('checked')
    expect(w.get('[data-testid="install-custom-node-folder-taken-comfyui-kjnodes"]').text()).toBe(
      'It would install into the same folder as ComfyUI-KJNodes, which is already on the list.'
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
    await toggleCurated(w, 'comfyui-impact-pack')
    expect(picked(w)).toHaveLength(MAX_CUSTOM_NODE_CHOICES)
  })
})
