import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import type { ShellUiSourceStatus } from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'
import en from '../locales/en.json'
import ShellPreviewSettings from './ShellPreviewSettings.vue'

afterEach(() => vi.unstubAllGlobals())

function mountSettings() {
  return mount(ShellPreviewSettings, {
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })] }
  })
}

it('lets an employee switch sources and shows the Platform revision', async () => {
  let status: ShellUiSourceStatus = { source: 'bundled' }
  const actions = vi.fn(async (source: 'main' | 'bundled') => {
    status = source === 'main' ? { source, commit: 'abcdef0123456789' } : { source }
    return 'ready'
  })
  vi.stubGlobal('__comfyTitlePopup', {
    globalSettingsShellUiSource: async () => status,
    globalSettingsSetShellUiSource: actions
  })
  const wrapper = mountSettings()
  try {
    await flushPromises()
    const button = (label: string) => {
      const control = wrapper.findAll('button').find((candidate) => candidate.text() === label)
      if (!control) throw new Error(`Missing ${label} button`)
      return control
    }
    expect(button('Bundled').attributes('aria-pressed')).toBe('true')
    await button('Platform main').trigger('click')
    await flushPromises()
    expect(button('Platform main').attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('Platform commit abcdef012345')
    await button('Bundled').trigger('click')
    await flushPromises()
    expect(actions.mock.calls).toEqual([['main'], ['bundled']])
    expect(button('Bundled').attributes('aria-pressed')).toBe('true')
  } finally {
    wrapper.unmount()
  }
})

it('hides the selector when Desktop denies eligibility', async () => {
  vi.stubGlobal('__comfyTitlePopup', { globalSettingsShellUiSource: async () => null })
  const wrapper = mountSettings()
  try {
    await flushPromises()
    expect(wrapper.find('[role="group"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})
