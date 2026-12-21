import { BrowserWindow, Menu } from 'electron'
import type { BaseWindow, MenuItemConstructorOptions } from 'electron'
import { t } from './lib/i18n'

export type AppMenuDevOverrides = {
  toggleEmbeddedDevTools?: (focusedWindow?: BaseWindow | null) => void
}

export type AppMenuHandlers = {
  onCheckForUpdates?: () => void
}

const windowsWithoutMenu = new WeakSet<BrowserWindow>()

export function removeAppMenu(window: BrowserWindow): void {
  windowsWithoutMenu.add(window)
  window.removeMenu()
}

function macAppMenu(onCheckForUpdates?: () => void): MenuItemConstructorOptions {
  const name = 'Comfy'
  const submenu: MenuItemConstructorOptions[] = [
    { role: 'about', label: t('appMenu.about', { name }) }
  ]
  if (onCheckForUpdates) {
    submenu.push({
      label: t('appMenu.checkForUpdates'),
      click: () => onCheckForUpdates()
    })
  }
  submenu.push(
    { type: 'separator' },
    { role: 'services', label: t('appMenu.services') },
    { type: 'separator' },
    { role: 'hide', label: t('appMenu.hide', { name }) },
    { role: 'hideOthers', label: t('appMenu.hideOthers') },
    { role: 'unhide', label: t('appMenu.showAll') },
    { type: 'separator' },
    { role: 'quit', label: t('appMenu.quit', { name }) }
  )
  return onCheckForUpdates ? { label: name, submenu } : { role: 'appMenu', label: name, submenu }
}

function macEditMenu(): MenuItemConstructorOptions {
  return {
    role: 'editMenu',
    label: t('appMenu.edit'),
    submenu: [
      { role: 'undo', label: t('appMenu.undo') },
      { role: 'redo', label: t('appMenu.redo') },
      { type: 'separator' },
      { role: 'cut', label: t('contextMenu.cut') },
      { role: 'copy', label: t('contextMenu.copy') },
      { role: 'paste', label: t('contextMenu.paste') },
      { role: 'pasteAndMatchStyle', label: t('appMenu.pasteAndMatchStyle') },
      { role: 'delete', label: t('appMenu.delete') },
      { role: 'selectAll', label: t('contextMenu.selectAll') },
      { type: 'separator' },
      {
        label: t('appMenu.substitutions'),
        submenu: [
          { role: 'showSubstitutions', label: t('appMenu.showSubstitutions') },
          { type: 'separator' },
          { role: 'toggleSmartQuotes', label: t('appMenu.smartQuotes') },
          { role: 'toggleSmartDashes', label: t('appMenu.smartDashes') },
          { role: 'toggleTextReplacement', label: t('appMenu.textReplacement') }
        ]
      },
      {
        label: t('appMenu.speech'),
        submenu: [
          { role: 'startSpeaking', label: t('appMenu.startSpeaking') },
          { role: 'stopSpeaking', label: t('appMenu.stopSpeaking') }
        ]
      }
    ]
  }
}

export function installAppMenu(
  platform: NodeJS.Platform = process.platform,
  devOverrides?: AppMenuDevOverrides,
  handlers?: AppMenuHandlers
): void {
  const isMac = platform === 'darwin'
  const template: MenuItemConstructorOptions[] = []
  if (isMac) template.push(macAppMenu(handlers?.onCheckForUpdates), macEditMenu())

  const fullscreen: MenuItemConstructorOptions = {
    role: 'togglefullscreen',
    label: t('appMenu.toggleFullScreen')
  }
  const view: MenuItemConstructorOptions[] = isMac ? [] : [fullscreen]
  const toggleDevTools = devOverrides?.toggleEmbeddedDevTools
  if (toggleDevTools) {
    if (!isMac) view.push({ type: 'separator' })
    view.push(
      { role: 'reload', label: t('appMenu.reload') },
      { role: 'forceReload', label: t('appMenu.forceReload') },
      {
        label: t('appMenu.toggleDevTools'),
        accelerator: isMac ? 'Alt+Command+I' : 'Control+Shift+I',
        click: (_item, window) => toggleDevTools(window)
      }
    )
  }
  if (view.length) template.push({ label: t('appMenu.view'), submenu: view })
  if (isMac) {
    template.push({
      label: t('appMenu.window'),
      submenu: [
        { role: 'minimize', label: t('appMenu.minimize') },
        { role: 'zoom', label: t('appMenu.zoom') },
        fullscreen,
        { type: 'separator' },
        { role: 'front', label: t('appMenu.bringAllToFront') }
      ]
    })
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  if (!isMac) {
    for (const window of BrowserWindow.getAllWindows()) {
      if (windowsWithoutMenu.has(window)) window.removeMenu()
    }
  }
}
