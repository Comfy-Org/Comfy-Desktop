import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { setChecked } from './testHelpers'

vi.mock('../lib/telemetry', () => ({
  emitTelemetryAction: vi.fn()
}))

vi.mock('../components/ui/DesktopDialogSurface.vue', () => ({
  default: {
    props: ['ariaLabel'],
    template: '<div role="dialog" :aria-label="ariaLabel"><slot /></div>'
  }
}))
vi.mock('../components/TermsModal.vue', () => ({
  default: {
    props: ['doc'],
    template: '<div data-testid="stub-terms-modal" :data-doc="doc" />'
  }
}))

import FirstUseTakeover from './FirstUseTakeover.vue'
import { useModal } from '../composables/useModal'
import { provideLocalDeviceKind } from '../composables/useLocalDeviceKind'
import BuildDeviceArt from '../panel/home/BuildDeviceArt.vue'
import { emitTelemetryAction } from '../lib/telemetry'
import type { SetupPlan } from '../lib/setupPlan'
import type { SetupConsent } from '../lib/setupConsent'

const GB = 1024 ** 3

interface ApiOverrides {
  platform?: string
  free?: number
  locale?: string
  hardware?: { supported: boolean; error?: string; warning?: string }
  variant?: { value: string; label: string; size: number }
  releaseFails?: boolean
  settings?: Record<string, unknown>
}

function installApi(overrides: ApiOverrides = {}): void {
  const variant = overrides.variant ?? {
    value: 'mac-mps',
    label: 'Apple Silicon (MPS)',
    size: 1.2 * GB
  }
  window.api = {
    platform: overrides.platform ?? 'darwin',
    setSetting: vi.fn().mockResolvedValue(undefined),
    getSetting: vi.fn(async (key: string) => overrides.settings?.[key]),
    getLocale: vi.fn().mockResolvedValue(overrides.locale ?? 'en'),
    validateHardware: vi.fn().mockResolvedValue(overrides.hardware ?? { supported: true }),
    getSystemInfo: vi.fn().mockResolvedValue({
      gpu_label: 'Apple M3 Max',
      gpu_model: 'Apple M3 Max',
      cpu_model: 'Apple M3 Max',
      total_memory_gb: 36,
      gpu_tier: 'high'
    }),
    getDefaultInstallDir: vi.fn().mockResolvedValue('/Users/ada/ComfyUI-Installs'),
    getDiskSpace: vi.fn().mockResolvedValue({ free: overrides.free ?? 412 * GB, total: 1000 * GB }),
    validateInstallPath: vi.fn().mockResolvedValue([]),
    getSources: vi.fn().mockResolvedValue([
      {
        id: 'standalone',
        label: 'Standalone',
        fields: [
          { id: 'release', label: 'Release', type: 'select' },
          { id: 'comfyVersion', label: 'Version', type: 'select' },
          { id: 'variant', label: 'Variant', type: 'select' }
        ]
      }
    ]),
    getFieldOptions: vi.fn(async (_source: string, field: string) => {
      if (field === 'release') {
        if (overrides.releaseFails) throw new Error('offline')
        return [
          { value: 'stable', label: 'Stable', recommended: true, data: {} },
          { value: 'latest', label: 'Latest on GitHub', data: {} }
        ]
      }
      if (field === 'comfyVersion') {
        return [
          { value: 'v0.42.4', label: 'v0.42.4', recommended: true },
          { value: 'v0.42.3', label: 'v0.42.3' }
        ]
      }
      if (field === 'variant') {
        return [
          { value: 'mac-cpu', label: 'CPU', data: { variantId: 'mac-cpu', downloadFiles: [] } },
          {
            value: variant.value,
            label: variant.label,
            recommended: true,
            data: { variantId: variant.value, downloadFiles: [{ size: variant.size }] }
          }
        ]
      }
      return []
    }),
    setFirstUseMode: vi.fn()
  } as unknown as typeof window.api
}

beforeEach(() => {
  useModal().dismiss()
  vi.mocked(emitTelemetryAction).mockClear()
  installApi()
})

