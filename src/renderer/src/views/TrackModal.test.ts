import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

import TrackModal from './TrackModal.vue'
import { useModal } from '../composables/useModal'
import type { ProbeResult } from '../types/ipc'

interface MockApi {
  getUniqueName: ReturnType<typeof vi.fn>
  browseFolder: ReturnType<typeof vi.fn>
  probeInstallation: ReturnType<typeof vi.fn>
  trackInstallation: ReturnType<typeof vi.fn>
  openPath: ReturnType<typeof vi.fn>
  onInstallationsChanged: ReturnType<typeof vi.fn>
}

const gitProbe: ProbeResult = {
  sourceId: 'git',
  sourceLabel: 'Git',
  version: 'abcdef12',
  repo: 'https://github.com/comfyanonymous/ComfyUI.git',
  branch: 'master',
  commit: 'abcdef12'
}

function installMockApi(overrides: Partial<MockApi> = {}): MockApi {
  const api: MockApi = {
    getUniqueName: vi.fn().mockResolvedValue('ComfyUI'),
    browseFolder: vi.fn().mockResolvedValue(undefined),
    probeInstallation: vi.fn().mockResolvedValue([gitProbe]),
    trackInstallation: vi.fn().mockResolvedValue({ ok: true }),
    openPath: vi.fn().mockResolvedValue(undefined),
    onInstallationsChanged: vi.fn(() => () => {}),
    ...overrides
  }
  ;(window as unknown as { api: MockApi }).api = api
  return api
}

function mountTrack() {
  return mount(TrackModal, {
    global: {
      stubs: {
        DesktopDialogSurface: { template: '<div><slot /></div>' },
        BaseSelect: true,
        HardDrive: true
      }
    }
  })
}

function browseButton(wrapper: ReturnType<typeof mountTrack>) {
  const button = wrapper.findAll('button').find((button) => button.text() === 'Browse')
  if (!button) throw new Error('Browse button not found')
  return button
}

function trackButton(wrapper: ReturnType<typeof mountTrack>) {
  return wrapper.get('button.track-save')
}

describe('TrackModal — browse-only install directory', () => {
  beforeEach(() => {
    installMockApi()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders a non-clickable placeholder (no editable input) before a folder is picked', async () => {
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    const location = wrapper.get('.track-location')
    expect(location.find('input').exists()).toBe(false)
    expect(location.find('.config-path-open').exists()).toBe(false)
    expect(location.get('.config-path-placeholder').text()).toBe('Select a directory…')
    expect(wrapper.findAll('.config-label').map((label) => label.text())).toEqual([
      'Install location',
      'Name',
      'Detected type'
    ])
  })

  it('opens the folder in the file manager when the populated path text is clicked', async () => {
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    const pathText = wrapper.get('.track-location .config-path-open')
    expect(pathText.text()).toBe('/Users/jo/ComfyUI')
    expect(pathText.element.tagName).not.toBe('BUTTON')
    await wrapper.get('.track-location .config-path-reveal').trigger('click')
    expect(api.openPath).toHaveBeenCalledWith('/Users/jo/ComfyUI')
  })

  it('probes and enables Add build when a folder is picked via Browse', async () => {
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    expect(trackButton(wrapper).attributes('disabled')).toBeDefined()

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    expect(api.probeInstallation).toHaveBeenCalledWith('/Users/jo/ComfyUI')
    expect(trackButton(wrapper).attributes('disabled')).toBeUndefined()
  })

  it('keeps Add build disabled when no install is detected at the picked folder', async () => {
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/tmp/not-comfy'),
      probeInstallation: vi.fn().mockResolvedValue([])
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    expect(api.probeInstallation).toHaveBeenCalledWith('/tmp/not-comfy')
    expect(trackButton(wrapper).attributes('disabled')).toBeDefined()
  })
})

