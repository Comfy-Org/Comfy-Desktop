import { BrowserWindow } from 'electron'
import type { WebContents } from 'electron'
import path from 'path'
import { getLocale, t } from './i18n'
import { escapeHtml } from './webPage'
import { MAX_LOG_BUFFER_CHARS } from './logsBroadcast'
import { buildPopoutScript } from './logsPopoutScript'
import { COMFY_BG } from './theme'
import { standaloneWindowStyles } from './standaloneStyles'
import * as installations from '../installations'

function logsPageUrl(title: string): string {
  const html =
    `<!DOCTYPE html><html lang="${escapeHtml(getLocale())}" class="m-0 h-full bg-[var(--logs-popout-bg)] p-0" style="--logs-popout-bg:${COMFY_BG};"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
    `<style>${standaloneWindowStyles}</style>` +
    `</head><body class="m-0 h-full bg-[var(--logs-popout-bg)] p-0"></body></html>`
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

const popoutsByInstallation = new Map<string, { win: BrowserWindow; pageUrl: string }>()

export function findLogsPopoutInstallationIdBySender(sender: WebContents): string | null {
  for (const [installationId, { win, pageUrl }] of popoutsByInstallation) {
    if (!win.isDestroyed() && win.webContents === sender && sender.getURL() === pageUrl)
      return installationId
  }
  return null
}

export async function openLogsPopout(installationId: string): Promise<void> {
  const existing = popoutsByInstallation.get(installationId)?.win
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return
  }

  let name: string | undefined
  try {
    name = (await installations.get(installationId))?.name
  } catch {}

  const title = t('logsWindow.title')
  const label = name ? `${title} · ${name}` : title

  const pageUrl = logsPageUrl(title)
  const script = buildPopoutScript(installationId, MAX_LOG_BUFFER_CHARS)
  const win = new BrowserWindow({
    width: 880,
    height: 520,
    title: label,
    backgroundColor: COMFY_BG,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/comfyPreload.js'),
      contextIsolation: true,
      sandbox: false
    }
  })

  popoutsByInstallation.set(installationId, { win, pageUrl })
  win.on('closed', () => {
    const cur = popoutsByInstallation.get(installationId)
    if (cur?.win === win) popoutsByInstallation.delete(installationId)
  })

  void win.loadURL(pageUrl)

  win.webContents.once('did-finish-load', () => {
    if (win.webContents.getURL() !== pageUrl) return
    win.setTitle(label)
    void win.webContents.executeJavaScript(script).catch(() => {})
  })
}

export function closeLogsPopout(installationId: string): void {
  const win = popoutsByInstallation.get(installationId)?.win
  popoutsByInstallation.delete(installationId)
  if (win && !win.isDestroyed()) win.destroy()
}

export function closeAllLogsPopouts(): void {
  for (const { win } of popoutsByInstallation.values()) {
    if (!win.isDestroyed()) win.destroy()
  }
  popoutsByInstallation.clear()
}
