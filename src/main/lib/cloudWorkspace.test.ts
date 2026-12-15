import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthStatus, Workspace } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { InstallationRecord } from '../installations'
import type { ComfyWindowEntry } from '../host/registry'
import type { DesktopDeploymentPicks } from '../cloud/deploymentPick'

const state = vi.hoisted(() => ({
  status: { signedIn: true, workspaceId: 'personal-id', workspaceType: 'personal' } as AuthStatus,
  selected: 'personal' as string | undefined,
  subject: 'user-1' as string | null,
  listWorkspaces: vi.fn<() => Promise<Workspace[]>>(),
  getInstallation: vi.fn<() => Promise<InstallationRecord | null>>(),
  undoDesktopPick: vi.fn<(installation: InstallationRecord) => Promise<DesktopDeploymentPicks>>(),
  reapplyDesktopPick: vi.fn<(...args: unknown[]) => Promise<void>>()
}))

vi.mock('../devplatform/session', () => ({
  getCloudSession: () => ({
    status: () => state.status,
    currentSubject: () => state.subject,
    listWorkspaces: state.listWorkspaces
  })
}))
vi.mock('../settings', () => ({ get: () => state.selected }))
vi.mock('../installations', () => ({ get: state.getInstallation }))
vi.mock('../cloud/deploymentPick', () => ({
  undoDesktopDeploymentPicks: state.undoDesktopPick,
  reapplyDesktopDeploymentPicks: state.reapplyDesktopPick
}))

import { LOAD_RETRY_DELAY_MS, navigatorFor } from '../host/buildNavigator'
import { cloudReloadUrl, cloudWorkspaceUrl, syncCloudWindowWorkspace } from './cloudWorkspace'

const CLOUD: InstallationRecord = {
  id: 'cloud',
  name: 'Comfy Cloud',
  sourceId: 'cloud',
  status: 'installed',
  installPath: '',
  createdAt: '2026-01-01T00:00:00.000Z'
}
const CLOUD_URL = 'https://cloud.comfy.org/?utm_source=comfy.desktop&utm_medium=app_feature'
const UNDONE: DesktopDeploymentPicks = {
  'personal-id': {
    origin: 'https://cloud.comfy.org',
    value: 'personal-id|d-build',
    earlier: null
  }
}

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(() => {
  vi.clearAllMocks()
  state.status = { signedIn: true, workspaceId: 'personal-id', workspaceType: 'personal' }
  state.selected = 'personal'
  state.subject = 'user-1'
  state.listWorkspaces.mockResolvedValue([
    { id: 'personal-id', name: 'Personal Workspace', type: 'personal', role: 'owner' },
    { id: 'team-a', name: 'Team A', type: 'team', role: 'member' }
  ])
  state.getInstallation.mockResolvedValue(CLOUD)
  state.undoDesktopPick.mockResolvedValue({})
  state.reapplyDesktopPick.mockResolvedValue(undefined)
})

