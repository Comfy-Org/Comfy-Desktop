import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  session: {
    fromPartition: () => ({
      setPermissionCheckHandler: vi.fn(),
      setPermissionRequestHandler: vi.fn()
    })
  },
  dialog: {},
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

import { HOSTED_WORKSPACE_CHANNELS } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import { getViewWorkspaceGrants } from '../lib/viewWorkspaceGrants'
import * as billing from '../cloud/billingHandoff'
import * as external from '../lib/openExternal'
import * as webSession from '../auth/cloudViewSession/client'
import { WEB_SESSION_SCOPE } from '../cloud/config'
import * as storage from '../auth/cloudViewSession/storageStrength'
import * as cloudSession from '../devplatform/session'
import * as installations from '../installations'
import * as telemetry from '../lib/telemetry'
import * as experiments from '../lib/experiments'
import * as templateSearchFlag from '../templateSearch/templateSearchFlag'
import { changeShellRenderer } from '../shellPreview/renderer'
import * as views from '../lib/webContentsViewLifetime'
import { app, ipcMain, type WebContentsView } from 'electron'
import * as hostedWorkspace from './hostedWorkspace'
import { _runningSessions } from '../lib/ipc/shared'
import {
  comfyWindows,
  computeBodyMode,
  indexInstallationId,
  nextWindowKey,
  type ComfyWindowEntry
} from './registry'
import {
  ensurePanelView,
  prewarmAttachedPanel,
  refreshComfyTabBody,
  registerPanelViewIpc,
  sendToPanelDeferred,
  setActivePanel
} from './panelView'

interface FakeWindow {
  destroyed: boolean
  focused: boolean
  isDestroyed: () => boolean
  isFocused: () => boolean
}

function makeWindow(opts: { destroyed?: boolean; focused?: boolean } = {}): FakeWindow {
  const win: FakeWindow = {
    destroyed: opts.destroyed ?? false,
    focused: opts.focused ?? false,
    isDestroyed: () => win.destroyed,
    isFocused: () => win.focused
  }
  return win
}

interface FakeWebContents {
  destroyed: boolean
  sent: { channel: string; args: unknown[] }[]
  isDestroyed: () => boolean
  send: (channel: string, ...args: unknown[]) => void
  focus: () => void
  isLoadingMainFrame: () => boolean
}

function makeWc(): FakeWebContents {
  const wc: FakeWebContents = {
    destroyed: false,
    sent: [],
    isDestroyed: () => wc.destroyed,
    send: (channel, ...args) => {
      wc.sent.push({ channel, args })
    },
    focus: () => {},
    isLoadingMainFrame: () => false
  }
  return wc
}

function makeEntry(
  opts: {
    installationId?: string | null
    activePanel?: ComfyWindowEntry['activePanel']
    destroyed?: boolean
    focused?: boolean
  } = {}
): {
  entry: ComfyWindowEntry
  titleBarWc: FakeWebContents
  layoutCalls: number
} {
  const window = makeWindow({ destroyed: opts.destroyed, focused: opts.focused })
  const titleBarWc = makeWc()
  const counters = { layout: 0 }
  const entry: ComfyWindowEntry = {
    windowKey: nextWindowKey(),
    window: window as unknown as ComfyWindowEntry['window'],
    comfyView: { webContents: makeWc() } as unknown as ComfyWindowEntry['comfyView'],
    titleBarView: { webContents: titleBarWc } as unknown as ComfyWindowEntry['titleBarView'],
    panelView: null,
    activePanel: opts.activePanel ?? 'comfy',
    lastTheme: { bg: '#000', text: '#fff' },
    layoutViews: () => {
      counters.layout += 1
    },
    comfyUrl: '',
    installationId: opts.installationId ?? null,
    constructedPartition: null,
    firstUseMode: 'none',
    titleBarText: '',
    sourceCategory: null,
    previewInstallationId: null,
    coldStartPendingReveal: false,
    _installCleanup: null,
    detachInstall: () => {}
  }
  return {
    entry,
    titleBarWc,
    get layoutCalls(): number {
      return counters.layout
    }
  }
}

