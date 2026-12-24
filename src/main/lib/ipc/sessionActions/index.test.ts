import { beforeEach, describe, expect, it, vi } from 'vitest'

const broadcast = vi.fn<(channel: string, data: unknown) => void>()
const delegate = vi.fn<() => Promise<{ ok: boolean }>>()
const launch = vi.fn<() => Promise<{ ok: boolean }>>()
const restart = vi.fn<() => Promise<{ ok: boolean }>>()

vi.mock('../broadcast', () => ({
  _broadcastToRenderer: (channel: string, data: unknown) => broadcast(channel, data)
}))
vi.mock('./basic', () => ({
  handleRemove: vi.fn(),
  handleOpenFolder: vi.fn(),
  handleRename: vi.fn()
}))
vi.mock('./delete', () => ({ handleDelete: vi.fn() }))
vi.mock('./copy', () => ({
  handleCopy: vi.fn(),
  handleCopyUpdate: vi.fn(),
  handleCopyChangePytorch: vi.fn(),
  handleReleaseUpdate: vi.fn()
}))
vi.mock('./migrate', () => ({ handleMigrateToStandalone: vi.fn() }))
vi.mock('./launch', () => ({ handleLaunch: (...args: unknown[]) => launch(...(args as [])) }))
vi.mock('./restart', () => ({ handleRestart: (...args: unknown[]) => restart(...(args as [])) }))
vi.mock('./delegate', () => ({
  handleDelegateToSource: (...args: unknown[]) => delegate(...(args as []))
}))
vi.mock('./withAbortable', () => ({ withAbortableSessionAction: vi.fn() }))

import {
  dispatchSessionAction,
  setSessionActionObserver,
  _cancelPendingSessionAction,
  _getActiveOperations,
  _hasOccupyingOperation
} from './index'
import type { ActionContext } from './types'

function ctx(installationId = 'inst-1'): ActionContext {
  return {
    event: {} as ActionContext['event'],
    installationId,
    inst: { id: installationId } as ActionContext['inst']
  }
}

