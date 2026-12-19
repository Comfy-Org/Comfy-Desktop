import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import type { TokenProvider } from '../comfybuilder'
import * as mainTelemetry from '../lib/telemetry'
import { isWorkspaceMintSwitchEnabled } from '../lib/workspaceMintSwitchFlag'
import {
  canMintWorkspaceTokens,
  grantFamilyOf,
  holdsPartnerNodeScope,
  identityOf,
  subjectOf,
  workspaceIdOf
} from './claims'
import { CLOUD_CONFIG } from './config'
import { refresh, signIn } from './oauth'
import type { OAuthOptions } from './oauth'
import { Revocations } from './revocation'
import { SignInFailure, signInFailureReport } from './signInFailure'
import {
  activateWorkspace,
  clearTokens,
  dropWorkspaceToken,
  endGrant,
  flushVault,
  getAuthStatus,
  getCachedWorkspaceName,
  isSecureStorageUnavailable,
  loadActiveWorkspaceId,
  loadGrant,
  loadGrantOrigin,
  loadWorkspaceToken,
  replaceGrant,
  saveGrant,
  savedVaultWrites,
  saveWorkspaceNames,
  saveWorkspaceToken
} from './tokenStore'
import type { GrantOrigin } from './tokenStore'
import type {
  AuthStatus,
  AuthTokens,
  Workspace,
  WorkspaceMember,
  WorkspaceSwitchFailure,
  WorkspaceSwitchIntent,
  WorkspaceSwitchStatus
} from './types'
import {
  classifyMint,
  mintedTokenProblem,
  mintFailureReport,
  mintWorkspaceToken
} from './workspaceToken'
import type { ReauthorizeReason, WorkspaceMintOutcome } from './workspaceToken'
import { listWorkspaceMembers, listWorkspaces } from './workspaces'

const REFRESH_SKEW_MS = 60_000
export const REFRESH_RETRY_DELAYS_MS: readonly number[] = [2_000, 10_000, 60_000]
const MAX_MINT_BLOCK_MS = 5 * 60_000

export const WORKSPACE_SWITCH_EVENT = EVENTS.AUTH.WORKSPACE_SWITCH
export const WORKSPACE_SWITCH_BROWSER_EVENT = EVENTS.AUTH.WORKSPACE_SWITCH_BROWSER
export const MINT_SCOPE_NOT_GRANTED_EVENT = EVENTS.AUTH.MINT_SCOPE_NOT_GRANTED
export const WORKSPACE_RETURNED_TO_ANCHOR_EVENT = EVENTS.AUTH.WORKSPACE_RETURNED_TO_ANCHOR
export const SIGNED_OUT_EVENT = EVENTS.AUTH.SIGNED_OUT
export const EXPIRED_GRANT_REJECTED_EVENT = EVENTS.AUTH.EXPIRED_GRANT_REJECTED
export const SESSION_SIGN_IN_EVENT = EVENTS.AUTH.SESSION_SIGN_IN
export const GRANT_REFRESH_FAILED_EVENT = EVENTS.AUTH.GRANT_REFRESH_FAILED
export const GRANT_REFRESH_RECOVERED_EVENT = EVENTS.AUTH.GRANT_REFRESH_RECOVERED
export const WORKSPACE_TOKEN_MINT_FAILED_EVENT = EVENTS.AUTH.WORKSPACE_TOKEN_MINT_FAILED

type SignOutReason = 'user' | 'grant_rejected' | 'refresh_refused'

type SignInPurpose = 'sign_in' | 'workspace_switch'

export interface SessionSwitchReply extends WorkspaceSwitchStatus {
  reached: boolean
  reachedThroughConsent?: true
}

type SwitchTelemetryOutcome =
  'cached' | 'anchor' | 'minted' | 'browser' | 'unavailable' | 'retryable' | 'refused'

type SwitchReason = ReauthorizeReason | 'scope_not_granted'

type GrantRefresh = 'refreshed' | 'ended' | 'unavailable'

interface RefreshFailureReport extends mainTelemetry.TelemetryContext {
  outcome: Exclude<GrantRefresh, 'refreshed'> | 'refreshed_unpersisted'
}

function unpersistedRotation(): RefreshFailureReport {
  return {
    outcome: 'refreshed_unpersisted',
    reason: isSecureStorageUnavailable() ? 'secure_storage_unavailable' : 'write_failed'
  }
}

function isReportedRepeat(count: number): boolean {
  return (count & (count - 1)) === 0
}