async function mountSetup(opts: { skipPick?: boolean; hasLegacyDesktop?: boolean } = {}) {
  const wrapper = mount(FirstUseTakeover)
  if (opts.skipPick || opts.hasLegacyDesktop) {
    await (wrapper.vm as unknown as { open: (o: typeof opts) => Promise<void> }).open(opts)
  }
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountSetup>>

const text = (w: Wrapper, id: string) => w.find(`[data-testid="${id}"]`).text()
const agree = (w: Wrapper) =>
  setChecked(w.find('[data-testid="setup-consent-tos"] [role="checkbox"]'), true)
const install = async (w: Wrapper) => {
  await w.find('[data-testid="setup-install"]').trigger('click')
  await flushPromises()
}

describe('Set up, the first screen', () => {
  it('wraps a long computer name onto two lines and keeps it clear of Change', async () => {
    const longName =
      'Intel(R) Xeon(R) Platinum 8480+ Processor @ 2.10GHz with a very long model name'
    vi.mocked(window.api.getSystemInfo).mockResolvedValue({
      gpu_label: longName,
      gpu_model: longName,
      cpu_model: longName,
      total_memory_gb: 16,
      gpu_tier: 'high'
    } as never)
    const w = mount(FirstUseTakeover, { attachTo: document.body })
    await flushPromises()

    const name = w.get('[data-testid="setup-machine-name"]').element as HTMLElement
    const change = w.get('[data-testid="setup-change"]').element as HTMLElement
    expect(name.textContent?.trim()).toBe(longName)
    expect(name.classList).toContain('line-clamp-2')
    expect(name.classList).not.toContain('truncate')
    expect(name.parentElement!.classList, 'gap before Change').toContain('mr-4')
    expect(change.parentElement).toBe(name.parentElement!.parentElement)
    w.unmount()
  })

  it('lists Hardware, then Version, with Location last', async () => {
    const w = await mountSetup()

    expect(
      w.findAll('[data-testid^="setup-row-"]').map((row) => row.attributes('data-testid'))
    ).toEqual(['setup-row-hardware', 'setup-row-version', 'setup-row-location'])
  })

  it.each([
    ['Desktop', 'monitor'],
    ['Notebook', 'pc-laptop']
  ])('draws a Windows %s as a %s beside the detected hardware', async (chassis, expected) => {
    installApi({ platform: 'win32' })
    window.api.getChassisType = vi.fn().mockResolvedValue(chassis)
    const wrapper = mount(
      defineComponent({
        setup() {
          provideLocalDeviceKind()
          return () => h(FirstUseTakeover)
        }
      })
    )
    await flushPromises()
    expect(wrapper.getComponent(BuildDeviceArt).props('kind')).toBe(expected)
    expect(window.api.getChassisType).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('shows what will be installed on this Mac before anything is chosen', async () => {
    const w = await mountSetup()

    expect(w.find('[role="dialog"]').attributes('aria-label')).toBe('Install ComfyUI on this Mac')
    expect(text(w, 'setup-lead')).toBe(
      'The best settings for your Apple M3 Max are picked. Change any you like.'
    )
    expect(text(w, 'setup-machine-name')).toBe('Apple M3 Max')
    expect(text(w, 'setup-machine')).toContain('36 GB memory')
    expect(text(w, 'setup-row-hardware')).toContain('Apple Silicon (MPS)')
    expect(text(w, 'setup-row-location')).toContain('~/ComfyUI-Installs/ComfyUI')
    expect(text(w, 'setup-location-meta')).toBe('412 GB free')
    expect(text(w, 'setup-version')).toBe('ComfyUI v0.42.4')
    expect(text(w, 'setup-row-version')).toContain('Stable')
    expect(text(w, 'setup-download-size')).toBe('1.2 GB download')
    expect(text(w, 'setup-summary')).not.toMatch(/1\.2 GB|2\.7 GB|·/)
  })

  it('names the computer the way the platform does', async () => {
    installApi({ platform: 'win32' })
    const pc = await mountSetup()
    expect(pc.find('[role="dialog"]').attributes('aria-label')).toBe('Install ComfyUI on this PC')

    installApi({ platform: 'linux' })
    const linux = await mountSetup()
    expect(linux.find('[role="dialog"]').attributes('aria-label')).toBe(
      'Install ComfyUI on this computer'
    )
  })

  it('keeps the end of a long install path in view, with the full path on hover', async () => {
    installApi({ platform: 'win32' })
    const root = 'C:\\Users\\Alexis\\AppData\\Local\\Comfy-Desktop\\ComfyUI-Installs'
    window.api.getDefaultInstallDir = vi.fn().mockResolvedValue(root)
    const w = await mountSetup()
    const path = w.get('[data-testid="setup-location"]')
    expect(path.attributes('title')).toBe(`${root}\\ComfyUI`)
    const [head, tail] = path.findAll('span')
    expect(head?.text()).toBe(root)
    expect(head?.classes()).toContain('truncate')
    expect(tail?.text()).toBe('\\ComfyUI')
    expect(tail?.classes()).toContain('shrink-0')
  })

  it('says a CPU install has no GPU acceleration', async () => {
    installApi({ variant: { value: 'win-cpu', label: 'CPU', size: 0.9 * GB } })
    const w = await mountSetup()
    expect(text(w, 'setup-row-hardware')).toContain('CPU')
    expect(text(w, 'setup-row-hardware')).toContain('No GPU acceleration')
  })

  it('points at the terms instead of installing until they are agreed', async () => {
    const w = await mountSetup()
    await install(w)

    expect(w.emitted('install')).toBeUndefined()
    expect(text(w, 'setup-agree-hint')).toBe('Agree to install.')

    await agree(w)
    expect(w.find('[data-testid="setup-agree-hint"]').exists()).toBe(false)
  })

  it('reads Checking… while it works out the setup, and still points at the terms', async () => {
    const sources = await window.api.getSources()
    let finishChecking: (value: typeof sources) => void = () => {}
    window.api.getSources = vi.fn(
      () =>
        new Promise<typeof sources>((resolve) => {
          finishChecking = resolve
        })
    )
    const w = await mountSetup()
    const button = () => w.find('[data-testid="setup-install"]')

    expect(button().text()).toBe('Checking…')
    expect(button().attributes('aria-busy')).toBe('true')
    await install(w)
    expect(w.emitted('install')).toBeUndefined()
    expect(text(w, 'setup-agree-hint')).toBe('Agree to install.')

    finishChecking(sources)
    await flushPromises()
    expect(button().text()).toBe('Install')
    expect(button().attributes('aria-busy')).toBeUndefined()
  })

  it('installs the plan it showed, after saving the consent choices', async () => {
    const w = await mountSetup()
    await setChecked(w.find('[data-testid="setup-consent-beta"] [role="checkbox"]'), false)
    await agree(w)
    await install(w)

    expect(window.api.setSetting).toHaveBeenCalledWith('telemetryEnabled', true)
    expect(window.api.setSetting).toHaveBeenCalledWith('betaFeaturesEnabled', false)
    const [plan] = w.emitted('install')![0] as [SetupPlan]
    expect(plan.installRoot).toBe('/Users/ada/ComfyUI-Installs')
    expect(plan.selections.release?.value).toBe('stable')
    expect(plan.selections.comfyVersion?.value).toBe('v0.42.4')
    expect(plan.selections.variant?.value).toBe('mac-mps')
    expect(Object.keys(plan.selections)).toEqual(['release', 'comfyVersion', 'variant'])
    expect(emitTelemetryAction).toHaveBeenCalledWith(
      'comfy.desktop.first_use.completed',
      expect.objectContaining({ exit_path: 'local-new' })
    )
  })

  it('Change location picks a new folder for the plan, and Install then uses it', async () => {
    ;(window.api as unknown as { browseFolder: unknown }).browseFolder = vi
      .fn()
      .mockResolvedValue('/Volumes/Big/ComfyUI')
    const w = await mountSetup()
    type Exposed = { browseInstallLocation: () => Promise<void> }
    await (w.vm as unknown as Exposed).browseInstallLocation()
    await flushPromises()

    expect(window.api.browseFolder).toHaveBeenCalledWith('/Users/ada/ComfyUI-Installs')
    expect(window.api.getDiskSpace).toHaveBeenLastCalledWith('/Volumes/Big/ComfyUI')
    expect(w.emitted('install')).toBeUndefined()
    await agree(w)
    await install(w)
    const [plan] = w.emitted('install')![0] as [SetupPlan]
    expect(plan.installRoot).toBe('/Volumes/Big/ComfyUI')
  })

  it('hands a folder picked with Change location on to Change', async () => {
    ;(window.api as unknown as { browseFolder: unknown }).browseFolder = vi
      .fn()
      .mockResolvedValue('/Volumes/Big/ComfyUI')
    const w = await mountSetup()
    await (
      w.vm as unknown as { browseInstallLocation: () => Promise<void> }
    ).browseInstallLocation()
    await w.find('[data-testid="setup-change"]').trigger('click')
    await flushPromises()

    expect(w.emitted('change')).toEqual([[expect.any(Object), '/Volumes/Big/ComfyUI']])
    expect(w.emitted('location-change')).toEqual([['/Volumes/Big/ComfyUI']])
  })

  it('keeps the free space of the folder picked last when an earlier lookup lands late', async () => {
    let finishFirst: (space: { free: number; total: number }) => void = () => {}
    const getDiskSpace = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          })
      )
      .mockResolvedValue({ free: 412 * GB, total: 1000 * GB })
    ;(window.api as unknown as Record<string, unknown>).getDiskSpace = getDiskSpace
    ;(window.api as unknown as { browseFolder: unknown }).browseFolder = vi
      .fn()
      .mockResolvedValue('/Volumes/Big/ComfyUI')
    const w = await mountSetup()
    await (
      w.vm as unknown as { browseInstallLocation: () => Promise<void> }
    ).browseInstallLocation()
    await flushPromises()
    finishFirst({ free: 1024 ** 3, total: 2 * 1024 ** 3 })
    await flushPromises()

    expect(text(w, 'setup-location-meta')).not.toContain('Only')
  })

  it('refuses a picked folder inside another build and offers Change location again', async () => {
    const browseFolder = vi
      .fn()
      .mockResolvedValueOnce('/Users/ada/ComfyUI-Installs/Studio/inner')
      .mockResolvedValueOnce('/Volumes/Big/ComfyUI')
    const validateInstallPath = vi.fn(async (path: string) =>
      path.includes('/Studio/') ? ['insideExistingInstall'] : []
    )
    Object.assign(window.api, { browseFolder, validateInstallPath })
    const w = await mountSetup()
    type Exposed = { browseInstallLocation: () => Promise<void> }
    const picking = (w.vm as unknown as Exposed).browseInstallLocation()
    await flushPromises()

    const modal = useModal()
    expect(modal.state.visible).toBe(true)
    expect(modal.state.title).toBe("Couldn't use this folder")
    expect(modal.state.message).toContain('overlaps with an existing build')
    expect(modal.state.buttonLabel).toBe('Change location')
    expect(w.emitted('location-change')).toBeUndefined()

    modal.close(true)
    await picking
    await flushPromises()

    expect(browseFolder).toHaveBeenLastCalledWith('/Users/ada/ComfyUI-Installs/Studio/inner')
    expect(w.emitted('location-change')).toEqual([['/Volumes/Big/ComfyUI']])
    await agree(w)
    await install(w)
    const [plan] = w.emitted('install')![0] as [SetupPlan]
    expect(plan.installRoot).toBe('/Volumes/Big/ComfyUI')
  })

  it('drops a pending folder check once the takeover unmounts', async () => {
    let finishCheck: (issues: string[]) => void = () => {}
    Object.assign(window.api, {
      browseFolder: vi.fn().mockResolvedValue('/Users/ada/ComfyUI-Installs/Studio/inner'),
      validateInstallPath: vi.fn(() => new Promise<string[]>((resolve) => (finishCheck = resolve)))
    })
    const w = await mountSetup()
    const picking = (
      w.vm as unknown as { browseInstallLocation: () => Promise<void> }
    ).browseInstallLocation()
    await flushPromises()
    w.unmount()
    finishCheck(['insideExistingInstall'])
    await picking
    await flushPromises()

    expect(useModal().state.visible).toBe(false)
    expect(w.emitted('location-change')).toBeUndefined()
  })

  it('keeps the old folder when a refused folder is closed with the ×', async () => {
    Object.assign(window.api, {
      browseFolder: vi.fn().mockResolvedValue('/Users/ada/ComfyUI-Installs/Studio/inner'),
      validateInstallPath: vi.fn().mockResolvedValue(['insideExistingInstall'])
    })
    const w = await mountSetup()
    const picking = (
      w.vm as unknown as { browseInstallLocation: () => Promise<void> }
    ).browseInstallLocation()
    await flushPromises()
    useModal().dismiss()
    await picking

    expect(window.api.browseFolder).toHaveBeenCalledTimes(1)
    expect(w.emitted('location-change')).toBeUndefined()
    await agree(w)
    await install(w)
    const [plan] = w.emitted('install')![0] as [SetupPlan]
    expect(plan.installRoot).toBe('/Users/ada/ComfyUI-Installs')
  })

  it('keeps the old folder and offers Change location again when the folder check fails', async () => {
    const browseFolder = vi
      .fn()
      .mockResolvedValueOnce('/Volumes/Big/ComfyUI')
      .mockResolvedValueOnce('/Volumes/Big/ComfyUI')
    const validateInstallPath = vi
      .fn()
      .mockRejectedValueOnce(new Error('ipc down'))
      .mockResolvedValue([])
    Object.assign(window.api, { browseFolder, validateInstallPath })
    const w = await mountSetup()
    type Exposed = { browseInstallLocation: () => Promise<void> }
    const picking = (w.vm as unknown as Exposed).browseInstallLocation()
    await flushPromises()

    const modal = useModal()
    expect(modal.state.visible).toBe(true)
    expect(modal.state.title).toBe("Couldn't use this folder")
    expect(modal.state.message).toBe(
      "Couldn't check this folder. Try again, or pick another location."
    )
    expect(modal.state.buttonLabel).toBe('Change location')
    expect(w.emitted('location-change')).toBeUndefined()
    expect(text(w, 'setup-location')).toBe('~/ComfyUI-Installs/ComfyUI')

    modal.close(true)
    await picking
    await flushPromises()

    expect(browseFolder).toHaveBeenCalledTimes(2)
    expect(w.emitted('location-change')).toEqual([['/Volumes/Big/ComfyUI']])
  })

  it('drops a folder picked while Set up was opened again', async () => {
    let finishPick: (path: string) => void = () => {}
    Object.assign(window.api, {
      browseFolder: vi.fn(
        () =>
          new Promise<string>((resolve) => {
            finishPick = resolve
          })
      )
    })
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {},
      installRoot: '/Volumes/Studio SSD',
      downloadBytes: 0,
      requiredBytes: 0,
      name: 'Studio'
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()
    type Exposed = {
      browseInstallLocation: () => Promise<void>
      open: () => Promise<void>
    }
    const picking = (w.vm as unknown as Exposed).browseInstallLocation()
    await (w.vm as unknown as Exposed).open()
    await flushPromises()
    finishPick('/Volumes/Big/ComfyUI')
    await picking
    await flushPromises()

    expect(w.emitted('location-change')).toBeUndefined()
    expect(text(w, 'setup-location')).toContain('Studio SSD')
  })

  it('keeps the plan when the folder picker is cancelled', async () => {
    ;(window.api as unknown as { browseFolder: unknown }).browseFolder = vi
      .fn()
      .mockResolvedValue(null)
    const w = await mountSetup()
    await (
      w.vm as unknown as { browseInstallLocation: () => Promise<void> }
    ).browseInstallLocation()
    await agree(w)
    await install(w)
    const [plan] = w.emitted('install')![0] as [SetupPlan]
    expect(plan.installRoot).toBe('/Users/ada/ComfyUI-Installs')
  })

  it('shows and installs the setup saved in Change instead of working out a new one', async () => {
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        release: {
          value: 'latest',
          label: 'Latest on GitHub',
          data: { latestStableTag: 'v0.43.0' }
        },
        variant: {
          value: 'mac-cpu',
          label: 'CPU',
          data: { variantId: 'mac-cpu', downloadFiles: [] }
        }
      },
      installRoot: '/Volumes/Studio SSD',
      downloadBytes: 0,
      requiredBytes: 0,
      name: 'Studio'
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()

    expect(window.api.getFieldOptions).not.toHaveBeenCalled()
    expect(text(w, 'setup-hardware')).toBe('CPU')
    expect(text(w, 'setup-row-location')).toContain('/Volumes/Studio SSD/ComfyUI')
    expect(text(w, 'setup-version')).toBe('ComfyUI v0.43.0 (nightly)')
    expect(text(w, 'setup-row-version')).toContain('Latest on GitHub')

    await agree(w)
    await install(w)
    expect(w.emitted('install')).toEqual([[savedPlan]])
  })

  it('keeps Detected on the default hardware saved in Change, even when no option is marked recommended', async () => {
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        variant: {
          value: 'win-amd',
          label: 'AMD',
          data: { variantId: 'win-amd', downloadFiles: [] }
        }
      },
      installRoot: '/Users/ada/ComfyUI-Installs',
      downloadBytes: 0,
      requiredBytes: 0,
      hardwareDetected: true
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()

    expect(text(w, 'setup-row-hardware')).toContain('Detected')
  })

  it('leaves hardware picked by hand in Change without Detected', async () => {
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        variant: {
          value: 'win-gpu',
          label: 'NVIDIA',
          data: { variantId: 'win-gpu', downloadFiles: [] }
        }
      },
      installRoot: '/Users/ada/ComfyUI-Installs',
      downloadBytes: 0,
      requiredBytes: 0,
      hardwareDetected: false
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()

    expect(text(w, 'setup-row-hardware')).not.toContain('Detected')
  })

  it('keeps a saved not-detected flag even when the saved hardware is the recommended one', async () => {
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        variant: {
          value: 'win-amd',
          label: 'AMD',
          recommended: true,
          data: { variantId: 'win-amd', downloadFiles: [] }
        }
      },
      installRoot: '/Users/ada/ComfyUI-Installs',
      downloadBytes: 0,
      requiredBytes: 0,
      hardwareDetected: false
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()

    expect(text(w, 'setup-row-hardware')).not.toContain('Detected')
  })

  it('falls back to the recommended mark for a saved plan without the detected flag', async () => {
    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        variant: {
          value: 'win-amd',
          label: 'AMD',
          recommended: true,
          data: { variantId: 'win-amd', downloadFiles: [] }
        }
      },
      installRoot: '/Users/ada/ComfyUI-Installs',
      downloadBytes: 0,
      requiredBytes: 0
    }
    const w = mount(FirstUseTakeover, { props: { savedPlan } })
    await flushPromises()

    expect(text(w, 'setup-row-hardware')).toContain('Detected')
  })

  it('names a team build saved in Change by its build and hardware, not as detected', async () => {
    const w = mount(FirstUseTakeover, {
      props: {
        savedPlan: {
          sourceId: '',
          selections: {},
          installRoot: '/Users/ada/ComfyUI-Installs',
          downloadBytes: 2 * GB,
          requiredBytes: 4.5 * GB,
          workspaceBuild: {
            buildId: 'ready',
            buildName: 'Ready Build',
            artifactId: 'cuda',
            releaseVersion: 3,
            targetLabel: 'Windows - NVIDIA (CUDA 12.8)'
          }
        }
      }
    })
    await flushPromises()

    expect(text(w, 'setup-hardware')).toBe('Windows - NVIDIA (CUDA 12.8)')
    expect(text(w, 'setup-row-hardware')).not.toContain('Detected')
    expect(text(w, 'setup-version')).toBe('Ready Build')
    expect(text(w, 'setup-download-size')).toBe('2.0 GB download')
  })

  it('opens every option with Change before the EULA is ticked, and saves nothing yet', async () => {
    const w = await mountSetup()
    await setChecked(w.find('[data-testid="setup-consent-telemetry"] [role="checkbox"]'), false)
    await w.find('[data-testid="setup-change"]').trigger('click')
    await flushPromises()

    expect(w.emitted('change')).toEqual([
      [expect.objectContaining({ acceptedTos: false, telemetryEnabled: false, locale: 'en' })]
    ])
    expect(w.find('[data-testid="setup-agree-hint"]').exists()).toBe(false)
    expect(window.api.setSetting).not.toHaveBeenCalled()
    expect(emitTelemetryAction).not.toHaveBeenCalledWith(
      'comfy.desktop.first_use.consent_decision',
      expect.anything()
    )
  })

  it('saves the consent choices on Change when the EULA was ticked first', async () => {
    const w = await mountSetup()
    await agree(w)
    await w.find('[data-testid="setup-change"]').trigger('click')
    await flushPromises()

    expect(w.emitted('change')).toEqual([
      [expect.objectContaining({ acceptedTos: true, telemetryEnabled: true })]
    ])
    expect(window.api.setSetting).toHaveBeenCalledWith('telemetryEnabled', true)
    expect(window.api.setSetting).toHaveBeenCalledWith('betaFeaturesEnabled', true)
  })

  it('comes back from Change with the same boxes ticked', async () => {
    const w = mount(FirstUseTakeover, {
      props: {
        consent: {
          acceptedTos: true,
          telemetryEnabled: false,
          betaFeaturesEnabled: false,
          betaTouched: false,
          preservePersistedBetaOptIn: false,
          locale: 'en'
        }
      }
    })
    await flushPromises()

    const checked = (id: string) =>
      w.find(`[data-testid="${id}"] [role="checkbox"]`).attributes('aria-checked')
    expect(checked('setup-consent-tos')).toBe('true')
    expect(checked('setup-consent-telemetry')).toBe('false')
    expect(checked('setup-consent-beta')).toBe('false')

    await install(w)
    expect(w.emitted('install')).toHaveLength(1)
    expect(window.api.setSetting).toHaveBeenCalledWith('telemetryEnabled', false)
  })

  it('still needs the EULA to install, even after Change was usable', async () => {
    const w = await mountSetup()
    await install(w)

    expect(w.emitted('install')).toBeUndefined()
    expect(w.find('[data-testid="setup-agree-hint"]').exists()).toBe(true)
  })

  it.each([
    [2849 * GB, '2.8 TB free'],
    [1.5 * GB, 'Only 1.5 GB free, about 2.7 GB needed to install'],
    [0, 'Only 0 MB free, about 2.7 GB needed to install']
  ] as const)('shows %s bytes available beside the install path', async (free, expected) => {
    installApi({ free })
    const w = await mountSetup()
    expect(text(w, 'setup-location-meta')).toBe(expected)
    expect(text(w, 'setup-download-size')).toBe('1.2 GB download')
  })

  it('shows the download size even when the drive cannot report free space', async () => {
    window.api.getDiskSpace = vi.fn().mockRejectedValue(new Error('unavailable'))
    const w = await mountSetup()
    expect(text(w, 'setup-location-meta')).toBe('')
    expect(text(w, 'setup-download-size')).toBe('1.2 GB download')
  })

  it.each([
    [GB, 0, '1.0 GB download'],
    [0, 3 * GB, ''],
    [0, 0, '']
  ] as const)(
    'only shows the download label when the saved build has a download size',
    async (downloadBytes, requiredBytes, expected) => {
      const w = mount(FirstUseTakeover, {
        props: {
          savedPlan: {
            sourceId: 'standalone',
            selections: {},
            installRoot: '/builds',
            downloadBytes,
            requiredBytes
          }
        }
      })
      await flushPromises()
      const summary = w.find('[data-testid="setup-download-size"]')
      expect(summary.exists() ? summary.text() : '').toBe(expected)
      expect(w.find('[data-testid="setup-download-info"]').exists()).toBe(false)
    }
  )

  it('offers a retry and Change when the download server cannot be reached', async () => {
    installApi({ releaseFails: true })
    const w = await mountSetup()
    await agree(w)
    expect(text(w, 'setup-unavailable')).toContain("Couldn't reach the ComfyUI download server")

    await install(w)
    expect(w.emitted('install')).toBeUndefined()

    installApi()
    await w.find('[data-testid="setup-unavailable"] button').trigger('click')
    await flushPromises()
    await agree(w)
    await install(w)
    expect(w.emitted('install')).toHaveLength(1)
  })

  it('names the GPU it set aside and shows why the CPU build is recommended', async () => {
    const warning =
      'Your NVIDIA driver (520.00) is too old for GPU acceleration, so the CPU build is recommended.'
    installApi({
      platform: 'win32',
      hardware: { supported: true, warning },
      variant: { value: 'win-cpu', label: 'CPU', size: 0.9 * GB }
    })
    vi.mocked(window.api.getSystemInfo).mockResolvedValue({
      gpu_label: 'NVIDIA',
      gpu_model: 'NVIDIA Tesla T4',
      cpu_model: 'Intel Xeon Platinum 8581C',
      total_memory_gb: 32,
      gpu_tier: 'mid'
    } as Awaited<ReturnType<typeof window.api.getSystemInfo>>)
    const w = await mountSetup()

    expect(text(w, 'setup-machine-name')).toBe('NVIDIA Tesla T4')
    expect(text(w, 'setup-hardware')).toBe('CPU')
    expect(text(w, 'setup-hardware-warning')).toBe(warning)
  })

  it('shows no hardware warning line while migrating a legacy Desktop', async () => {
    installApi({
      platform: 'win32',
      hardware: { supported: true, warning: 'the CPU build is recommended' },
      variant: { value: 'win-cpu', label: 'CPU', size: 0.9 * GB }
    })
    const w = await mountSetup({ hasLegacyDesktop: true })

    expect(w.find('[data-testid="setup-hardware-warning"]').exists()).toBe(false)
  })

  it('names the CPU, with no warning line, on a machine without a usable GPU', async () => {
    installApi({ variant: { value: 'win-cpu', label: 'CPU', size: 0.9 * GB } })
    vi.mocked(window.api.getSystemInfo).mockResolvedValue({
      gpu_label: 'Intel',
      gpu_model: 'Microsoft Basic Display Adapter',
      cpu_model: 'Intel Xeon Platinum 8581C',
      total_memory_gb: 32,
      gpu_tier: 'low'
    } as Awaited<ReturnType<typeof window.api.getSystemInfo>>)
    const w = await mountSetup()

    expect(text(w, 'setup-machine-name')).toBe('Intel Xeon Platinum 8581C')
    expect(w.find('[data-testid="setup-hardware-warning"]').exists()).toBe(false)
  })

  it('does not install on hardware ComfyUI cannot run on, and says why', async () => {
    const reason =
      'ComfyUI requires Apple Silicon (M1/M2/M3) Mac. Intel-based Macs are not supported.'
    installApi({ hardware: { supported: false, error: reason } })
    const w = await mountSetup()
    await agree(w)
    await install(w)

    expect(w.emitted('install')).toBeUndefined()
    expect(text(w, 'setup-unsupported')).toBe(reason)
    await w.find('[data-testid="setup-change"]').trigger('click')
    await flushPromises()
    expect(w.emitted('change')).toHaveLength(1)
  })

  it('migrates a legacy ComfyUI Desktop by default, or installs fresh when unticked', async () => {
    const migrate = await mountSetup({ hasLegacyDesktop: true })
    await agree(migrate)
    expect(text(migrate, 'setup-install')).toBe('Migrate')
    expect(migrate.find('[data-testid="setup-download-size"]').exists()).toBe(false)
    await install(migrate)
    expect(migrate.emitted('chain-migrate')).toEqual([[{ express: false }]])
    expect(migrate.emitted('install')).toBeUndefined()

    const fresh = await mountSetup({ hasLegacyDesktop: true })
    await setChecked(fresh.find('[data-testid="setup-migrate-existing"] [role="checkbox"]'), false)
    await agree(fresh)
    await install(fresh)
    expect(fresh.emitted('install')).toHaveLength(1)
    expect(fresh.emitted('chain-migrate')).toBeUndefined()
  })

  it('keeps migration unticked through Change and installs the saved setup instead of migrating', async () => {
    const before = await mountSetup({ hasLegacyDesktop: true })
    await setChecked(before.find('[data-testid="setup-migrate-existing"] [role="checkbox"]'), false)
    await before.find('[data-testid="setup-change"]').trigger('click')
    await flushPromises()
    const [consent] = before.emitted('change')![0] as [SetupConsent]
    before.unmount()

    const savedPlan: SetupPlan = {
      sourceId: 'standalone',
      selections: {
        release: { value: 'stable', label: 'Stable' },
        variant: { value: 'mac-cpu', label: 'CPU', data: { variantId: 'mac-cpu' } }
      },
      installRoot: '/Users/ada/ComfyUI-Installs',
      downloadBytes: 0,
      requiredBytes: 0
    }
    const after = mount(FirstUseTakeover, {
      props: { consent: { ...consent, acceptedTos: true }, savedPlan }
    })
    await (
      after.vm as unknown as { open: (o: { hasLegacyDesktop: boolean }) => Promise<void> }
    ).open({ hasLegacyDesktop: true })
    await flushPromises()

    expect(
      after
        .find('[data-testid="setup-migrate-existing"] [role="checkbox"]')
        .attributes('aria-checked')
    ).toBe('false')
    expect(text(after, 'setup-install')).toBe('Install')
    await install(after)
    expect(after.emitted('install')).toEqual([[savedPlan]])
    expect(after.emitted('chain-migrate')).toBeUndefined()
  })

  it('lets someone who already has builds keep them instead of installing', async () => {
    const w = await mountSetup({ skipPick: true })
    await agree(w)
    await w.find('[data-testid="setup-skip"]').trigger('click')
    await flushPromises()
    expect(w.emitted('complete-skip')).toHaveLength(1)
    expect(w.emitted('install')).toBeUndefined()
  })

  it('asks about mirrors in China before installing', async () => {
    installApi({ locale: 'zh-CN' })
    const w = await mountSetup()
    await agree(w)
    await install(w)
    expect(w.emitted('install')).toBeUndefined()

    await w.find('[data-testid="setup-mirrors-accept"]').trigger('click')
    await flushPromises()
    expect(window.api.setSetting).toHaveBeenCalledWith('useChineseMirrors', true)
    expect(window.api.setSetting).toHaveBeenCalledWith('chineseMirrorsPrompted', true)
    expect(w.emitted('install')).toHaveLength(1)
  })

  it('does not ask about mirrors again once they were answered before Change', async () => {
    installApi({ locale: 'zh-CN', settings: { chineseMirrorsPrompted: true } })
    const w = await mountSetup()
    await agree(w)
    await install(w)

    expect(w.find('[data-testid="setup-mirrors-accept"]').exists()).toBe(false)
    expect(w.emitted('install')).toHaveLength(1)
  })

  it('waits for the mirrors answer saved earlier before deciding to ask again', async () => {
    installApi({ locale: 'zh-CN' })
    let finishRead: (prompted: boolean) => void = () => {}
    const pendingRead = new Promise<boolean>((resolve) => {
      finishRead = resolve
    })
    window.api.getSetting = vi.fn(async (key: string) =>
      key === 'chineseMirrorsPrompted' ? pendingRead : undefined
    ) as unknown as typeof window.api.getSetting
    const w = await mountSetup()

    await w.find('[data-testid="setup-change"]').trigger('click')
    finishRead(true)
    await flushPromises()

    expect(w.find('[data-testid="setup-mirrors-accept"]').exists()).toBe(false)
    expect(w.emitted('change')).toHaveLength(1)
  })

  it('opens the EULA, the Terms and the privacy policy from their links', async () => {
    const w = await mountSetup()
    for (const [link, doc] of [
      ['setup-eula-link', 'eula'],
      ['setup-tos-link', 'tos'],
      ['setup-telemetry-learn-more', 'privacy']
    ] as const) {
      await w.find(`[data-testid="${link}"]`).trigger('click')
      expect(w.find('[data-testid="stub-terms-modal"]').attributes('data-doc')).toBe(doc)
    }
    expect(
      w.find('[data-testid="setup-consent-tos"] [role="checkbox"]').attributes('aria-checked')
    ).toBe('false')
  })

  it('locks the title bar while the terms are unanswered and releases it when it closes', async () => {
    const w = await mountSetup()
    expect(window.api.setFirstUseMode).toHaveBeenLastCalledWith('consent-lockdown')
    w.unmount()
    expect(window.api.setFirstUseMode).toHaveBeenLastCalledWith('none')
  })
})

