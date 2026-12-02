import type { WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DetailSection } from '../../types/ipc'
import type { InstallationRecord } from '../installations'

const mocks = vi.hoisted(() => ({
  records: new Map<string, InstallationRecord>(),
  get: vi.fn<(id: string) => Promise<InstallationRecord | null>>(),
  visibleHost: vi.fn(),
  confirm: vi.fn(),
  sections: vi.fn<() => DetailSection[]>(),
  dispatch: vi.fn(),
  current: vi.fn(),
  running: new Map<string, { port: number; proc: { pid: number }; sourceInstallationId: string }>(),
  probeQueue: vi.fn(),
  portListening: vi.fn(),
  stop: vi.fn(),
  hold: vi.fn(),
  release: vi.fn(),
  operations: new Set<string>()
}))

vi.mock('../popups/systemModal', () => ({ openSystemModalAsync: mocks.confirm }))
vi.mock('../installations', () => ({ get: mocks.get }))
vi.mock('../lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('./appPageView', () => ({ visibleAppHost: mocks.visibleHost, loadedAppPage: () => 'page' }))
vi.mock('./localComfy', () => ({ holdLocalSubmissions: mocks.hold }))
vi.mock('../lib/comfyProcessRecord', () => ({ probeQueue: mocks.probeQueue }))
vi.mock('./localBuild', () => ({
  installedVersion: async (inst: InstallationRecord) => inst.version,
  runsOnThisComputer: (inst: InstallationRecord) =>
    ['standalone', 'git', 'comfybuilder'].includes(inst.sourceId) && inst.status === 'installed'
}))
vi.mock('../lib/ipc/sessionActions', () => ({ dispatchSessionAction: mocks.dispatch }))
vi.mock('../lib/ipc/shared', () => ({
  _hasActiveLaunch: () => false,
  _isStopping: () => false,
  _operationAborts: mocks.operations,
  _runningSessions: mocks.running,
  _onStop: null,
  isPortListening: mocks.portListening,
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
const active = { port: 8188, proc: { pid: 1234 }, sourceInstallationId: 'lab' }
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

beforeEach(() => {
  vi.resetAllMocks()
  mocks.records.clear()
  mocks.records.set('studio', { ...chosen, id: 'studio', name: 'Studio', version: '0.44.0' })
  mocks.records.set('lab', { ...chosen })
  mocks.get.mockImplementation(async (id) => mocks.records.get(id) ?? null)
  mocks.visibleHost.mockReturnValue(host)
  mocks.current.mockResolvedValue(true)
  mocks.confirm.mockResolvedValue(true)
  mocks.running.clear()
  mocks.probeQueue.mockResolvedValue({ running: 0, pending: 0 })
  mocks.stop.mockImplementation(async (id) => mocks.running.delete(id))
  mocks.hold.mockReturnValue(mocks.release)
  mocks.portListening.mockResolvedValue(false)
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
    if (action === 'update-comfyui') mocks.records.set(inst.id, { ...inst, version: '0.43.0' })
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

  it('confirms before stopping only the same idle session and applies the available update', async () => {
    mocks.running.set('lab', active)
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.confirm.mock.calls[0]?.[0].spec.confirmLabel).toBe('apps.local.updateStop')
    expect(mocks.probeQueue.mock.calls).toEqual([[8188], [8188]])
    expect(mocks.stop).toHaveBeenCalledExactlyOnceWith('lab', undefined)
    expect(mocks.portListening).toHaveBeenCalledWith(8188)
    expect(mocks.release).toHaveBeenCalledOnce()
    expect(mocks.stop.mock.invocationCallOrder[0]).toBeGreaterThan(
      mocks.confirm.mock.invocationCallOrder[0]!
    )
    expect(mocks.stop.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.dispatch.mock.invocationCallOrder[1]!
    )
  })

  it('rechecks the minimum when the version changes during confirmation', async () => {
    mocks.confirm.mockImplementationOnce(async () => {
      mocks.records.set('lab', { ...chosen, version: '0.44.0' })
      return true
    })
    expect(await update()).toEqual({ state: 'done' })
    expect(mocks.dispatch.mock.calls.map(([, action]) => action)).toEqual(['check-update'])
  })

  it('keeps an idle build running when the user cancels or its channel has no update', async () => {
    mocks.running.set('lab', active)
    mocks.confirm.mockResolvedValueOnce(false)
    expect(await update()).toEqual({ state: 'cancelled' })
    mocks.sections.mockReturnValue([{ actions: [check] }])
    expect(await update()).toMatchObject({ state: 'failed' })
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it.each([
    [{ running: 1, pending: 0 }, 'apps.local.updateQueueBusy'],
    [{ running: 0, pending: 1 }, 'apps.local.updateQueueBusy'],
    [null, 'apps.local.updateQueueUnknown'],
    ['not_queue', 'apps.local.updateQueueUnknown']
  ])('leaves the session alone when its queue answers %j', async (queue, error) => {
    mocks.running.set('lab', active)
    mocks.probeQueue.mockResolvedValue(queue)
    expect(await update()).toEqual({ state: 'failed', error })
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('protects a run queued after confirmation and releases the submission hold', async () => {
    mocks.running.set('lab', active)
    mocks.probeQueue
      .mockResolvedValueOnce({ running: 0, pending: 0 })
      .mockResolvedValueOnce({ running: 0, pending: 1 })
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updateQueueBusy' })
    expect(mocks.stop).not.toHaveBeenCalled()
    expect(mocks.release).toHaveBeenCalledOnce()
  })

  it('keeps a session that replaced the original during the final queue check running', async () => {
    mocks.running.set('lab', active)
    mocks.probeQueue
      .mockResolvedValueOnce({ running: 0, pending: 0 })
      .mockImplementationOnce(async () => {
        mocks.running.set('lab', { ...active })
        return { running: 0, pending: 0 }
      })
    expect(await update()).toMatchObject({
      state: 'failed',
      error: 'apps.local.updateSessionChanged'
    })
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it('does not stop a session while an app is submitting a prompt', async () => {
    mocks.running.set('lab', active)
    mocks.hold.mockReturnValue(null)
    expect(await update()).toMatchObject({ state: 'failed', error: 'apps.local.updateQueueBusy' })
    expect(mocks.stop).not.toHaveBeenCalled()
  })

  it('does not update when the original port is still listening after stop', async () => {
    mocks.running.set('lab', active)
    mocks.portListening.mockResolvedValue(true)
    expect(await update()).toMatchObject({
      state: 'failed',
      error: 'apps.local.updateStillRunning'
    })
    expect(mocks.dispatch).toHaveBeenCalledTimes(1)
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
    mocks.running.set('lab', active)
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