interface DeferredSignOut {
  accessToken: string
  reason: SignOutReason
  notify: (() => void) | undefined
}

interface RotationAttempt {
  outcome: GrantRefresh
  retryable: boolean
  installed: boolean
}

interface RefreshFlight {
  attempt: Promise<GrantRefresh>
  settled: Promise<GrantRefresh>
  retryWait: RetryWait | null
  retryAtOnce: boolean
}

interface RetryWait {
  done: Promise<boolean>
  end: (retry: boolean) => void
}

const pendingRetryWaits = new Set<RetryWait>()

function waitToRetry(ms: number): RetryWait {
  let finish: (retry: boolean) => void = () => {}
  const done = new Promise<boolean>((resolve) => {
    finish = resolve
  })
  const wait: RetryWait = {
    done,
    end: (retry) => {
      clearTimeout(timer)
      pendingRetryWaits.delete(wait)
      finish(retry)
    }
  }
  const timer = setTimeout(() => wait.end(true), ms)
  pendingRetryWaits.add(wait)
  return wait
}

function settledWithin(work: Promise<unknown>[], timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  return Promise.race([Promise.allSettled(work).then(() => undefined), deadline]).finally(() =>
    clearTimeout(timer)
  )
}

export function _resetForTest(): void {
  for (const wait of [...pendingRetryWaits]) wait.end(false)
}

type SettledMintOutcome = Exclude<WorkspaceMintOutcome, { kind: 'unauthorized' }>

const RETRYABLE: SettledMintOutcome = { kind: 'retryable' }

const ENDED_GRANT_OAUTH_ERRORS: ReadonlySet<string> = new Set(['invalid_grant', 'invalid_client'])

function isFresh(tokens: AuthTokens): boolean {
  return tokens.expiresAt - REFRESH_SKEW_MS > Date.now()
}

function isExpired(tokens: AuthTokens): boolean {
  return tokens.expiresAt <= Date.now()
}

function isDefinitiveRefreshRefusal(error: unknown): boolean {
  return (
    error instanceof SignInFailure &&
    (error.httpStatus === 400 || error.httpStatus === 401) &&
    error.oauthError !== undefined &&
    ENDED_GRANT_OAUTH_ERRORS.has(error.oauthError)
  )
}

function isRetryableRefreshFailure(error: unknown): boolean {
  if (!(error instanceof SignInFailure)) return false
  if (error.reason === 'timeout' || error.reason === 'network') return true
  if (error.reason !== 'server_error') return false
  return error.httpStatus === undefined || error.httpStatus >= 500
}

function refreshFailureOutcome(refreshed: GrantRefresh): SettledMintOutcome {
  return refreshed === 'ended' ? { kind: 'reauthorize', reason: 'grant_ended' } : RETRYABLE
}

function reportSwitch(outcome: SwitchTelemetryOutcome, reason?: SwitchReason): void {
  mainTelemetry.emit(
    WORKSPACE_SWITCH_EVENT,
    reason ? { outcome, reauthorize_reason: reason } : { outcome }
  )
}

function reportBrowser(reason: ReauthorizeReason): void {
  reportSwitch('browser', reason)
  mainTelemetry.emit(WORKSPACE_SWITCH_BROWSER_EVENT, { reauthorize_reason: reason })
}

function reportSignIn(purpose: SignInPurpose, result: mainTelemetry.TelemetryContext): void {
  mainTelemetry.emit(SESSION_SIGN_IN_EVENT, { purpose, ...result })
}

function isDroppedSignIn(
  error: unknown
): error is SignInFailure & { reason: 'restarted' | 'superseded' } {
  return (
    error instanceof SignInFailure &&
    (error.reason === 'restarted' || error.reason === 'superseded')
  )
}

async function reportedSignIn(
  purpose: SignInPurpose,
  options: OAuthOptions
): ReturnType<typeof signIn> {
  try {
    return await signIn(options)
  } catch (error) {
    reportSignIn(
      purpose,
      isDroppedSignIn(error)
        ? { outcome: error.reason }
        : { outcome: 'failed', ...signInFailureReport(error) }
    )
    throw error
  }
}