const CONSENT_FROM_CHANGE: SetupConsent = {
  acceptedTos: false,
  telemetryEnabled: true,
  betaFeaturesEnabled: true,
  betaTouched: false,
  preservePersistedBetaOptIn: false,
  locale: 'en'
}

function emulateReducedMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

describe('The first open', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('starts with the Comfy wordmark alone in the middle, with a glint and the light coming on', async () => {
    emulateReducedMotion(false)
    const w = await mountSetup()

    const mark = w.find('[data-testid="setup-wordmark"]')
    expect(mark.attributes('data-arriving')).toBe('true')
    expect(mark.find('[data-testid="setup-wordmark-glint"]').exists()).toBe(true)
    expect(w.find('[data-testid="setup-light"]').exists()).toBe(true)
    expect(w.find('[data-testid="setup-column"]').attributes('data-rise-after-arrival')).toBe(
      'true'
    )
    w.unmount()
  })

  it('ends the opening once the last block of Set up has risen, so later screens rise at once', async () => {
    emulateReducedMotion(false)
    const w = await mountSetup()
    const mark = () => w.find('[data-testid="setup-wordmark"]')
    const column = () => w.find('[data-testid="setup-column"]')
    const blocks = [...column().element.children]

    blocks[0].dispatchEvent(new Event('animationend', { bubbles: true }))
    await nextTick()
    expect(mark().attributes('data-arriving')).toBe('true')
    expect(column().attributes('data-rise-after-arrival')).toBe('true')

    blocks[blocks.length - 1].dispatchEvent(new Event('animationend', { bubbles: true }))
    await nextTick()
    expect(mark().attributes('data-arriving')).toBeUndefined()
    expect(mark().findAll('svg')).toHaveLength(1)
    expect(w.find('[data-testid="setup-light"]').exists()).toBe(false)
    expect(column().attributes('data-rise-after-arrival')).toBeUndefined()
    w.unmount()
  })

  it.each([
    ['when coming back from Change', false, { consent: CONSENT_FROM_CHANGE }],
    ['under reduced motion', true, {}]
  ])('opens straight onto Set up %s', async (_case, reduce, props) => {
    emulateReducedMotion(reduce)
    const w = mount(FirstUseTakeover, { props })
    await flushPromises()

    const mark = w.find('[data-testid="setup-wordmark"]')
    expect(mark.attributes('data-arriving')).toBeUndefined()
    expect(mark.findAll('svg')).toHaveLength(1)
    expect(w.find('[data-testid="setup-light"]').exists()).toBe(false)
    expect(
      w.find('[data-testid="setup-column"]').attributes('data-rise-after-arrival')
    ).toBeUndefined()
    w.unmount()
  })
})

