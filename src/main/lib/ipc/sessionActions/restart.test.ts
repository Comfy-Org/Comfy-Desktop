import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  events: [] as string[],
  launching: new Set<string>(),
  restartsLocalBuild: undefined as boolean | undefined,
  running: new Map<string, { installationName: string }>(),
  activeLaunches: new Set<string>(),
  operationAborts: new Map<string, AbortController>(),
  stopping: new Set<string>(),
  stopError: null as Error | null,
  duringStop: null as null | (() => void),
  onStop: vi.fn<(info: { installationId?: string }) => void>(),
  launch: vi.fn<(ctx: unknown) => Promise<{ ok: boolean; message?: string }>>()
}))

vi.mock('../shared', async () => ({
  i18n: await import('../../i18n'),
  _markLaunching: (
    installationId: string,
    _name: string,
    options?: { restartsLocalBuild?: boolean }
  ) => {
    state.restartsLocalBuild = options?.restartsLocalBuild
    state.launching.add(installationId)
    state.events.push('instance-launching')
  },
  _clearLaunchingFailed: (installationId: string) => {
    state.launching.delete(installationId)
    state.events.push('instance-launch-failed')
  },
  _getLaunchingInstallationIds: () => [...state.launching],
  _hasActiveLaunch: (installationId: string) => state.activeLaunches.has(installationId),
  _isStopping: (installationId: string) => state.stopping.has(installationId),
  get _onStop() {
    return state.onStop
  },
  _operationAborts: state.operationAborts,
  _runningSessions: state.running,
  MSG_CANCELLED: 'Cancelled.',
  stopRunning: async (
    installationId: string,
    onEnterStopping?: (info: { installationId: string }) => void
  ) => {
    if (!state.running.has(installationId)) return
    state.events.push('instance-stopping')
    onEnterStopping?.({ installationId })
    state.duringStop?.()
    if (state.stopError) throw state.stopError
    state.running.delete(installationId)
    state.events.push('instance-stopped')
  }
}))

vi.mock('./launch', () => ({
  handleLaunch: (ctx: unknown) => state.launch(ctx),
  isLocalSource: (sourceId: string) => sourceId !== 'cloud'
}))

import { init } from '../../i18n'
import { handleRestart } from './restart'
import type { ActionContext } from './types'

const BUILD = 'inst-1'

function ctx(sourceId = 'standalone'): ActionContext {
  return {
    event: {} as ActionContext['event'],
    installationId: BUILD,
    inst: { id: BUILD, name: 'My Build', sourceId } as ActionContext['inst']
  }
}

function startsTheBuild(): Promise<{ ok: boolean }> {
  state.events.push(state.operationAborts.has(BUILD) ? 'launch-with-restart-registered' : 'launch')
  state.running.set(BUILD, { installationName: 'My Build' })
  state.launching.delete(BUILD)
  state.events.push('instance-started')
  return Promise.resolve({ ok: true })
}

describe('handleRestart', () => {
  beforeEach(() => {
    init('en')
    state.events.length = 0
    state.launching.clear()
    state.restartsLocalBuild = undefined
    state.running.clear()
    state.activeLaunches.clear()
    state.operationAborts.clear()
    state.stopping.clear()
    state.stopError = null
    state.duringStop = null
    state.onStop.mockReset()
    state.launch.mockReset()
    state.running.set(BUILD, { installationName: 'My Build' })
  })

  it('marks the build as starting before it stops it, then starts it again', async () => {
    state.launch.mockImplementation(startsTheBuild)

    const result = await handleRestart(ctx())

    expect(result).toEqual({ ok: true })
    expect(state.events).toEqual([
      'instance-launching',
      'instance-stopping',
      'instance-stopped',
      'launch',
      'instance-started'
    ])
    expect(state.onStop).toHaveBeenCalledWith({ installationId: BUILD })
    expect(state.launch).toHaveBeenCalledWith(ctx())
  })

  it('clears the starting mark when the launch gives up before it starts the build', async () => {
    state.launch.mockResolvedValue({ ok: false, message: 'errors.installDirNotFound' })

    const result = await handleRestart(ctx())

    expect(result).toEqual({ ok: false, message: 'errors.installDirNotFound' })
    expect(state.launching.has(BUILD)).toBe(false)
    expect(state.events.at(-1)).toBe('instance-launch-failed')
  })

  it('clears the starting mark when the launch throws', async () => {
    state.launch.mockRejectedValue(new Error('boom'))

    await expect(handleRestart(ctx())).rejects.toThrow('boom')

    expect(state.launching.has(BUILD)).toBe(false)
    expect(state.events.at(-1)).toBe('instance-launch-failed')
  })

  it('clears the starting mark and does not launch when the stop fails', async () => {
    state.stopError = new Error('could not stop')

    const result = await handleRestart(ctx())

    expect(result).toEqual({ ok: false, message: 'could not stop' })
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.launching.has(BUILD)).toBe(false)
    expect(state.events.at(-1)).toBe('instance-launch-failed')
  })

  it('leaves the build stopped and clears the starting mark when Cancel is pressed during the stop', async () => {
    state.duringStop = () => state.operationAborts.get(BUILD)?.abort()

    const result = await handleRestart(ctx())

    expect(result).toEqual({ ok: false, cancelled: true, message: 'Cancelled.' })
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.launching.has(BUILD)).toBe(false)
    expect(state.operationAborts.has(BUILD)).toBe(false)
    expect(state.events.at(-1)).toBe('instance-launch-failed')
  })

  it('refuses while a launch is already running for the build and leaves its starting mark alone', async () => {
    state.running.delete(BUILD)
    state.activeLaunches.add(BUILD)
    state.launching.add(BUILD)

    const result = await handleRestart(ctx())

    expect(result.ok).toBe(false)
    expect(result.message).toBe('Wait for the current task on this build to finish.')
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.launching.has(BUILD)).toBe(true)
    expect(state.events).toEqual([])
  })

  it('refuses while another operation runs on the build, without stopping it', async () => {
    state.operationAborts.set(BUILD, new AbortController())
    init('zh')

    const result = await handleRestart(ctx())
    expect(result.message).toBe('请等待此构建上的当前任务完成。')

    expect(result.ok).toBe(false)
    expect(state.running.has(BUILD), 'the build keeps running').toBe(true)
    expect(state.events).toEqual([])
  })

  it('refuses while the build is stopping', async () => {
    state.stopping.add(BUILD)

    const result = await handleRestart(ctx())

    expect(result.ok).toBe(false)
    expect(state.launch).not.toHaveBeenCalled()
    expect(state.events).toEqual([])
  })

  it('keeps the starting mark when another launch of the build took over before this one ended', async () => {
    state.launch.mockImplementation(async () => {
      state.activeLaunches.add(BUILD)
      return { ok: false, message: 'busy' }
    })

    await handleRestart(ctx())

    expect(state.launching.has(BUILD)).toBe(true)
    expect(state.events).not.toContain('instance-launch-failed')
  })

  it.each([
    ['standalone', true],
    ['cloud', false]
  ] as const)(
    'marks a restart of a %s build as restarting a local build: %s',
    async (sourceId, local) => {
      state.running.set(BUILD, { installationName: 'My Build' })
      state.launch.mockResolvedValue({ ok: true })

      await handleRestart(ctx(sourceId))

      expect(state.restartsLocalBuild).toBe(local)
    }
  )
})