export class CloudSession {
  private readonly refreshing = new Map<string, RefreshFlight>()
  private readonly rotatedTo = new Map<string, string>()
  private readonly minting = new Map<string, Promise<SettledMintOutcome>>()
  private switching: { workspaceId: string; result: Promise<SessionSwitchReply> } | null = null
  private switchIntent: WorkspaceSwitchIntent = 'chosen'
  private mintBlockedUntil = 0
  private loginInFlight: Promise<AuthStatus> | null = null
  private loginAbort: AbortController | null = null
  private viewConsentOpen = false
  private returnedToAnchorHandler: (() => void) | null = null
  private signedOutHandler: (() => void) | null = null
  private readonly revocations = new Revocations()
  private readonly retiredRefreshTokens = new Set<string>()
  private readonly refreshFailureCounts = new Map<string, number>()
  private deferredSignOut: DeferredSignOut | null = null
  private rejectedAccessToken: string | null = null
  private vaultWritesAtUnpersistedRotation: number | null = null

  private authGeneration = 0
  private grantGeneration = 0

  async isWorkspaceMintAllowed(workspaceId: string): Promise<boolean> {
    const grant = loadGrant()
    if (grant && workspaceIdOf(grant.accessToken) === workspaceId) return true
    return isWorkspaceMintSwitchEnabled()
  }

  setReturnedToAnchorHandler(handler: () => void): void {
    this.returnedToAnchorHandler = handler
  }

  setSignedOutHandler(handler: () => void): void {
    this.signedOutHandler = handler
  }

  login(): Promise<AuthStatus> {
    if (this.loginInFlight) {
      this.restartPendingLogin()
      return this.loginInFlight
    }
    this.switching = null
    const generation = ++this.authGeneration
    const login = this.signInUntilSettled(generation).finally(() => {
      if (this.loginInFlight === login) this.clearPendingLogin()
      this.finishDeferredSignOut()
    })
    this.loginInFlight = login
    return login
  }

  private async signInUntilSettled(generation: number): Promise<AuthStatus> {
    for (;;) {
      const abort = new AbortController()
      this.loginAbort = abort
      try {
        return await this.signInAtGeneration(generation, abort.signal)
      } catch (error) {
        const restarted = abort.signal.aborted && generation === this.authGeneration
        if (!restarted) throw error
      }
    }
  }

  private restartPendingLogin(): void {
    this.loginAbort?.abort(new SignInFailure('Sign-in restarted from Comfy Desktop', 'restarted'))
  }

  private async signInAtGeneration(generation: number, signal: AbortSignal): Promise<AuthStatus> {
    const { tokens, status } = await reportedSignIn('sign_in', { signal })
    if (generation !== this.authGeneration) {
      this.revokeUnstored(tokens.refreshToken)
      reportSignIn('sign_in', { outcome: 'superseded' })
      return this.status()
    }
    this.storeSignedInGrant(tokens, 'sign_in')
    const anchor = workspaceIdOf(tokens.accessToken)
    if (anchor) activateWorkspace(anchor)
    return status
  }

  private storeSignedInGrant(tokens: AuthTokens, purpose: SignInPurpose): void {
    const replaced = loadGrant()?.refreshToken
    const origin = loadGrantOrigin()
    this.mintBlockedUntil = 0
    this.refreshFailureCounts.clear()
    this.rejectedAccessToken = null
    const saved = saveGrant(tokens)
    this.grantGeneration += 1
    cloudAuthEvents.emit('grant-changed')
    const sessionSaved = saved && !isSecureStorageUnavailable()
    if (saved && replaced !== tokens.refreshToken) this.retireGrant(replaced, origin)
    const mintScope = canMintWorkspaceTokens(tokens.accessToken)
    if (!mintScope) mainTelemetry.emit(MINT_SCOPE_NOT_GRANTED_EVENT)
    reportSignIn(purpose, {
      outcome: 'completed',
      mint_scope: mintScope,
      partner_node_scope: holdsPartnerNodeScope(tokens.accessToken),
      session_saved: sessionSaved
    })
  }

  private clearPendingLogin(): void {
    this.loginInFlight = null
    this.loginAbort = null
  }

  logout(reason: SignOutReason = 'user'): void {
    const grant = loadGrant()
    const origin = loadGrantOrigin()
    this.authGeneration += 1
    this.grantGeneration += 1
    this.switching = null
    this.deferredSignOut = null
    this.rejectedAccessToken = null
    this.mintBlockedUntil = 0
    this.loginAbort?.abort(new SignInFailure('Signed out while signing in', 'superseded'))
    this.clearPendingLogin()
    this.retireGrant(grant?.refreshToken, origin)
    const removed = clearTokens()
    cloudAuthEvents.emit('grant-changed')
    if (grant) mainTelemetry.emit(SIGNED_OUT_EVENT, { reason, stored_session_removed: removed })
  }

