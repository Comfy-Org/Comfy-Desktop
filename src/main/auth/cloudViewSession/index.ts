import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'

import { holdsWebSessionScope } from '../../cloud/claims'
import { CLOUD_CONFIG } from '../../cloud/config'
import { getCloudSession } from '../../devplatform/session'
import * as mainTelemetry from '../../lib/telemetry'
import { isCloudHandoffUrl } from '../../lib/trustedCloudUrl'
import {
  buildPersistedUserFromCustomToken,
  type LookedUpAccount,
  lookupAccount,
  refreshFirebaseIdToken,
  signInWithCustomToken
} from '../desktopLoginCode/customTokenSignIn'
import { getFirebaseConfig, type FirebaseEnv } from '../firebaseBridge/config'
import { bindSignedInUser } from '../firebaseBridge/flowShared'
import {
  beginFirebaseSessionInjection,
  hasActiveFirebaseSessionInjection,
  injectFirebaseSession,
  type InjectOutcome,
  releaseFirebaseSessionInjection,
  whenNoFirebaseSessionInjection
} from '../firebaseBridge/inject'
import {
  claimPartitionSignIn,
  PARTITION_LOCK_TIMEOUT_MS,
  partitionEpoch,
  runOnPartition,
  trackPartitionCleanup
} from '../firebaseBridge/partitionCoordinator'
import { requestWebSessionToken } from './client'
import { keepsTokensInOsKeychain } from './storageStrength'
import {
  buildReadStateScript,
  buildRemoveDesktopSessionScript,
  buildWriteMarkerScript,
  type CloudViewAuthState,
  DESKTOP_SESSION_MARKER_KEY,
  type DesktopSessionMarker,
  parseMarker,
  type RemoveDesktopSessionOutcome,
  serializeMarker
} from './pageState'

export const CLOUD_VIEW_SESSION_EVENT = EVENTS.AUTH.CLOUD_VIEW_SESSION

const PROD_CLOUD_ORIGIN = 'https://cloud.comfy.org'
const MAX_SUPERSEDED_RETRIES = 3
const MAX_BUSY_RETRIES = 3
const DECLINE_RETRY_MS = 5 * 60_000
const LASTING_DECLINE_RETRY_MS = 60 * 60_000
const ENDPOINT_MISSING_STATUS = 404
const SIGN_IN_AFTER_SIGN_OUT_MS = 1000

const LASTING_DECLINE_CODES: ReadonlySet<string> = new Set([
  'desktop_web_session_disabled',
  'rate_limited'
])

const REPORTABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  'account_outside_organization',
  'credential_unsupported',
  'desktop_web_session_disabled',
  'insufficient_scope',
  'invalid_credential',
  'invalid_token',
  'oauth_grant_ended',
  'rate_limited',
  'service_unavailable',
  'sso_required',
  'token_revoked',
  'unauthorized',
  'web_session_unavailable'
])

export type DesktopIdentity =
  { signedIn: false } | { signedIn: true; sub: string; fam: string | null }

export type CloudViewDecision =
  | { kind: 'none' }
  | { kind: 'sign_in' }
  | { kind: 'sign_out'; uid: string }
  | { kind: 'write_marker'; marker: DesktopSessionMarker | null }

function sameGrant(desktop: DesktopIdentity, marker: DesktopSessionMarker): boolean {
  return desktop.signedIn && desktop.sub === marker.sub && desktop.fam === marker.fam
}

export function decideCloudViewSession(
  state: CloudViewAuthState,
  desktop: DesktopIdentity
): CloudViewDecision {
  const { uid, marker } = state
  if (uid && marker?.state === 'active' && marker.uid === uid) {
    const tokenOnCurrentGrant =
      !state.tokenFam || (desktop.signedIn && state.tokenFam === desktop.fam)
    return sameGrant(desktop, marker) && tokenOnCurrentGrant
      ? { kind: 'none' }
      : { kind: 'sign_out', uid }
  }

  if (marker && sameGrant(desktop, marker)) {
    return marker.state === 'active'
      ? { kind: 'write_marker', marker: { ...marker, state: 'declined' } }
      : { kind: 'none' }
  }
  if (!desktop.signedIn) {
    return marker ? { kind: 'write_marker', marker: null } : { kind: 'none' }
  }
  if (!uid) return { kind: 'sign_in' }
  return {
    kind: 'write_marker',
    marker: { v: 1, uid, sub: desktop.sub, fam: desktop.fam, state: 'declined' }
  }
}

