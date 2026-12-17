import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { init } from './i18n'
import { getComfyTerminalContentScript } from './comfyTerminalContentScript'

describe('getComfyTerminalContentScript', () => {
  init('en')
  const script = getComfyTerminalContentScript()

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    const state = Reflect.get(window, '__comfyDesktopTerminalStopgap') as
      { tabBarObserver?: MutationObserver } | undefined
    state?.tabBarObserver?.disconnect()
    vi.clearAllTimers()
    vi.useRealTimers()
    init('en')
    document.body.innerHTML = ''
    Reflect.deleteProperty(window, '__comfyDesktop2')
    Reflect.deleteProperty(window, '__comfyDesktopTerminalStopgap')
    Reflect.deleteProperty(window, 'comfyAPI')
  })

  it('returns a syntactically valid, self-contained IIFE', () => {
    expect(script.startsWith('(function () {')).toBe(true)
    expect(() => new Function(script)).not.toThrow()
  })

  it('bails when the desktop terminal opener is absent', () => {
    expect(script).toContain(`typeof window.__comfyDesktop2.openTerminal !== 'function'`)
  })

  it('guards against double injection', () => {
    expect(script).toContain('window.__comfyDesktopTerminalStopgap')
  })

  it.each([
    [
      'en',
      'Terminal',
      'Terminal commands run in a protected Desktop window.',
      'Open Desktop terminal'
    ],
    ['zh', '终端', '终端命令会在受保护的 Desktop 窗口中运行。', '打开 Desktop 终端']
  ])('registers and opens the %s terminal tab', (locale, title, message, action) => {
    init(locale)
    const openTerminal = vi.fn()
    const registerExtension = vi.fn()
    Reflect.set(window, '__comfyDesktop2', { openTerminal })
    Reflect.set(window, 'comfyAPI', {
      app: {
        app: {
          registerExtension,
          extensionManager: {
            bottomPanel: {
              panels: {
                terminal: { tabs: [{ id: 'logs-terminal' }] }
              }
            }
          }
        }
      }
    })

    new Function(getComfyTerminalContentScript())()
    const tab = registerExtension.mock.calls[0]![0].bottomPanelTabs[0]
    expect(tab).toMatchObject({ id: 'command-terminal', type: 'custom', title })
    const container = document.createElement('div')
    tab.render(container)
    expect(container.textContent).toContain(message)
    const button = container.querySelector('button')!
    expect(button.textContent).toBe(action)
    expect(openTerminal).toHaveBeenCalledOnce()
    button.click()
    expect(openTerminal).toHaveBeenCalledTimes(2)
  })

  it('waits for the native Logs tab so Terminal registers second', () => {
    expect(script).toContain('logs-terminal')
    expect(script).toContain('extensionManager')
  })

  it('dedupes the native Terminal tab via the bottom-panel store', () => {
    expect(script).toContain('bottomPanelHasTab')
    expect(script).toContain(`bottomPanelHasTab(app, 'command-terminal')`)
  })

  it('opens the trusted Desktop terminal without exposing PTY operations', () => {
    expect(script).toContain('window.__comfyDesktop2.openTerminal()')
    for (const member of ['terminal-write', 'terminal-resize', 'terminal-restart']) {
      expect(script).not.toContain(member)
    }
  })

  it.each([
    [
      'en',
      'Terminal',
      'Logs',
      'Close',
      'Open terminal in a new window',
      'Open logs in a new window',
      'Open in a new window'
    ],
    ['zh', '终端', '日志', '关闭', '在新窗口中打开终端', '在新窗口中打开日志', '在新窗口中打开'],
    ['zh', '终端', 'LOGS', 'Close', '在新窗口中打开终端', '在新窗口中打开日志', '在新窗口中打开']
  ])(
    'opens both windows from %s controls beside %s and %s',
    (locale, terminal, logs, close, terminalLabel, logsLabel, tooltip) => {
      init(locale)
      const openTerminalPopout = vi.fn()
      const openLogsPopout = vi.fn()
      Reflect.set(window, '__comfyDesktop2', {
        openTerminal: vi.fn(),
        Terminal: { openPopout: openTerminalPopout },
        Logs: { openPopout: openLogsPopout }
      })
      Reflect.set(window, 'comfyAPI', {
        app: {
          app: {
            extensions: [],
            extensionManager: {
              bottomPanel: {
                panels: {
                  terminal: {
                    tabs: [{ id: 'logs-terminal' }, { id: 'command-terminal' }]
                  }
                }
              }
            },
            registerExtension: vi.fn()
          }
        }
      })
      document.body.innerHTML = `
      <div>
        <button role="tab"><span>${logs}</span></button>
        <button role="tab"><span>${terminal}</span></button>
        <button aria-label="${close}"></button>
      </div>
    `

      new Function(getComfyTerminalContentScript())()

      const terminalButton = document.querySelector<HTMLButtonElement>(
        '[data-popout-kind="terminal"]'
      )
      const logsButton = document.querySelector<HTMLButtonElement>('[data-popout-kind="logs"]')
      if (!terminalButton || !logsButton) throw new Error('Expected popout buttons')
      expect(terminalButton.getAttribute('aria-label')).toBe(terminalLabel)
      expect(logsButton.getAttribute('aria-label')).toBe(logsLabel)
      expect(terminalButton.title).toBe(tooltip)
      expect(logsButton.title).toBe(tooltip)
      terminalButton.click()
      logsButton.click()

      expect(openTerminalPopout).toHaveBeenCalledOnce()
      expect(openLogsPopout).toHaveBeenCalledOnce()
    }
  )

  it('uses the editor tab IDs when its language differs from Desktop', () => {
    init('zh')
    Reflect.set(window, '__comfyDesktop2', { openTerminal: vi.fn() })
    document.body.innerHTML = `<div role="tablist">
      <button role="tab" id="reka-tabs-v-2-trigger-logs-terminal">Registros</button>
      <button role="tab" id="reka-tabs-v-2-trigger-command-terminal">Terminal</button>
    </div>`
    new Function(getComfyTerminalContentScript())()
    expect(document.querySelector('[data-popout-kind="logs"]')?.getAttribute('aria-label')).toBe(
      '在新窗口中打开日志'
    )
    expect(
      document.querySelector('[data-popout-kind="terminal"]')?.getAttribute('aria-label')
    ).toBe('在新窗口中打开终端')
  })
})
