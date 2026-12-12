import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import type { ShellUiSource } from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'
import en from '../locales/en.json'
import ShellPreviewSettings from './ShellPreviewSettings.vue'

afterEach(() => vi.unstubAllGlobals())

function mountSettings() {
  return mount(ShellPreviewSettings, {
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages: { en } })] }
  })
}

it('lets an employee switch sources using a local build', async () => {
  let status: ShellUiSource = 'bundled'
  const actions = vi.fn(async (source: ShellUiSource) => {
    status = source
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
    await button('Local Platform').trigger('click')
    await flushPromises()
    expect(button('Local Platform').attributes('aria-pressed')).toBe('true')
    await button('Bundled').trigger('click')
    await flushPromises()
    expect(actions.mock.calls).toEqual([['local'], ['bundled']])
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
