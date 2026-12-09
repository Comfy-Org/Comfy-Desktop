import { type Cookie, session, type WebContents } from 'electron'

import { desktopIdentity, reconcileCloudViewSession } from '../auth/cloudViewSession'
import {
  buildWriteMarkerScript,
  DESKTOP_SESSION_MARKER_KEY,
  type DesktopSessionMarker,
  parseMarker
} from '../auth/cloudViewSession/pageState'
import { webSessionUidReaderSource } from '../auth/firebaseBridge/injectScript'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'
import { createWebContentsView } from '../lib/webContentsViewLifetime'

const SIGN_IN_PAGE_PATH = '/api/auth/session'
const SIGN_IN_BEFORE_OPEN_TIMEOUT_MS = 20_000
const WEB_SESSION_COOKIE = '__Host-comfy_session'
const OWNER_COOKIE = 'comfy_desktop_session_owner'
export const HELD_WEB_SESSION_PARTITION = 'persist:cloud-deployment-session'

interface Owner {
  sub: string
  fam: string | null
}

function currentOwner(): Owner | null {
  const identity = desktopIdentity()
  return identity.signedIn ? { sub: identity.sub, fam: identity.fam } : null
}

function ownerValue(owner: Owner): string {
  return encodeURIComponent(JSON.stringify([owner.sub, owner.fam]))
}

function heldStore(): Electron.Cookies {
  return session.fromPartition(HELD_WEB_SESSION_PARTITION).cookies
}

async function findCookie(
  cookies: Electron.Cookies,
  origin: string,
  name: string
): Promise<Cookie | null> {
  const found = await cookies.get({ url: origin, name })
  return found.find((cookie) => cookie.value !== '') ?? null
}

function cookieFor(origin: string, name: string, value: string, expirationDate?: number) {
  return {
    url: origin,
    name,
    value,
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax' as const,
    ...(expirationDate === undefined ? {} : { expirationDate })
  }
}

async function forgetHeldWebSession(origin: string): Promise<void> {
  const cookies = heldStore()
  await Promise.all([
    cookies.remove(origin, WEB_SESSION_COOKIE).catch(() => {}),
    cookies.remove(origin, OWNER_COOKIE).catch(() => {})
  ])
}

async function copyHeldWebSession(
  partition: string,
  origin: string,
  owner: Owner
): Promise<boolean> {
  const cookies = heldStore()
  const [held, heldOwner] = await Promise.all([
    findCookie(cookies, origin, WEB_SESSION_COOKIE),
    findCookie(cookies, origin, OWNER_COOKIE)
  ])
  if (!held) return false
  if (heldOwner?.value !== ownerValue(owner)) {
    await forgetHeldWebSession(origin)
    return false
  }
  await session
    .fromPartition(partition)
    .cookies.set(cookieFor(origin, WEB_SESSION_COOKIE, held.value, held.expirationDate))
  return true
}

async function holdWebSessionFrom(partition: string, origin: string, owner: Owner): Promise<void> {
  const signedIn = await findCookie(
    session.fromPartition(partition).cookies,
    origin,
    WEB_SESSION_COOKIE
  )
  if (!signedIn) return
  const cookies = heldStore()
  await cookies.set(cookieFor(origin, WEB_SESSION_COOKIE, signedIn.value, signedIn.expirationDate))
  await cookies.set(cookieFor(origin, OWNER_COOKIE, ownerValue(owner), signedIn.expirationDate))
}

const SESSION_USER_SCRIPT = `(async () => {
  ${webSessionUidReaderSource()}
  return await readSessionUid();
})()`

type SessionUser = string | 'none' | 'unknown'

async function sessionUserOn(contents: WebContents): Promise<SessionUser> {
  const id: unknown = await contents
    .executeJavaScript(SESSION_USER_SCRIPT, true)
    .catch(() => undefined)
  if (typeof id === 'string' && id) return id
  return id === null ? 'none' : 'unknown'
}

const MARKER_SCRIPT = `(() => {
  try {
    return localStorage.getItem(${JSON.stringify(DESKTOP_SESSION_MARKER_KEY)});
  } catch (_) {
    return undefined;
  }
})()`

type StoredMarker = DesktopSessionMarker | null | 'unreadable'

async function markerOn(contents: WebContents): Promise<StoredMarker> {
  const raw: unknown = await contents.executeJavaScript(MARKER_SCRIPT, true).catch(() => undefined)
  if (raw === null) return null
  return parseMarker(raw) ?? 'unreadable'
}

function isOwnedBy(marker: DesktopSessionMarker, uid: string, owner: Owner): boolean {
  return (
    marker.state === 'active' &&
    marker.uid === uid &&
    marker.sub === owner.sub &&
    marker.fam === owner.fam
  )
}

async function markSessionAsDesktops(
  contents: WebContents,
  origin: string,
  uid: string,
  owner: Owner
): Promise<boolean> {
  const existing = await markerOn(contents)
  if (existing === 'unreadable') return false
  const marker: DesktopSessionMarker = {
    v: 1,
    uid,
    sub: owner.sub,
    fam: owner.fam,
    state: 'active'
  }
  const written: unknown = await contents
    .executeJavaScript(buildWriteMarkerScript(origin, marker, existing), true)
    .catch(() => false)
  return written === true
}

async function holdsDesktopSession(contents: WebContents, owner: Owner): Promise<boolean> {
  const uid = await sessionUserOn(contents)
  if (uid === 'none' || uid === 'unknown') return false
  const marker = await markerOn(contents)
  return marker !== null && marker !== 'unreadable' && isOwnedBy(marker, uid, owner)
}

async function useHeldWebSession(
  contents: WebContents,
  partition: string,
  origin: string,
  url: string,
  owner: Owner
): Promise<boolean> {
  if (!(await copyHeldWebSession(partition, origin, owner))) return false
  await contents.loadURL(url)
  const uid = await sessionUserOn(contents)
  if (
    uid !== 'none' &&
    uid !== 'unknown' &&
    (await markSessionAsDesktops(contents, origin, uid, owner))
  ) {
    return true
  }
  await session.fromPartition(partition).cookies.remove(origin, WEB_SESSION_COOKIE)
  if (uid === 'none') await forgetHeldWebSession(origin)
  return false
}

async function signInOn(contents: WebContents, partition: string, origin: string): Promise<void> {
  const url = `${origin}${SIGN_IN_PAGE_PATH}`
  const owner = currentOwner()
  if (
    owner &&
    (await useHeldWebSession(contents, partition, origin, url, owner).catch(() => false))
  )
    return
  await contents.loadURL(url)
  await reconcileCloudViewSession(contents)
  const signedInAs = currentOwner()
  if (!signedInAs || !owner || ownerValue(signedInAs) !== ownerValue(owner)) return
  if (await holdsDesktopSession(contents, owner)) {
    await holdWebSessionFrom(partition, origin, owner).catch(() => {})
  }
}

function withinTimeout(work: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    work.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      () => {
        clearTimeout(timer)
        resolve()
      }
    )
  })
}

export async function signInPartitionBeforeOpen(
  partition: string,
  pageUrl: string,
  timeoutMs: number = SIGN_IN_BEFORE_OPEN_TIMEOUT_MS
): Promise<void> {
  if (!isTrustedCloudUrl(pageUrl)) return
  const origin = new URL(pageUrl).origin
  const view = createWebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const contents = view.webContents
  try {
    await withinTimeout(signInOn(contents, partition, origin), timeoutMs)
  } finally {
    if (!contents.isDestroyed()) contents.close()
  }
}
