import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async (importOriginal) =>
  (await import('../lib/vueI18nWithAppMessages')).vueI18nWithAppMessages(importOriginal)
)

const mockConfirm = vi.hoisted(() => vi.fn())
vi.mock('./useModal', () => ({
  useModal: () => ({ confirm: mockConfirm })
}))

const sessionState = vi.hoisted(() => ({
  runningInstances: new Map<string, unknown>(),
  launchingInstances: new Map<string, unknown>()
}))
vi.mock('../stores/sessionStore', () => ({
  useSessionStore: () => sessionState
}))

const installationCategories = vi.hoisted(() => new Map<string, string>())
vi.mock('../stores/installationStore', () => ({
  useInstallationStore: () => ({
    getById: (id: string) => {
      const sourceCategory = installationCategories.get(id)
      return sourceCategory ? { id, sourceCategory } : undefined
    }
  })
}))

const progressOperations = vi.hoisted(
  () => new Map<string, { finished: boolean; opKind: string }>()
)
vi.mock('../stores/progressStore', () => ({
  useProgressStore: () => ({ operations: progressOperations })
}))

const mockInstallUpdate = vi.hoisted(() => vi.fn())
const mockGetActiveOperations = vi.hoisted(() => vi.fn())
const mockIsInstallRunning = vi.hoisted(() => vi.fn())
;(
  window as unknown as {
    api: {
      installUpdate: typeof mockInstallUpdate
      getActiveOperations: typeof mockGetActiveOperations
      isInstallRunning: typeof mockIsInstallRunning
    }
  }
).api = {
  installUpdate: mockInstallUpdate,
  getActiveOperations: mockGetActiveOperations,
  isInstallRunning: mockIsInstallRunning
}

import { useAppUpdatePrompts } from './useAppUpdatePrompts'

const CLOSES_AND_OPENS = 'Comfy Desktop closes and opens again to finish the update.'
const BUILDS_STOP = `${CLOSES_AND_OPENS} Running builds will stop.`
const INSTALLS_STOP = `${CLOSES_AND_OPENS} Changes to your builds will stop.`
const BUILDS_AND_INSTALLS_STOP = `${CLOSES_AND_OPENS} Running builds and changes to your builds will stop.`

async function readyPrompt(version: string | null): Promise<Record<string, unknown>> {
  await useAppUpdatePrompts().showAppUpdateRestartPrompt(version)
  return mockConfirm.mock.calls[0]?.[0] as Record<string, unknown>
}

describe('useAppUpdatePrompts ready prompt', () => {
  beforeEach(() => {
    sessionState.runningInstances.clear()
    sessionState.launchingInstances.clear()
    installationCategories.clear()
    progressOperations.clear()
    mockConfirm.mockReset().mockResolvedValue(false)
    mockInstallUpdate.mockReset()
    mockGetActiveOperations.mockReset().mockResolvedValue([])
    mockIsInstallRunning.mockReset().mockResolvedValue(false)
  })

  it('names the version and says Desktop closes and opens again', async () => {
    expect(await readyPrompt('1.2.5')).toMatchObject({
      title: 'Comfy Desktop v1.2.5 is ready',
      message: CLOSES_AND_OPENS,
      confirmLabel: 'Update & restart'
    })
  })

  it('falls back to a title without a version', async () => {
    expect(await readyPrompt(null)).toMatchObject({ title: 'A Comfy Desktop update is ready' })
  })

  it.each([
    ['running', 'runningInstances'],
    ['starting', 'launchingInstances']
  ] as const)('warns that builds stop while a local build is %s', async (_state, store) => {
    installationCategories.set('build-1', 'local')
    sessionState[store].set('build-1', {})

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: BUILDS_STOP })
  })

  it('does not warn when only a remote ComfyUI is connected', async () => {
    installationCategories.set('server-1', 'remote')
    sessionState.runningInstances.set('server-1', {})

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: CLOSES_AND_OPENS })
  })

  it('warns when a remote ComfyUI and a local build are both running', async () => {
    installationCategories.set('server-1', 'remote')
    installationCategories.set('build-1', 'local')
    sessionState.runningInstances.set('server-1', {})
    sessionState.runningInstances.set('build-1', {})

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: BUILDS_STOP })
  })

  it('warns while a local Performance Test is starting', async () => {
    installationCategories.set('build-1', 'local')
    sessionState.launchingInstances.set('performance-test:build-1', {})

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: BUILDS_STOP })
  })

  it('warns that an install in progress will stop', async () => {
    progressOperations.set('build-2', { finished: false, opKind: 'install' })

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: INSTALLS_STOP })
  })

  it('warns about running builds and installs together', async () => {
    installationCategories.set('build-1', 'local')
    sessionState.runningInstances.set('build-1', {})
    progressOperations.set('build-2', { finished: false, opKind: 'update' })

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: BUILDS_AND_INSTALLS_STOP })
  })

  it('warns about an update that another window started', async () => {
    mockGetActiveOperations.mockResolvedValue([
      { installationId: 'build-2', actionId: 'update-comfyui' }
    ])

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: INSTALLS_STOP })
  })

  it('warns about a first install that another window started', async () => {
    mockIsInstallRunning.mockResolvedValue(true)

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: INSTALLS_STOP })
  })

  it('does not count a launch or an update check in another window as an install', async () => {
    mockGetActiveOperations.mockResolvedValue([
      { installationId: 'server-1', actionId: 'launch' },
      { installationId: 'build-2', actionId: 'check-update' }
    ])

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: CLOSES_AND_OPENS })
  })

  it('ignores finished operations and launches', async () => {
    progressOperations.set('build-2', { finished: true, opKind: 'install' })
    progressOperations.set('build-3', { finished: false, opKind: 'launch' })

    expect(await readyPrompt('1.2.5')).toMatchObject({ message: CLOSES_AND_OPENS })
  })

  it('installs only after the person confirms', async () => {
    await readyPrompt('1.2.5')
    expect(mockInstallUpdate).not.toHaveBeenCalled()

    mockConfirm.mockResolvedValueOnce(true)
    await useAppUpdatePrompts().showAppUpdateRestartPrompt('1.2.5')
    expect(mockInstallUpdate).toHaveBeenCalledOnce()
  })
})