function firebaseEnvForIssuer(issuerOrigin: string): FirebaseEnv {
  return issuerOrigin === PROD_CLOUD_ORIGIN ? 'prod' : 'dev'
}

function issuerOrigin(): string | null {
  try {
    return new URL(CLOUD_CONFIG.issuer).origin
  } catch {
    return null
  }
}

function currentOrigin(contents: WebContents): string | null {
  if (contents.isDestroyed()) return null
  try {
    return new URL(contents.getURL()).origin
  } catch {
    return null
  }
}

export function desktopIdentity(): DesktopIdentity {
  const session = getCloudSession()
  const sub = session.isSignedIn() ? session.currentSubject() : null
  return sub ? { signedIn: true, sub, fam: session.currentGrantFamily() } : { signedIn: false }
}

function parseState(raw: unknown): CloudViewAuthState | null {
  if (!raw || typeof raw !== 'object') return null
  const { uid, marker, tokenFam } = raw as {
    uid?: unknown
    marker?: unknown
    tokenFam?: unknown
  }
  if (uid !== null && (typeof uid !== 'string' || uid === '')) return null
  return {
    uid,
    marker: parseMarker(marker),
    tokenFam: typeof tokenFam === 'string' && tokenFam ? tokenFam : null
  }
}

function report(outcome: string, extra: mainTelemetry.TelemetryContext = {}): void {
  mainTelemetry.emit(CLOUD_VIEW_SESSION_EVENT, { outcome, ...extra })
}

const reportedGrantOutcomes = new Set<string>()

function reportOncePerGrant(
  outcome: string,
  sub: string,
  fam: string | null,
  extra: mainTelemetry.TelemetryContext = {}
): void {
  const key = JSON.stringify([outcome, sub, fam, extra])
  if (reportedGrantOutcomes.has(key)) return
  reportedGrantOutcomes.add(key)
  report(outcome, extra)
}

const declinedGrantRetryAt = new Map<string, number>()

function grantKey(sub: string, fam: string | null): string {
  return JSON.stringify([sub, fam])
}

function declineRetryMs(status: number | null, code?: string): number {
  const lasting =
    status === ENDPOINT_MISSING_STATUS || (code !== undefined && LASTING_DECLINE_CODES.has(code))
  return lasting ? LASTING_DECLINE_RETRY_MS : DECLINE_RETRY_MS
}

function isWaitingOutDecline(sub: string, fam: string | null): boolean {
  return (declinedGrantRetryAt.get(grantKey(sub, fam)) ?? 0) > Date.now()
}

const signedOutAt = new WeakMap<object, number>()

async function waitForSignOutToAge(viewSession: object): Promise<void> {
  let waitedFor: number | undefined
  for (;;) {
    const endedAt = signedOutAt.get(viewSession)
    if (endedAt === undefined || endedAt === waitedFor) return
    const wait = endedAt + SIGN_IN_AFTER_SIGN_OUT_MS - Date.now()
    if (wait <= 0) return
    waitedFor = endedAt
    await new Promise((resolve) => setTimeout(resolve, Math.min(wait, SIGN_IN_AFTER_SIGN_OUT_MS)))
  }
}

const UNSETTLED = Symbol('unsettled')

function settledWithin<T>(work: Promise<T>, timeoutMs: number): Promise<T | typeof UNSETTLED> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(UNSETTLED), timeoutMs)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    )
  })
}

function reportPageScriptTimeout(): void {
  report('failed', { reason: 'page_script_timeout' })
}

async function runPageScript(contents: WebContents, script: string): Promise<unknown> {
  const result = await settledWithin(
    contents.executeJavaScript(script, true).catch(() => null),
    PARTITION_LOCK_TIMEOUT_MS
  )
  if (result !== UNSETTLED) return result
  reportPageScriptTimeout()
  return null
}

function declinedReport(status: number | null, code?: string): mainTelemetry.TelemetryContext {
  if (status === null) return { reason: 'network' }
  const known = code && REPORTABLE_ERROR_CODES.has(code) ? code : code ? 'other' : undefined
  return known
    ? { reason: 'http', http_status: status, error_code: known }
    : { reason: 'http', http_status: status }
}

interface ViewTarget {
  contents: WebContents
  origin: string
  apiKey: string
  env: FirebaseEnv
}

