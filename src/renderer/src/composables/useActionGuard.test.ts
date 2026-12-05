import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vue-i18n', async (importOriginal) =>
  (await import('../lib/vueI18nWithAppMessages')).vueI18nWithAppMessages(importOriginal)
)

const mockConfirm = vi.hoisted(() => vi.fn())
vi.mock('./useModal', () => ({
  useModal: () => ({ confirm: mockConfirm })
}))

const sessionState = vi.hoisted(() => ({
  activeSessions: new Map<string, { label: string }>(),
  launching: new Set<string>(),
  stopping: new Set<string>(),
  running: new Set<string>()
}))
vi.mock('../stores/sessionStore', () => ({
  useSessionStore: () => ({
    activeSessions: sessionState.activeSessions,
    isLaunching: (id: string) => sessionState.launching.has(id),
    isStopping: (id: string) => sessionState.stopping.has(id),
    isRunning: (id: string) => sessionState.running.has(id)
  })
}))

const progressState = vi.hoisted(() => ({
  info: new Map<string, { status: string; percent: number } | null>()
}))
vi.mock('../stores/progressStore', () => ({
  useProgressStore: () => ({
    getProgressInfo: (id: string) => progressState.info.get(id) ?? null
  })
}))

const mockCancelOperation = vi.hoisted(() => vi.fn())
;(
  window as unknown as {
    api: { cancelOperation: typeof mockCancelOperation }
  }
).api = {
  cancelOperation: mockCancelOperation
}

import { useActionGuard } from './useActionGuard'

const INSTALL_ID = 'inst-guard-test'

describe('useActionGuard.checkBeforeAction', () => {
  beforeEach(() => {
    sessionState.activeSessions.clear()
    sessionState.launching.clear()
    sessionState.stopping.clear()
    sessionState.running.clear()
    progressState.info.clear()
    mockConfirm.mockReset()
    mockCancelOperation.mockReset()
  })

  it('proceeds immediately when the install is idle', async () => {
    const { checkBeforeAction } = useActionGuard()
    const ok = await checkBeforeAction(INSTALL_ID, 'Restart')
    expect(ok).toBe(true)
    expect(mockConfirm).not.toHaveBeenCalled()
    expect(mockCancelOperation).not.toHaveBeenCalled()
  })

  it('returns false without cancelling when the user dismisses the confirm', async () => {
    sessionState.launching.add(INSTALL_ID)
    mockConfirm.mockResolvedValue(false)

    const ok = await useActionGuard().checkBeforeAction(INSTALL_ID, 'Restart')

    expect(ok).toBe(false)
    expect(mockConfirm).toHaveBeenCalledOnce()
    expect(mockCancelOperation).not.toHaveBeenCalled()
  })

  it('treats a progressStore-only in-flight op (no active session) as busy', async () => {
    progressState.info.set(INSTALL_ID, { status: 'Copying…', percent: 42 })
    mockConfirm.mockResolvedValue(false)

    const ok = await useActionGuard().checkBeforeAction(INSTALL_ID, 'Open folder')

    expect(ok).toBe(false)
    expect(mockConfirm).toHaveBeenCalledOnce()
  })

  it('cancels then polls until the in-flight op clears', async () => {
    sessionState.activeSessions.set(INSTALL_ID, { label: 'Updating ComfyUI' })
    progressState.info.set(INSTALL_ID, { status: 's', percent: -1 })
    mockConfirm.mockResolvedValue(true)

    const pending = useActionGuard().checkBeforeAction(INSTALL_ID, 'Restart')
    await new Promise((r) => setTimeout(r, 250))
    expect(mockCancelOperation).toHaveBeenCalledWith(INSTALL_ID)
    progressState.info.set(INSTALL_ID, null)

    expect(await pending).toBe(true)
  })

  it('exits the poll on the 10s deadline even if the op never clears', async () => {
    sessionState.activeSessions.set(INSTALL_ID, { label: 'Stuck' })
    progressState.info.set(INSTALL_ID, { status: 's', percent: -1 })
    mockConfirm.mockResolvedValue(true)

    vi.useFakeTimers()
    try {
      const pending = useActionGuard().checkBeforeAction(INSTALL_ID, 'Restart')
      await vi.advanceTimersByTimeAsync(10_500)
      expect(await pending).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('names the build and says it is starting when Open is clicked again during a start', async () => {
    sessionState.launching.add(INSTALL_ID)
    sessionState.activeSessions.set(INSTALL_ID, { label: 'Starting ComfyUI' })
    mockConfirm.mockResolvedValue(false)

    await useActionGuard().checkBeforeAction({ id: INSTALL_ID, name: 'Video Lab' }, 'Open')

    expect(mockConfirm).toHaveBeenCalledWith({
      title: 'Open',
      message: '“Video Lab” is starting. Stop it to continue?',
      confirmLabel: 'Stop and continue'
    })
  })

  it('treats a build that finished starting while the warning was open as running, without stopping it', async () => {
    sessionState.launching.add(INSTALL_ID)
    mockConfirm.mockImplementation(async () => {
      sessionState.launching.delete(INSTALL_ID)
      sessionState.running.add(INSTALL_ID)
      return true
    })

    const ok = await useActionGuard().checkBeforeAction(
      { id: INSTALL_ID, name: 'Video Lab' },
      'Open'
    )

    expect(ok, 'the action goes on as for any running build').toBe(true)
    expect(mockCancelOperation, 'there is no start left to cancel').not.toHaveBeenCalled()
  })

  it('offers Stop, not Stop and continue, when the caller will not continue the action', async () => {
    sessionState.launching.add(INSTALL_ID)
    mockConfirm.mockResolvedValue(false)

    await useActionGuard().checkBeforeAction(INSTALL_ID, 'Update', { continues: false })

    expect(mockConfirm.mock.calls[0]![0].confirmLabel).toBe('Stop')
  })

  it('asks only whether to stop a starting build when the caller will not continue the action', async () => {
    sessionState.launching.add(INSTALL_ID)
    mockConfirm.mockResolvedValue(false)

    await useActionGuard().checkBeforeAction({ id: INSTALL_ID, name: 'Video Lab' }, 'Update', {
      continues: false
    })

    expect(mockConfirm).toHaveBeenCalledWith({
      title: 'Update',
      message: '“Video Lab” is starting. Stop it?',
      confirmLabel: 'Stop'
    })
  })

  it('asks only whether to stop a busy build when the caller will not continue the action', async () => {
    sessionState.activeSessions.set(INSTALL_ID, { label: 'Updating ComfyUI' })
    mockConfirm.mockResolvedValue(false)

    await useActionGuard().checkBeforeAction({ id: INSTALL_ID, name: 'Video Lab' }, 'Update', {
      continues: false
    })

    expect(mockConfirm).toHaveBeenCalledWith({
      title: 'Update',
      message: '“Video Lab” is busy: Updating ComfyUI. Stop it?',
      confirmLabel: 'Stop'
    })
  })

  it('names the build and the operation when something else is in progress', async () => {
    sessionState.activeSessions.set(INSTALL_ID, { label: 'Updating ComfyUI' })
    mockConfirm.mockResolvedValue(false)

    await useActionGuard().checkBeforeAction({ id: INSTALL_ID, name: 'Video Lab' }, 'Open')

    expect(mockConfirm).toHaveBeenCalledWith({
      title: 'Open',
      message: '“Video Lab” is busy: Updating ComfyUI. Stop it to continue?',
      confirmLabel: 'Stop and continue'
    })
  })
})