  private retireGrant(refreshToken: string | undefined, origin: GrantOrigin | null): void {
    if (!refreshToken) return
    if (this.refreshing.has(refreshToken)) this.retiredRefreshTokens.add(refreshToken)
    if (origin) this.revocations.add({ ...origin, refreshToken })
  }

  private revokeUnstored(refreshToken: string | undefined): void {
    if (!refreshToken || refreshToken === loadGrant()?.refreshToken) return
    this.revocations.add({
      issuer: CLOUD_CONFIG.issuer,
      clientId: CLOUD_CONFIG.clientId,
      refreshToken
    })
  }

  resumeRevocations(): void {
    void this.revocations.drain()
  }

  status(): AuthStatus {
    return getAuthStatus()
  }

  isSignedIn(): boolean {
    return getAuthStatus().signedIn
  }

  currentGrantGeneration(): number {
    return this.grantGeneration
  }

  isAuthTransitionPending(): boolean {
    return this.switching !== null || this.loginInFlight !== null
  }

  currentAuthGeneration(): number {
    return this.authGeneration
  }

  currentSubject(): string | null {
    const grant = loadGrant()
    return grant ? subjectOf(grant.accessToken) : null
  }

  currentGrantFamily(): string | null {
    const grant = loadGrant()
    return grant ? grantFamilyOf(grant.accessToken) : null
  }

  currentWorkspaceId(): string | null {
    return loadActiveWorkspaceId()
  }

  private isRejected(grant: AuthTokens): boolean {
    return grant.accessToken === this.rejectedAccessToken
  }

  isCurrentGrant(accessToken: string): boolean {
    const grant = loadGrant()
    return (
      grant?.accessToken === accessToken &&
      !this.isRejected(grant) &&
      this.deferredSignOut?.accessToken !== accessToken
    )
  }

  async getGrantAccessToken(): Promise<string | null> {
    const grant = loadGrant()
    if (!grant || this.isRejected(grant)) return null
    if (isFresh(grant) || !grant.refreshToken) return grant.accessToken
    const subject = subjectOf(grant.accessToken)
    const refreshed = await this.refreshGrant(grant)
    const current = loadGrant()
    if (!current || this.currentSubject() !== subject) return null
    if (refreshed === 'ended' && current.accessToken === grant.accessToken) return null
    return current.accessToken
  }

  async getAccessToken(): Promise<string | null> {
    const grant = loadGrant()
    if (!grant) return null
    const generation = this.authGeneration
    const subject = subjectOf(grant.accessToken)
    const workspaceId = loadActiveWorkspaceId()
    const unchanged = (): boolean =>
      generation === this.authGeneration &&
      subject === this.currentSubject() &&
      workspaceId === loadActiveWorkspaceId()
    if (!workspaceId || workspaceId === workspaceIdOf(grant.accessToken)) {
      if (this.isRejected(grant)) return null
      if (isFresh(grant) || !grant.refreshToken) return grant.accessToken
      const refreshed = await this.refreshGrant(grant)
      if (!unchanged() || refreshed === 'ended') return null
      if (refreshed === 'unavailable' && isExpired(grant)) return null
      return loadGrant()?.accessToken ?? null
    }
    const held = loadWorkspaceToken(workspaceId)
    if (held && isFresh(held)) return held.accessToken

    const outcome = await this.mintForWorkspace(workspaceId, generation)
    if (!unchanged()) return null
    if (outcome.kind === 'minted') return outcome.token
    if (held && held.expiresAt > Date.now()) return held.accessToken
    if (outcome.kind !== 'retryable') this.returnToAnchor(workspaceId, outcome)
    return null
  }

  private returnToAnchor(
    workspaceId: string,
    outcome: Exclude<SettledMintOutcome, { kind: 'minted' | 'retryable' }>
  ): void {
    const grant = loadGrant()
    const anchor = grant && workspaceIdOf(grant.accessToken)
    if (!anchor || loadActiveWorkspaceId() !== workspaceId) return
    activateWorkspace(anchor)
    mainTelemetry.emit(WORKSPACE_RETURNED_TO_ANCHOR_EVENT, {
      reason: outcome.kind === 'reauthorize' ? outcome.reason : outcome.kind
    })
    this.returnedToAnchorHandler?.()
  }