async function injectIntoSignedOutView(
  { contents, origin, apiKey }: ViewTarget,
  user: Record<string, unknown>,
  marker: DesktopSessionMarker
): Promise<InjectOutcome | typeof UNSETTLED> {
  const injection = beginFirebaseSessionInjection(contents)
  try {
    return await settledWithin(
      injectFirebaseSession(injection, origin, user, apiKey, {
        onlyIfSignedOut: true,
        marker: { key: DESKTOP_SESSION_MARKER_KEY, value: serializeMarker(marker) }
      }),
      PARTITION_LOCK_TIMEOUT_MS
    )
  } finally {
    releaseFirebaseSessionInjection(injection)
  }
}

type SignInStep = 'done' | 'busy'

let injectionTurn: Promise<unknown> = Promise.resolve()

function inInjectionTurn<T>(task: () => Promise<T>): Promise<T> {
  const turn = settledWithin(injectionTurn, PARTITION_LOCK_TIMEOUT_MS).then(task, task)
  injectionTurn = turn.catch(() => undefined)
  return turn
}

async function signInView(target: ViewTarget): Promise<SignInStep> {
  const release = claimPartitionSignIn(target.contents)
  if (!release) return 'done'
  try {
    return await inInjectionTurn(() => signInClaimedView(target))
  } finally {
    release()
  }
}

interface HeldFirebaseSignIn {
  key: string
  refreshToken: string
  account: LookedUpAccount
}

interface FirebaseSignIn {
  user: Record<string, unknown>
  uid: string
}

let heldFirebaseSignIn: HeldFirebaseSignIn | null = null

function heldSignInKey(env: FirebaseEnv, sub: string, fam: string | null): string {
  return JSON.stringify([env, sub, fam])
}

function forgetHeldFirebaseSignIn(): void {
  heldFirebaseSignIn = null
}

export function forgetHeldSignInNotForDesktopUser(): void {
  const held = heldFirebaseSignIn
  if (!held) return
  const identity = desktopIdentity()
  const [, sub, fam] = JSON.parse(held.key) as [unknown, string, string | null]
  if (!identity.signedIn || identity.sub !== sub || identity.fam !== fam) {
    forgetHeldFirebaseSignIn()
  }
}

async function reuseHeldFirebaseSignIn(
  env: FirebaseEnv,
  key: string
): Promise<FirebaseSignIn | null> {
  const held = heldFirebaseSignIn
  if (!held || held.key !== key) return null
  const config = getFirebaseConfig(env)
  try {
    const refreshed = await refreshFirebaseIdToken(config.apiKey, held.refreshToken)
    if (heldFirebaseSignIn === held) {
      heldFirebaseSignIn = { ...held, refreshToken: refreshed.refreshToken }
    }
    return {
      user: buildPersistedUserFromCustomToken(config, refreshed, held.account),
      uid: held.account.localId
    }
  } catch {
    if (heldFirebaseSignIn === held) forgetHeldFirebaseSignIn()
    return null
  }
}

type MintStep = FirebaseSignIn | 'stop'

async function mintFirebaseSignIn(
  target: ViewTarget,
  viewSession: object,
  accessToken: string,
  sub: string,
  fam: string | null,
  key: string,
  unchanged: () => boolean
): Promise<MintStep> {
  const minted = await requestWebSessionToken(accessToken)
  if (minted.kind === 'declined') {
    declinedGrantRetryAt.set(
      grantKey(sub, fam),
      Date.now() + declineRetryMs(minted.status, minted.code)
    )
    reportOncePerGrant('declined', sub, fam, declinedReport(minted.status, minted.code))
    return 'stop'
  }
  if (!unchanged()) return 'stop'

  await waitForSignOutToAge(viewSession)
  const config = getFirebaseConfig(target.env)
  const signIn = await signInWithCustomToken(config.apiKey, minted.customToken)
  const account = await lookupAccount(config.apiKey, signIn.idToken)
  if (unchanged()) heldFirebaseSignIn = { key, refreshToken: signIn.refreshToken, account }
  return {
    user: buildPersistedUserFromCustomToken(config, signIn, account),
    uid: account.localId
  }
}

interface MintInFlight {
  startedAt: number
  step: Promise<MintStep>
}

const mintsInFlight = new Map<string, MintInFlight>()

function canJoin(running: MintInFlight, viewSession: object): boolean {
  const endedAt = signedOutAt.get(viewSession)
  return endedAt === undefined || endedAt + SIGN_IN_AFTER_SIGN_OUT_MS <= running.startedAt
}

