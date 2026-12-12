import { type Cookie, session, type WebContents } from 'electron'

import {
  desktopIdentity,
  reconcileCloudViewSession,
  restoreDesktopSignInWithSession
} from '../auth/cloudViewSession'
import {
  DESKTOP_SESSION_MARKER_KEY,
  type DesktopSessionMarker,
  parseMarker
} from '../auth/cloudViewSession/pageState'
import { webSessionUidReaderSource } from '../auth/firebaseBridge/injectScript'
import { isCloudHandoffUrl } from '../lib/trustedCloudUrl'
import { createWebContentsView } from '../lib/webContentsViewLifetime'

const SIGN_IN_PAGE_PATH = '/api/auth/session'
const SIGN_IN_BEFORE_OPEN_TIMEOUT_MS = 20_000
const PAGE_LIFETIME_MS = 120_000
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

async function forgetHeldWebSession(origin: string, onlyValue?: string): Promise<void> {
  const cookies = heldStore()
  if (onlyValue !== undefined) {
    const held = await findCookie(cookies, origin, WEB_SESSION_COOKIE).catch(() => null)
    if (held?.value !== onlyValue) return
  }
  await Promise.all([
    cookies.remove(origin, WEB_SESSION_COOKIE).catch(() => {}),
    cookies.remove(origin, OWNER_COOKIE).catch(() => {})
  ])
}

const SIGN_OUT_TIMEOUT_MS = 8000

async function endHeldWebSession(origin: string): Promise<void> {
  await session
    .fromPartition(HELD_WEB_SESSION_PARTITION)
    .fetch(`${origin}${SIGN_IN_PAGE_PATH}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS)
    })
    .catch(() => undefined)
  await forgetHeldWebSession(origin)
}

export async function forgetHeldWebSessionsNotForDesktopUser(): Promise<void> {
  await endHeldWebSessionsNotFor(currentOwner()).catch(() => {})
}

async function endHeldWebSessionsNotFor(owner: Owner | null): Promise<void> {
  const expected = owner ? ownerValue(owner) : null
  const held = await heldStore()
    .get({ name: WEB_SESSION_COOKIE })
    .catch(() => [])
  const origins = new Set(
    held
      .filter((cookie) => cookie.value !== '' && cookie.domain)
      .map((cookie) => `https://${cookie.domain?.replace(/^\./, '')}`)
  )
  await Promise.all(
    [...origins].map(async (origin) => {
      const heldOwner = await findCookie(heldStore(), origin, OWNER_COOKIE).catch(() => null)
      if (expected !== null && heldOwner?.value === expected) return
      await endHeldWebSession(origin)
    })
  )
}

async function copyHeldWebSession(
  partition: string,
  origin: string,
  owner: Owner
): Promise<string | null> {
  const cookies = heldStore()
  const [held, heldOwner] = await Promise.all([
    findCookie(cookies, origin, WEB_SESSION_COOKIE),
    findCookie(cookies, origin, OWNER_COOKIE)
  ])
  if (!held) return null
  if (heldOwner?.value !== ownerValue(owner)) {
    await forgetHeldWebSession(origin)
    return null
  }
  await session
    .fromPartition(partition)
    .cookies.set(cookieFor(origin, WEB_SESSION_COOKIE, held.value, held.expirationDate))
  return held.value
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
  const copied = await copyHeldWebSession(partition, origin, owner)
  if (copied === null) return false
  await contents.loadURL(url)
  const uid = await sessionUserOn(contents)
  const restored =
    uid === 'none' || uid === 'unknown'
      ? null
      : await restoreDesktopSignInWithSession(contents, uid)
  if (restored === 'restored') return true
  if (uid === 'none' || restored === 'other_account') await forgetHeldWebSession(origin, copied)
  const cookies = session.fromPartition(partition).cookies
  const now = await findCookie(cookies, origin, WEB_SESSION_COOKIE).catch(() => null)
  if (now && now.value !== copied) return true
  if (now) await cookies.remove(origin, WEB_SESSION_COOKIE)
  return false
}

async function signInOn(contents: WebContents, partition: string, origin: string): Promise<void> {
  const url = `${origin}${SIGN_IN_PAGE_PATH}`
  const owner = currentOwner()
  const ownSession = await findCookie(
    session.fromPartition(partition).cookies,
    origin,
    WEB_SESSION_COOKIE
  ).catch(() => null)
  if (
    owner &&
    !ownSession &&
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

function settledOrAfter(work: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    work.then(done, done)
  })
}

const partitionSignIns = new Map<string, Promise<void>>()

function signInPartition(partition: string, origin: string): Promise<void> {
  const running = partitionSignIns.get(partition)
  if (running) return running
  const view = createWebContentsView({
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  const contents = view.webContents
  const signedIn = settledOrAfter(signInOn(contents, partition, origin), PAGE_LIFETIME_MS).finally(
    () => {
      partitionSignIns.delete(partition)
      if (!contents.isDestroyed()) contents.close()
    }
  )
  partitionSignIns.set(partition, signedIn)
  return signedIn
}

export interface PartitionSignIn {
  finished: Promise<void>
}

export async function signInPartitionBeforeOpen(
  partition: string,
  pageUrl: string,
  timeoutMs: number = SIGN_IN_BEFORE_OPEN_TIMEOUT_MS
): Promise<PartitionSignIn> {
  if (!isCloudHandoffUrl(pageUrl)) return { finished: Promise.resolve() }
  const finished = signInPartition(partition, new URL(pageUrl).origin)
  await settledOrAfter(finished, timeoutMs)
  return { finished }
}