  private refreshGrant(grant: AuthTokens): Promise<GrantRefresh> {
    const refreshToken = grant.refreshToken
    if (!refreshToken) return Promise.resolve('ended')
    const inFlight = this.refreshing.get(refreshToken)
    if (inFlight) return inFlight.attempt
    const flight: RefreshFlight = {
      attempt: Promise.resolve('unavailable'),
      settled: Promise.resolve('unavailable'),
      retryWait: null,
      retryAtOnce: false
    }
    this.refreshing.set(refreshToken, flight)
    flight.settled = this.rotateGrantWithRetries(grant, refreshToken, flight).finally(() => {
      if (this.refreshing.get(refreshToken) === flight) this.refreshing.delete(refreshToken)
      this.retiredRefreshTokens.delete(refreshToken)
    })
    return flight.attempt
  }

  private async rotateGrantWithRetries(
    grant: AuthTokens,
    refreshToken: string,
    flight: RefreshFlight
  ): Promise<GrantRefresh> {
    for (let retry = 0; ; retry += 1) {
      const attempt = this.rotateGrant(grant, refreshToken)
      flight.attempt = attempt.then(({ outcome }) => outcome)
      const { outcome, retryable, installed } = await attempt
      if (installed && retry > 0) {
        mainTelemetry.emit(GRANT_REFRESH_RECOVERED_EVENT, { retries: retry })
      }
      const delay = REFRESH_RETRY_DELAYS_MS[retry]
      if (!retryable || delay === undefined || !this.holdsUnretiredGrant(refreshToken)) {
        return outcome
      }
      if (!flight.retryAtOnce) {
        flight.retryWait = waitToRetry(delay)
        const woken = await flight.retryWait.done
        flight.retryWait = null
        if (!woken) return outcome
      }
      if (!this.holdsUnretiredGrant(refreshToken)) return outcome
    }
  }

  hasRefreshInFlight(): boolean {
    return this.refreshing.size > 0
  }

  async settleInFlight(timeoutMs: number): Promise<void> {
    const flights = [...this.refreshing.values()]
    for (const flight of flights) this.retryNow(flight, true)
    await settledWithin(
      flights.map((flight) => flight.settled),
      timeoutMs
    )
    flushVault()
  }

  refreshAfterResume(): void {
    const grant = loadGrant()
    const refreshToken = grant?.refreshToken
    if (!grant || !refreshToken) return
    const flight = this.refreshing.get(refreshToken)
    if (flight) this.retryNow(flight, false)
    else if (!isFresh(grant)) void this.refreshGrant(grant)
  }

  private retryNow(flight: RefreshFlight, untilSettled: boolean): void {
    if (untilSettled) flight.retryAtOnce = true
    flight.retryWait?.end(true)
  }

  private holdsUnretiredGrant(refreshToken: string): boolean {
    return (
      loadGrant()?.refreshToken === refreshToken && !this.retiredRefreshTokens.has(refreshToken)
    )
  }

  private async rotateGrant(grant: AuthTokens, refreshToken: string): Promise<RotationAttempt> {
    try {
      const rotated = await refresh(refreshToken)
      const stored = replaceGrant(grant.accessToken, refreshToken, rotated)
      const unpersisted = stored === 'unpersisted' ? unpersistedRotation() : null
      this.clearRefreshFailures(unpersisted)
      if (unpersisted) this.reportUnpersistedRotation(unpersisted)
      if (stored !== 'refused') {
        this.rotatedTo.set(grant.accessToken, rotated.accessToken)
        const previous = identityOf(grant.accessToken)
        const current = identityOf(rotated.accessToken)
        if (previous?.name !== current?.name || previous?.email !== current?.email) {
          cloudAuthEvents.emit('profile-changed')
        }
      } else if (this.retiredRefreshTokens.has(refreshToken)) {
        this.revokeUnstored(rotated.refreshToken)
      }
      return { outcome: 'refreshed', retryable: false, installed: stored !== 'refused' }
    } catch (error) {
      const outcome = isDefinitiveRefreshRefusal(error) ? 'ended' : 'unavailable'
      this.reportRefreshFailure({ outcome, ...signInFailureReport(error) })
      if (outcome === 'ended') this.endRefusedGrant(grant, refreshToken)
      return {
        outcome,
        retryable: outcome === 'unavailable' && isRetryableRefreshFailure(error),
        installed: false
      }
    }
  }

