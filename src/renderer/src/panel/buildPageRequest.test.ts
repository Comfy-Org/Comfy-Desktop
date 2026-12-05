import { describe, expect, it } from 'vitest'
import { NO_BUILD_PAGE_REQUEST, nextBuildPageRequest } from './buildPageRequest'

describe('nextBuildPageRequest', () => {
  it('opens a build on its overview tab with nothing to run', () => {
    expect(nextBuildPageRequest(NO_BUILD_PAGE_REQUEST)).toEqual({
      initialTab: 'update',
      tabNonce: 1,
      autoAction: null,
      nonce: 1
    })
  })

  it('opens the requested tab and runs the requested action', () => {
    expect(
      nextBuildPageRequest(NO_BUILD_PAGE_REQUEST, {
        initialTab: 'update',
        autoAction: 'update-comfyui'
      })
    ).toEqual({ initialTab: 'update', tabNonce: 1, autoAction: 'update-comfyui', nonce: 1 })
    expect(nextBuildPageRequest(NO_BUILD_PAGE_REQUEST, { initialTab: 'snapshots' })).toMatchObject({
      initialTab: 'snapshots',
      autoAction: null
    })
  })

  it('falls back to the overview tab for a tab the page does not know', () => {
    expect(nextBuildPageRequest(NO_BUILD_PAGE_REQUEST, { initialTab: 'nope' }).initialTab).toBe(
      'update'
    )
  })

  it('keeps the tab in view when an action runs on the page already open', () => {
    const onSnapshots = nextBuildPageRequest(NO_BUILD_PAGE_REQUEST, { initialTab: 'snapshots' })

    expect(nextBuildPageRequest(onSnapshots, { autoAction: 'copy', samePage: true })).toEqual({
      initialTab: 'snapshots',
      tabNonce: 1,
      autoAction: 'copy',
      nonce: 2
    })
  })

  it('starts another build on its overview tab even when an action is requested', () => {
    const onSnapshots = nextBuildPageRequest(NO_BUILD_PAGE_REQUEST, { initialTab: 'snapshots' })

    expect(nextBuildPageRequest(onSnapshots, { autoAction: 'copy' })).toEqual({
      initialTab: 'update',
      tabNonce: 2,
      autoAction: 'copy',
      nonce: 2
    })
  })
})
