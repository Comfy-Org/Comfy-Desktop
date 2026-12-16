import { beforeEach, describe, expect, it, vi } from 'vitest'

import { init } from '../i18n'
import { ComfyBuilderApiError } from '../../comfybuilder/client'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown> | unknown

const mocks = vi.hoisted(() => ({
  workspaceId: 'ws-1',
  authGeneration: 1,
  subject: 'user-1',
  handlers: new Map<string, Handler>(),
  isPanel: true,
  signedIn: true,
  role: 'owner' as string | undefined,
  openExternalUrl: vi.fn(async (_url: string) => {}),
  openCloudDeployment: vi.fn(async (_workspaceId: string, _deploymentId: string) => false),
  startDeployment: vi.fn(async (_id: string) => {}),
  stopDeployment: vi.fn(async (_id: string) => {}),
  deleteDeployment: vi.fn(async (_id: string) => {}),
  listBuilds: vi.fn(async () => [{ id: 'b1', name: 'Build' }]),
  listLiveDeployments: vi.fn(async (): Promise<unknown[]> => []),
  listCloudBuilds: vi.fn(async (): Promise<unknown[]> => [{ deploymentId: 'd1' }]),
  loadCloudBuildDetails: vi.fn(async (): Promise<unknown> => ({ deployment: {} })),
  comfyTagOf: vi.fn(async () => undefined),
  loadCloudBuildContents: vi.fn(async (): Promise<unknown> => ({ customNodes: [], models: [] })),
  updateCloudBuild: vi.fn(async (): Promise<string> => 'updated')
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler)
  }
}))
vi.mock('../../host/registry', () => ({ isPanelSender: () => mocks.isPanel }))
vi.mock('../openExternal', () => ({ openExternalUrl: mocks.openExternalUrl }))
vi.mock('../../apps/openInComfy', () => ({ openCloudDeployment: mocks.openCloudDeployment }))
vi.mock('../../devplatform/config', () => ({
  CLOUD_WEB_BASE_URL: 'https://cloud.comfy.org',
  PLATFORM_WEB_BASE_URL: 'https://platform.comfy.org'
}))
vi.mock('../../devplatform/session', () => ({
  getBuilderClient: () => ({ listBuilds: mocks.listBuilds }),
  getDeployClient: () => ({
    startDeployment: mocks.startDeployment,
    stopDeployment: mocks.stopDeployment,
    deleteDeployment: mocks.deleteDeployment,
    listLiveDeployments: mocks.listLiveDeployments
  }),
  getCloudSession: () => ({
    isSignedIn: () => mocks.signedIn,
    currentAuthGeneration: () => mocks.authGeneration,
    currentSubject: () => mocks.subject,
    status: () => ({ workspaceId: mocks.workspaceId, role: mocks.role })
  })
}))
vi.mock('../../devplatform/cloudBuilds', () => ({ listCloudBuilds: mocks.listCloudBuilds }))
vi.mock('../../devplatform/cloudBuildDetails', () => ({
  loadCloudBuildDetails: mocks.loadCloudBuildDetails,
  loadCloudBuildContents: mocks.loadCloudBuildContents,
  updateCloudBuild: mocks.updateCloudBuild
}))
vi.mock('../../devplatform/comfyTags', () => ({ comfyTagOf: mocks.comfyTagOf }))

import {
  MANAGED_BUILDS_CHANNELS,
  cloudBuildUrl,
  platformPageUrl,
  registerManagedBuildsHandlers
} from './registerManagedBuildsHandlers'

const MAIN_FRAME = {}
const EVENT = { sender: { mainFrame: MAIN_FRAME }, senderFrame: MAIN_FRAME }

function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return Promise.resolve(handler(EVENT, ...args))
}

beforeEach(() => {
  init('en')
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.isPanel = true
  mocks.workspaceId = 'ws-1'
  mocks.authGeneration = 1
  mocks.subject = 'user-1'
  mocks.signedIn = true
  mocks.role = 'owner'
  registerManagedBuildsHandlers()
})

describe('managed builds URLs', () => {
  it('opens a deployment in the Cloud editor of its workspace', () => {
    expect(cloudBuildUrl('ws 1', 'd1')).toBe(
      'https://cloud.comfy.org/?workspace=ws+1&deployment=d1'
    )
  })

  it('links builds and deployments to their Platform pages', () => {
    expect(platformPageUrl('ws-1', { kind: 'build', buildId: 'b/1' })).toBe(
      'https://platform.comfy.org/profile/builds/b%2F1?workspace=ws-1'
    )
    expect(platformPageUrl('ws-1', { kind: 'deployment', deploymentId: 'd1' })).toBe(
      'https://platform.comfy.org/profile/deployments/d1?workspace=ws-1'
    )
  })
})

