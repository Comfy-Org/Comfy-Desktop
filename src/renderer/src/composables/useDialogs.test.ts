import { describe, expect, it, beforeEach } from 'vitest'
import { useDialogs } from './useDialogs'

describe('useDialogs cancel contract', () => {
  beforeEach(() => {
    const { cancel } = useDialogs()
    cancel()
  })

  it('resolves a prompt with `null` when cancelled', async () => {
    const { prompt, cancel } = useDialogs()
    const pending = prompt({ title: 'T', message: 'M' })
    cancel()
    await expect(pending).resolves.toBeNull()
  })

  it('resolves an actionSheet with `null` when cancelled', async () => {
    const { actionSheet, cancel } = useDialogs()
    const pending = actionSheet({
      title: 'T',
      items: [{ value: 'a', label: 'A' }]
    })
    cancel()
    await expect(pending).resolves.toBeNull()
  })

  it('resolves an alert with `undefined` when cancelled (ESC/backdrop)', async () => {
    const { alert, cancel } = useDialogs()
    const pending = alert({ title: 'T', message: 'M' })
    cancel()
    await expect(pending).resolves.toBeUndefined()
  })

  it('resolves a confirm with `false` when cancelled', async () => {
    const { confirm, cancel } = useDialogs()
    const pending = confirm({ title: 'T', message: 'M' })
    cancel()
    await expect(pending).resolves.toBe(false)
  })

  it('opening a new dialog while one is in-flight resolves the previous with its kind-appropriate cancel value', async () => {
    const { prompt, confirm } = useDialogs()
    const previous = prompt({ title: 'Prev', message: 'M' })
    confirm({ title: 'New', message: 'M' })
    await expect(previous).resolves.toBeNull()
  })

  it("confirm primary resolves with `'primary'`", async () => {
    const { confirm, confirmPrimary } = useDialogs()
    const pending = confirm({ title: 'T', message: 'M' })
    confirmPrimary()
    await expect(pending).resolves.toBe('primary')
  })

  it("confirm secondary resolves with `'secondary'`", async () => {
    const { confirm, confirmSecondary } = useDialogs()
    const pending = confirm({
      title: 'T',
      message: 'M',
      secondaryLabel: 'Close & Launch'
    })
    confirmSecondary()
    await expect(pending).resolves.toBe('secondary')
  })

  it('prompt submit resolves with the submitted value (not null)', async () => {
    const { prompt, submitPrompt } = useDialogs()
    const pending = prompt({ title: 'T', message: 'M' })
    submitPrompt('  edited  ')
    await expect(pending).resolves.toBe('  edited  ')
  })

  it('alert acknowledge resolves `undefined`', async () => {
    const { alert, acknowledgeAlert } = useDialogs()
    const pending = alert({ title: 'T', message: 'M' })
    acknowledgeAlert()
    await expect(pending).resolves.toBeUndefined()
  })
})

describe('useDialogs confirm with a restore diff that is still loading', () => {
  const DIFF = { mode: 'current', baseLabel: 'Current state', diff: {}, empty: true } as never

  function deferred<T>(): {
    promise: Promise<T>
    resolve: (v: T) => void
    reject: (e: Error) => void
  } {
    let resolve!: (v: T) => void
    let reject!: (e: Error) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  beforeEach(() => {
    const { cancel } = useDialogs()
    cancel()
  })

  it('opens at once and shows the diff when it arrives', async () => {
    const { confirm, state, cancel } = useDialogs()
    const diff = deferred<typeof DIFF | null>()
    const result = confirm({ title: 'Restore?', restoreDiff: diff.promise })

    expect(state.open).toBe(true)
    expect(state.confirm.restoreDiffPending).toBe(true)
    expect(state.confirm.restoreDiff).toBeNull()

    diff.resolve(DIFF)
    await diff.promise
    await Promise.resolve()

    expect(state.confirm.restoreDiffPending).toBe(false)
    expect(state.confirm.restoreDiff).toEqual(DIFF)
    cancel()
    await expect(result).resolves.toBe(false)
  })

  it('stops waiting without a diff when loading it fails', async () => {
    const { confirm, state, cancel } = useDialogs()
    const diff = deferred<typeof DIFF | null>()
    void confirm({ title: 'Restore?', restoreDiff: diff.promise })

    diff.reject(new Error('pip freeze failed'))
    await diff.promise.catch(() => undefined)
    await Promise.resolve()

    expect(state.confirm.restoreDiffPending).toBe(false)
    expect(state.confirm.restoreDiff).toBeNull()
    cancel()
  })

  it('a diff that arrives after the next dialog opened does not land in it', async () => {
    const { confirm, state, cancel } = useDialogs()
    const diff = deferred<typeof DIFF | null>()
    void confirm({ title: 'Restore?', restoreDiff: diff.promise })
    void confirm({ title: 'Something else' })

    diff.resolve(DIFF)
    await diff.promise
    await Promise.resolve()

    expect(state.confirm.title).toBe('Something else')
    expect(state.confirm.restoreDiff).toBeNull()
    expect(state.confirm.restoreDiffPending).toBe(false)
    cancel()
  })
})
