import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'

import { takeUnloadVeto, tryToLeave } from './unloadVeto'

const contents = {} as WebContents

describe('unloadVeto', () => {
  it('leaves when the page lets it go', async () => {
    await expect(tryToLeave(contents, async () => true)).resolves.toBe('left')
  })

  it('reports a veto the page raises while leaving, even if the navigation never settles', async () => {
    const leaving = tryToLeave(contents, () => {
      expect(takeUnloadVeto(contents)).toBe(true)
      return new Promise(() => {})
    })

    await expect(leaving).resolves.toBe('vetoed')
  })

  it('reports a leave that something else interrupted, so nobody reads it as the page letting go', async () => {
    await expect(tryToLeave(contents, async () => false)).resolves.toBe('interrupted')
  })

  it('leaves a veto raised outside an attempt to Desktop, which overrides it', async () => {
    await tryToLeave(contents, async () => true)

    expect(takeUnloadVeto(contents)).toBe(false)
  })

  it('leaves a veto from another window to Desktop while one window is being left', async () => {
    const other = {} as WebContents
    let otherVeto: boolean | undefined
    const leaving = tryToLeave(contents, async () => {
      otherVeto = takeUnloadVeto(other)
      return true
    })

    await expect(leaving).resolves.toBe('left')
    expect(otherVeto).toBe(false)
  })

  it('gives up on a page that never answers, so a frozen page can still be left', async () => {
    await expect(tryToLeave(contents, () => new Promise(() => {}), 1)).resolves.toBe('unanswered')
  })

  it('leaves a veto raised after giving up to Desktop, which overrides it', async () => {
    await tryToLeave(contents, () => new Promise(() => {}), 1)

    expect(takeUnloadVeto(contents)).toBe(false)
  })

  it('keeps a later attempt listening when an earlier one on the same page gives up', async () => {
    const earlier = tryToLeave(contents, () => new Promise(() => {}), 1)
    const later = tryToLeave(contents, () => new Promise(() => {}), 60_000)

    await expect(earlier).resolves.toBe('unanswered')
    expect(takeUnloadVeto(contents)).toBe(true)
    await expect(later).resolves.toBe('vetoed')
  })
})