function sharedMint(
  key: string,
  viewSession: object,
  mint: () => Promise<MintStep>
): Promise<MintStep> {
  const running = mintsInFlight.get(key)
  if (running && canJoin(running, viewSession)) return running.step
  const started: MintInFlight = {
    startedAt: Date.now(),
    step: mint().finally(() => {
      if (mintsInFlight.get(key) === started) mintsInFlight.delete(key)
    })
  }
  mintsInFlight.set(key, started)
  return started.step
}

interface ObtainedSignIn {
  user: Record<string, unknown>
  marker: DesktopSessionMarker
  unchanged: () => boolean
}

type ObtainStep = ObtainedSignIn | 'done' | 'busy'

async function obtainFirebaseSignIn(target: ViewTarget): Promise<ObtainStep> {
  const { contents, origin, env } = target
  if (contents.isDestroyed()) return 'done'
  const viewSession: object = contents.session
  const session = getCloudSession()
  const generation = session.currentAuthGeneration()
  const sub = session.currentSubject()
  const fam = session.currentGrantFamily()
  const grantUnchanged = (): boolean =>
    session.currentAuthGeneration() === generation && session.currentSubject() === sub
  const unchanged = (): boolean => grantUnchanged() && currentOrigin(contents) === origin
  if (!sub) return 'done'
  if (hasActiveFirebaseSessionInjection()) return 'busy'

  const key = heldSignInKey(env, sub, fam)
  const canReuse = heldFirebaseSignIn?.key === key
  if (!canReuse && isWaitingOutDecline(sub, fam)) return 'done'

  const accessToken = await session.getGrantAccessToken()
  if (!accessToken || !unchanged()) return 'done'
  if (!holdsWebSessionScope(accessToken)) {
    reportOncePerGrant('scope_missing', sub, fam)
    return 'done'
  }
  if (!keepsTokensInOsKeychain()) {
    reportOncePerGrant('weak_storage', sub, fam)
    return 'done'
  }

  let signedIn: FirebaseSignIn | null = null
  if (canReuse) {
    await waitForSignOutToAge(viewSession)
    signedIn = await reuseHeldFirebaseSignIn(env, key)
    if (!unchanged()) return 'done'
  }
  if (!signedIn) {
    if (isWaitingOutDecline(sub, fam)) return 'done'
    const minted = await sharedMint(key, viewSession, () =>
      mintFirebaseSignIn(target, viewSession, accessToken, sub, fam, key, grantUnchanged)
    )
    if (minted === 'stop') return 'done'
    signedIn = minted
  }
  if (!unchanged()) return 'done'
  if (hasActiveFirebaseSessionInjection()) return 'busy'
  return {
    user: signedIn.user,
    marker: { v: 1, uid: signedIn.uid, sub, fam, state: 'active' },
    unchanged
  }
}

async function signInClaimedView(target: ViewTarget): Promise<SignInStep> {
  const obtained = await obtainFirebaseSignIn(target)
  if (obtained === 'done' || obtained === 'busy') return obtained
  const { user, marker } = obtained
  const { contents } = target
  const injected = await injectIntoSignedOutView(target, user, marker)
  if (injected === UNSETTLED) {
    reportPageScriptTimeout()
    return 'done'
  }
  if (injected === 'marker_unsaved') {
    report('marker_unsaved')
    return 'done'
  }
  if (injected !== 'injected') {
    report('kept_existing')
    return 'done'
  }
  bindSignedInUser(user, contents, { via: 'desktop_web_session' })
  report('signed_in')
  return 'done'
}

export type SessionRestore = 'restored' | 'other_account' | 'failed'

async function restoreClaimedView(target: ViewTarget, sessionUid: string): Promise<SessionRestore> {
  for (let attempt = 0; attempt <= MAX_BUSY_RETRIES; attempt += 1) {
    const obtained = await obtainFirebaseSignIn(target)
    if (obtained === 'done') return 'failed'
    if (obtained === 'busy') {
      await settledWithin(whenNoFirebaseSessionInjection(), PARTITION_LOCK_TIMEOUT_MS)
      continue
    }
    if (obtained.marker.uid !== sessionUid) return 'other_account'
    const injection = beginFirebaseSessionInjection(target.contents)
    try {
      const injected = await settledWithin(
        injectFirebaseSession(injection, target.origin, obtained.user, target.apiKey, {
          marker: {
            key: DESKTOP_SESSION_MARKER_KEY,
            value: serializeMarker(obtained.marker)
          },
          keepWebSession: true,
          expectSessionUid: sessionUid
        }),
        PARTITION_LOCK_TIMEOUT_MS
      )
      if (injected !== 'injected' || !obtained.unchanged()) return 'failed'
    } finally {
      releaseFirebaseSessionInjection(injection)
    }
    bindSignedInUser(obtained.user, target.contents, { via: 'desktop_web_session' })
    report('signed_in')
    return 'restored'
  }
  return 'failed'
}

