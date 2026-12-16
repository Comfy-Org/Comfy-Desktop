import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import { init } from './lib/i18n'

const { setApplicationMenu, buildFromTemplate } = vi.hoisted(() => ({
  setApplicationMenu: vi.fn(),
  buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => ({ __template: template }))
}))

vi.mock('electron', () => ({
  app: { name: 'ComfyUI' },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  Menu: {
    setApplicationMenu,
    buildFromTemplate
  }
}))

import { installAppMenu, removeAppMenu } from './menu'

beforeEach(() => {
  init('en')
  setApplicationMenu.mockClear()
  buildFromTemplate.mockClear()
})

describe('installAppMenu', () => {
  const winLinuxFullscreenOnly = (platform: 'win32' | 'linux'): void => {
    installAppMenu(platform)
    expect(setApplicationMenu).toHaveBeenCalledTimes(1)
    expect(buildFromTemplate).toHaveBeenCalledTimes(1)

    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      label?: string
      submenu?: Array<{ role?: string; label?: string }>
    }>
    expect(template).toEqual([
      { label: 'View', submenu: [{ role: 'togglefullscreen', label: 'Toggle full screen' }] }
    ])
  }

  it('installs a fullscreen-only View menu on win32 without dev overrides', () => {
    winLinuxFullscreenOnly('win32')
  })

  it('installs a fullscreen-only View menu on linux without dev overrides', () => {
    winLinuxFullscreenOnly('linux')
  })

  it.each(['win32', 'linux'] as const)(
    'keeps child windows without menus on %s when the language changes',
    (platform) => {
      const child = { removeMenu: vi.fn() } as unknown as BrowserWindow
      const host = { removeMenu: vi.fn() } as unknown as BrowserWindow
      removeAppMenu(child)
      vi.mocked(BrowserWindow.getAllWindows).mockReturnValueOnce([host, child])

      init('zh')
      installAppMenu(platform)

      expect(child.removeMenu).toHaveBeenCalledTimes(2)
      expect(host.removeMenu).not.toHaveBeenCalled()
    }
  )

  it('installs a View submenu on win32 when dev overrides wire Toggle DevTools', () => {
    const toggleEmbeddedDevTools = vi.fn()
    installAppMenu('win32', { toggleEmbeddedDevTools })
    expect(buildFromTemplate).toHaveBeenCalledTimes(1)
    expect(setApplicationMenu).toHaveBeenCalledTimes(1)

    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      role?: string
      label?: string
      submenu?: Array<{ role?: string; label?: string; click?: () => void }>
    }>
    expect(template).toEqual([
      expect.objectContaining({
        label: 'View',
        submenu: expect.arrayContaining([
          expect.objectContaining({ role: 'togglefullscreen' }),
          expect.objectContaining({ role: 'reload' }),
          expect.objectContaining({ label: 'Toggle developer tools', click: expect.any(Function) })
        ])
      })
    ])
  })

  it('installs a sanitized template on darwin without close / closeAllWindows', () => {
    installAppMenu('darwin')
    expect(buildFromTemplate).toHaveBeenCalledTimes(1)
    expect(setApplicationMenu).toHaveBeenCalledTimes(1)

    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      role?: string
      label?: string
      submenu?: Array<{ role?: string; type?: string }>
    }>
    expect(template).toBeTruthy()

    const topLevelRoles = template.map((entry) => entry.role ?? entry.label)
    expect(topLevelRoles).toEqual(['appMenu', 'editMenu', 'Window'])

    const windowEntry = template.find((entry) => entry.label === 'Window')
    expect(windowEntry).toBeTruthy()
    const windowRoles = (windowEntry?.submenu ?? []).map((item) => item.role)
    expect(windowRoles).toContain('minimize')
    expect(windowRoles).toContain('zoom')
    expect(windowRoles).toContain('togglefullscreen')
    expect(windowRoles).toContain('front')
    expect(windowRoles).not.toContain('close')
    expect(windowRoles).not.toContain('closeAllWindows')

    const collectRoles = (
      items: Array<{ role?: string; submenu?: unknown }> | undefined
    ): string[] => {
      if (!items) return []
      const out: string[] = []
      for (const item of items) {
        if (item.role) out.push(item.role)
        if (Array.isArray(item.submenu)) {
          out.push(...collectRoles(item.submenu as Array<{ role?: string; submenu?: unknown }>))
        }
      }
      return out
    }
    const allRoles = collectRoles(
      template as unknown as Array<{ role?: string; submenu?: unknown }>
    )
    expect(allRoles).not.toContain('close')
    expect(allRoles).not.toContain('closeAllWindows')
  })

  it('keeps the appMenu role on darwin when no check-for-updates handler is wired', () => {
    installAppMenu('darwin')
    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      role?: string
      label?: string
    }>
    expect(template[0]).toMatchObject({ role: 'appMenu' })
  })

  it('adds a click-wired "Check for Updates…" item to the darwin app menu', () => {
    const onCheckForUpdates = vi.fn()
    installAppMenu('darwin', undefined, { onCheckForUpdates })

    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      role?: string
      label?: string
      submenu?: Array<{ role?: string; label?: string; click?: () => void }>
    }>
    const appEntry = template[0]
    expect(appEntry).toBeTruthy()
    expect(appEntry?.role).toBeUndefined()
    const items = appEntry?.submenu ?? []
    const aboutIndex = items.findIndex((i) => i.role === 'about')
    const checkIndex = items.findIndex((i) => i.label === 'Check for Updates…')
    expect(aboutIndex).toBeGreaterThanOrEqual(0)
    expect(checkIndex).toBe(aboutIndex + 1)

    const check = items[checkIndex]
    expect(typeof check?.click).toBe('function')
    check?.click?.()
    expect(onCheckForUpdates).toHaveBeenCalledTimes(1)

    const roles = items.map((i) => i.role)
    expect(roles).toContain('services')
    expect(roles).toContain('hide')
    expect(roles).toContain('quit')
  })

  it('does not add the app menu item on non-darwin platforms', () => {
    const onCheckForUpdates = vi.fn()
    installAppMenu('win32', undefined, { onCheckForUpdates })
    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      label?: string
      submenu?: Array<{ role?: string; label?: string }>
    }>
    const labels = template.flatMap((e) => (e.submenu ?? []).map((i) => i.label))
    expect(labels).not.toContain('Check for Updates…')
    expect(onCheckForUpdates).not.toHaveBeenCalled()
  })

  it('inserts a View submenu with click-based Toggle developer tools when dev overrides are passed', () => {
    const toggleEmbeddedDevTools = vi.fn()
    installAppMenu('darwin', { toggleEmbeddedDevTools })
    const template = buildFromTemplate.mock.calls[0]?.[0] as Array<{
      role?: string
      label?: string
      submenu?: Array<{ label?: string; click?: (...args: unknown[]) => void }>
    }>
    const labels = template.map((e) => e.role ?? e.label)
    expect(labels).toContain('View')
    const viewEntry = template.find((e) => e.label === 'View')
    const toggle = viewEntry?.submenu?.find((i) => i.label === 'Toggle developer tools')
    const window = {}
    toggle?.click?.(undefined, window)
    expect(toggleEmbeddedDevTools).toHaveBeenCalledWith(window)
  })

  it('uses the app language throughout the Mac menu, including nested Edit commands', () => {
    init('zh')
    installAppMenu('darwin', undefined, { onCheckForUpdates: vi.fn() })

    const template = buildFromTemplate.mock.calls[0]![0]
    expect(template).toMatchObject([
      { label: 'ComfyUI' },
      { role: 'editMenu', label: '编辑' },
      { label: '窗口' }
    ])

    function labels(items: MenuItemConstructorOptions[]): string[] {
      return items.flatMap((item) => {
        if (item.type === 'separator') return []
        const children = Array.isArray(item.submenu) ? labels(item.submenu) : []
        return [item.label ?? '', ...children]
      })
    }

    const commands = labels(template).slice(1)
    expect(commands).toContain('检查更新…')
    expect(commands).toContain('退出 ComfyUI')
    expect(commands).toContain('复制')
    expect(commands).toContain('智能引号')
    expect(commands).toContain('开始朗读')
    for (const label of commands) expect(label).toMatch(/\p{Script=Han}/u)
  })

  it.each(['darwin', 'win32', 'linux'] as const)(
    'translates View and its commands on %s including the developer tools command',
    (platform) => {
      init('zh')
      const toggleEmbeddedDevTools = vi.fn()
      installAppMenu(platform, { toggleEmbeddedDevTools })

      const view = buildFromTemplate.mock.calls[0]![0].find((item) => item.label === '显示')
      const items = view?.submenu as MenuItemConstructorOptions[]
      if (platform !== 'darwin') {
        expect(items[0]).toMatchObject({ role: 'togglefullscreen', label: '切换全屏模式' })
      }
      expect(items.slice(-3)).toMatchObject([
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { label: '切换开发者工具', click: expect.any(Function) }
      ])
    }
  )
})