  private endRefusedGrant(grant: AuthTokens, refreshToken: string): void {
    if (loadGrant()?.refreshToken !== refreshToken) return
    if (this.isAuthTransitionPending()) endGrant(grant.accessToken)
    this.signOutOnceSettled({
      accessToken: grant.accessToken,
      reason: 'refresh_refused',
      notify: this.signedOutHandler ?? undefined
    })
  }

  private signOutOnceSettled(signOut: DeferredSignOut): void {
    this.deferredSignOut = signOut
    this.finishDeferredSignOut()
  }

  private finishDeferredSignOut(): boolean {
    const signOut = this.deferredSignOut
    if (!signOut || this.isAuthTransitionPending()) return false
    this.deferredSignOut = null
    if (loadGrant()?.accessToken !== signOut.accessToken) return false
    this.logout(signOut.reason)
    signOut.notify?.()
    return true
  }

  private clearRefreshFailures(kept: RefreshFailureReport | null): void {
    const keptReport = kept && JSON.stringify(kept)
    for (const report of [...this.refreshFailureCounts.keys()]) {
      if (report !== keptReport) this.refreshFailureCounts.delete(report)
    }
  }

  private reportUnpersistedRotation(failure: RefreshFailureReport): void {
    if (savedVaultWrites() !== this.vaultWritesAtUnpersistedRotation) {
      this.refreshFailureCounts.delete(JSON.stringify(failure))
    }
    this.reportRefreshFailure(failure)
    this.vaultWritesAtUnpersistedRotation = savedVaultWrites()
  }

  private reportRefreshFailure(failure: RefreshFailureReport): void {
    const report = JSON.stringify(failure)
    const count = (this.refreshFailureCounts.get(report) ?? 0) + 1
    this.refreshFailureCounts.set(report, count)
    if (isReportedRepeat(count)) {
      mainTelemetry.emit(GRANT_REFRESH_FAILED_EVENT, { ...failure, failure_count: count })
    }
  }

  private mintForWorkspace(workspaceId: string, generation: number): Promise<SettledMintOutcome> {
    const key = JSON.stringify([generation, workspaceId])
    const inFlight = this.minting.get(key)
    if (inFlight) return inFlight
    const minting = this.mintWithGrant(workspaceId, generation)
      .then((outcome) => this.storeMinted(workspaceId, generation, outcome))
      .finally(() => {
        if (this.minting.get(key) === minting) this.minting.delete(key)
      })
    this.minting.set(key, minting)
    return minting
  }

  private storeMinted(
    workspaceId: string,
    generation: number,
    outcome: SettledMintOutcome
  ): SettledMintOutcome {
    if (outcome.kind !== 'minted' || generation !== this.authGeneration) return outcome
    const grant = loadGrant()
    if (!grant) return RETRYABLE
    const problem = mintedTokenProblem(outcome.token, workspaceId, subjectOf(grant.accessToken))
    if (problem) {
      mainTelemetry.emit(WORKSPACE_TOKEN_MINT_FAILED_EVENT, { reason: 'unusable_token', problem })
      return RETRYABLE
    }
    saveWorkspaceToken(workspaceId, { accessToken: outcome.token, expiresAt: outcome.expiresAt })
    return outcome
  }

  private async mintWithGrant(
    workspaceId: string,
    generation: number
  ): Promise<SettledMintOutcome> {
    const subject = this.currentSubject()
    if (!(await this.isWorkspaceMintAllowed(workspaceId))) {
      return { kind: 'reauthorize', reason: 'mint_disabled' }
    }
    const grant = loadGrant()
    if (!grant) return RETRYABLE
    if (!canMintWorkspaceTokens(grant.accessToken))
      return { kind: 'reauthorize', reason: 'mint_scope_missing' }
    if (!isFresh(grant)) {
      const refreshed = await this.refreshGrant(grant)
      if (refreshed === 'ended' || (refreshed === 'unavailable' && isExpired(grant)))
        return refreshFailureOutcome(refreshed)
    }
    const first = await this.postMint(workspaceId, generation, subject)
    if (first.kind !== 'unauthorized') return first
    const current = loadGrant()
    if (!current) return RETRYABLE
    const refreshed = await this.refreshGrant(current)
    if (refreshed !== 'refreshed') return refreshFailureOutcome(refreshed)
    const second = await this.postMint(workspaceId, generation, subject)
    return second.kind === 'unauthorized' ? RETRYABLE : second
  }