describe('Set up beta-features opt-in', () => {
  async function openWith(persisted: Record<string, unknown>): Promise<Wrapper> {
    installApi({ settings: persisted })
    return mountSetup()
  }

  const betaRow = (w: Wrapper) => w.find('[data-testid="setup-consent-beta"]')
  const betaBox = (w: Wrapper) => w.find('[data-testid="setup-consent-beta"] [role="checkbox"]')
  const telemetryBox = (w: Wrapper) =>
    w.find('[data-testid="setup-consent-telemetry"] [role="checkbox"]')
  const isChecked = (el: ReturnType<typeof betaBox>) => el.attributes('aria-checked') === 'true'

  it('mirrors the telemetry choice until the user touches it, then diverges', async () => {
    const w = await openWith({ telemetryEnabled: true })
    expect(isChecked(betaBox(w))).toBe(true)

    await setChecked(telemetryBox(w), false)
    expect(isChecked(betaBox(w))).toBe(false)
    expect(betaBox(w).attributes('aria-readonly')).toBe('true')

    await setChecked(telemetryBox(w), true)
    expect(isChecked(betaBox(w))).toBe(true)

    await setChecked(betaBox(w), false)
    expect(isChecked(betaBox(w))).toBe(false)
    expect(isChecked(telemetryBox(w))).toBe(true)
  })

  it('never re-enables a touched toggle when telemetry is switched back on', async () => {
    const w = await openWith({ telemetryEnabled: true })
    await setChecked(betaBox(w), false)
    await setChecked(betaBox(w), true)
    await setChecked(telemetryBox(w), false)
    expect(isChecked(betaBox(w))).toBe(false)

    await setChecked(telemetryBox(w), true)
    expect(isChecked(betaBox(w))).toBe(false)
  })

  it('replays a persisted opt-out unchanged through a telemetry off/on cycle', async () => {
    const w = await openWith({ telemetryEnabled: true, betaFeaturesEnabled: false })
    expect(isChecked(betaBox(w))).toBe(false)
    await setChecked(telemetryBox(w), false)
    await setChecked(telemetryBox(w), true)
    expect(isChecked(betaBox(w))).toBe(false)
  })

  it('keeps a persisted opt-in when telemetry is off and saves it on install', async () => {
    const w = await openWith({ telemetryEnabled: false, betaFeaturesEnabled: true })
    expect(isChecked(betaBox(w))).toBe(true)

    await agree(w)
    await install(w)
    expect(window.api.setSetting).toHaveBeenCalledWith('telemetryEnabled', false)
    expect(window.api.setSetting).toHaveBeenCalledWith('betaFeaturesEnabled', true)
  })

  it('keeps the checkbox focusable and blocks activation without telemetry', async () => {
    const w = await openWith({ telemetryEnabled: false })
    const box = betaBox(w)
    const reasonId = box.attributes('aria-describedby')
    expect(box.attributes('disabled')).toBeUndefined()
    expect(box.attributes('aria-readonly')).toBe('true')
    expect(w.find(`#${reasonId}`).text()).toBe(
      'Beta features require confirming data sharing in Settings, even if telemetry is currently on.'
    )
    await box.trigger('click')
    expect(isChecked(betaBox(w))).toBe(false)

    await setChecked(telemetryBox(w), true)
    expect(betaBox(w).attributes('aria-readonly')).toBe('false')
    expect(betaRow(w).attributes('title')).toBeUndefined()
  })
})
