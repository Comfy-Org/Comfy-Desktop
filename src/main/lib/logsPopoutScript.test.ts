import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { init } from './i18n'
import { buildPopoutScript } from './logsPopoutScript'
import { standaloneWindowStyles } from './standaloneStyles'

function openLogs(maxChars: number) {
  init('en')
  const frame = document.createElement('iframe')
  document.body.appendChild(frame)
  onTestFinished(() => frame.remove())
  const target = frame.contentWindow!
  const doc = target.document
  const style = doc.createElement('style')
  style.textContent = standaloneWindowStyles
  doc.head.appendChild(style)
  const restore = Promise.withResolvers<{ buffer: string[] }>()
  let publish: (message: { text: string; installationId: string }) => void
  const off = vi.fn()
  const unsubscribe = vi.fn()
  Reflect.set(target, '__comfyDesktop2', {
    Logs: {
      subscribe: () => restore.promise,
      onOutput(handler: typeof publish) {
        publish = handler
        return off
      },
      unsubscribe
    }
  })
  const script = doc.createElement('script')
  script.textContent = buildPopoutScript('local', maxChars)
  doc.head.appendChild(script)
  const view = doc.querySelector('pre')!
  view.style.cssText =
    'height: 64px; flex: none; overflow: auto; line-height: 16px; margin: 0; padding: 0'
  return {
    view,
    restore,
    off,
    unsubscribe,
    frame: () => new Promise<void>((resolve) => target.requestAnimationFrame(() => resolve())),
    send(text: string, installationId = 'local') {
      publish({ text, installationId })
    },
    clear: () => doc.querySelector('button')!.click(),
    close: () => target.dispatchEvent(new Event('beforeunload'))
  }
}

describe('live log window', () => {
  it('keeps the newest text across restore, tiny writes and a single oversized message', async () => {
    const logs = openLogs(10)
    logs.send('7')
    logs.send('ignored', 'other')
    logs.restore.resolve({ buffer: ['0123', '456'] })
    await expect.poll(() => logs.view.textContent).toBe('01234567')

    for (const letter of '89abcdefgh') logs.send(letter)
    await logs.frame()
    expect(logs.view.textContent).toBe('89abcdefgh')
    expect(logs.view.childNodes).toHaveLength(1)

    logs.send('a very long log line')
    await logs.frame()
    expect(logs.view.textContent).toBe('g log line')
    expect(logs.view.childNodes).toHaveLength(1)
  })

  it('keeps the same visible lines when older ones roll off and resumes following at the bottom', async () => {
    const logs = openLogs(40)
    logs.restore.resolve({ buffer: ['A\n'.repeat(20)] })
    const { view } = logs
    await expect.poll(() => view.textContent).toBe('A\n'.repeat(20))
    expect(view.scrollTop).toBe(view.scrollHeight - view.clientHeight)

    view.scrollTop = 112
    view.dispatchEvent(new Event('scroll'))
    logs.send('B\nC\n')
    await logs.frame()
    expect(view.scrollTop).toBe(80)

    view.scrollTop = view.scrollHeight
    view.dispatchEvent(new Event('scroll'))
    logs.send('D\n')
    await logs.frame()
    expect(view.scrollTop).toBe(view.scrollHeight - view.clientHeight)
  })

  it('keeps a selected line in place over repeated trims at a fractional line height', async () => {
    const line = (i: number) => 'row' + String(i).padStart(3, '0') + '\n'
    const logs = openLogs(80 * line(0).length)
    const { view } = logs
    view.style.lineHeight = '17.4px'
    logs.restore.resolve({ buffer: Array.from({ length: 80 }, (_, index) => line(index)) })
    await expect.poll(() => view.textContent).toContain('row050')
    view.scrollTop = 850
    view.dispatchEvent(new Event('scroll'))

    const text = view.ownerDocument.createTreeWalker(view, NodeFilter.SHOW_TEXT).nextNode()!
    const range = view.ownerDocument.createRange()
    const index = text.textContent!.indexOf('row050')
    range.setStart(text, index)
    range.setEnd(text, index + 6)
    const original = range.getBoundingClientRect().top
    for (let i = 80; i < 104; i++) {
      logs.send(line(i))
      await logs.frame()
    }
    expect(range.toString()).toBe('row050')
    expect(Math.abs(range.getBoundingClientRect().top - original)).toBeLessThanOrEqual(1)
  })

  it('shows live output even if the initial log could not be read', async () => {
    const logs = openLogs(20)
    logs.send('first')
    logs.restore.reject(new Error('Unavailable'))
    await expect.poll(() => logs.view.textContent).toBe('first')
    logs.send(' second')
    await logs.frame()
    expect(logs.view.textContent).toBe('first second')
  })

  it('clears buffered, pending and late restored output and detaches on close', async () => {
    const logs = openLogs(20)
    logs.send('old')
    logs.clear()
    logs.restore.resolve({ buffer: ['earlier'] })
    logs.send('new')
    await logs.frame()
    expect(logs.view.textContent).toBe('new')

    logs.send('queued')
    logs.clear()
    logs.send('visible')
    await logs.frame()
    expect(logs.view.textContent).toBe('visible')

    logs.send('queued')
    logs.close()
    logs.send('late')
    await logs.frame()
    expect(logs.view.textContent).toBe('visible')
    expect(logs.off).toHaveBeenCalledOnce()
    expect(logs.unsubscribe).toHaveBeenCalledExactlyOnceWith('local')
  })
})