describe('Cloud launch workspace', () => {
  it.each(['team-a', 'team-b'])(
    'opens the selected %s even while the Desktop session is still on Personal',
    async (workspaceId) => {
      state.selected = workspaceId
      const url = new URL(await cloudWorkspaceUrl(CLOUD, CLOUD_URL))

      expect(url.searchParams.get('workspace')).toBe(workspaceId)
      expect(url.searchParams.get('utm_source')).toBe('comfy.desktop')
      expect(url.searchParams.get('utm_medium')).toBe('app_feature')
      expect(state.listWorkspaces).not.toHaveBeenCalled()
    }
  )

  it('uses the real personal workspace id instead of the Desktop sentinel', async () => {
    const url = new URL(await cloudWorkspaceUrl(CLOUD, CLOUD_URL))

    expect(url.searchParams.get('workspace')).toBe('personal-id')
  })

  it('resolves Personal through membership when switching back from a team', async () => {
    state.status = { signedIn: true, workspaceId: 'team-a', workspaceType: 'team' }
    const url = new URL(await cloudWorkspaceUrl(CLOUD, CLOUD_URL))

    expect(url.searchParams.get('workspace')).toBe('personal-id')
    expect(state.listWorkspaces).toHaveBeenCalledOnce()
  })

  it('uses the active workspace when there is no saved dashboard selection', async () => {
    state.selected = undefined
    state.status = { signedIn: true, workspaceId: 'team-a', workspaceType: 'team' }

    expect(new URL(await cloudWorkspaceUrl(CLOUD, CLOUD_URL)).searchParams.get('workspace')).toBe(
      'team-a'
    )
  })

  it('preserves explicit Cloud installation ownership', async () => {
    state.selected = 'team-b'
    const url = await cloudWorkspaceUrl({ ...CLOUD, workspaceId: 'team-a' }, CLOUD_URL, 'team-c')

    expect(new URL(url).searchParams.get('workspace')).toBe('team-a')
  })

  it('opens the picker workspace when the dashboard workspace differs', async () => {
    state.selected = 'team-b'
    const url = await cloudWorkspaceUrl(CLOUD, CLOUD_URL, 'team-a')

    expect(new URL(url).searchParams.get('workspace')).toBe('team-a')
  })

  it('leaves signed-out Cloud authentication to the Cloud page', async () => {
    state.status = { signedIn: false }

    expect(await cloudWorkspaceUrl(CLOUD, CLOUD_URL)).toBe(CLOUD_URL)
    expect(state.listWorkspaces).not.toHaveBeenCalled()
  })

  it.each([
    ['remote', CLOUD_URL],
    ['standalone', 'http://127.0.0.1:8188/'],
    ['cloud', 'https://untrusted.example/'],
    ['cloud', 'http://cloud.comfy.org/']
  ])('does not pass workspace context to %s at %s', async (sourceId, url) => {
    expect(await cloudWorkspaceUrl({ ...CLOUD, sourceId }, url)).toBe(url)
  })

  it('refuses to open a different workspace when Personal cannot be resolved', async () => {
    state.status = { signedIn: true, workspaceId: 'team-a', workspaceType: 'team' }
    state.listWorkspaces.mockResolvedValue([])

    await expect(cloudWorkspaceUrl(CLOUD, CLOUD_URL)).rejects.toThrow(
      'Could not determine the personal workspace'
    )
  })

  it.each(['selection', 'account'])(
    'discards personal workspace lookup after the %s changes',
    async (change) => {
      state.status = { signedIn: true, workspaceId: 'team-a', workspaceType: 'team' }
      state.listWorkspaces.mockImplementationOnce(async () => {
        if (change === 'selection') state.selected = 'team-b'
        else state.subject = 'user-2'
        return [{ id: 'personal-id', name: 'Personal Workspace', type: 'personal', role: 'owner' }]
      })

      await expect(cloudWorkspaceUrl(CLOUD, CLOUD_URL)).rejects.toThrow(
        'The selected workspace changed'
      )
    }
  )
})