  private async postMint(
    workspaceId: string,
    generation: number,
    subject: string | null
  ): Promise<WorkspaceMintOutcome> {
    const grant = loadGrant()
    if (
      !grant ||
      generation !== this.authGeneration ||
      subject !== subjectOf(grant.accessToken) ||
      Date.now() < this.mintBlockedUntil
    )
      return RETRYABLE
    const mint = await mintWorkspaceToken(grant.accessToken, workspaceId)
    if (mint.kind === 'failed')
      mainTelemetry.emit(WORKSPACE_TOKEN_MINT_FAILED_EVENT, mintFailureReport(mint))
    const outcome = classifyMint(mint)
    if (outcome.kind === 'reauthorize' && outcome.reason === 'grant_ended') {
      this.endGrantFamily(grant.accessToken)
    }
    if (
      outcome.kind === 'retryable' &&
      outcome.retryAfterSeconds !== undefined &&
      generation === this.authGeneration &&
      subjectOf(grant.accessToken) === this.currentSubject()
    ) {
      this.mintBlockedUntil =
        Date.now() + Math.min(outcome.retryAfterSeconds * 1000, MAX_MINT_BLOCK_MS)
    }
    return outcome
  }

  endGrantFamily(accessToken: string): void {
    for (let token: string | undefined = accessToken; token; token = this.rotatedTo.get(token)) {
      endGrant(token)
    }
  }

  async listWorkspaces(): Promise<Workspace[]> {
    const token = await this.getGrantAccessToken()
    if (!token) return []
    const workspaces = await listWorkspaces(token)
    saveWorkspaceNames(token, workspaces)
    return workspaces
  }

  async listWorkspaceMembers(): Promise<WorkspaceMember[]> {
    const token = await this.getAccessToken()
    if (!token) return []
    return listWorkspaceMembers(token)
  }

  switchWorkspace(
    workspaceId: string,
    intent: WorkspaceSwitchIntent = 'chosen'
  ): Promise<SessionSwitchReply> {
    if (this.switching?.workspaceId === workspaceId) {
      if (intent === 'chosen' || this.switchIntent === 'restored') this.switchIntent = intent
      return this.switching.result
    }
    if (intent === 'requested' && (this.isAuthTransitionPending() || this.viewConsentOpen)) {
      return Promise.resolve(this.unreached())
    }
    this.clearPendingLogin()
    this.switchIntent = intent
    const generation = ++this.authGeneration
    const settle = (): boolean => {
      if (this.switching?.result === result) this.switching = null
      return this.finishDeferredSignOut()
    }
    const result = this.runSwitch(workspaceId, generation).then(
      (reply) => (settle() ? this.signedOutDuringSwitch(reply) : reply),
      (error: unknown) => {
        settle()
        throw error
      }
    )
    this.switching = { workspaceId, result }
    return result
  }

  private signedOutDuringSwitch(reply: SessionSwitchReply): SessionSwitchReply {
    const failure = reply.workspaceSwitchFailure
    return {
      ...this.status(),
      ...(failure ? { workspaceSwitchFailure: failure } : {}),
      reached: false
    }
  }

  private async runSwitch(workspaceId: string, generation: number): Promise<SessionSwitchReply> {
    const grant = loadGrant()
    if (!grant) return this.unreached()
    if (workspaceId === workspaceIdOf(grant.accessToken)) {
      return this.switchToAnchor(workspaceId, generation, grant)
    }
    const held = loadWorkspaceToken(workspaceId)
    if (held && held.expiresAt > Date.now()) return this.activated(workspaceId, 'cached')
    if (this.switchIntent === 'requested') {
      if (getCachedWorkspaceName(workspaceId) === null) {
        const workspaces = await this.listWorkspaces().catch(() => null)
        if (generation !== this.authGeneration) return this.unreached()
        if (!workspaces) return this.stayed('retryable')
        if (!workspaces.some((workspace) => workspace.id === workspaceId)) {
          reportSwitch('unavailable')
          return this.stayed('unavailable')
        }
      }
      return this.reauthorize(workspaceId, generation, 'view_requested')
    }

    const outcome = await this.mintForWorkspace(workspaceId, generation)
    if (generation !== this.authGeneration) return this.unreached()
    switch (outcome.kind) {
      case 'minted':
        return this.activated(workspaceId, 'minted')
      case 'unavailable':
        reportSwitch('unavailable')
        return this.stayed('unavailable')
      case 'refused':
        reportSwitch('refused')
        return this.stayed('unavailable')
      case 'retryable':
        reportSwitch('retryable')
        return this.stayed('retryable')
      case 'reauthorize':
        return this.reauthorize(workspaceId, generation, outcome.reason)
    }
  }

