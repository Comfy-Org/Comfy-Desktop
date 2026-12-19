import { BrowserWindow } from 'electron'
import type { Event, Session, WebContents } from 'electron'
import { findEntryByComfySender, findHostWindowByPanelSender } from '../host/registry'
import { huggingFaceSession } from './huggingFaceSession'
import {
  guardPermissionRequests,
  hasPermissionsWithheld,
  restorePermissionsTo,
  withholdPermissionsFrom
} from './sessionPermissions'

const HUGGING_FACE_HOST = 'huggingface.co'
const HUGGING_FACE_RESERVED_ROUTES = new Set([
  'api',
  'chat',
  'collections',
  'datasets',
  'docs',
  'enterprise',
  'inference',
  'join',
  'login',
  'models',
  'new',
  'notifications',
  'organizations',
  'password_reset',
  'pricing',
  'settings',
  'spaces',
  'storage',
  'support',
  'tasks'
])
const accessWindowsBySender = new WeakMap<WebContents, Map<string, BrowserWindow>>()
const securedSessions = new WeakSet<Session>()

function parseHuggingFaceUrl(url: string): URL | null {
  try {
    const parsed = new URL(url)
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== HUGGING_FACE_HOST ||
      parsed.port !== ''
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function modelRepositoryPath(url: URL): string | null {
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length !== 2) return null
  const [owner, repository] = segments
  if (!owner || !repository || HUGGING_FACE_RESERVED_ROUTES.has(owner)) return null
  return `/${owner}/${repository}`
}

function modelRepositoryPathFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  const parsed = parseHuggingFaceUrl(url)
  return parsed ? modelRepositoryPath(parsed) : null
}

export function isModelAccessPageUrl(url: unknown): url is string {
  return modelRepositoryPathFromUrl(url) !== null
}

function isNavigationAborted(error: unknown): boolean {
  return error instanceof Error && error.message.includes('ERR_ABORTED')
}

function isHuggingFaceOrigin(origin: string | undefined): boolean {
  if (!origin) return false
  const parsed = parseHuggingFaceUrl(origin)
  return parsed?.origin === `https://${HUGGING_FACE_HOST}`
}

function isAllowedNavigation(url: string): boolean {
  return parseHuggingFaceUrl(url) !== null
}

function secureSession(session: Session, contents: WebContents): void {
  withholdPermissionsFrom(contents)
  guardPermissionRequests(session)
  if (securedSessions.has(session)) return

  session.setPermissionCheckHandler(
    (requestingContents, _permission, requestingOrigin, details) => {
      if (requestingContents && hasPermissionsWithheld(requestingContents)) return false
      return !isHuggingFaceOrigin(requestingOrigin) && !isHuggingFaceOrigin(details.embeddingOrigin)
    }
  )
  securedSessions.add(session)
}

function guardNavigation(event: Event, url: string): void {
  if (isAllowedNavigation(url)) return
  event.preventDefault()
}

function secureAccessWindow(accessWindow: BrowserWindow, session: Session): void {
  const guard = (event: Event, url: string) => guardNavigation(event, url)
  accessWindow.webContents.on('will-navigate', guard)
  accessWindow.webContents.on('will-redirect', guard)
  accessWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  secureSession(session, accessWindow.webContents)
}

async function loadAccessPage(accessWindow: BrowserWindow, url: string): Promise<boolean> {
  try {
    await accessWindow.loadURL(url)
  } catch (error) {
    return isNavigationAborted(error)
  }
  return !accessWindow.isDestroyed()
}

async function showAccessWindow(
  sender: WebContents,
  parent: BrowserWindow,
  session: Session,
  repositoryPath: string,
  url: string
): Promise<BrowserWindow | null> {
  let accessWindows = accessWindowsBySender.get(sender)
  const existing = accessWindows?.get(repositoryPath)
  if (existing && !existing.isDestroyed()) {
    existing.focus()
    return existing
  }
  if (!accessWindows) {
    accessWindows = new Map()
    accessWindowsBySender.set(sender, accessWindows)
  }
  accessWindows.delete(repositoryPath)

  const accessWindow = new BrowserWindow({
    parent,
    width: 1100,
    height: 800,
    minWidth: 720,
    minHeight: 560,
    title: 'Hugging Face',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      session,
      preload: undefined,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })

  const accessContents = accessWindow.webContents
  accessWindows.set(repositoryPath, accessWindow)
  secureAccessWindow(accessWindow, session)

  const destroyWithParent = () => {
    if (!accessWindow.isDestroyed()) accessWindow.destroy()
  }
  parent.once('closed', destroyWithParent)
  accessWindow.once('closed', () => {
    restorePermissionsTo(accessContents)
    if (accessWindows.get(repositoryPath) === accessWindow) {
      accessWindows.delete(repositoryPath)
      if (accessWindows.size === 0) accessWindowsBySender.delete(sender)
    }
    parent.removeListener('closed', destroyWithParent)
  })

  accessWindow.once('ready-to-show', () => {
    if (!accessWindow.isDestroyed()) accessWindow.show()
  })

  if (!(await loadAccessPage(accessWindow, url))) {
    if (!accessWindow.isDestroyed()) accessWindow.destroy()
    return null
  }

  return accessWindow
}

function windowClosed(window: BrowserWindow): Promise<void> {
  if (window.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => window.once('closed', () => resolve()))
}

export async function openModelAccessPageWindow(
  sender: WebContents,
  url: unknown
): Promise<boolean> {
  const repositoryPath = modelRepositoryPathFromUrl(url)
  if (!repositoryPath || typeof url !== 'string') return false

  const parent = findEntryByComfySender(sender)?.window
  if (!parent || parent.isDestroyed()) return false

  return (await showAccessWindow(sender, parent, sender.session, repositoryPath, url)) !== null
}

export async function openWorkflowModelAccessWindow(
  sender: WebContents,
  url: unknown
): Promise<boolean> {
  const repositoryPath = modelRepositoryPathFromUrl(url)
  if (!repositoryPath || typeof url !== 'string') return false

  const parent = findHostWindowByPanelSender(sender)
  if (!parent || parent.isDestroyed()) return false

  const accessWindow = await showAccessWindow(
    sender,
    parent,
    huggingFaceSession(),
    repositoryPath,
    url
  )
  if (!accessWindow) return false
  await windowClosed(accessWindow)
  return true
}