describe('packaged Home startup', () => {
  function setup() {
    const { entry } = makeEntry()
    const loadURL = vi.fn().mockResolvedValue(undefined)
    const close = vi.fn()
    const mainFrame = { origin: 'https://app.comfy.org', url: 'https://app.comfy.org/' }
    const webContents = Object.assign(new EventEmitter(), {
      mainFrame,
      send: vi.fn(),
      loadFile: vi.fn().mockResolvedValue(undefined),
      loadURL,
      close,
      isDestroyed: (): boolean => false,
      setWindowOpenHandler: vi.fn()
    })
    const view = {
      webContents,
      setBackgroundColor: vi.fn(),
      setVisible: vi.fn(),
      getVisible: () => false,
      setBounds: vi.fn()
    } as unknown as WebContentsView
    Object.assign(entry.window, {
      once: vi.fn(),
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }
    })
    vi.spyOn(views, 'createWebContentsView').mockReturnValue(view)
    vi.spyOn(experiments, 'getFlag').mockReturnValue(undefined)
    vi.spyOn(experiments, 'getFlagAsync').mockResolvedValue(true)
    Object.assign(app, { isPackaged: true })
    return { entry, loadURL, close, webContents, view }
  }

  afterEach(() => {
    Object.assign(app, { isPackaged: false })
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  function billingSetup() {
    const { entry, webContents } = setup()
    onTestFinished(() => hostedWorkspace.destroyHostedWorkspace(entry))
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.attachHostedWorkspace(entry)
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    const open = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([name]) => name === 'pre-comfyui:open-billing')?.[1]
    if (!open) throw new Error('Missing hosted billing handler')
    vi.spyOn(storage, 'keepsTokensInOsKeychain').mockReturnValue(true)
    const mayHold = vi.spyOn(getViewWorkspaceGrants(), 'mayHold').mockReturnValue(true)
    const cloud = cloudSession.getCloudSession()
    vi.spyOn(cloud, 'isCurrentGrant').mockReturnValue(true)
    vi.spyOn(cloud, 'getGrantAccessToken').mockResolvedValue('grant')
    const issue = vi.spyOn(billing, 'issueBillingHandoff').mockResolvedValue({
      status: 'issued',
      entryUrl: 'https://platform.comfy.org/billing/handoff#token=once'
    })
    const launch = vi.spyOn(external, 'tryOpenExternalUrl').mockResolvedValue(true)
    const invoke = (page: string, frame = webContents.mainFrame) =>
      open(
        {
          sender: webContents,
          senderFrame: frame
        } as unknown as Electron.IpcMainInvokeEvent,
        page,
        'ws1'
      )
    return { invoke, launch, issue, webContents, cloud, mayHold }
  }

  it.each(['billing', 'plans'])(
    'opens hosted %s with the scoped handoff in the system browser',
    async (page) => {
      const { invoke, issue, launch } = billingSetup()
      await expect(invoke(page)).resolves.toBe(true)
      expect(issue).toHaveBeenCalledWith('grant', {
        receiver: 'platform',
        workspaceId: 'ws1',
        clientVersion: '0.0.0-test'
      })
      expect(launch).toHaveBeenCalledOnce()
      const url = new URL(launch.mock.calls[0]![0] as string)
      expect(url.origin + url.pathname).toBe('https://platform.comfy.org/billing/handoff')
      expect(url.searchParams.get('view')).toBe(page === 'plans' ? 'plans' : null)
      expect(url.hash).toBe('#token=once')
    }
  )

  it('keeps the Cloud handoff path, query and fragment when opening Plans', async () => {
    const { invoke, issue, launch } = billingSetup()
    issue.mockResolvedValueOnce({
      status: 'issued',
      entryUrl: 'https://platform.comfy.org/account/start?source=desktop#handoff=once'
    })
    await expect(invoke('plans')).resolves.toBe(true)
    const url = new URL(launch.mock.calls[0]![0] as string)
    expect(url.pathname).toBe('/account/start')
    expect(url.searchParams.get('source')).toBe('desktop')
    expect(url.searchParams.get('view')).toBe('plans')
    expect(url.hash).toBe('#handoff=once')
  })

  it.each(['http://platform.comfy.org/', 'https://user:pass@platform.comfy.org/'])(
    'refuses an unsafe billing receiver %s',
    async (entryUrl) => {
      const { invoke, issue, launch } = billingSetup()
      issue.mockResolvedValueOnce({ status: 'issued', entryUrl })
      await expect(invoke('billing')).resolves.toBe(false)
      expect(launch).not.toHaveBeenCalled()
    }
  )

  it('refuses other frames and arbitrary destinations before minting', async () => {
    const { invoke, issue, webContents } = billingSetup()
    await expect(invoke('billing', { ...webContents.mainFrame })).rejects.toThrow('Refused hosted')
    await expect(invoke('other')).resolves.toBe(false)
    expect(issue).not.toHaveBeenCalled()
  })

  it('keeps the browser closed when the keychain or handoff is unavailable', async () => {
    const { invoke, issue, launch } = billingSetup()
    vi.mocked(storage.keepsTokensInOsKeychain).mockReturnValueOnce(false)
    await expect(invoke('billing')).resolves.toBe(false)
    expect(issue).not.toHaveBeenCalled()
    issue.mockResolvedValueOnce({ status: 'refused' })
    await expect(invoke('plans')).resolves.toBe(false)
    expect(launch).not.toHaveBeenCalled()
  })

  it('rejects only the grant that Cloud refused with a sign-in request', async () => {
    const { invoke, issue, launch } = billingSetup()
    const reject = vi.spyOn(cloudSession, 'rejectAccessToken').mockImplementation(() => {})
    issue.mockResolvedValueOnce({ status: 'refused' })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(reject).not.toHaveBeenCalled()
    issue.mockResolvedValueOnce({ status: 'sign_in_again' })
    await expect(invoke('plans')).resolves.toBe(false)
    expect(reject).toHaveBeenCalledExactlyOnceWith('grant')
    expect(launch).not.toHaveBeenCalled()
  })

  it('stops before requesting billing if Home detaches while getting the grant', async () => {
    const { invoke, issue, launch, webContents, cloud } = billingSetup()
    vi.mocked(cloud.getGrantAccessToken).mockImplementationOnce(async () => {
      Object.assign(webContents.mainFrame, { detached: true })
      return 'grant'
    })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(issue).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('discards the issued handoff if Home changes origin', async () => {
    const { invoke, issue, launch, webContents } = billingSetup()
    issue.mockImplementationOnce(async () => {
      webContents.mainFrame.origin = 'https://other.test'
      return { status: 'issued', entryUrl: 'https://platform.comfy.org/billing/handoff#token=once' }
    })
    await expect(invoke('plans')).resolves.toBe(false)
    expect(issue).toHaveBeenCalledOnce()
    expect(launch).not.toHaveBeenCalled()
  })

  it('withholds a web session minted while the primary grant is rejected', async () => {
    const { cloud, webContents } = billingSetup()
    const handler = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === HOSTED_WORKSPACE_CHANNELS.sessionToken)?.[1]
    if (!handler) throw new Error('Missing hosted session handler')
    const event = {
      sender: webContents,
      senderFrame: webContents.mainFrame
    } as unknown as Electron.IpcMainInvokeEvent
    const token = (claims: object) =>
      'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig'
    vi.mocked(cloud.getGrantAccessToken).mockResolvedValue(token({ scope: WEB_SESSION_SCOPE }))
    const iat = Math.floor(Date.now() / 1000)
    const customToken = token({ iat, exp: iat + 300 })
    const mint = vi
      .spyOn(webSession, 'requestWebSessionToken')
      .mockResolvedValue({ kind: 'minted', customToken })
    await expect(handler(event)).resolves.toBe(customToken)
    mint.mockImplementationOnce(async () => {
      vi.mocked(cloud.isCurrentGrant).mockReturnValue(false)
      return { kind: 'minted', customToken }
    })
    await expect(handler(event)).resolves.toBeNull()
  })

  it.each(['switch started', 'workspace changed'])(
    'ignores a late billing rejection after a %s',
    async (change) => {
      const { cloud, invoke, issue, mayHold } = billingSetup()
      const reject = vi.spyOn(cloudSession, 'rejectAccessToken').mockImplementation(() => {})
      const generation = vi.spyOn(cloud, 'currentAuthGeneration').mockReturnValue(1)
      issue.mockImplementationOnce(async () => {
        if (change === 'switch started') generation.mockReturnValue(2)
        else mayHold.mockReturnValue(false)
        return { status: 'sign_in_again' }
      })
      await expect(invoke('billing')).resolves.toBe(false)
      expect(reject).not.toHaveBeenCalled()
    }
  )

  it('refuses billing during a pending workspace switch before requesting a grant', async () => {
    const { invoke, issue, cloud } = billingSetup()
    const pending = vi.spyOn(cloud, 'isAuthTransitionPending').mockReturnValue(true)
    const reject = vi.spyOn(cloudSession, 'rejectAccessToken').mockImplementation(() => {})
    issue.mockResolvedValue({ status: 'sign_in_again' })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(reject).not.toHaveBeenCalled()
    expect(issue).not.toHaveBeenCalled()
    expect(cloud.getGrantAccessToken).not.toHaveBeenCalled()
    pending.mockReturnValue(false)
    await expect(invoke('billing')).resolves.toBe(false)
    expect(reject).toHaveBeenCalledExactlyOnceWith('grant')
  })

  it('ignores a late billing rejection after the primary grant changes', async () => {
    const { invoke, issue, launch, cloud } = billingSetup()
    const reject = vi.spyOn(cloudSession, 'rejectAccessToken').mockImplementation(() => {})
    issue.mockImplementationOnce(async () => {
      vi.mocked(cloud.isCurrentGrant).mockReturnValue(false)
      return { status: 'sign_in_again' }
    })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(reject).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })

  it('processes a rejected billing grant even after Home navigates', async () => {
    const { invoke, issue, launch, webContents } = billingSetup()
    const reject = vi.spyOn(cloudSession, 'rejectAccessToken').mockImplementation(() => {})
    issue.mockImplementationOnce(async () => {
      webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
      return { status: 'sign_in_again' }
    })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(reject).toHaveBeenCalledExactlyOnceWith('grant')
    expect(launch).not.toHaveBeenCalled()
  })

  it('requires workspace approval before issuing and opening a billing handoff', async () => {
    const { invoke, issue, launch, mayHold, webContents } = billingSetup()
    mayHold.mockReturnValueOnce(false)
    await expect(invoke('plans')).resolves.toBe(false)
    expect(mayHold).toHaveBeenCalledWith(webContents, 'ws1')
    expect(issue).not.toHaveBeenCalled()
    issue.mockImplementationOnce(async () => {
      mayHold.mockReturnValue(false)
      return { status: 'issued', entryUrl: 'https://platform.comfy.org/billing/handoff#token=once' }
    })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(issue).toHaveBeenCalledOnce()
    expect(launch).not.toHaveBeenCalled()
  })

  it('drops a handoff if another request has invalidated its grant', async () => {
    const { invoke, issue, cloud, launch } = billingSetup()
    issue.mockImplementationOnce(async () => {
      vi.mocked(cloud.isCurrentGrant).mockReturnValue(false)
      return { status: 'issued', entryUrl: 'https://platform.comfy.org/billing/handoff#token=once' }
    })
    await expect(invoke('billing')).resolves.toBe(false)
    expect(launch).not.toHaveBeenCalled()
  })

  it('drops handoffs after navigation or account change and rejects unexpected receivers', async () => {
    const { invoke, issue, launch, webContents, cloud } = billingSetup()
    issue.mockResolvedValueOnce({
      status: 'issued',
      entryUrl: 'https://other.test/billing/handoff#token=once'
    })
    await expect(invoke('plans')).resolves.toBe(false)
    const generation = vi.spyOn(cloud, 'currentAuthGeneration').mockReturnValue(1)
    const grantGeneration = vi.spyOn(cloud, 'currentGrantGeneration').mockReturnValue(1)
    for (const change of [
      () => generation.mockReturnValue(2),
      () => grantGeneration.mockReturnValue(2),
      () => webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    ]) {
      issue.mockImplementationOnce(async () => {
        change()
        return {
          status: 'issued',
          entryUrl: 'https://platform.comfy.org/billing/handoff#token=once'
        }
      })
      await expect(invoke('billing')).resolves.toBe(false)
    }
    expect(launch).not.toHaveBeenCalled()
  })

  it('opens only a current local build from the visible hosted Home', async () => {
    const { entry, webContents, view } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    const open = vi.fn().mockResolvedValue(undefined)
    hostedWorkspace.registerHostedWorkspaceIpc(open)
    hostedWorkspace.attachHostedWorkspace(entry)
    const event = {
      sender: webContents,
      senderFrame: webContents.mainFrame
    } as unknown as Electron.IpcMainInvokeEvent
    const invoke = (channel: string, id?: string) => {
      const handler = vi
        .mocked(ipcMain.handle)
        .mock.calls.findLast(([name]) => name === channel)?.[1]
      if (!handler) throw new Error('Missing hosted handler')
      return handler(event, id)
    }
    const build = {
      id: 'local',
      name: 'Local',
      sourceId: 'standalone',
      createdAt: '',
      installPath: '/build'
    }
    const get = vi.spyOn(installations, 'get').mockResolvedValue(build)
    const pick = () => invoke(HOSTED_WORKSPACE_CHANNELS.openBuild, build.id)
    expect(await pick()).toBe(false)
    await invoke(HOSTED_WORKSPACE_CHANNELS.panelReady)
    vi.spyOn(view, 'getVisible').mockReturnValue(true)
    get.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...build, sourceId: 'remote' })
    expect(await pick()).toBe(false)
    expect(await pick()).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(await pick()).toBe(true)
    expect(open).toHaveBeenCalledExactlyOnceWith(build.id, entry.windowKey)
    const stale = pick()
    webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(await stale).toBe(false)
    expect(open).toHaveBeenCalledOnce()
    hostedWorkspace.destroyHostedWorkspace(entry)
  })

  async function startWithLatePanel(order: string) {
    vi.useFakeTimers()
    const { entry, webContents, close, view } = setup()
    const panel = Object.assign(new EventEmitter(), makeWc(), { mainFrame: {} })
    entry.panelView = { webContents: panel } as unknown as WebContentsView
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    hostedWorkspace.attachHostedWorkspace(entry)
    const event = { sender: webContents, senderFrame: webContents.mainFrame }
    const invoke = (channel: string, input?: unknown) =>
      vi
        .mocked(ipcMain.handle)
        .mock.calls.findLast(([name]) => name === channel)?.[1](
          event as unknown as Electron.IpcMainInvokeEvent,
          input
        )
    const visible = () =>
      hostedWorkspace.layoutHostedWorkspace(entry, {
        x: 0,
        y: 0,
        width: 800,
        height: 600
      })
    if (order === 'account first') await invoke(HOSTED_WORKSPACE_CHANNELS.account)
    await invoke(HOSTED_WORKSPACE_CHANNELS.panelReady)
    if (order === 'ready first') await invoke(HOSTED_WORKSPACE_CHANNELS.account)
    if (order === 'action first') {
      vi.spyOn(view, 'getVisible').mockReturnValue(true)
      expect(await invoke(HOSTED_WORKSPACE_CHANNELS.action, { page: 'assets' })).toBe(false)
    }
    expect(visible()).toBe(false)
    const subscribe = vi
      .mocked(ipcMain.on)
      .mock.calls.findLast(([channel]) => channel === 'comfy-panel:desktop-home-listening')?.[1]
    const sender = {
      sender: panel,
      senderFrame: panel.mainFrame
    } as unknown as Electron.IpcMainEvent
    subscribe?.(sender, true)
    expect(visible()).toBe(true)
    return {
      entry,
      webContents,
      panel,
      visible,
      close,
      ready: () => invoke(HOSTED_WORKSPACE_CHANNELS.panelReady),
      listen: (enabled: boolean) => subscribe?.(sender, enabled)
    }
  }

  it.each(['account first', 'ready first', 'action first'])(
    'waits for the native panel and reveals Home on subscription with %s',
    async (order) => {
      const { webContents, visible, close, listen } = await startWithLatePanel(order)
      vi.advanceTimersByTime(12000)
      expect(close).not.toHaveBeenCalled()
      listen(false)
      expect(visible()).toBe(false)
      installations.installationEvents.emit('changed')
      expect(webContents.send).toHaveBeenCalledWith(HOSTED_WORKSPACE_CHANNELS.buildsChanged)
      listen(true)
      expect(visible()).toBe(true)
      listen(false)
      vi.advanceTimersByTime(12000)
      expect(close).toHaveBeenCalledOnce()
    }
  )

  it.each(['render-process-gone', 'did-navigate'])(
    'hides hosted Home on panel %s until the panel subscribes again',
    async (event) => {
      const { entry, panel, visible, listen } = await startWithLatePanel('account first')
      panel.emit(event)
      expect(visible()).toBe(false)
      listen(true)
      expect(visible()).toBe(true)
      hostedWorkspace.destroyHostedWorkspace(entry)
    }
  )

  it('restarts the deadline when navigation replaces an unready page', () => {
    vi.useFakeTimers()
    const { entry, webContents, close } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.attachHostedWorkspace(entry)
    vi.advanceTimersByTime(5000)
    webContents.emit('did-navigate')
    vi.advanceTimersByTime(11999)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(close).toHaveBeenCalledOnce()
  })

  it('keeps built-in Home visible across navigation until native actions return', async () => {
    const { entry, webContents, visible, listen, ready } = await startWithLatePanel('account first')
    listen(false)
    webContents.emit('did-navigate')
    await ready()
    expect(visible()).toBe(false)
    listen(true)
    expect(visible()).toBe(true)
    hostedWorkspace.destroyHostedWorkspace(entry)
  })

  it('gives a new hosted page its own deadline during panel recovery', async () => {
    const { webContents, close, listen } = await startWithLatePanel('account first')
    listen(false)
    vi.advanceTimersByTime(11000)
    webContents.emit('did-navigate')
    listen(true)
    vi.advanceTimersByTime(1000)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(11000)
    expect(close).toHaveBeenCalledOnce()
  })

  it('only forwards allowed actions from the visible Home to its own panel', async () => {
    const { entry, webContents, view } = setup()
    const panel = Object.assign(new EventEmitter(), makeWc(), {
      mainFrame: { ipc: new EventEmitter() }
    })
    entry.panelView = { webContents: panel } as unknown as WebContentsView
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    hostedWorkspace.attachHostedWorkspace(entry)
    const event = {
      sender: webContents,
      senderFrame: webContents.mainFrame
    } as unknown as Electron.IpcMainInvokeEvent
    const invoke = (channel: string, input?: unknown) =>
      vi
        .mocked(ipcMain.handle)
        .mock.calls.findLast(([name]) => name === channel)?.[1](event, input)
    const show = (input: unknown) => invoke(HOSTED_WORKSPACE_CHANNELS.action, input)
    await invoke(HOSTED_WORKSPACE_CHANNELS.panelReady)
    expect(await show({ page: 'assets' })).toBe(false)
    vi.spyOn(view, 'getVisible').mockReturnValue(true)
    expect(await show({ page: 'delete' })).toBe(false)
    expect(await show({ page: 'stop' })).toBe(false)
    vi.spyOn(installations, 'get').mockResolvedValue(null)
    expect(await show({ page: 'stop', id: 'missing' })).toBe(false)
    expect(await show({ page: 'settings' })).toBe(false)
    expect(panel.sent).toEqual([])
    const subscribe = vi
      .mocked(ipcMain.on)
      .mock.calls.findLast(([channel]) => channel === 'comfy-panel:desktop-home-listening')?.[1]
    const sender = {
      sender: panel,
      senderFrame: panel.mainFrame
    } as unknown as Electron.IpcMainEvent
    subscribe?.(sender, true)
    vi.useFakeTimers()
    const ignored = show({ page: 'settings' })
    await vi.advanceTimersByTimeAsync(5000)
    expect(await ignored).toBe(false)
    expect(panel.mainFrame.ipc.eventNames()).toEqual([])
    vi.useRealTimers()
    const reply = (accepted: boolean) => {
      const channel = panel.sent.at(-1)?.args[1]
      expect(typeof channel).toBe('string')
      panel.mainFrame.ipc.emit(String(channel), {}, accepted)
    }
    const rejected = show({ page: 'settings' })
    reply(false)
    expect(await rejected).toBe(false)
    for (const page of [
      'assets',
      'search',
      'chooser',
      'new-install',
      'settings',
      'sign-in',
      'sign-out'
    ]) {
      const result = show({ page, path: '/ignored' })
      reply(true)
      expect(await result).toBe(true)
      expect(panel.sent.at(-1)).toEqual({
        channel: 'comfy-panel:desktop-home-action',
        args: [{ page }, expect.any(String)]
      })
    }
    const template = show({ page: 'template', id: 'example' })
    reply(true)
    expect(await template).toBe(true)
    expect(panel.sent.at(-1)?.args[0]).toEqual({ page: 'template', id: 'example' })
    subscribe?.(sender, false)
    expect(await show({ page: 'settings' })).toBe(false)
    hostedWorkspace.destroyHostedWorkspace(entry)
  })

  it('recreates the panel after a failed switch closes the old view', async () => {
    const { entry, close, loadURL, webContents: home } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.attachHostedWorkspace(entry)
    expect(loadURL).toHaveBeenCalledOnce()
    const { webContents } = setup()
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    const ready = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === HOSTED_WORKSPACE_CHANNELS.panelReady)?.[1]
    ready?.({ sender: home, senderFrame: home.mainFrame } as unknown as Electron.IpcMainInvokeEvent)
    const bounds = { x: 0, y: 0, width: 800, height: 600 }
    hostedWorkspace.setHostedWorkspaceNativeDialog(entry, true)
    expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(false)
    await changeShellRenderer('/preview', async () => {})
    const previous = ensurePanelView(entry.windowKey, entry, 'chooser')
    webContents.isDestroyed = () => true
    webContents.emit('destroyed')
    expect(close).not.toHaveBeenCalled()
    expect(entry.window.contentView.removeChildView).not.toHaveBeenCalledWith(previous)
    await new Promise<void>((resolve) => setImmediate(resolve))
    await changeShellRenderer(undefined)
    const next = setup()
    const replacement = ensurePanelView(entry.windowKey, entry, 'chooser')
    expect(entry.window.contentView.removeChildView).toHaveBeenCalledWith(previous)
    expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(true)
    expect(replacement.webContents).toBe(next.webContents)
    expect(entry.panelView).toBe(replacement)
    hostedWorkspace.destroyHostedWorkspace(entry)
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([
    [-106, 'built_in_offline'],
    [-105, 'fallback_shown']
  ] as const)('classifies hosted load failure %s once', async (code, outcome) => {
    const { entry, webContents, loadURL } = setup()
    const stage = vi.spyOn(telemetry, 'stageStartupEvent').mockImplementation(() => {})
    hostedWorkspace.attachHostedWorkspace(entry)
    await vi.waitFor(() => expect(loadURL).toHaveBeenCalled())
    webContents.emit('did-fail-load', {}, code, '', '', false)
    webContents.emit('did-fail-load', {}, code, '', '', true)
    webContents.emit('render-process-gone', {}, { reason: 'crashed' })
    expect(stage.mock.calls).toEqual([
      ['comfy.platform.workspace.' + outcome, { launch_id: expect.any(String) }]
    ])
  })

  it('falls back once when the loaded main frame loses connectivity', async () => {
    const { entry, webContents, loadURL, close } = setup()
    const stage = vi.spyOn(telemetry, 'stageStartupEvent').mockImplementation(() => {})
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    hostedWorkspace.attachHostedWorkspace(entry)
    await vi.waitFor(() => expect(loadURL).toHaveBeenCalled())
    const ready = vi
      .mocked(ipcMain.handle)
      .mock.calls.findLast(([name]) => name === HOSTED_WORKSPACE_CHANNELS.panelReady)?.[1]
    ready?.({
      sender: webContents,
      senderFrame: webContents.mainFrame
    } as unknown as Electron.IpcMainInvokeEvent)
    const bounds = { x: 0, y: 0, width: 800, height: 600 }
    webContents.emit('ipc-message', { senderFrame: {} }, 'pre-comfyui:offline')
    expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(true)
    webContents.emit('ipc-message', { senderFrame: webContents.mainFrame }, 'pre-comfyui:offline')
    webContents.emit('did-fail-load', {}, -106, '', '', true)
    expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(false)
    expect(close).toHaveBeenCalledOnce()
    expect(stage).toHaveBeenCalledExactlyOnceWith('comfy.platform.workspace.built_in_offline', {
      launch_id: expect.any(String)
    })
  })

  it('counts one bridge result per call and classifies refused frames without reporting URLs', async () => {
    const { entry, webContents, loadURL } = setup()
    const emit = vi.spyOn(telemetry, 'emit').mockImplementation(() => {})
    hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
    const version = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === HOSTED_WORKSPACE_CHANNELS.version)?.[1]
    hostedWorkspace.attachHostedWorkspace(entry)
    await vi.waitFor(() => expect(loadURL).toHaveBeenCalled())
    const invoke = (senderFrame: object) =>
      version?.({ sender: webContents, senderFrame } as unknown as Electron.IpcMainInvokeEvent)
    invoke(webContents.mainFrame)
    expect(() => invoke({ ...webContents.mainFrame })).toThrow('Refused')
    expect(() => invoke({ origin: 'https://example.org' })).toThrow('Refused')
    hostedWorkspace.destroyHostedWorkspace(entry)
    expect(emit.mock.calls).toEqual([
      ['comfy.platform.workspace.bridge_allowed', { allowlisted: true }],
      ['comfy.platform.workspace.bridge_refused', { allowlisted: true }],
      ['comfy.platform.workspace.bridge_refused', { allowlisted: false }]
    ])
  })

  it('loads hosted Home when the first flag fetch enables it', async () => {
    const { entry, loadURL } = setup()
    hostedWorkspace.attachHostedWorkspace(entry)
    await vi.waitFor(() => expect(loadURL).toHaveBeenCalledWith('https://app.comfy.org/'))
    hostedWorkspace.destroyHostedWorkspace(entry)
  })

  it.each([false, undefined])('keeps Home local when the first flag result is %s', async (flag) => {
    const { entry, loadURL } = setup()
    vi.mocked(experiments.getFlagAsync).mockResolvedValue(flag)
    hostedWorkspace.attachHostedWorkspace(entry)
    await new Promise((resolve) => setImmediate(resolve))
    expect(loadURL).not.toHaveBeenCalled()
  })

  it.each(['Builds', 'native dialog', 'in-place launch'])(
    'preserves %s while the first flag resolves',
    async (target) => {
      const { entry, webContents } = setup()
      const flag = Promise.withResolvers<boolean>()
      vi.mocked(experiments.getFlagAsync).mockReturnValue(flag.promise)
      const setObscured = (obscured: boolean) => {
        if (target === 'Builds') hostedWorkspace.selectHostedWorkspaceHome(entry, !obscured)
        else if (target === 'in-place launch')
          entry.previewInstallationId = obscured ? 'local' : null
        else hostedWorkspace.setHostedWorkspaceNativeDialog(entry, obscured)
      }
      hostedWorkspace.registerHostedWorkspaceIpc(vi.fn())
      const ready = vi
        .mocked(ipcMain.handle)
        .mock.calls.find(([channel]) => channel === HOSTED_WORKSPACE_CHANNELS.panelReady)?.[1]
      hostedWorkspace.attachHostedWorkspace(entry)
      setObscured(true)
      flag.resolve(true)
      await flag.promise
      const event = { sender: webContents, senderFrame: webContents.mainFrame }
      ready?.(event as unknown as Electron.IpcMainInvokeEvent)
      const bounds = { x: 0, y: 0, width: 800, height: 600 }
      expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(false)
      setObscured(false)
      expect(hostedWorkspace.layoutHostedWorkspace(entry, bounds)).toBe(true)
      hostedWorkspace.destroyHostedWorkspace(entry)
    }
  )

  it('does not attach to a panel removed during the flag fetch', async () => {
    const { entry, loadURL } = setup()
    hostedWorkspace.attachHostedWorkspace(entry)
    hostedWorkspace.destroyHostedWorkspace(entry)
    await new Promise((resolve) => setImmediate(resolve))
    expect(loadURL).not.toHaveBeenCalled()
  })

  it('allows a slow navigation but closes a workspace that never becomes ready', () => {
    vi.useFakeTimers()
    const { entry, loadURL, close } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    hostedWorkspace.attachHostedWorkspace(entry)
    expect(loadURL).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(5000)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10000)
    expect(close).toHaveBeenCalledOnce()
  })

  it.each([
    ['semantic', 'split_preview'],
    ['lexical', 'split_preview']
  ] as const)(
    'skips hosted Home when template search mode is %s (%s) and records exposure',
    async (mode, popoverLayout) => {
      const { entry, loadURL } = setup()
      const config = {
        enabled: true,
        enrolled: true,
        mode,
        popoverLayout,
        promptPrefillEnabled: false,
        badHwFitMode: 'badge' as const
      }
      vi.spyOn(templateSearchFlag, 'peekTemplateSearchEnrolled').mockReturnValue(true)
      vi.spyOn(templateSearchFlag, 'peekTemplateSearchConfig').mockReturnValue(config)
      const getConfigSpy = vi
        .spyOn(templateSearchFlag, 'getTemplateSearchConfig')
        .mockResolvedValue(config)
      vi.mocked(experiments.getFlag).mockReturnValue(true)
      hostedWorkspace.attachHostedWorkspace(entry)
      expect(loadURL).not.toHaveBeenCalled()
      expect(getConfigSpy).toHaveBeenCalledOnce()

      vi.mocked(experiments.getFlag).mockReturnValue(undefined)
      vi.mocked(experiments.getFlagAsync).mockResolvedValue(true)
      hostedWorkspace.attachHostedWorkspace(entry)
      await new Promise((resolve) => setImmediate(resolve))
      expect(loadURL).not.toHaveBeenCalled()
    }
  )

  it('keeps enrolled off-arm users on native Desktop Home and records symmetric ITT exposure', async () => {
    const { entry, loadURL } = setup()
    const offConfig = {
      enabled: false,
      enrolled: true,
      mode: 'off' as const,
      popoverLayout: 'off' as const,
      promptPrefillEnabled: false,
      badHwFitMode: 'badge' as const
    }
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchEnrolled').mockReturnValue(true)
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchConfig').mockReturnValue(offConfig)
    const getConfigSpy = vi
      .spyOn(templateSearchFlag, 'getTemplateSearchConfig')
      .mockResolvedValue(offConfig)
    vi.mocked(experiments.getFlag).mockReturnValue(true)

    hostedWorkspace.attachHostedWorkspace(entry)

    expect(loadURL).not.toHaveBeenCalled()
    expect(getConfigSpy).toHaveBeenCalledOnce()
  })

  it('resolves cold-start enrollment before creating hosted Home so enrolled users never flash app.comfy.org (P1-1)', async () => {
    const { entry, loadURL, close } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchEnrolled').mockReturnValue(false)
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchConfig').mockReturnValue({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    vi.spyOn(templateSearchFlag, 'hasTemplateSearchDecisionPending').mockReturnValue(true)
    let resolveConfig!: (config: {
      enabled: boolean
      enrolled: boolean
      mode: 'off'
      popoverLayout: 'off'
      promptPrefillEnabled: boolean
      badHwFitMode: 'badge'
    }) => void
    const pendingConfig = new Promise<{
      enabled: boolean
      enrolled: boolean
      mode: 'off'
      popoverLayout: 'off'
      promptPrefillEnabled: boolean
      badHwFitMode: 'badge'
    }>((resolve) => {
      resolveConfig = resolve
    })
    const getConfigSpy = vi
      .spyOn(templateSearchFlag, 'getTemplateSearchConfig')
      .mockReturnValue(pendingConfig)

    hostedWorkspace.attachHostedWorkspace(entry)
    expect(loadURL).not.toHaveBeenCalled()
    expect(getConfigSpy).toHaveBeenCalledOnce()

    resolveConfig({
      enabled: false,
      enrolled: true,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    await new Promise((resolve) => setImmediate(resolve))

    expect(loadURL).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('loads hosted Home once after cold-start enrollment resolves as unenrolled (P1-1)', async () => {
    const { entry, loadURL, close } = setup()
    vi.mocked(experiments.getFlag).mockReturnValue(true)
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchEnrolled').mockReturnValue(false)
    vi.spyOn(templateSearchFlag, 'peekTemplateSearchConfig').mockReturnValue({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    vi.spyOn(templateSearchFlag, 'hasTemplateSearchDecisionPending').mockReturnValue(true)
    vi.spyOn(templateSearchFlag, 'getTemplateSearchConfig').mockResolvedValue({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })

    hostedWorkspace.attachHostedWorkspace(entry)
    expect(loadURL).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(loadURL).toHaveBeenCalledOnce())
    expect(close).not.toHaveBeenCalled()
    hostedWorkspace.destroyHostedWorkspace(entry)
  })
})

beforeEach(() => {
  comfyWindows.clear()
  _runningSessions.clear()
})

afterEach(() => {
  comfyWindows.clear()
  _runningSessions.clear()
})

describe('setActivePanel', () => {
  it('no-ops when the requested panel is already active', () => {
    const fixture = makeEntry({ activePanel: 'feedback' })
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    setActivePanel(fixture.entry.windowKey, 'feedback')
    expect(fixture.layoutCalls).toBe(0)
    expect(fixture.titleBarWc.sent).toHaveLength(0)
  })

  it.each(['performance-test', 'benchmarks'] as const)(
    'reasserts an already-active %s page so a stale dashboard renderer can recover',
    (panel) => {
      const fixture = makeEntry({ activePanel: panel })
      const panelWc = makeWc()
      fixture.entry.panelView = {
        webContents: panelWc
      } as unknown as ComfyWindowEntry['panelView']
      comfyWindows.set(fixture.entry.windowKey, fixture.entry)

      setActivePanel(fixture.entry.windowKey, panel)

      expect(fixture.layoutCalls).toBe(1)
      expect(panelWc.sent).toContainEqual({
        channel: 'panel-switch',
        args: [{ panel, installationId: '' }]
      })
      expect(fixture.titleBarWc.sent).toContainEqual({
        channel: 'comfy-titlebar:panel-changed',
        args: [panel]
      })
    }
  )

  it('no-ops when the windowKey does not resolve to an entry', () => {
    expect(() => setActivePanel(999_999, 'feedback')).not.toThrow()
  })

  it('no-ops when the host window has been destroyed', () => {
    const fixture = makeEntry({ activePanel: 'comfy', destroyed: true })
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    setActivePanel(fixture.entry.windowKey, 'feedback')
    expect(fixture.layoutCalls).toBe(0)
    expect(fixture.entry.activePanel).toBe('comfy')
  })

  it('prewarms the attached panel hidden by resetting a progress host to comfy', () => {
    const fixture = makeEntry({ installationId: 'inst-A', activePanel: 'progress' })
    fixture.entry.panelView = {
      webContents: makeWc()
    } as unknown as ComfyWindowEntry['panelView']
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    indexInstallationId('inst-A', fixture.entry.windowKey)
    _runningSessions.set('inst-A', {} as never)

    expect(computeBodyMode(fixture.entry), 'starts stranded on progress').toBe('progress')

    prewarmAttachedPanel(fixture.entry)

    expect(fixture.entry.activePanel).toBe('comfy')
    expect(computeBodyMode(fixture.entry), 'panel hidden, ComfyUI visible').toBe('comfy')
    expect(fixture.layoutCalls, 'the prewarm lays the views out').toBeGreaterThan(0)
  })
})

describe('comfy-window:navigate-panel', () => {
  function makeWindowWithPanel(opts: Parameters<typeof makeEntry>[0]) {
    const fixture = makeEntry(opts)
    const panelWc = makeWc()
    fixture.entry.panelView = {
      webContents: panelWc,
      setBackgroundColor: () => {}
    } as unknown as ComfyWindowEntry['panelView']
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    return { entry: fixture.entry, panelWc, titleBarWc: fixture.titleBarWc }
  }

  function navigate(sender: unknown, page: unknown): void {
    registerPanelViewIpc()
    const registered = vi
      .mocked(ipcMain.on)
      .mock.calls.find(([channel]) => channel === 'comfy-window:navigate-panel')
    const listener = registered?.[1] as (event: { sender: unknown }, page: unknown) => void
    listener({ sender }, page)
  }

  it.each([
    ['chooser', 'comfy', 'benchmarks'],
    ['assets', 'comfy', 'benchmarks'],
    ['workflows', 'comfy', 'benchmarks'],
    ['apps', 'comfy', 'benchmarks'],
    ['staff-apps', 'comfy', 'benchmarks'],
    ['benchmarks', 'benchmarks', 'comfy'],
    ['performance-test', 'performance-test', 'comfy']
  ] as const)('opens %s in a dashboard window', (page, panel, startingPanel) => {
    const { entry, panelWc } = makeWindowWithPanel({
      installationId: null,
      activePanel: startingPanel
    })

    navigate(panelWc, page)

    expect(entry.activePanel).toBe(panel)
    expect(panelWc.sent.at(-1)?.channel).toBe('panel-switch')
  })

  it('moves focus to the native panel when hosted Home becomes hidden', () => {
    const { entry, panelWc } = makeWindowWithPanel({ activePanel: 'comfy', focused: true })
    const selectHome = vi.spyOn(hostedWorkspace, 'selectHostedWorkspaceHome').mockReturnValue(true)
    const focus = vi.spyOn(panelWc, 'focus')

    try {
      navigate(panelWc, 'apps')

      expect(selectHome).toHaveBeenCalledWith(entry, false)
      expect(focus).toHaveBeenCalledOnce()
    } finally {
      selectHome.mockRestore()
    }
  })

  it('focuses the native dialog on reveal and hosted Home on dismissal', () => {
    const { entry, panelWc } = makeWindowWithPanel({ focused: true })
    const hostedWc = makeWc()
    const setNativeDialog = vi
      .spyOn(hostedWorkspace, 'setHostedWorkspaceNativeDialog')
      .mockReturnValue(true)
    const visibleHosted = vi
      .spyOn(hostedWorkspace, 'visibleHostedWorkspace')
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce({
        webContents: hostedWc
      } as unknown as WebContentsView)
    const nativeFocus = vi.spyOn(panelWc, 'focus')
    const hostedFocus = vi.spyOn(hostedWc, 'focus')

    try {
      registerPanelViewIpc()
      const registered = vi
        .mocked(ipcMain.on)
        .mock.calls.find(([channel]) => channel === 'comfy-window:native-dialog')
      const listener = registered?.[1] as (event: { sender: unknown }, open: boolean) => void

      listener({ sender: panelWc }, true)
      expect(setNativeDialog).toHaveBeenLastCalledWith(entry, true)
      expect(nativeFocus).toHaveBeenCalledOnce()
      expect(hostedFocus).not.toHaveBeenCalled()

      listener({ sender: panelWc }, false)
      expect(setNativeDialog).toHaveBeenLastCalledWith(entry, false)
      expect(hostedFocus).toHaveBeenCalledOnce()
      expect(nativeFocus).toHaveBeenCalledOnce()
    } finally {
      setNativeDialog.mockRestore()
      visibleHosted.mockRestore()
    }
  })

  it('leaves an install-backed window on its current panel', () => {
    const { entry, panelWc } = makeWindowWithPanel({
      installationId: 'install-1',
      activePanel: 'comfy'
    })

    navigate(panelWc, 'benchmarks')

    expect(entry.activePanel).toBe('comfy')
  })

  it.each(['feedback', 'new-install', undefined])('ignores the unknown page %s', (page) => {
    const { entry, panelWc } = makeWindowWithPanel({ installationId: null, activePanel: 'comfy' })

    navigate(panelWc, page)

    expect(entry.activePanel).toBe('comfy')
  })

  it('ignores a sender that is not a panel', () => {
    const { entry, titleBarWc } = makeWindowWithPanel({
      installationId: null,
      activePanel: 'comfy'
    })

    navigate(titleBarWc, 'benchmarks')

    expect(entry.activePanel).toBe('comfy')
  })
})

describe('refreshComfyTabBody', () => {
  it('no-ops when the install id does not resolve to an entry', () => {
    expect(() => refreshComfyTabBody('does-not-exist')).not.toThrow()
  })

  it('no-ops when the host window is destroyed', () => {
    const fixture = makeEntry({ installationId: 'inst-1', destroyed: true })
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    indexInstallationId('inst-1', fixture.entry.windowKey)
    refreshComfyTabBody('inst-1')
    expect(fixture.layoutCalls).toBe(0)
  })

  it('no-ops when the entry is currently parked on a non-comfy panel', () => {
    const fixture = makeEntry({ installationId: 'inst-1', activePanel: 'feedback' })
    comfyWindows.set(fixture.entry.windowKey, fixture.entry)
    indexInstallationId('inst-1', fixture.entry.windowKey)
    refreshComfyTabBody('inst-1')
    expect(fixture.layoutCalls).toBe(0)
  })
})

it('delivers a deferred panel action only once across shell reloads', () => {
  const webContents = Object.assign(new EventEmitter(), makeWc(), {
    isLoadingMainFrame: () => true
  })
  const panel = { webContents } as unknown as NonNullable<ComfyWindowEntry['panelView']>
  sendToPanelDeferred(panel, 'panel-trigger-overlay', { id: 'settings' })
  expect(webContents.sent).toHaveLength(0)
  webContents.emit('did-finish-load')
  webContents.emit('did-finish-load')
  expect(webContents.sent).toEqual([
    { channel: 'panel-trigger-overlay', args: [{ id: 'settings' }] }
  ])
})