  private async switchToAnchor(
    workspaceId: string,
    generation: number,
    grant: AuthTokens
  ): Promise<SessionSwitchReply> {
    if (!isFresh(grant)) {
      const refreshed = await this.refreshGrant(grant)
      if (generation !== this.authGeneration) return this.unreached()
      if (refreshed === 'ended') return this.reauthorize(workspaceId, generation, 'grant_ended')
      if (refreshed === 'unavailable' && isExpired(grant)) {
        reportSwitch('retryable')
        return this.stayed('retryable')
      }
    }
    return this.activated(workspaceId, 'anchor')
  }

  private activated(workspaceId: string, outcome: SwitchTelemetryOutcome): SessionSwitchReply {
    activateWorkspace(workspaceId)
    reportSwitch(outcome)
    return { ...this.status(), reached: true }
  }

  private stayed(failure: WorkspaceSwitchFailure): SessionSwitchReply {
    return { ...this.status(), workspaceSwitchFailure: failure, reached: false }
  }

  private unreached(): SessionSwitchReply {
    return { ...this.status(), reached: false }
  }

  private async reauthorize(
    workspaceId: string,
    generation: number,
    reason: ReauthorizeReason
  ): Promise<SessionSwitchReply> {
    if (this.switchIntent === 'restored') {
      reportSwitch('retryable', reason)
      return this.stayed('retryable')
    }
    let browserOpened = false
    let tokens: AuthTokens
    const viewConsent = this.switchIntent === 'requested'
    if (viewConsent) this.viewConsentOpen = true
    try {
      ;({ tokens } = await reportedSignIn('workspace_switch', {
        workspaceId,
        onAuthorizeUrl: () => {
          browserOpened = true
          reportBrowser(reason)
        }
      }))
    } catch {
      if (!browserOpened) reportSwitch('retryable', reason)
      return generation === this.authGeneration ? this.stayed('retryable') : this.unreached()
    } finally {
      if (viewConsent) this.viewConsentOpen = false
    }
    if (generation !== this.authGeneration) {
      this.revokeUnstored(tokens.refreshToken)
      reportSignIn('workspace_switch', { outcome: 'superseded' })
      return this.unreached()
    }
    this.storeSignedInGrant(tokens, 'workspace_switch')

    const canMint = canMintWorkspaceTokens(tokens.accessToken)
    const isAnchor = workspaceId === workspaceIdOf(tokens.accessToken)
    if (!canMint) reportSwitch(isAnchor ? 'anchor' : 'retryable', 'scope_not_granted')
    if (isAnchor) {
      activateWorkspace(workspaceId)
      return this.afterConsent({ ...this.status(), reached: true }, tokens)
    }
    if (!canMint) return this.afterConsent(this.stayed('retryable'), tokens)

    const outcome = await this.mintForWorkspace(workspaceId, generation)
    if (generation !== this.authGeneration) return this.unreached()
    if (outcome.kind === 'minted') {
      activateWorkspace(workspaceId)
      return { ...this.status(), reached: true }
    }
    const unavailable = outcome.kind === 'unavailable' || outcome.kind === 'refused'
    return this.afterConsent(this.stayed(unavailable ? 'unavailable' : 'retryable'), tokens)
  }

  private afterConsent(reply: SessionSwitchReply, tokens: AuthTokens): SessionSwitchReply {
    const reached = loadActiveWorkspaceId() === workspaceIdOf(tokens.accessToken)
    return reached ? { ...reply, reachedThroughConsent: true } : reply
  }

  asTokenProvider(onSignedOut?: () => void): TokenProvider {
    return {
      getAccessToken: () => this.getAccessToken(),
      onUnauthorized: (rejectedAccessToken) => {
        if (dropWorkspaceToken(rejectedAccessToken)) return
        const grant = loadGrant()
        if (grant?.accessToken !== rejectedAccessToken) return
        if (isExpired(grant) && grant.refreshToken) {
          void this.refreshRejectedGrant(grant)
          return
        }
        this.rejectedAccessToken = grant.accessToken
        this.signOutOnceSettled({
          accessToken: grant.accessToken,
          reason: 'grant_rejected',
          notify: onSignedOut
        })
      }
    }
  }

  private async refreshRejectedGrant(grant: AuthTokens): Promise<void> {
    const refreshed = await this.refreshGrant(grant)
    mainTelemetry.emit(EXPIRED_GRANT_REJECTED_EVENT, { refresh: refreshed })
  }
}
