import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DetailSection } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { InstallationRecord } from '../installations'
import type { openInstancePickerForHost } from '../popups/titlePopup'

const mocks = vi.hoisted(() => ({
  records: new Map<string, InstallationRecord>(),
  get: vi.fn<(id: string) => Promise<InstallationRecord | null>>(),
  visibleHost: vi.fn(),
  openManage: vi.fn<typeof openInstancePickerForHost>(),
  confirm: vi.fn(),
  sections: vi.fn<() => DetailSection[]>(),
  dispatch: vi.fn(),
  current: vi.fn(),
  running: new Map<string, { port: number; proc: { pid: number }; sourceInstallationId: string }>(),
  readRecord: vi.fn(),
  listeners: vi.fn(),
  pidAlive: vi.fn(),
  holderIsInstall: vi.fn(),
  stop: vi.fn(),
  captureRelaunch: vi.fn(),
  relaunch: vi.fn(),
  activeLaunch: vi.fn(),
  otherLaunchSettled: vi.fn(),
  operations: new Set<string>()
}))

vi.mock('../popups/systemModal', () => ({ openSystemModalAsync: mocks.confirm }))
vi.mock('../popups/titlePopup', () => ({ openInstancePickerForHost: mocks.openManage }))
vi.mock('../installations', () => ({ get: mocks.get }))
vi.mock('../lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('./appPageView', () => ({ visibleAppHost: mocks.visibleHost, loadedAppPage: () => 'page' }))
vi.mock('./localComfy', () => ({
  captureRelaunchForUpdate: mocks.captureRelaunch,
  otherLaunchSettled: mocks.otherLaunchSettled
}))
vi.mock('../lib/comfyProcessRecord', () => ({
  readRecord: mocks.readRecord,
  holderIsInstall: mocks.holderIsInstall
}))
vi.mock('../lib/process', () => ({ findPidsByPort: mocks.listeners }))
vi.mock('../lib/processIdentity', () => ({ isPidAlive: mocks.pidAlive }))
vi.mock('./localBuild', () => ({
  installedVersion: async (inst: InstallationRecord) => inst.version,
  versionOnDisk: async () => null,
  recordedVersion: (inst: InstallationRecord) => inst.version,
  runsOnThisComputer: (inst: InstallationRecord) =>
    ['standalone', 'git', 'comfybuilder'].includes(inst.sourceId) && inst.status === 'installed'
}))
vi.mock('../lib/ipc/sessionActions', () => ({ dispatchSessionAction: mocks.dispatch }))
vi.mock('../lib/ipc/shared', () => ({
  _hasActiveLaunch: mocks.activeLaunch,
  _isStopping: () => false,
  _operationAborts: mocks.operations,
  _runningSessions: mocks.running,
  stopRunning: mocks.stop,
  sourceMap: {
    standalone: { getDetailSections: mocks.sections },
    git: { getDetailSections: mocks.sections },
    comfybuilder: { getDetailSections: mocks.sections }
  }
}))

import { updateLocal } from './updateLocal'

const page = {} as WebContents
const panel = { isDestroyed: () => false }
const host = {
  lastTheme: { bg: '#171717', text: '#ffffff' },
  window: { isDestroyed: () => false },
  panelView: { webContents: panel }
}
const chosen: InstallationRecord = {
  id: 'lab',
  name: 'Lab',
  createdAt: 'today',
  installPath: '/lab',
  sourceId: 'standalone',
  status: 'installed',
  version: '0.40.0'
}
const active = { port: 8188, mode: 'console', proc: { pid: 1234 }, sourceInstallationId: 'lab' }
const request = { build: 'lab', minVersion: '0.43.0' }
const available = {
  id: 'update-comfyui',
  label: 'Update',
  data: { channel: 'stable' },
  confirm: {
    title: 'Update ComfyUI to v0.43.0?',
    message: '**0.40.0** → **0.43.0**',
    note: 'A snapshot will be created.',
    messageDetails: [{ label: 'Release notes', items: ['Version changes'] }],
    confirmLabel: 'Update now'
  }
}
const check = { id: 'check-update', label: 'Check' }
function update(want: unknown = request) {
  return updateLocal(page, want, mocks.current)
}

async function stopForUpdate() {
  mocks.running.set('lab', active)
  expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateRequiresStop' })
  expect(mocks.running.get('lab')).toBe(active)
  mocks.running.delete('lab')
  mocks.dispatch.mockClear()
}

let buildNumber = 0
beforeEach(() => {
  vi.resetAllMocks()
  chosen.createdAt = new Date(++buildNumber).toISOString()
  mocks.records.clear()
  mocks.records.set('studio', { ...chosen, id: 'studio', name: 'Studio', version: '0.44.0' })
  mocks.records.set('lab', { ...chosen })
  mocks.get.mockImplementation(async (id) => mocks.records.get(id) ?? null)
  mocks.visibleHost.mockReturnValue(host)
  mocks.current.mockResolvedValue(true)
  mocks.confirm.mockResolvedValue(true)
  mocks.running.clear()
  mocks.stop.mockImplementation(async (id) => mocks.running.delete(id))
  mocks.captureRelaunch.mockReturnValue(mocks.relaunch)
  mocks.relaunch.mockResolvedValue(true)
  mocks.listeners.mockResolvedValue([])
  mocks.operations.clear()
  mocks.sections.mockReturnValue([
    {
      actions: [check],
      fields: [
        {
          id: 'updateChannel',
          label: 'Channel',
          editType: 'channel-cards',
          value: 'stable',
          options: [{ value: 'stable', label: 'Stable', data: { actions: [available] } }]
        }
      ]
    }
  ])
  mocks.dispatch.mockImplementation(async ({ inst }, action) => {
    if (action === 'update-comfyui')
      mocks.records.set(inst.id, { ...inst, version: '0.43.0', updateChannel: 'stable' })
    return { ok: true }
  })
})

describe('updating an installation from an app', () => {
  it('checks and updates the selected build on its configured channel and verifies the result', async () => {
    expect(
      await update({ ...request, targetTag: 'v0.41.0', channel: 'latest', installPath: '/studio' })
    ).toEqual({ state: 'done' })
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith({
      parent: host.window,
      spec: {
        title: available.confirm.title,
        message: available.confirm.message,
        hint: chosen.name,
        note: available.confirm.note,
        details: available.confirm.messageDetails,
        confirmLabel: available.confirm.confirmLabel,
        cancelLabel: 'common.cancel',
        confirmStyle: 'primary',
        theme: host.lastTheme
      }
    })
    expect(
      mocks.dispatch.mock.calls.map(([ctx, action]) => [
        ctx.installationId,
        action,
        ctx.actionData,
        ctx.event.sender
      ])
    ).toEqual([
      ['lab', 'check-update', { silent: true }, panel],
      ['lab', 'update-comfyui', { channel: 'stable' }, panel]
    ])
    expect(mocks.get.mock.calls.every(([id]) => id === 'lab')).toBe(true)
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })

  it('can apply a normal available update without a minimum', async () => {
    expect(await update({ build: 'lab' })).toEqual({ state: 'done' })
    expect(mocks.records.get('lab')?.version).toBe('0.43.0')
  })

  it('leaves a build that already meets the minimum alone', async () => {
    expect(await update({ ...request, build: 'studio' })).toEqual({ state: 'done' })
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it.each([
    {},
    { build: 'missing' },
    { build: ' ' },
    { build: 'lab', minVersion: 'any' },
    { build: 3 }
  ])('refuses %j without choosing a fallback', async (want) => {
    expect(await update(want)).toMatchObject({ state: 'failed' })
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it('leaves the installation alone after the person cancels', async () => {
    mocks.confirm.mockResolvedValue(false)
    expect(await update()).toEqual({ state: 'cancelled' })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
  })

  it('requires the same visible app after confirmation', async () => {
    mocks.current.mockResolvedValueOnce(true).mockResolvedValue(false)
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updateRefused' })
    expect(mocks.dispatch).not.toHaveBeenCalled()
  })

  it('refuses a build that started or was replaced during confirmation', async () => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.running.set('lab', active)
      return true
    })
    expect(await update()).toMatchObject({
      state: 'failed',
      error: 'apps.local.updateSessionChanged'
    })
    mocks.running.clear()
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.records.set('lab', { ...chosen, installPath: '/other' })
      return true
    })
    expect(await update()).toMatchObject({ state: 'failed' })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual([
      'check-update',
      'check-update'
    ])
  })

  it.each(['console', 'window'])(
    'opens Manage for the selected running %s build and leaves its jobs running',
    async (mode) => {
      const session = { ...active, mode }
      mocks.running.set('lab', session)
      expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateRequiresStop' })
      expect(mocks.running.get('lab')).toBe(session)
      expect(mocks.openManage).toHaveBeenCalledExactlyOnceWith(host, 'lab', 'update', {
        canShow: expect.any(Function)
      })
      const canShow = mocks.openManage.mock.calls[0]?.[3]?.canShow
      expect(canShow?.('lab')).toBe(true)
      expect(canShow?.('studio')).toBe(false)
      mocks.visibleHost.mockReturnValue(null)
      expect(canShow?.('lab')).toBe(false)
      expect(mocks.confirm).not.toHaveBeenCalled()
      expect(mocks.stop).not.toHaveBeenCalled()
      expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
    }
  )

  it('offers to restart the selected build once the person has stopped it', async () => {
    await stopForUpdate()
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.confirm.mock.calls[0]?.[0].spec.confirmLabel).toBe('apps.local.updateRestart')
    expect(mocks.listeners).toHaveBeenCalledWith(8188)
    expect(mocks.relaunch).toHaveBeenCalledExactlyOnceWith(mocks.records.get('lab'))
  })

  it('drops the restart offer if a different session ran before retry', async () => {
    await stopForUpdate()
    mocks.records.set('lab', { ...chosen, lastLaunchedAt: 123 })
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.confirm.mock.calls[0]?.[0].spec.confirmLabel).toBe(available.confirm.confirmLabel)
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })

  it.each([{ ok: false }, { ok: false, cancelled: true }])(
    'does not relaunch after an unsuccessful update %j',
    async (result) => {
      await stopForUpdate()
      mocks.dispatch.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce(result)
      expect((await update()).state).toBe(result.cancelled ? 'cancelled' : 'failed')
      expect(mocks.relaunch).not.toHaveBeenCalled()
    }
  )

  it('restores the running build even if the successful update falls short of the app minimum', async () => {
    await stopForUpdate()
    expect(await update({ ...request, minVersion: '0.45.0' })).toEqual({
      state: 'failed',
      error: 'apps.local.updateBelowMinimum'
    })
    expect(mocks.relaunch).toHaveBeenCalledExactlyOnceWith(mocks.records.get('lab'))
  })

  it('reports a restart failure separately from the successful update', async () => {
    await stopForUpdate()
    mocks.relaunch.mockResolvedValue(false)
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateRestartFailed' })
  })

  it('waits for another launch racing the update and does not start a second process', async () => {
    await stopForUpdate()
    mocks.dispatch.mockResolvedValueOnce({ ok: true }).mockImplementationOnce(async () => {
      mocks.activeLaunch.mockReturnValue(true)
      return { ok: true }
    })
    mocks.otherLaunchSettled.mockImplementationOnce(async () => {
      mocks.activeLaunch.mockReturnValue(false)
      mocks.running.set('lab', { ...active, proc: { pid: 5678 } })
    })
    expect(await update({ build: 'lab' })).toEqual({ state: 'done' })
    expect(mocks.otherLaunchSettled).toHaveBeenCalledExactlyOnceWith('lab')
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })

  it('does not restart a different installation that replaced the one being updated', async () => {
    await stopForUpdate()
    mocks.dispatch.mockResolvedValueOnce({ ok: true }).mockImplementationOnce(async () => {
      mocks.records.set('lab', { ...chosen, installPath: '/other' })
      return { ok: true }
    })
    expect(await update({ build: 'lab' })).toEqual({
      state: 'failed',
      error: 'apps.local.openUnknownBuild'
    })
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })

  it('rechecks the minimum when the version changes during confirmation', async () => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.records.set('lab', { ...chosen, version: '0.44.0' })
      return true
    })
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
  })

  it.each([
    [{ installPath: '/replacement' }, 'failed', 'apps.local.openUnknownBuild'],
    [{ updateChannel: 'nightly' }, 'failed', 'apps.local.updateOfferChanged'],
    [{ version: '0.45.0' }, 'done', undefined]
  ] as const)('rechecks %j after the final page check resolves', async (change, state, error) => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.current.mockImplementationOnce(async () => {
        mocks.records.set('lab', { ...chosen, ...change })
        return true
      })
      return true
    })
    expect(await update()).toEqual(error ? { state, error } : { state })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
  })

  it('dispatches with the current installation after an unrelated edit during validation', async () => {
    const renamed = { ...chosen, name: 'New name' }
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.current.mockImplementationOnce(async () => {
        mocks.records.set('lab', renamed)
        return true
      })
      return true
    })
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ inst: renamed }),
      'update-comfyui'
    )
  })

  it('waits for the original build process to exit even after the session and listener are gone', async () => {
    await stopForUpdate()
    mocks.pidAlive.mockReturnValue(true)
    mocks.holderIsInstall.mockResolvedValue(true)
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateStillRunning' })
    expect(mocks.holderIsInstall).toHaveBeenCalledWith(active.proc.pid, chosen.installPath)
    expect(mocks.confirm).not.toHaveBeenCalled()
    mocks.pidAlive.mockReturnValue(false)
    expect(await update()).toEqual({ state: 'done' })
  })

  it('checks the identity of the process listening on the recorded port again after confirmation', async () => {
    mocks.readRecord.mockImplementation((id) =>
      id === 'lab'
        ? { installationId: 'lab', installPath: chosen.installPath, childPid: 111, port: 8191 }
        : null
    )
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.listeners.mockResolvedValue([4321])
      mocks.pidAlive.mockImplementation((pid) => pid === 4321)
      mocks.holderIsInstall.mockResolvedValue(true)
      return true
    })
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateStillRunning' })
    expect(mocks.holderIsInstall).toHaveBeenCalledWith(4321, chosen.installPath)
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
  })

  it.each([{ listeners: [] }, { listeners: [5678] }])(
    'ignores a stale record on a reserved or foreign-owned port ($listeners)',
    async ({ listeners }) => {
      mocks.readRecord.mockImplementation((id) =>
        id === 'lab'
          ? { installationId: 'lab', installPath: chosen.installPath, childPid: 111, port: 8191 }
          : null
      )
      mocks.listeners.mockResolvedValue(listeners)
      mocks.pidAlive.mockReturnValue(true)
      mocks.holderIsInstall.mockResolvedValue(false)
      expect(await update()).toEqual({ state: 'done' })
      expect(mocks.listeners).toHaveBeenCalledWith(8191)
      expect(mocks.stop).not.toHaveBeenCalled()
    }
  )

  it('protects a surviving child of a performance-test process even after the original PID is gone', async () => {
    mocks.readRecord.mockImplementation((id) =>
      id === 'performance-test:lab'
        ? {
            installationId: 'lab',
            installPath: chosen.installPath,
            childPid: 111,
            port: 8191,
            lingering: [{ pid: 222, startTime: 'child-start' }]
          }
        : null
    )
    mocks.pidAlive.mockImplementation((pid) => pid === 222)
    mocks.holderIsInstall.mockResolvedValue(true)
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateStillRunning' })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('leaves both performance-test and normal sessions on the target build alone', async () => {
    mocks.running.set('lab', active)
    mocks.running.set('performance-test:lab', { ...active, port: 8190 })
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updatePerformance' })
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('declines a second request while the first is pending and allows a retry after cancellation', async () => {
    const dialog = Promise.withResolvers<boolean>()
    mocks.confirm.mockReturnValueOnce(dialog.promise)
    const first = update()
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updateBusy' })
    dialog.resolve(false)
    expect(await first).toEqual({ state: 'cancelled' })
    expect(await update()).toEqual({ state: 'done' })
  })

  it('declines a busy build before asking for confirmation', async () => {
    mocks.operations.add('performance-test:lab')
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updateBusy' })
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('uses the host-selected distribution version and verifies the installed ComfyUI separately', async () => {
    mocks.records.set('lab', { ...chosen, sourceId: 'comfybuilder' })
    mocks.sections.mockReturnValue([
      { actions: [check, { id: 'update-comfyui', label: 'Update', data: { version: 8 } }] }
    ])
    mocks.dispatch.mockResolvedValue({ ok: true })
    expect(await update()).toMatchObject({
      state: 'failed',
      error: 'apps.local.updateBelowMinimum'
    })
    expect(mocks.dispatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionData: { version: 8 } }),
      'update-comfyui'
    )
  })

  it('asks for a new review if the offered version changes while the dialog is open', async () => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.sections.mockReturnValue([{ actions: [check, { ...available, data: { version: 9 } }] }])
      return true
    })
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateOfferChanged' })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it('never switches channels to make an update available', async () => {
    mocks.sections.mockReturnValue([
      {
        actions: [check],
        fields: [
          {
            id: 'updateChannel',
            label: 'Channel',
            editType: 'channel-cards',
            value: 'stable',
            options: [
              {
                value: 'latest',
                label: 'Latest',
                data: { actions: [{ ...available, data: { channel: 'latest' } }] }
              }
            ]
          }
        ]
      }
    ])
    expect(await update({ build: 'lab' })).toMatchObject({
      state: 'failed',
      error: 'apps.local.updateUnavailable'
    })
    expect(mocks.dispatch).toHaveBeenCalledTimes(1)
  })

  it('uses the existing git pull action for tracked Git builds', async () => {
    mocks.records.set('lab', { ...chosen, sourceId: 'git' })
    mocks.sections.mockReturnValue([{ actions: [{ id: 'git-pull', label: 'Pull' }] }])
    expect(await update({ build: 'lab' })).toEqual({ state: 'done' })
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ installationId: 'lab' }),
      'git-pull'
    )
  })

  it('directs the person to local logs on a source failure without returning raw output to the hosted page', async () => {
    mocks.dispatch.mockResolvedValue({ ok: false, message: '/some/local/path' })
    expect(await update()).toEqual({ state: 'failed', error: 'apps.local.updateFailed' })
  })
})
