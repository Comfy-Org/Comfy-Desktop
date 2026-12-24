import type { WebContents } from 'electron'

const fullscreenContents = new WeakSet<WebContents>()

export function trackHtmlFullscreen(contents: WebContents, relayout: () => void): void {
  contents.on('enter-html-full-screen', () => {
    fullscreenContents.add(contents)
    relayout()
  })
  contents.on('leave-html-full-screen', () => {
    fullscreenContents.delete(contents)
    relayout()
  })
}

export function isHtmlFullscreen(contents: WebContents): boolean {
  return fullscreenContents.has(contents)
}