describe('reopening a Cloud window', () => {
  function openWindow() {
    let pageUrl = CLOUD_URL
    const storage = new Map<string, string>()
    const setActiveWorkspace = (id: string | null): void => {
      storage.set('Comfy.Workspace.Current', JSON.stringify(id ? { id } : null))
    }
    setActiveWorkspace('personal-id')
    const loadURL = vi.fn(async (url: string) => {
      setActiveWorkspace(new URL(url).searchParams.get('workspace'))
    })
    const executeJavaScript = vi.fn(async (script: string): Promise<unknown> =>
      runInNewContext(script, {
        location: new URL(pageUrl),
        sessionStorage: { getItem: (key: string) => storage.get(key) ?? null }
      })
    )
    const fetchSession = vi.fn(async () => Response.json({ user: { id: 'user-1' } }))
    const entry = {
      sourceCategory: 'cloud',
      installationId: CLOUD.id,
      comfyUrl: `${CLOUD_URL}&workspace=personal-id`,
      window: { isDestroyed: () => false },
      comfyView: {
        webContents: {
          isDestroyed: () => false,
          loadURL,
          getURL: () => pageUrl,
          executeJavaScript,
          session: { fetch: fetchSession }
        }
      }
    } as unknown as ComfyWindowEntry
    return {
      entry,
      loadURL,
      executeJavaScript,
      fetchSession,
      setActiveWorkspace,
      storage,
      setPageUrl: (url: string) => {
        pageUrl = url
      }
    }
  }

  it('asks Cloud to confirm a different account even in the same workspace', async () => {
    const { entry, loadURL, fetchSession } = openWindow()
    fetchSession.mockResolvedValueOnce(Response.json({ user: { id: 'different-account' } }))

    await expect(syncCloudWindowWorkspace(entry, { confirmAccount: true })).resolves.toBe(true)

    expect(loadURL).toHaveBeenCalledExactlyOnceWith(entry.comfyUrl)
    const opened = new URL(entry.comfyUrl)
    expect(opened.searchParams.get('desktop_open_cloud')).toBe('1')
    expect(opened.searchParams.get('workspace')).toBe('personal-id')
  })

  it('keeps the current editor when the Cloud account and workspace match', async () => {
    const { entry, loadURL } = openWindow()

    await expect(syncCloudWindowWorkspace(entry, { confirmAccount: true })).resolves.toBe(true)

    expect(loadURL).not.toHaveBeenCalled()
  })

  it.each([null, 'user-2'])(
    'opens Cloud with account confirmation when the Desktop subject becomes %s during the workspace read',
    async (subject) => {
      const { entry, executeJavaScript, loadURL } = openWindow()
      executeJavaScript.mockImplementationOnce(async () => {
        state.subject = subject
        if (subject === null) state.status = { signedIn: false }
        return 'personal-id'
      })

      await expect(syncCloudWindowWorkspace(entry, { confirmAccount: true })).resolves.toBe(true)

      expect(loadURL).toHaveBeenCalledExactlyOnceWith(entry.comfyUrl)
      const opened = new URL(entry.comfyUrl)
      expect(opened.searchParams.get('desktop_open_cloud')).toBe('1')
      expect(opened.searchParams.get('workspace')).toBe('personal-id')
    }
  )

  it('retargets the existing window across team and Personal selections', async () => {
    const { entry, loadURL } = openWindow()

    for (const workspaceId of ['team-a', 'team-b', 'personal']) {
      state.selected = workspaceId
      await syncCloudWindowWorkspace(entry)
      const expected = workspaceId === 'personal' ? 'personal-id' : workspaceId
      expect(new URL(entry.comfyUrl).searchParams.get('workspace')).toBe(expected)
      expect(loadURL).toHaveBeenLastCalledWith(entry.comfyUrl)
    }
    expect(loadURL).toHaveBeenCalledTimes(3)
  })

  it("drops a deployment's name from the title bar when the window moves to another workspace", async () => {
    const { entry } = openWindow()
    const send = vi.fn()
    Object.assign(entry, {
      titleBarOverride: 'hunyuan-prod',
      titleBarText: 'hunyuan-prod',
      titleBarView: { webContents: { isDestroyed: () => false, send } }
    })

    state.selected = 'team-a'
    await syncCloudWindowWorkspace(entry)

    expect(entry.titleBarOverride).toBeNull()
    expect(entry.titleBarText).toBe(CLOUD.name)
    expect(send).toHaveBeenCalledWith('comfy-titlebar:title-changed', CLOUD.name)
  })

  function showingDeployment(entry: ComfyWindowEntry) {
    const send = vi.fn()
    Object.assign(entry, {
      titleBarOverride: 'hunyuan-prod',
      titleBarText: 'hunyuan-prod',
      titleBarView: { webContents: { isDestroyed: () => false, send } }
    })
    return send
  }

  it('reloads a window still on the build Desktop opened once its pick is undone', async () => {
    const { entry, loadURL } = openWindow()
    const send = showingDeployment(entry)
    const previousUrl = entry.comfyUrl
    state.undoDesktopPick.mockResolvedValueOnce(UNDONE)

    expect(await syncCloudWindowWorkspace(entry)).toBe(true)

    expect(state.undoDesktopPick).toHaveBeenCalledExactlyOnceWith(CLOUD)
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(previousUrl)
    expect(entry.titleBarOverride).toBeNull()
    expect(entry.titleBarText).toBe(CLOUD.name)
    expect(send).toHaveBeenCalledWith('comfy-titlebar:title-changed', CLOUD.name)
  })

  it('keeps the page and its title when Desktop has no build pick to undo', async () => {
    const { entry, loadURL } = openWindow()
    showingDeployment(entry)

    expect(await syncCloudWindowWorkspace(entry)).toBe(true)

    expect(state.undoDesktopPick).toHaveBeenCalledExactlyOnceWith(CLOUD)
    expect(loadURL).not.toHaveBeenCalled()
    expect(entry.titleBarOverride).toBe('hunyuan-prod')
  })

  it('still reloads off the undone pick when a newer open takes over the window', async () => {
    const { entry, loadURL } = openWindow()
    let newerOpen: Promise<boolean> | undefined
    state.undoDesktopPick.mockImplementationOnce(async () => {
      newerOpen = syncCloudWindowWorkspace(entry)
      return UNDONE
    })

    expect(await syncCloudWindowWorkspace(entry)).toBe(false)
    expect(await newerOpen).toBe(true)

    expect(state.undoDesktopPick).toHaveBeenCalledTimes(2)
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(entry.comfyUrl)
  })

  it('asks before leaving for the undone pick, and keeps the build on Stay', async () => {
    const { entry, loadURL } = openWindow()
    showingDeployment(entry)
    const previousUrl = entry.comfyUrl
    state.undoDesktopPick.mockResolvedValueOnce(UNDONE)
    const consentWhileLeaving: unknown[] = []
    loadURL.mockImplementationOnce(async () => {
      consentWhileLeaving.push(entry.leaveConsent)
      entry.leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    })

    expect(await syncCloudWindowWorkspace(entry)).toBe(false)

    expect(consentWhileLeaving).toEqual(['ask'])
    expect(entry.leaveConsent).toBeNull()
    expect(state.reapplyDesktopPick).toHaveBeenCalledExactlyOnceWith(CLOUD, UNDONE)
    expect(entry.comfyUrl).toBe(previousUrl)
    expect(entry.titleBarOverride).toBe('hunyuan-prod')

    expect(await syncCloudWindowWorkspace(entry)).toBe(true)

    expect(loadURL).toHaveBeenCalledOnce()
    expect(entry.titleBarOverride).toBe('hunyuan-prod')
  })

  it('leaves the page for the undone pick when the person agrees to leave', async () => {
    const { entry, loadURL } = openWindow()
    showingDeployment(entry)
    state.undoDesktopPick.mockResolvedValueOnce(UNDONE)
    const consentWhileLeaving: unknown[] = []
    loadURL.mockImplementationOnce(async () => {
      consentWhileLeaving.push(entry.leaveConsent)
    })

    expect(await syncCloudWindowWorkspace(entry)).toBe(true)

    expect(consentWhileLeaving).toEqual(['ask'])
    expect(entry.leaveConsent).toBeNull()
    expect(state.reapplyDesktopPick).not.toHaveBeenCalled()
    expect(entry.titleBarOverride).toBeNull()
  })

  function retryPendingAfterFailedLoad(entry: ComfyWindowEntry) {
    vi.useFakeTimers()
    const navigator = navigatorFor(entry)
    navigator.attach({ reloadUrl: () => entry.comfyUrl, mayReload: () => true })
    navigator.retryAfterFailure()
    return navigator
  }

  it('focuses the same workspace without reloading the workflow', async () => {
    const { entry, loadURL } = openWindow()
    const previousUrl = entry.comfyUrl
    const navigator = retryPendingAfterFailedLoad(entry)

    await syncCloudWindowWorkspace(entry)

    expect(loadURL).not.toHaveBeenCalled()
    expect(navigator.retryPending).toBe(true)
    vi.advanceTimersByTime(LOAD_RETRY_DELAY_MS)
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(previousUrl)
  })

  it('cancels a pending retry before loading the next workspace', async () => {
    const { entry, loadURL } = openWindow()
    const navigator = retryPendingAfterFailedLoad(entry)
    state.selected = 'team-a'

    await syncCloudWindowWorkspace(entry)

    expect(navigator.retryPending).toBe(false)
    vi.advanceTimersByTime(LOAD_RETRY_DELAY_MS)
    expect(loadURL).toHaveBeenCalledExactlyOnceWith(`${CLOUD_URL}&workspace=team-a`)
  })

  it('cancels a pending retry when the Cloud tab is already in the newly selected workspace', async () => {
    const { entry, loadURL, setActiveWorkspace } = openWindow()
    const navigator = retryPendingAfterFailedLoad(entry)
    state.selected = 'team-b'
    setActiveWorkspace('team-b')

    await syncCloudWindowWorkspace(entry)

    expect(navigator.retryPending).toBe(false)
    vi.advanceTimersByTime(LOAD_RETRY_DELAY_MS)
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('returns to the requested workspace after the Cloud tab switched internally', async () => {
    const { entry, loadURL, setActiveWorkspace } = openWindow()
    setActiveWorkspace('team-b')

    await expect(syncCloudWindowWorkspace(entry)).resolves.toBe(true)

    expect(loadURL).toHaveBeenCalledExactlyOnceWith(entry.comfyUrl)
  })

  it('keeps the open editor when the Cloud tab already moved to the newly selected workspace', async () => {
    const { entry, loadURL, setActiveWorkspace } = openWindow()
    state.selected = 'team-b'
    setActiveWorkspace('team-b')

    await expect(syncCloudWindowWorkspace(entry)).resolves.toBe(true)

    expect(loadURL).not.toHaveBeenCalled()
    expect(new URL(entry.comfyUrl).searchParams.get('workspace')).toBe('team-b')
  })

  it('reasserts the requested workspace while the Cloud tab is switching away', async () => {
    const { entry, loadURL, storage } = openWindow()
    storage.set('Comfy.Workspace.SwitchTargetId', 'team-b')

    await expect(syncCloudWindowWorkspace(entry)).resolves.toBe(true)

    expect(loadURL).toHaveBeenCalledExactlyOnceWith(entry.comfyUrl)
  })

  it('leaves an external sign-in page in place when reopening the same workspace', async () => {
    const { entry, loadURL, executeJavaScript, setPageUrl } = openWindow()
    setPageUrl('https://auth.example.com/')

    await expect(syncCloudWindowWorkspace(entry)).resolves.toBe(true)

    expect(executeJavaScript).not.toHaveBeenCalled()
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('uses the picker workspace when focusing an existing Cloud window', async () => {
    const { entry, loadURL } = openWindow()
    state.selected = 'team-b'

    await expect(syncCloudWindowWorkspace(entry, { pickerWorkspaceId: 'team-a' })).resolves.toBe(
      true
    )

    expect(loadURL).toHaveBeenCalledExactlyOnceWith(`${CLOUD_URL}&workspace=team-a`)
  })

  it.each(['personal', 'team-a', 'team-b'])(
    'settles both opens on the latest request for %s while the first navigation is pending',
    async (selected) => {
      const { entry, loadURL, setActiveWorkspace } = openWindow()
      const started = Promise.withResolvers<void>()
      const firstNavigation = Promise.withResolvers<void>()
      loadURL.mockImplementationOnce(async () => {
        started.resolve()
        await firstNavigation.promise
        setActiveWorkspace('team-a')
      })

      state.selected = 'team-a'
      const firstOpen = syncCloudWindowWorkspace(entry)
      await started.promise
      state.selected = selected
      const latestOpen = syncCloudWindowWorkspace(entry)
      firstNavigation.resolve()

      expect(await Promise.all([firstOpen, latestOpen])).toEqual([false, true])
      const workspace = selected === 'personal' ? 'personal-id' : selected
      expect(new URL(entry.comfyUrl).searchParams.get('workspace')).toBe(workspace)
      expect(loadURL).toHaveBeenLastCalledWith(entry.comfyUrl)
      expect(loadURL).toHaveBeenCalledTimes(selected === 'team-a' ? 1 : 2)
    }
  )

  it('restores the previous workspace when a superseded navigation fails', async () => {
    const { entry, loadURL } = openWindow()
    const previousUrl = entry.comfyUrl
    const started = Promise.withResolvers<void>()
    const firstNavigation = Promise.withResolvers<void>()
    loadURL.mockImplementationOnce(() => {
      started.resolve()
      return firstNavigation.promise
    })

    state.selected = 'team-a'
    const firstOpen = syncCloudWindowWorkspace(entry)
    await started.promise
    state.selected = 'personal'
    const latestOpen = syncCloudWindowWorkspace(entry)
    firstNavigation.reject(new Error('offline'))

    expect(await Promise.all([firstOpen, latestOpen])).toEqual([false, true])
    expect(loadURL).toHaveBeenCalledTimes(2)
    expect(loadURL).toHaveBeenLastCalledWith(previousUrl)
    expect(entry.comfyUrl).toBe(previousUrl)
  })

  it('does not navigate a local or remote window', async () => {
    const { entry, loadURL } = openWindow()
    entry.sourceCategory = 'local'
    state.selected = 'team-a'

    await syncCloudWindowWorkspace(entry)

    expect(loadURL).not.toHaveBeenCalled()
    expect(state.getInstallation).not.toHaveBeenCalled()
  })

  it('preserves the old launch URL when navigation fails', async () => {
    const { entry, loadURL } = openWindow()
    const previousUrl = entry.comfyUrl
    state.selected = 'team-a'
    loadURL.mockRejectedValueOnce(new Error('offline'))

    await expect(syncCloudWindowWorkspace(entry)).rejects.toThrow('offline')
    expect(entry.comfyUrl).toBe(previousUrl)
  })
})

describe('refreshing a Cloud tab', () => {
  const launchUrl = `${CLOUD_URL}&workspace=team-a`

  it.each([
    ['the editor', 'https://cloud.comfy.org/?utm_source=comfy.desktop'],
    ['another Cloud route', 'https://cloud.comfy.org/cloud/login']
  ])('keeps the workspace the tab is in when refreshing from %s', (_page, pageUrl) => {
    const url = new URL(cloudReloadUrl(launchUrl, pageUrl))

    expect(url.searchParams.has('workspace')).toBe(false)
    expect(url.searchParams.get('utm_source')).toBe('comfy.desktop')
    expect(url.origin + url.pathname).toBe('https://cloud.comfy.org/')
  })

  it.each([
    ['has not applied the requested workspace yet', launchUrl],
    ['failed to load', 'chrome-error://chromewebdata/'],
    ['shows the launch splash', 'file:///app/splash.html'],
    ['is on an external sign-in page', 'https://accounts.google.com/signin'],
    ['is on another Cloud environment', 'https://stagingcloud.comfy.org/'],
    ['is blank', '']
  ])('reopens the requested workspace when the tab %s', (_state, pageUrl) => {
    expect(cloudReloadUrl(launchUrl, pageUrl)).toBe(launchUrl)
  })

  it.each(['/cloud/login', '/cloud/workspace-account'])(
    'keeps the requested workspace while waiting for sign-in at %s',
    (authPath) => {
      const launch = new URL(launchUrl)
      const auth = new URL(authPath, launch.origin)
      auth.searchParams.set('previousFullPath', encodeURIComponent(launch.pathname + launch.search))

      expect(cloudReloadUrl(launchUrl, auth.href)).toBe(launchUrl)
    }
  )

  it('reloads a local build at its own address', () => {
    const localUrl = 'http://127.0.0.1:8188'

    expect(cloudReloadUrl(localUrl, 'http://127.0.0.1:8188/?workspace=team-a')).toBe(localUrl)
    expect(cloudReloadUrl(localUrl, localUrl)).toBe(localUrl)
  })
})
