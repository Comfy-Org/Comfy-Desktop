import { BrowserWindow } from 'electron'
import type { WebContents } from 'electron'
import path from 'path'
import { getLocale, t } from './i18n'
import { escapeHtml, jsonForScript } from './webPage'
import { COMFY_BG } from './theme'
import { standaloneWindowStyles } from './standaloneStyles'
import * as installations from '../installations'

const POPOUT_MAIN_JS = `
(function (INSTALL_ID, copy) {
  'use strict';
  if (window.__comfyDesktopLogsPopoutMounted) return;
  window.__comfyDesktopLogsPopoutMounted = true;
  var bridge = window.__comfyDesktop2 && window.__comfyDesktop2.Logs;
  if (!INSTALL_ID || !bridge) return;

  var root = document.body;
  root.classList.remove('h-full', 'bg-[var(--logs-popout-bg)]');
  root.classList.add('box-border', 'h-screen', 'overflow-hidden', 'flex', 'flex-col', 'bg-[#171717]');

  var toolbar = document.createElement('div');
  toolbar.className = 'flex flex-none items-center justify-end gap-2 border-b border-b-[#2a2a2a] bg-[#0f0f0f] px-3 py-1.5 text-[12px] text-[#a3a3a3] [font-family:-apple-system,BlinkMacSystemFont,Segoe_UI,sans-serif]';
  var stickyChip = document.createElement('span');
  stickyChip.textContent = copy.autoScrollOn;
  stickyChip.className = 'opacity-70';
  var clearBtn = document.createElement('button');
  clearBtn.textContent = copy.clear;
  clearBtn.className = 'cursor-pointer rounded-md border border-solid border-[#2a2a2a] bg-[#171717] px-2.5 py-0.5 text-[12px] text-[#e5e5e5]';
  toolbar.appendChild(stickyChip);
  toolbar.appendChild(clearBtn);
  root.appendChild(toolbar);

  var view = document.createElement('pre');
  view.className = 'm-0 flex-auto overflow-auto bg-[#171717] px-3 py-2 text-[12px] leading-[1.45] whitespace-pre-wrap text-[#e5e5e5] [word-break:break-word] [font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,Liberation_Mono,Courier_New,monospace]';
  root.appendChild(view);

  var state = { sticky: true, disposed: false };

  function isAtBottom() {
    return view.scrollHeight - view.clientHeight - view.scrollTop < 8;
  }

  function append(text) {
    if (!text) return;
    view.appendChild(document.createTextNode(text));
    if (state.sticky) view.scrollTop = view.scrollHeight;
  }

  view.addEventListener('scroll', function () {
    var atBottom = isAtBottom();
    if (atBottom !== state.sticky) {
      state.sticky = atBottom;
      stickyChip.textContent = state.sticky ? copy.autoScrollOn : copy.autoScrollPaused;
    }
  });

  clearBtn.addEventListener('click', function () {
    view.textContent = '';
    state.sticky = true;
    stickyChip.textContent = copy.autoScrollOn;
  });

  var offOutput = bridge.onOutput(function (msg) {
    if (state.disposed) return;
    if (!msg || msg.installationId !== INSTALL_ID) return;
    append(msg.text);
  });

  window.addEventListener('beforeunload', function () {
    state.disposed = true;
    try { offOutput && offOutput(); } catch (e) {}
    try { bridge.unsubscribe(INSTALL_ID); } catch (e) {}
  });

  bridge.subscribe(INSTALL_ID).then(function (restore) {
    if (state.disposed || !restore || !restore.buffer) return;
    append(restore.buffer.join(''));
  }).catch(function () {});
})
`

function buildPopoutScript(installationId: string): string {
  const copy = {
    autoScrollOn: t('logsWindow.autoScrollOn'),
    autoScrollPaused: t('logsWindow.autoScrollPaused'),
    clear: t('common.clear')
  }
  return `${POPOUT_MAIN_JS}(${jsonForScript(installationId)}, ${jsonForScript(copy)});`
}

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
  const script = buildPopoutScript(installationId)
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