describe('dispatchSessionAction operation tracking', () => {
  beforeEach(() => {
    broadcast.mockReset()
    delegate.mockReset()
    launch.mockReset()
    restart.mockReset()
    delegate.mockResolvedValue({ ok: true })
    launch.mockResolvedValue({ ok: true })
    restart.mockResolvedValue({ ok: true })
  })

  it('broadcasts operation-changed around a delegated action and exposes it in the snapshot', async () => {
    let resolveAction!: (value: { ok: boolean }) => void
    delegate.mockReturnValue(new Promise((resolve) => (resolveAction = resolve)))

    const pending = dispatchSessionAction(ctx(), 'update-comfyui')

    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'update-comfyui',
      active: true
    })
    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-1', actionId: 'update-comfyui' }
    ])

    resolveAction({ ok: true })
    await pending

    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'update-comfyui',
      active: false
    })
    expect(_getActiveOperations()).toEqual([])
  })

  it('broadcasts around session-handled actions too', async () => {
    await dispatchSessionAction(ctx(), 'launch')

    expect(launch).toHaveBeenCalled()
    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'launch',
      active: true
    })
    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'launch',
      active: false
    })
  })

  it('sends a restart to the restart handler and shows it as the operation', async () => {
    await dispatchSessionAction(ctx(), 'restart')

    expect(restart).toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
    expect(delegate).not.toHaveBeenCalled()
    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'restart',
      active: true
    })
    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'restart',
      active: false
    })
  })

  it('names the Performance Test session on its launch operation, so Home can tell it from a start of the build', async () => {
    let finishLaunch!: (value: { ok: boolean }) => void
    launch.mockReturnValue(new Promise((resolve) => (finishLaunch = resolve)))

    const pending = dispatchSessionAction(
      { ...ctx(), sessionId: 'performance-test:inst-1' },
      'launch'
    )

    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'launch',
      sessionId: 'performance-test:inst-1',
      active: true
    })
    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-1', actionId: 'launch', sessionId: 'performance-test:inst-1' }
    ])

    finishLaunch({ ok: true })
    await pending

    expect(broadcast).toHaveBeenLastCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'launch',
      sessionId: 'performance-test:inst-1',
      active: false
    })
  })

  it('clears the entry and broadcasts the end even when the handler throws', async () => {
    delegate.mockRejectedValue(new Error('boom'))

    await expect(dispatchSessionAction(ctx(), 'update-comfyui')).rejects.toThrow('boom')

    expect(_getActiveOperations()).toEqual([])
    expect(broadcast).toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'update-comfyui',
      active: false
    })
  })

  it('lets a nested dispatch for the same install neither replace nor clear the outer entry', async () => {
    let finishOuter!: (value: { ok: boolean }) => void
    const outerGate = new Promise<{ ok: boolean }>((resolve) => (finishOuter = resolve))
    delegate.mockImplementation(async () => {
      await dispatchSessionAction(ctx(), 'launch')
      return outerGate
    })

    const pending = dispatchSessionAction(ctx(), 'update-comfyui')
    await vi.waitFor(() => expect(launch).toHaveBeenCalled())

    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-1', actionId: 'update-comfyui' }
    ])
    expect(broadcast).not.toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'launch',
      active: true
    })

    finishOuter({ ok: true })
    await pending
    expect(_getActiveOperations()).toEqual([])
  })

  it('shows an update that starts during an update check as the operation, and keeps showing it after the check ends', async () => {
    let finishCheck!: (value: { ok: boolean }) => void
    let finishUpdate!: (value: { ok: boolean }) => void
    delegate
      .mockReturnValueOnce(new Promise((resolve) => (finishCheck = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (finishUpdate = resolve)))

    const check = dispatchSessionAction(ctx(), 'check-update')
    const update = dispatchSessionAction(ctx(), 'update-comfyui')

    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-1', actionId: 'update-comfyui' }
    ])

    finishCheck({ ok: true })
    await check

    expect(_getActiveOperations(), 'the check ending does not end the update').toEqual([
      { installationId: 'inst-1', actionId: 'update-comfyui' }
    ])
    expect(broadcast).not.toHaveBeenCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'check-update',
      active: false
    })

    finishUpdate({ ok: true })
    await update

    expect(_getActiveOperations()).toEqual([])
    expect(broadcast).toHaveBeenLastCalledWith('operation-changed', {
      installationId: 'inst-1',
      actionId: 'update-comfyui',
      active: false
    })
  })

  it('keeps showing an update while an update check starts and ends during it', async () => {
    let finishUpdate!: (value: { ok: boolean }) => void
    delegate
      .mockReturnValueOnce(new Promise((resolve) => (finishUpdate = resolve)))
      .mockResolvedValueOnce({ ok: true })

    const update = dispatchSessionAction(ctx(), 'update-comfyui')
    await dispatchSessionAction(ctx(), 'check-update')

    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-1', actionId: 'update-comfyui' }
    ])

    finishUpdate({ ok: true })
    await update
    expect(_getActiveOperations()).toEqual([])
  })

  it('tracks concurrent actions on different installs independently', async () => {
    let resolveA!: (value: { ok: boolean }) => void
    let resolveB!: (value: { ok: boolean }) => void
    delegate
      .mockReturnValueOnce(new Promise((resolve) => (resolveA = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (resolveB = resolve)))

    const a = dispatchSessionAction(ctx('inst-a'), 'update-comfyui')
    const b = dispatchSessionAction(ctx('inst-b'), 'check-update')

    expect(_getActiveOperations()).toEqual([
      { installationId: 'inst-a', actionId: 'update-comfyui' },
      { installationId: 'inst-b', actionId: 'check-update' }
    ])

    resolveA({ ok: true })
    await a
    expect(_getActiveOperations()).toEqual([{ installationId: 'inst-b', actionId: 'check-update' }])

    resolveB({ ok: true })
    await b
    expect(_getActiveOperations()).toEqual([])
  })

  it('marks occupying actions as reserved during observer.before and cancels before handler dispatch if cancelled mid-before', async () => {
    let releaseBefore!: () => void
    const beforeGate = new Promise<void>((resolve) => {
      releaseBefore = resolve
    })
    const after = vi.fn()
    setSessionActionObserver({
      before: () => beforeGate,
      after
    })

    try {
      const pending = dispatchSessionAction(ctx('inst-before'), 'update-comfyui')
      expect(_hasOccupyingOperation('inst-before')).toBe(true)
      expect(delegate).not.toHaveBeenCalled()

      expect(_cancelPendingSessionAction('inst-before')).toBe(true)
      releaseBefore()
      const result = await pending

      expect(result).toEqual({
        ok: false,
        cancelled: true,
        message: 'Operation cancelled.'
      })
      expect(delegate).not.toHaveBeenCalled()
      expect(_hasOccupyingOperation('inst-before')).toBe(false)
      expect(_getActiveOperations()).toEqual([])
      expect(after).toHaveBeenCalledWith('inst-before', 'update-comfyui')
    } finally {
      setSessionActionObserver(null)
    }
  })
})