describe('TrackModal — modal layout', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the detected details as rows and closes from the round close button', async () => {
    installMockApi({ browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI') })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    expect(wrapper.get('.setup-modal-title').text()).toBe('Add existing build')
    await browseButton(wrapper).trigger('click')
    await flushPromises()

    expect(
      wrapper
        .findAll('.track-summary-row')
        .map((row) => [row.get('.config-label').text(), row.get('.track-summary-value').text()])
    ).toEqual([
      ['Version', 'abcdef12'],
      ['Repository', 'https://github.com/comfyanonymous/ComfyUI.git'],
      ['Branch', 'master']
    ])
    expect(trackButton(wrapper).text()).toBe('Add build')

    await wrapper.get('.setup-modal-close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })
})

describe('TrackModal — virtual environment', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function browseGitInstall(probe: ProbeResult) {
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI'),
      probeInstallation: vi.fn().mockResolvedValue([probe])
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()
    await browseButton(wrapper).trigger('click')
    await flushPromises()
    return { api, wrapper }
  }

  it('shows the detected virtual environment as a path that opens the folder', async () => {
    const { api, wrapper } = await browseGitInstall({
      ...gitProbe,
      venvPath: '/Users/jo/ComfyUI/.venv'
    })

    const venv = wrapper.get('[data-testid="track-venv-field"]')
    expect(wrapper.findAll('[data-testid="install-location-field"]')).toHaveLength(1)
    expect(venv.get('.config-path-open').text()).toBe('/Users/jo/ComfyUI/.venv')
    await venv.get('.config-path-reveal').trigger('click')
    expect(api.openPath).toHaveBeenCalledWith('/Users/jo/ComfyUI/.venv')
  })

  it('says no virtual environment was found when the git install has none', async () => {
    const { wrapper } = await browseGitInstall(gitProbe)

    const venv = wrapper.get('[data-testid="track-venv-field"]')
    expect(venv.find('.config-path-open').exists()).toBe(false)
    expect(venv.get('.config-path-placeholder').text()).toBe('No virtual environment found.')
  })

  it('uses the environment found in the next folder, not one browsed for the folder before', async () => {
    const api = installMockApi({
      browseFolder: vi
        .fn()
        .mockResolvedValueOnce('/Users/jo/A')
        .mockResolvedValueOnce('/Users/jo/envs/a')
        .mockResolvedValueOnce('/Users/jo/B'),
      probeInstallation: vi
        .fn()
        .mockResolvedValueOnce([{ ...gitProbe, venvPath: '/Users/jo/A/.venv' }])
        .mockResolvedValueOnce([{ ...gitProbe, venvPath: '/Users/jo/B/.venv' }])
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()
    const venvPath = () => wrapper.get('[data-testid="track-venv-field"] .config-path-open').text()

    await browseButton(wrapper).trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="track-venv-field"] .config-path-browse').trigger('click')
    await flushPromises()
    expect(venvPath()).toBe('/Users/jo/envs/a')

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    expect(venvPath()).toBe('/Users/jo/B/.venv')
    await trackButton(wrapper).trigger('click')
    await flushPromises()
    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.installPath).toBe('/Users/jo/B')
    expect(data.venvPath).toBe('/Users/jo/B/.venv')
  })
})

describe('TrackModal — install path resolution on save', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('records the probe-resolved root when the user picked a nested folder', async () => {
    const standaloneProbe: ProbeResult = {
      sourceId: 'standalone',
      sourceLabel: 'Standalone',
      version: 'v0.1.0',
      installPath: '/Users/jo/standalone'
    }
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/standalone/ComfyUI'),
      probeInstallation: vi.fn().mockResolvedValue([standaloneProbe])
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    await trackButton(wrapper).trigger('click')
    await flushPromises()

    expect(api.trackInstallation).toHaveBeenCalledTimes(1)
    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.installPath).toBe('/Users/jo/standalone')
  })

  it('falls back to the picked folder when the probe has no resolved root', async () => {
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()

    await browseButton(wrapper).trigger('click')
    await flushPromises()

    await trackButton(wrapper).trigger('click')
    await flushPromises()

    expect(api.trackInstallation).toHaveBeenCalledTimes(1)
    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.installPath).toBe('/Users/jo/ComfyUI')
  })

  it('adds the folder once when Add build is pressed again before the first press has finished', async () => {
    let finishTracking: (result: { ok: boolean }) => void = () => {}
    const api = installMockApi({
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI'),
      trackInstallation: vi.fn(
        () =>
          new Promise((resolve) => {
            finishTracking = resolve
          })
      )
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()
    await browseButton(wrapper).trigger('click')
    await flushPromises()

    const addBuild = trackButton(wrapper)
    ;(addBuild.element as HTMLButtonElement).click()
    ;(addBuild.element as HTMLButtonElement).click()
    await flushPromises()
    expect(addBuild.attributes('disabled')).toBeDefined()

    finishTracking({ ok: true })
    await flushPromises()

    expect(api.trackInstallation).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('navigate-list')).toHaveLength(1)
  })

  it('saves the folder that was picked when Add build was pressed, even if another is browsed during the name check', async () => {
    let holdNames = false
    let releaseName: () => void = () => {}
    const api = installMockApi({
      getUniqueName: vi.fn((base: string) => {
        if (!holdNames) return Promise.resolve(base)
        return new Promise<string>((resolve) => {
          releaseName = () => resolve(base)
        })
      }),
      browseFolder: vi
        .fn()
        .mockResolvedValueOnce('/Users/jo/A')
        .mockResolvedValueOnce('/Users/jo/B'),
      probeInstallation: vi
        .fn()
        .mockResolvedValueOnce([{ ...gitProbe, commit: 'aaaa1111', venvPath: '/Users/jo/A/.venv' }])
        .mockResolvedValueOnce([{ ...gitProbe, commit: 'bbbb2222', venvPath: '/Users/jo/B/.venv' }])
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()
    await browseButton(wrapper).trigger('click')
    await flushPromises()

    holdNames = true
    await trackButton(wrapper).trigger('click')
    await flushPromises()
    await browseButton(wrapper).trigger('click')
    await flushPromises()
    releaseName()
    await flushPromises()

    expect(api.trackInstallation).toHaveBeenCalledTimes(1)
    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.installPath).toBe('/Users/jo/A')
    expect(data.commit).toBe('aaaa1111')
    expect(data.venvPath).toBe('/Users/jo/A/.venv')
  })
})

