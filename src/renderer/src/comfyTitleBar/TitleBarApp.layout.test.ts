import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import '@renderer/assets/main.css'

type Callback = (value: unknown) => void

const WINDOWS_MIN_WIDTH = 800
const WINDOWS_CAPTION_BUTTONS_WIDTH = 140
const LONG_BUILD_NAME =
  'My very long ComfyUI build name for testing the title bar on a narrow Windows window'

let callbacks: Map<string, Callback[]>
let wrapper: VueWrapper | null = null

function emit(event: string, value: unknown): void {
  for (const cb of callbacks.get(event) ?? []) cb(value)
}

function installWindowsBridge(): void {
  callbacks = new Map()
  const fixed: Record<string, unknown> = {
    getInstallationId: () => 'build-1',
    isMac: () => false,
    isLinux: () => false
  }
  const bridge = new Proxy(fixed, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (key.startsWith('on')) {
        return (cb: Callback) => {
          callbacks.set(key, [...(callbacks.get(key) ?? []), cb])
          return () => {}
        }
      }
      return () => {}
    }
  })
  ;(window as unknown as { __comfyTitleBar: unknown }).__comfyTitleBar = bridge
  ;(window as unknown as { api: unknown }).api = {
    getSetting: async () => false,
    onSettingsChanged: () => () => {}
  }
}

async function mountCrowdedTitleBar(): Promise<VueWrapper> {
  const { default: TitleBarApp } = await import('./TitleBarApp.vue')
  wrapper = mount(TitleBarApp, { attachTo: document.body })
  await flushPromises()
  emit('onTitleChanged', LONG_BUILD_NAME)
  emit('onSourceCategoryChanged', 'local')
  emit('onZoomChanged', 2)
  emit('onAppsRunningChanged', {
    running: [{ id: 'app-1', title: 'A running app with a fairly long name' }],
    ready: []
  })
  await flushPromises()
  return wrapper
}

describe('TitleBarApp on a narrow Windows window', () => {
  beforeEach(async () => {
    document.documentElement.setAttribute('data-theme', 'dark')
    await page.viewport(WINDOWS_MIN_WIDTH, 40)
    installWindowsBridge()
    vi.resetModules()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('truncates a long build name so the right side stays clear of the window controls', async () => {
    const w = await mountCrowdedTitleBar()
    const controlsEdge = WINDOWS_MIN_WIDTH - WINDOWS_CAPTION_BUTTONS_WIDTH
    const trailing = w.get('.title-trailing').element.getBoundingClientRect()
    expect(trailing.right, 'the right side ends before the caption buttons').toBeLessThanOrEqual(
      controlsEdge + 0.5
    )

    const name = w.get('[data-testid="title-build-name"] span.truncate').element
    expect(name.scrollWidth, 'the build name is cut short').toBeGreaterThan(name.clientWidth)
    expect(w.get('.title-zoom-reset').isVisible()).toBe(true)
    expect(w.get('[data-testid="title-running-apps"]').isVisible()).toBe(true)
  })

  it('keeps the divider midway between the Home icon and the build icon', async () => {
    const w = await mountCrowdedTitleBar()
    const home = w.get('.title-home-button svg').element.getBoundingClientRect()
    const divider = w.get('[data-testid="title-build-divider"]').element.getBoundingClientRect()
    const buildIcon = w.get('[data-testid="title-build-name"] svg').element.getBoundingClientRect()
    expect(divider.left - home.right).toBeCloseTo(buildIcon.left - divider.right, 0)
  })
})
