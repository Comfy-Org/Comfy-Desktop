import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { stubWindowApi } from '../lib/stubWindowApi'

const modalMock = vi.hoisted(() => ({ alert: vi.fn() }))
vi.mock('./useModal', () => ({ useModal: () => modalMock }))
vi.mock(import('../lib/telemetry'), async (importOriginal) => ({
  ...(await importOriginal()),
  emitTelemetryAction: vi.fn()
}))

import { emitTelemetryAction } from '../lib/telemetry'
import {
  closeDeployToCloud,
  deployToCloudTarget,
  dismissDeployToCloud,
  isPromotingToWorkspace,
  openDeployToCloud,
  useDeployToCloud
} from './useDeployToCloud'
import { useInstallContextMenu } from './useInstallContextMenu'
import type { Installation } from '../types/ipc'

const apiMock = {
  platform: 'darwin' as const,
  comfybuilder: {
    promoteLocalInstance: vi.fn(),
    openAgentApp: vi.fn(),
    prepareDeployHandoff: vi.fn()
  }
}
stubWindowApi(apiMock)

function makeInstall(overrides: Partial<Installation> = {}): Installation {
  return {
    id: 'inst-1',
    name: 'My "Flux" build',
    sourceId: 'standalone',
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    status: 'installed',
    installPath: '/Users/me/ComfyUI-Installs/My Flux build',
    ...overrides
  } as unknown as Installation
}

function mountDeploy() {
  let deploy!: ReturnType<typeof useDeployToCloud>
  let menu!: ReturnType<typeof useInstallContextMenu>
  mount(
    defineComponent({
      setup() {
        deploy = useDeployToCloud()
        menu = useInstallContextMenu({ canPromoteToWorkspace: () => true })
        return () => h('div')
      }
    })
  )
  return { deploy, menu }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  apiMock.comfybuilder.promoteLocalInstance.mockResolvedValue({ ok: true })
  apiMock.comfybuilder.openAgentApp.mockResolvedValue(true)
  apiMock.comfybuilder.prepareDeployHandoff.mockResolvedValue({
    ok: true,
    workspace: { id: 'ws-team', name: 'Studio Team' },
    snapshotPath: '/Users/me/ComfyUI-Installs/My Flux build/.launcher/snapshots/s.json'
  })
  closeDeployToCloud()
})

describe('the Deploy to Cloud dialog target', () => {
  it('opens on a build and closes again', () => {
    const inst = makeInstall()

    openDeployToCloud(inst)
    expect(deployToCloudTarget.value).toEqual(inst)

    closeDeployToCloud()
    expect(deployToCloudTarget.value).toBeNull()
  })
})

describe('Set up manually', () => {
  it('asks main to create the draft and stays silent on success', async () => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()

    await expect(deploy.setUpManually(inst)).resolves.toBe(true)

    expect(apiMock.comfybuilder.promoteLocalInstance).toHaveBeenCalledExactlyOnceWith(inst.id)
    expect(modalMock.alert).not.toHaveBeenCalled()
  })

  it('shows the build as creating, holds its menu item and refuses a second request', async () => {
    let finishPromotion!: (result: { ok: true }) => void
    apiMock.comfybuilder.promoteLocalInstance.mockReturnValue(
      new Promise((resolve) => {
        finishPromotion = resolve
      })
    )
    const inst = makeInstall()
    const { deploy, menu } = mountDeploy()

    const promotion = deploy.setUpManually(inst)

    expect(isPromotingToWorkspace(inst)).toBe(true)
    menu.openCardMenu(new MouseEvent('contextmenu'), inst)
    expect(
      menu.ctxMenuItems.value.find((item) => item.id === 'promote-to-workspace')
    ).toMatchObject({ label: 'Creating…', disabled: true })
    await expect(deploy.setUpManually(inst)).resolves.toBe(false)
    expect(apiMock.comfybuilder.promoteLocalInstance).toHaveBeenCalledOnce()

    finishPromotion({ ok: true })
    await expect(promotion).resolves.toBe(true)
    expect(isPromotingToWorkspace(inst)).toBe(false)
  })

  it('surfaces a draft creation failure', async () => {
    apiMock.comfybuilder.promoteLocalInstance.mockResolvedValue({
      ok: false,
      message: 'Snapshot upload failed.',
      reason: 'builder'
    })
    const { deploy } = mountDeploy()

    await expect(deploy.setUpManually(makeInstall())).resolves.toBe(false)

    expect(modalMock.alert).toHaveBeenCalledExactlyOnceWith({
      title: 'Could not deploy to Cloud',
      message: 'Snapshot upload failed.'
    })
  })

  it('surfaces a draft creation error', async () => {
    apiMock.comfybuilder.promoteLocalInstance.mockRejectedValue(new Error('Offline'))
    const { deploy } = mountDeploy()

    await expect(deploy.setUpManually(makeInstall())).resolves.toBe(false)

    expect(modalMock.alert).toHaveBeenCalledExactlyOnceWith({
      title: 'Could not deploy to Cloud',
      message: 'Offline'
    })
  })
})