describe('registerManagedBuildsHandlers', () => {
  it('translates an update outcome at response time while preserving the workspace guard', async () => {
    mocks.updateCloudBuild.mockImplementationOnce(async () => {
      init('zh')
      return 'not-newer'
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r1')).resolves.toEqual({
      ok: false,
      message: '此部署已在运行所选版本或更新的版本。'
    })
    mocks.startDeployment.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'start')).resolves.toEqual(
      {
        ok: false,
        message: '工作区已更改。请确认当前工作区后重试。'
      }
    )
  })

  it('preserves an unfamiliar Cloud refusal while translating known permission codes', async () => {
    init('zh')
    const start = () => call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'start')
    mocks.startDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError('forbidden', 'internal', 403, 'permission_denied')
    )
    await expect(start()).resolves.toEqual({
      ok: false,
      message: '你没有更改此部署的权限。请联系工作区管理员或项目管理员。'
    })
    mocks.startDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError('forbidden', 'Workspace quota: 2', 403, 'quota')
    )
    await expect(start()).resolves.toEqual({ ok: false, message: 'Workspace quota: 2' })
  })

  it('lists Cloud builds only when the user is signed in', async () => {
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([
      { deploymentId: 'd1' }
    ])
    mocks.signedIn = false
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([])
    expect(mocks.listCloudBuilds).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['start', 'startDeployment'],
    ['stop', 'stopDeployment'],
    ['delete', 'deleteDeployment']
  ] as const)('runs %s on the deployment', async (action, method) => {
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', action)).resolves.toEqual({
      ok: true
    })
    expect(mocks[method]).toHaveBeenCalledWith('d1')
  })

  it.each(['owner', 'admin', 'member', undefined])(
    'leaves Comfy Cloud to decide whether a %s may start, stop or delete a deployment',
    async (role) => {
      mocks.role = role
      for (const action of ['start', 'stop', 'delete']) {
        await expect(
          call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', action)
        ).resolves.toEqual({ ok: true })
      }
      expect(mocks.startDeployment).toHaveBeenCalledWith('d1')
      expect(mocks.stopDeployment).toHaveBeenCalledWith('d1')
      expect(mocks.deleteDeployment).toHaveBeenCalledWith('d1')
    }
  )

  it('says the person lacks permission when Comfy Cloud refuses a change', async () => {
    mocks.startDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError(
        'forbidden',
        'changing a deployment in a project needs project.deployments write there',
        403,
        'permission_denied'
      )
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'start')).resolves.toEqual(
      {
        ok: false,
        message:
          'You don’t have permission to change this deployment. Ask a workspace admin or the project’s admin.'
      }
    )
  })

  it('says a frozen project can still be stopped when Comfy Cloud refuses a start', async () => {
    mocks.startDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError('forbidden', 'project is frozen', 403, 'project_frozen')
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'start')).resolves.toEqual(
      {
        ok: false,
        message:
          'This deployment’s project is frozen, so it can’t start or change. You can still stop or delete it.'
      }
    )
  })

  it('shows Comfy Cloud’s own words for any other refusal it gives a reason for', async () => {
    mocks.startDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError(
        'forbidden',
        'Projects aren’t available in this workspace.',
        403,
        'projects_not_available'
      )
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'start')).resolves.toEqual(
      { ok: false, message: 'Projects aren’t available in this workspace.' }
    )
  })

  it('asks to sign in again when Comfy Cloud refuses the sign-in, even though the session ended', async () => {
    mocks.stopDeployment.mockImplementationOnce(async () => {
      mocks.workspaceId = ''
      throw new ComfyBuilderApiError(
        'unauthorized',
        'Sign in to Comfy Cloud again to change this deployment.',
        401
      )
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'stop')).resolves.toEqual({
      ok: false,
      message: 'Sign in to Comfy Cloud again to change this deployment.'
    })
  })

  it('says the workspace changed when it changes while a deployment action runs', async () => {
    mocks.stopDeployment.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'stop')).resolves.toEqual({
      ok: false,
      message: 'Your workspace changed. Check the active workspace and try again.'
    })
  })

  it('refuses unknown actions, other senders and a disabled flag', async () => {
    await expect(
      call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'restart')
    ).resolves.toMatchObject({ ok: false })
    mocks.isPanel = false
    await expect(
      call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'stop')
    ).resolves.toMatchObject({ ok: false })
    mocks.isPanel = true
    expect(mocks.stopDeployment).not.toHaveBeenCalled()
  })

  it('returns the API error message when an action fails', async () => {
    mocks.stopDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError('server', 'Deployment is busy', 409)
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'stop')).resolves.toEqual({
      ok: false,
      message: 'Deployment is busy'
    })
  })

  it('opens Platform and Cloud links with a campaign, and copies a plain link', async () => {
    await call(MANAGED_BUILDS_CHANNELS.openOnPlatform, { kind: 'build', buildId: 'b1' })
    await call(MANAGED_BUILDS_CHANNELS.openCloudBuild, 'd1')

    const [platformUrl, cloudUrl] = mocks.openExternalUrl.mock.calls.map(([url]) => new URL(url))
    expect(platformUrl!.pathname).toBe('/profile/builds/b1')
    expect(platformUrl!.searchParams.get('utm_campaign')).toBe('desktop_managed_builds')
    expect(cloudUrl!.searchParams.get('deployment')).toBe('d1')
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildLink, 'd1')).resolves.toBe(
      'https://cloud.comfy.org/?workspace=ws-1&deployment=d1'
    )
  })

  it('opens a Cloud build in the Cloud window when it can, not the browser', async () => {
    mocks.openCloudDeployment.mockResolvedValueOnce(true)

    await call(MANAGED_BUILDS_CHANNELS.openCloudBuild, 'd1', 'hunyuan-prod')

    expect(mocks.openCloudDeployment).toHaveBeenCalledWith('ws-1', 'd1', 'hunyuan-prod')
    expect(mocks.openExternalUrl).not.toHaveBeenCalled()
  })

  it('answers only the top-frame panel', async () => {
    mocks.isPanel = false
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([])
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildLink, 'd1')).resolves.toBeNull()
    await call(MANAGED_BUILDS_CHANNELS.openOnPlatform, { kind: 'build', buildId: 'b1' })
    await call(MANAGED_BUILDS_CHANNELS.openCloudBuild, 'd1')
    expect(mocks.listCloudBuilds).not.toHaveBeenCalled()
    expect(mocks.openExternalUrl).not.toHaveBeenCalled()
  })

  it('says the connection failed without the API path when Cloud cannot be reached', async () => {
    mocks.stopDeployment.mockRejectedValueOnce(
      new ComfyBuilderApiError('network', 'Request to /v1/deployments/d1/stop failed: ECONNRESET')
    )
    const result = await call(MANAGED_BUILDS_CHANNELS.runCloudBuildAction, 'd1', 'stop')
    expect(result).toEqual({ ok: false, message: expect.not.stringContaining('/v1/') })
  })

  it('fails the listing, rather than answering an empty one, when Cloud cannot be read', async () => {
    mocks.listBuilds.mockRejectedValueOnce(new ComfyBuilderApiError('server', 'down', 503))
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).rejects.toThrow(
      'Could not list Comfy Cloud deployments'
    )
    mocks.listCloudBuilds.mockRejectedValueOnce(new Error('release lookup failed'))
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).rejects.toThrow(
      'Could not list Comfy Cloud deployments'
    )
  })

  it('counts a teammate deployment as a workspace build when the user authored none', async () => {
    mocks.listBuilds.mockResolvedValueOnce([])
    mocks.listLiveDeployments.mockResolvedValueOnce([{ id: 'd9' }])
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(true)
  })

  it('tells whether the workspace has any builds, quietly false on failure', async () => {
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(true)
    mocks.listBuilds.mockResolvedValueOnce([])
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(false)
    mocks.listBuilds.mockRejectedValueOnce(new Error('offline'))
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(false)
  })

  it('says no builds when the workspace changed while checking', async () => {
    mocks.listBuilds.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
      return [{ id: 'b1', name: 'Build' }]
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(false)
  })

  it('drops results when the workspace switched away and back while listing', async () => {
    const switchAwayAndBack = async () => {
      mocks.authGeneration += 2
      return [{ id: 'b1', name: 'Build' }]
    }
    mocks.listBuilds.mockImplementationOnce(switchAwayAndBack)
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(false)
    mocks.listBuilds.mockImplementationOnce(switchAwayAndBack)
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([])
  })

  it('drops a listing when the workspace switched away during it', async () => {
    mocks.listBuilds.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
      mocks.authGeneration += 1
      return [{ id: 'b1', name: 'Build' }]
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([])
  })

  it('drops a listing when another account signed in during it', async () => {
    const signInAnotherAccount = async () => {
      mocks.subject = 'user-2'
      return [{ id: 'b1', name: 'Build' }]
    }
    mocks.listBuilds.mockImplementationOnce(signInAnotherAccount)
    await expect(call(MANAGED_BUILDS_CHANNELS.listCloudBuilds)).resolves.toEqual([])
    mocks.subject = 'user-1'
    mocks.listBuilds.mockImplementationOnce(signInAnotherAccount)
    await expect(call(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds)).resolves.toBe(false)
  })

  it('ignores a malformed Platform target', async () => {
    await call(MANAGED_BUILDS_CHANNELS.openOnPlatform, { kind: 'build', buildId: '' })
    await call(MANAGED_BUILDS_CHANNELS.openOnPlatform, { kind: 'other' })
    expect(mocks.openExternalUrl).not.toHaveBeenCalled()
  })

  it('reads a Cloud build’s details and contents for a signed-in panel', async () => {
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, 'd1')).resolves.toEqual({
      deployment: {}
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildContents, 'd1')).resolves.toEqual({
      customNodes: [],
      models: []
    })
    mocks.signedIn = false
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, 'd1')).resolves.toBeNull()
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildContents, 'd1')).resolves.toBeNull()
  })

  it('answers null when the details read fails or the id is not one', async () => {
    mocks.loadCloudBuildDetails.mockRejectedValueOnce(new Error('down'))
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, 'd1')).resolves.toBeNull()
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, '')).resolves.toBeNull()
    expect(mocks.loadCloudBuildDetails).toHaveBeenCalledTimes(1)
  })

  it('names commit pins by their ComfyUI version tag', async () => {
    await call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, 'd1')
    expect(mocks.loadCloudBuildDetails).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'd1',
      expect.any(Date),
      mocks.comfyTagOf
    )
  })

  it('drops details that land after the workspace changed', async () => {
    mocks.loadCloudBuildDetails.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
      return { deployment: {} }
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.cloudBuildDetails, 'd1')).resolves.toBeNull()
  })

  it('updates a Cloud build for any workspace member and lets Comfy Cloud decide', async () => {
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r2')).resolves.toEqual({
      ok: true
    })
    expect(mocks.updateCloudBuild).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'd1',
      'r2',
      expect.any(Function)
    )
    mocks.role = 'member'
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r2')).resolves.toEqual({
      ok: true
    })
    mocks.updateCloudBuild.mockRejectedValueOnce(
      new ComfyBuilderApiError(
        'forbidden',
        'needs project.deployments write',
        403,
        'permission_denied'
      )
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r2')).resolves.toEqual({
      ok: false,
      message:
        'You don’t have permission to change this deployment. Ask a workspace admin or the project’s admin.'
    })
    expect(mocks.updateCloudBuild).toHaveBeenCalledTimes(3)
  })

  it('says the workspace changed when it changes while an update runs', async () => {
    mocks.updateCloudBuild.mockImplementationOnce(async () => {
      mocks.workspaceId = 'ws-2'
      return 'updated'
    })
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r2')).resolves.toEqual({
      ok: false,
      message: 'Your workspace changed. Check the active workspace and try again.'
    })
  })

  it('says why an update was refused', async () => {
    mocks.updateCloudBuild.mockResolvedValueOnce('not-newer')
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r1')).resolves.toEqual({
      ok: false,
      message: 'This deployment already runs that version or a newer one.'
    })
    mocks.updateCloudBuild.mockResolvedValueOnce('not-deployable')
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r4')).resolves.toEqual({
      ok: false,
      message: 'That version isn’t ready to deploy yet.'
    })
    mocks.updateCloudBuild.mockRejectedValueOnce(
      new ComfyBuilderApiError('server', 'Another update is waiting.', 409)
    )
    await expect(call(MANAGED_BUILDS_CHANNELS.updateCloudBuild, 'd1', 'r2')).resolves.toEqual({
      ok: false,
      message: 'Another update is waiting.'
    })
  })
})
