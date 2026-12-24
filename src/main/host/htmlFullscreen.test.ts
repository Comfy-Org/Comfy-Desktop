import { EventEmitter } from 'events'
import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { isHtmlFullscreen, trackHtmlFullscreen } from './htmlFullscreen'

function fakeContents(): WebContents & EventEmitter {
  return new EventEmitter() as WebContents & EventEmitter
}

describe('trackHtmlFullscreen', () => {
  it('reports a page as fullscreen from the moment it enters until it leaves, laying out each time', () => {
    const contents = fakeContents()
    const states: boolean[] = []
    const relayout = vi.fn(() => states.push(isHtmlFullscreen(contents)))
    trackHtmlFullscreen(contents, relayout)

    expect(isHtmlFullscreen(contents)).toBe(false)
    contents.emit('enter-html-full-screen')
    expect(isHtmlFullscreen(contents)).toBe(true)
    contents.emit('leave-html-full-screen')
    expect(isHtmlFullscreen(contents)).toBe(false)
    expect(states).toEqual([true, false])
  })

  it('keeps each page separate, so one page going fullscreen leaves another page windowed', () => {
    const video = fakeContents()
    const other = fakeContents()
    trackHtmlFullscreen(video, () => {})
    trackHtmlFullscreen(other, () => {})

    video.emit('enter-html-full-screen')

    expect(isHtmlFullscreen(video)).toBe(true)
    expect(isHtmlFullscreen(other)).toBe(false)
  })
})