export async function restoreDesktopSignInWithSession(
  contents: WebContents,
  sessionUid: string
): Promise<SessionRestore> {
  const target = viewTargetFor(contents)
  if (!target) return 'failed'
  const release = claimPartitionSignIn(contents)
  if (!release) return 'failed'
  try {
    return await inInjectionTurn(() => restoreClaimedView(target, sessionUid))
  } finally {
    release()
  }
}

type SettledStep = 'done' | 'sign_in' | 'superseded'
type ReconcileStep = SettledStep | 'busy'

async function removeDesktopSession(
  { contents, origin, apiKey }: ViewTarget,
  uid: string,
  marker: DesktopSessionMarker | null,
  epoch: number
): Promise<SettledStep> {
  if (partitionEpoch(contents) !== epoch || currentOrigin(contents) !== origin) return 'superseded'
  const token = randomUUID()
  const untrack = trackPartitionCleanup(contents, token)
  try {
    const outcome = (await runPageScript(
      contents,
      buildRemoveDesktopSessionScript(apiKey, origin, uid, marker, token)
    )) as RemoveDesktopSessionOutcome | null
    if (outcome !== 'kept') signedOutAt.set(contents.session, Date.now())
    if (outcome === 'signed_out') {
      forgetHeldFirebaseSignIn()
      report('signed_out')
    }
    return outcome === 'superseded' ? 'superseded' : 'done'
  } finally {
    untrack()
  }
}

async function settleOnPartition(target: ViewTarget): Promise<SettledStep> {
  const { contents, origin, apiKey } = target
  const epoch = partitionEpoch(contents)
  const state = parseState(await runPageScript(contents, buildReadStateScript(apiKey, origin)))
  if (!state || currentOrigin(contents) !== origin) return 'done'

  const decision = decideCloudViewSession(state, desktopIdentity())
  switch (decision.kind) {
    case 'none':
      return 'done'
    case 'write_marker':
      await runPageScript(contents, buildWriteMarkerScript(origin, decision.marker, state.marker))
      return 'done'
    case 'sign_out':
      return await removeDesktopSession(target, decision.uid, state.marker, epoch)
    case 'sign_in':
      return 'sign_in'
  }
}

function viewTargetFor(contents: WebContents): ViewTarget | null {
  if (contents.isDestroyed() || !isCloudHandoffUrl(contents.getURL())) return null
  const expected = issuerOrigin()
  const origin = currentOrigin(contents)
  if (!expected || origin !== expected) return null
  const env = firebaseEnvForIssuer(expected)
  return { contents, origin, apiKey: getFirebaseConfig(env).apiKey, env }
}

async function reconcileOnce(contents: WebContents): Promise<ReconcileStep> {
  const target = viewTargetFor(contents)
  if (!target) return 'done'

  const step = await runOnPartition(contents, () => settleOnPartition(target))
  if (step === 'sign_in' && (await signInView(target)) === 'busy') return 'busy'
  return step
}

const running = new Map<WebContents, { again: boolean }>()

export async function reconcileCloudViewSession(contents: WebContents): Promise<void> {
  const current = running.get(contents)
  if (current) {
    current.again = true
    return
  }
  const run = { again: true }
  running.set(contents, run)
  let supersededRetries = 0
  let busyRetries = 0
  try {
    while (run.again && !contents.isDestroyed()) {
      run.again = false
      try {
        const step = await reconcileOnce(contents)
        if (step === 'superseded' && supersededRetries < MAX_SUPERSEDED_RETRIES) {
          supersededRetries += 1
          run.again = true
        }
        if (step === 'busy' && busyRetries < MAX_BUSY_RETRIES) {
          busyRetries += 1
          await settledWithin(whenNoFirebaseSessionInjection(), PARTITION_LOCK_TIMEOUT_MS)
          run.again = true
        }
      } catch (err) {
        report('failed', { reason: mainTelemetry.bucketError(String(err)) })
      }
    }
  } finally {
    running.delete(contents)
  }
}

export function _resetForTest(): void {
  injectionTurn = Promise.resolve()
  forgetHeldFirebaseSignIn()
  declinedGrantRetryAt.clear()
}