describe('Use your agent', () => {
  it.each(['claude', 'codex'] as const)(
    'asks main to open %s with a prompt naming the build and its folder',
    async (app) => {
      const inst = makeInstall()
      const { deploy } = mountDeploy()

      await expect(deploy.openAgent(app, inst)).resolves.toEqual({ kind: 'done' })

      expect(apiMock.comfybuilder.prepareDeployHandoff).toHaveBeenCalledExactlyOnceWith(inst.id)

      const [askedApp, prompt] = apiMock.comfybuilder.openAgentApp.mock.calls[0]!
      expect(askedApp).toBe(app)
      expect(prompt).toContain('comfy skills show comfy-build')
      expect(prompt).toContain('Build name: "My \\"Flux\\" build"')
      expect(prompt).toContain('Install folder: "/Users/me/ComfyUI-Installs/My Flux build"')
      expect(prompt).toContain('Snapshot, inside the install folder: ".launcher/snapshots/s.json"')
      expect(prompt).toContain('Comfy Cloud workspace: "Studio Team" (id "ws-team")')
    }
  )

  it('reports an agent app that could not open', async () => {
    apiMock.comfybuilder.openAgentApp.mockRejectedValue(new Error('IPC gone'))
    const { deploy } = mountDeploy()

    await expect(deploy.openAgent('claude', makeInstall())).resolves.toEqual({ kind: 'failed' })
  })

  it('opens no agent app when Desktop could not get the build ready', async () => {
    apiMock.comfybuilder.prepareDeployHandoff.mockResolvedValue({
      ok: false,
      message: 'Sign in to Comfy Cloud first.',
      reason: 'auth'
    })
    const { deploy } = mountDeploy()

    await expect(deploy.openAgent('claude', makeInstall())).resolves.toEqual({
      kind: 'not-prepared',
      message: 'Sign in to Comfy Cloud first.',
      reason: 'auth'
    })
    expect(apiMock.comfybuilder.openAgentApp).not.toHaveBeenCalled()
  })

  it('copies nothing when getting the build ready throws', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    apiMock.comfybuilder.prepareDeployHandoff.mockRejectedValue(new Error('IPC gone'))
    const { deploy } = mountDeploy()

    await expect(deploy.copyPrompt(makeInstall())).resolves.toEqual({
      kind: 'not-prepared',
      message: 'IPC gone',
      reason: 'other'
    })
    expect(writeText).not.toHaveBeenCalled()
  })

  it('copies the same prompt it would hand an agent app', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const inst = makeInstall()
    const { deploy } = mountDeploy()

    await expect(deploy.copyPrompt(inst)).resolves.toEqual({ kind: 'done' })
    await deploy.openAgent('codex', inst)

    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      apiMock.comfybuilder.openAgentApp.mock.calls[0]![1]
    )
  })

  it('reports a prompt the clipboard refused', async () => {
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    const { deploy } = mountDeploy()

    await expect(deploy.copyPrompt(makeInstall())).resolves.toEqual({ kind: 'failed' })
  })
})