describe('TrackModal — build name', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const takenNames = new Set(['ComfyUI'])
  const uniqueName = vi.fn(async (base: string) => (takenNames.has(base) ? `${base} (1)` : base))

  async function openWithFolder() {
    const api = installMockApi({
      getUniqueName: uniqueName,
      browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
    })
    const wrapper = mountTrack()
    ;(wrapper.vm as unknown as { open: () => void }).open()
    await flushPromises()
    await browseButton(wrapper).trigger('click')
    await flushPromises()
    return { api, wrapper }
  }

  it('saves the suggested name shown in the empty field', async () => {
    const { api, wrapper } = await openWithFolder()

    expect(wrapper.get('#track-name').attributes('placeholder')).toBe('ComfyUI (1)')
    await trackButton(wrapper).trigger('click')
    await flushPromises()

    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.name).toBe('ComfyUI (1)')
  })

  it('warns and keeps Add build disabled when the typed name already exists', async () => {
    const { api, wrapper } = await openWithFolder()

    await wrapper.get('#track-name').setValue('ComfyUI')
    await flushPromises()

    expect(wrapper.get('#track-name-error').text()).toBe(
      'A build named "ComfyUI" already exists. Please choose a different name.'
    )
    expect(trackButton(wrapper).attributes('disabled')).toBeDefined()

    await wrapper.get('#track-name').setValue('Old portable')
    await flushPromises()
    expect(wrapper.find('#track-name-error').exists()).toBe(false)
    await trackButton(wrapper).trigger('click')
    await flushPromises()
    const data = api.trackInstallation.mock.calls[0]![0] as Record<string, unknown>
    expect(data.name).toBe('Old portable')
  })

  it('clears the warning once the build holding the name is renamed or removed elsewhere', async () => {
    const { api, wrapper } = await openWithFolder()
    await wrapper.get('#track-name').setValue('ComfyUI')
    await flushPromises()
    expect(wrapper.find('#track-name-error').exists()).toBe(true)

    takenNames.delete('ComfyUI')
    try {
      for (const [notify] of api.onInstallationsChanged.mock.calls as Array<[() => void]>) notify()
      await flushPromises()

      expect(wrapper.find('#track-name-error').exists()).toBe(false)
      expect(trackButton(wrapper).attributes('disabled')).toBeUndefined()
    } finally {
      takenNames.add('ComfyUI')
    }
  })

  it('shows the error and does not add the build when the name check fails on Add build', async () => {
    const modal = useModal()
    const { api, wrapper } = await openWithFolder()
    api.getUniqueName.mockRejectedValueOnce(new Error('Could not read the builds list.'))

    await trackButton(wrapper).trigger('click')
    await flushPromises()

    expect(modal.state.visible).toBe(true)
    expect(modal.state.title).toBe("Couldn't add this build")
    expect(modal.state.message).toBe('Could not read the builds list.')
    expect(api.trackInstallation).not.toHaveBeenCalled()

    modal.dismiss()
    await flushPromises()
    expect(trackButton(wrapper).attributes('disabled')).toBeUndefined()
  })

  it('asks for a name when only spaces are typed', async () => {
    const { wrapper } = await openWithFolder()

    await wrapper.get('#track-name').setValue('   ')
    await flushPromises()

    expect(wrapper.get('#track-name-error').text()).toBe(
      'Enter a name, or leave blank to use the suggested one.'
    )
    expect(trackButton(wrapper).attributes('disabled')).toBeDefined()
  })

  describe('when the name is checked again on Add build', () => {
    async function openWithHeldName() {
      const held: Array<() => void> = []
      const api = installMockApi({
        getUniqueName: vi.fn((base: string) => {
          const unique = takenNames.has(base) ? `${base} (1)` : base
          if (base !== 'ComfyUI') return Promise.resolve(unique)
          return new Promise<string>((resolve) => {
            held.push(() => resolve(unique))
          })
        }),
        browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
      })
      const wrapper = mountTrack()
      ;(wrapper.vm as unknown as { open: () => void }).open()
      await flushPromises()
      await browseButton(wrapper).trigger('click')
      await flushPromises()
      await wrapper.get('#track-name').setValue('ComfyUI')
      await trackButton(wrapper).trigger('click')
      await flushPromises()
      const releaseAll = async () => {
        held.splice(0).forEach((release) => release())
        await flushPromises()
      }
      return { api, wrapper, releaseAll }
    }

    it('still rejects a taken name when the field has not changed', async () => {
      const { api, wrapper, releaseAll } = await openWithHeldName()

      await releaseAll()

      expect(api.trackInstallation).not.toHaveBeenCalled()
      expect(wrapper.get('#track-name-error').text()).toBe(
        'A build named "ComfyUI" already exists. Please choose a different name.'
      )
      expect(trackButton(wrapper).attributes('disabled')).toBeDefined()
    })

    it('does not flag a new name when the check for the old one returns late', async () => {
      const { api, wrapper, releaseAll } = await openWithHeldName()

      await wrapper.get('#track-name').setValue('Old portable')
      await flushPromises()
      await releaseAll()

      expect(api.trackInstallation).not.toHaveBeenCalled()
      expect(wrapper.find('#track-name-error').exists()).toBe(false)
      expect(trackButton(wrapper).attributes('disabled')).toBeUndefined()
    })

    it('keeps the warning when an older check for the same name returns free after Add build found it taken', async () => {
      let releaseEditCheck: () => void = () => {}
      let holdNextCheck = false
      const api = installMockApi({
        getUniqueName: vi.fn((base: string) => {
          if (base !== 'ComfyUI') return Promise.resolve(base)
          if (holdNextCheck) {
            holdNextCheck = false
            return new Promise<string>((resolve) => {
              releaseEditCheck = () => resolve(base)
            })
          }
          return Promise.resolve(`${base} (1)`)
        }),
        browseFolder: vi.fn().mockResolvedValue('/Users/jo/ComfyUI')
      })
      const wrapper = mountTrack()
      ;(wrapper.vm as unknown as { open: () => void }).open()
      await flushPromises()
      await browseButton(wrapper).trigger('click')
      await flushPromises()
      holdNextCheck = true
      await wrapper.get('#track-name').setValue('ComfyUI')
      await trackButton(wrapper).trigger('click')
      await flushPromises()

      releaseEditCheck()
      await flushPromises()

      expect(api.trackInstallation).not.toHaveBeenCalled()
      expect(wrapper.get('#track-name-error').text()).toBe(
        'A build named "ComfyUI" already exists. Please choose a different name.'
      )
      expect(trackButton(wrapper).attributes('disabled')).toBeDefined()
    })
  })
})
