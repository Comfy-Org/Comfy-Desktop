import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'

import '../assets/main.css'
import ChooserView from './ChooserView.vue'
import SegmentedControl from '../components/ui/SegmentedControl.vue'
import type { Installation } from '../types/ipc'

const NARROWEST_CONTENT_PANEL_WIDTH = 532

const mounted: VueWrapper[] = []

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

function build(overrides: Partial<Installation>): Installation {
  return {
    id: 'local',
    name: 'One',
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    workspaceId: 'w1',
    ...overrides
  } as unknown as Installation
}

function signInWithBuilds(builds: Installation[]): void {
  ;(window as unknown as { api: Record<string, unknown> }).api = {
    getInstallations: vi.fn().mockResolvedValue(builds),
    onInstallationsChanged: vi.fn(() => () => {}),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    getSetting: vi.fn().mockResolvedValue(undefined),
    setSetting: vi.fn().mockResolvedValue(undefined),
    onSettingsChanged: vi.fn(() => () => {}),
    runAction: vi.fn().mockResolvedValue({ ok: true }),
    onErrorDetail: vi.fn(() => () => {}),
    focusComfyWindow: vi.fn().mockResolvedValue(true),
    comfybuilder: {
      getAuthStatus: vi
        .fn()
        .mockResolvedValue({ signedIn: true, workspaceType: 'team', workspaceId: 'w1' }),
      onAuthChanged: vi.fn(() => () => {}),
      listWorkspaces: vi
        .fn()
        .mockResolvedValue([{ id: 'w1', name: 'Comfy Design Team', type: 'team', role: 'admin' }]),
      listBuilds: vi.fn().mockResolvedValue([])
    },
    getCloudFreeRunsEnabled: vi.fn().mockResolvedValue(false),
    getCloudUserTier: vi.fn().mockResolvedValue('unknown'),
    getListActions: vi.fn().mockResolvedValue([{ id: 'launch', style: 'primary' }]),
    getDetailSections: vi.fn().mockResolvedValue([])
  }
}

it('keeps the Builds toolbar on one line in the content panel of the narrowest window', async () => {
  signInWithBuilds([
    build({}),
    build({ id: 'cloud', name: 'Comfy Cloud', sourceCategory: 'cloud' })
  ])
  const panel = document.createElement('div')
  panel.style.width = `${NARROWEST_CONTENT_PANEL_WIDTH}px`
  document.body.append(panel)
  const wrapper = mount(ChooserView, { attachTo: panel, global: { plugins: [createPinia()] } })
  mounted.push(wrapper)
  await flushPromises()

  const toolbar = wrapper.get('.chooser-toolbar')
  const toolbarBox = toolbar.element.getBoundingClientRect()
  const controls = [
    toolbar.findComponent(SegmentedControl).element,
    toolbar.get('[data-testid="chooser-workspace-refresh"]').element,
    toolbar.get('[data-testid="chooser-sort"]').element,
    toolbar.get('.chooser-search').element
  ].map((control) => control.getBoundingClientRect())

  for (const control of controls) {
    expect(control.top, 'every control sits on the first line').toBeLessThan(toolbarBox.top + 8)
    expect(control.right, 'every control fits in the panel').toBeLessThanOrEqual(
      toolbarBox.right + 1
    )
  }
})