describe('Deploy to Cloud telemetry', () => {
  function events(name: string): Record<string, unknown>[] {
    return vi
      .mocked(emitTelemetryAction)
      .mock.calls.filter(([event]) => event === name)
      .map(([, context]) => context as Record<string, unknown>)
  }

  function openedSessionId(): string {
    const [opened] = events('comfy.desktop.deploy_to_cloud.opened')
    return opened!.deploy_session_id as string
  }

  it('reports opening from a build menu with a new id for each opening', () => {
    openDeployToCloud(makeInstall({ id: 'inst-a' }))
    openDeployToCloud(makeInstall({ id: 'inst-b' }))

    const opened = events('comfy.desktop.deploy_to_cloud.opened')
    expect(opened).toHaveLength(2)
    expect(opened[0]).toEqual({ deploy_session_id: expect.any(String), entry: 'build_menu' })
    expect(opened[0]!.deploy_session_id).not.toBe(opened[1]!.deploy_session_id)
  })

  it('ends the first opening as dismissed when the dialog moves to another build', async () => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(makeInstall({ id: 'inst-0' }))
    const firstId = openedSessionId()
    openDeployToCloud(inst)
    const secondId = events('comfy.desktop.deploy_to_cloud.opened')[1]!.deploy_session_id

    await deploy.copyPrompt(inst)

    expect(events('comfy.desktop.deploy_to_cloud.dismissed')).toEqual([
      { deploy_session_id: firstId }
    ])
    expect(events('comfy.desktop.deploy_to_cloud.path_chosen')).toEqual([
      { deploy_session_id: secondId, path: 'copy_prompt' }
    ])
  })

  it('reports nothing new when the dialog is asked to open on the build it already shows', () => {
    const inst = makeInstall()
    openDeployToCloud(inst)
    openDeployToCloud(inst)

    expect(events('comfy.desktop.deploy_to_cloud.opened')).toHaveLength(1)
    expect(events('comfy.desktop.deploy_to_cloud.dismissed')).toEqual([])
  })

  it.each(['workspace', 'auth', 'build_limit', 'disk', 'permissions', 'path'] as const)(
    'reports the %s reason main gave, whatever the message says',
    async (reason) => {
      apiMock.comfybuilder.promoteLocalInstance.mockResolvedValue({
        ok: false,
        message: 'EACCES: permission denied /Users/me/Build limit/workspace',
        reason
      })
      const inst = makeInstall()
      const { deploy } = mountDeploy()
      openDeployToCloud(inst)

      await deploy.setUpManually(inst)

      expect(events('comfy.desktop.deploy_to_cloud.finished')[0]).toMatchObject({
        error_bucket: reason
      })
    }
  )

  it('reports a reason main does not list as other', async () => {
    apiMock.comfybuilder.promoteLocalInstance.mockResolvedValue({
      ok: false,
      message: 'Build limit reached',
      reason: 'quota'
    })
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.setUpManually(inst)

    expect(events('comfy.desktop.deploy_to_cloud.finished')[0]).toMatchObject({
      error_bucket: 'other'
    })
  })

  it('reports a set up the bridge rejected as other', async () => {
    apiMock.comfybuilder.promoteLocalInstance.mockRejectedValue(new Error('ENOSPC: no space'))
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.setUpManually(inst)

    expect(events('comfy.desktop.deploy_to_cloud.finished')[0]).toMatchObject({
      error_bucket: 'other'
    })
  })

  it('reports opening from the build page button', async () => {
    const { menu } = mountDeploy()

    await menu.triggerAction('promote-to-workspace', makeInstall(), {
      deployEntry: 'build_page_button'
    })

    expect(events('comfy.desktop.deploy_to_cloud.opened')).toEqual([
      { deploy_session_id: expect.any(String), entry: 'build_page_button' }
    ])
  })

  it('reports closing without picking a way to set it up', () => {
    openDeployToCloud(makeInstall())
    const id = openedSessionId()

    dismissDeployToCloud()

    expect(events('comfy.desktop.deploy_to_cloud.dismissed')).toEqual([{ deploy_session_id: id }])
    expect(deployToCloudTarget.value).toBeNull()
  })

  it('does not report a dismissal once a way was picked', async () => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)
    await deploy.copyPrompt(inst)

    dismissDeployToCloud()

    expect(events('comfy.desktop.deploy_to_cloud.dismissed')).toEqual([])
  })

  it('reports set up manually from pick to a created draft', async () => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)
    const id = openedSessionId()

    const promotion = deploy.setUpManually(inst)
    closeDeployToCloud()
    await promotion

    expect(events('comfy.desktop.deploy_to_cloud.path_chosen')).toEqual([
      { deploy_session_id: id, path: 'manual' }
    ])
    expect(events('comfy.desktop.deploy_to_cloud.finished')).toEqual([
      { deploy_session_id: id, path: 'manual', outcome: 'done', duration_ms: expect.any(Number) }
    ])
    expect(events('comfy.desktop.deploy_to_cloud.dismissed')).toEqual([])
  })

  it('reports a failed manual set up as an error bucket, never its message', async () => {
    apiMock.comfybuilder.promoteLocalInstance.mockResolvedValue({
      ok: false,
      message: 'ENOENT: no such file /Users/me/ComfyUI-Installs/My Flux build',
      reason: 'path'
    })
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.setUpManually(inst)

    const [finished] = events('comfy.desktop.deploy_to_cloud.finished')
    expect(finished).toMatchObject({ path: 'manual', outcome: 'failed', error_bucket: 'path' })
    expect(JSON.stringify(finished)).not.toContain('/Users/me')
  })

  it.each(['claude', 'codex'] as const)('reports handing the build to %s', async (app) => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)
    const id = openedSessionId()

    await deploy.openAgent(app, inst)

    expect(events('comfy.desktop.deploy_to_cloud.path_chosen')).toEqual([
      { deploy_session_id: id, path: app }
    ])
    expect(events('comfy.desktop.deploy_to_cloud.finished')).toEqual([
      { deploy_session_id: id, path: app, outcome: 'done', duration_ms: expect.any(Number) }
    ])
  })

  it('reports a build Desktop could not get ready', async () => {
    apiMock.comfybuilder.prepareDeployHandoff.mockResolvedValue({
      ok: false,
      message: 'Not signed in.',
      reason: 'auth'
    })
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.openAgent('claude', inst)

    expect(events('comfy.desktop.deploy_to_cloud.finished')).toEqual([
      expect.objectContaining({
        path: 'claude',
        outcome: 'not_prepared',
        error_bucket: 'auth'
      })
    ])
  })

  it('reports an agent app that would not open and a copy the clipboard refused', async () => {
    apiMock.comfybuilder.openAgentApp.mockResolvedValue(false)
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.openAgent('codex', inst)
    await deploy.copyPrompt(inst)

    expect(
      events('comfy.desktop.deploy_to_cloud.finished').map(({ path, outcome }) => [path, outcome])
    ).toEqual([
      ['codex', 'failed'],
      ['copy_prompt', 'failed']
    ])
  })

  it('reports a hand-off the person walked away from', async () => {
    const inst = makeInstall()
    const { deploy } = mountDeploy()
    openDeployToCloud(inst)

    await deploy.copyPrompt(inst, () => false)

    expect(events('comfy.desktop.deploy_to_cloud.finished')).toEqual([
      expect.objectContaining({ path: 'copy_prompt', outcome: 'abandoned' })
    ])
  })
})
