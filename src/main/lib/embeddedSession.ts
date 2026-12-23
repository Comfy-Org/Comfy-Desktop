import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import type { WebContents, WebFrameMain } from 'electron'

import { canMintWorkspaceTokens, identityOf } from '../cloud/claims'
import { CLOUD_CONFIG } from '../cloud/config'
import { getCloudSession, rejectAccessToken } from '../devplatform/session'
import { isLocalInstall } from '../host/localInstall'
import { comfyWindows, findEntryByComfySender } from '../host/registry'
import type { ComfyWindowEntry } from '../host/registry'
import type { WorkspaceSwitchOutcome } from '../cloud/types'
import { issueBillingHandoff } from '../cloud/billingHandoff'
import type {
  ComfyDesktop2AuthState,
  ComfyDesktop2BillingHandoff,
  ComfyDesktop2BillingHandoffIntent,
  ComfyDesktop2BillingHandoffReceiver
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { appsPageAdmits, isAppsPageSender, liveAppsPages } from '../apps/appsPages'
import type { HostSignInResult } from './hostSignInTelemetry'
import * as mainTelemetry from './telemetry'
import { isCloudHandoffUrl } from './trustedCloudUrl'
import { getViewWorkspaceGrants } from './viewWorkspaceGrants'

export const VIEW_SIGN_IN_REQUIRED_EVENT = EVENTS.AUTH.VIEW_SIGN_IN_REQUIRED

export const EMBEDDED_SESSION_CHANNELS = {
  getState: 'desktop2-auth:get-state',
  getCloudLaunchAccount: 'desktop2-auth:get-cloud-launch-account',
  getWorkspaceToken: 'desktop2-auth:get-workspace-token',
  getPartnerNodeToken: 'desktop2-auth:get-partner-node-token',
  getCloudOrigin: 'desktop2-auth:get-cloud-origin',
  requestSignIn: 'desktop2-auth:request-sign-in',
  signOut: 'desktop2-auth:sign-out',
  switchWorkspace: 'desktop2-auth:switch-workspace',
  issueBillingHandoff: 'desktop2-auth:issue-billing-handoff',
  changed: 'desktop2-auth:changed'
} as const

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

export interface EmbeddedSessionSender {
  sender: WebContents
  senderFrame: WebFrameMain | null
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export function isLoopbackComfyUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)
  } catch {
    return false
  }
}

function servesEntry(entry: ComfyWindowEntry, currentUrl: string): boolean {
  if (!isLocalInstall(entry) || !isLoopbackComfyUrl(entry.comfyUrl)) return false
  const expected = originOf(entry.comfyUrl)
  return expected !== null && originOf(currentUrl) === expected
}

export function isTrustedSender({ sender, senderFrame }: EmbeddedSessionSender): boolean {
  const entry = findEntryByComfySender(sender)
  if (!entry || !senderFrame) return false
  const mainFrame = sender.mainFrame
  if (
    senderFrame.processId !== mainFrame.processId ||
    senderFrame.routingId !== mainFrame.routingId
  )
    return false
  return servesEntry(entry, senderFrame.url)
}

export function cloudLaunchAccountForSender({
  sender,
  senderFrame
}: EmbeddedSessionSender): string | null {
  const entry = findEntryByComfySender(sender)
  if (entry?.sourceCategory !== 'cloud' || !senderFrame) return null
  const frame = sender.mainFrame
  if (senderFrame.processId !== frame.processId || senderFrame.routingId !== frame.routingId)
    return null

  const url = URL.parse(senderFrame.url)
  if (!url || !isCloudHandoffUrl(url.href) || url.origin !== originOf(CLOUD_CONFIG.issuer))
    return null
  if (url.searchParams.get('desktop_open_cloud') !== '1') return null

  return getCloudSession().currentSubject()
}

type SessionGate = () => Promise<boolean>

const ALWAYS_ENABLED: SessionGate = async () => true

type SignedInAuthState = Extract<ComfyDesktop2AuthState, { status: 'signed_in' }>

type ViewSession =
  | { status: 'disabled' }
  | { status: 'signed_out'; reason: 'no_grant' | 'mint_scope_missing' }
  | { status: 'signed_in'; state: SignedInAuthState }

const DISABLED_SESSION: ViewSession = { status: 'disabled' }

async function viewSession(enabled: SessionGate = ALWAYS_ENABLED): Promise<ViewSession> {
  if (!(await enabled())) return DISABLED_SESSION
  const session = getCloudSession()
  const grant = await session.getGrantAccessToken()
  const identity = grant ? identityOf(grant) : null
  if (!grant || !identity) return { status: 'signed_out', reason: 'no_grant' }
  if (!canMintWorkspaceTokens(grant)) return { status: 'signed_out', reason: 'mint_scope_missing' }
  const { userId, email, name } = identity
  const workspaceId = session.currentWorkspaceId()
  return {
    status: 'signed_in',
    state: {
      status: 'signed_in',
      userId,
      ...(email ? { email } : {}),
      ...(name ? { name } : {}),
      ...(workspaceId ? { workspaceId } : {})
    }
  }
}

function authStateOf(session: ViewSession): ComfyDesktop2AuthState {
  return session.status === 'signed_in' ? session.state : { status: session.status }
}

let signInRequiredReported = false

function toldToView(session: ViewSession): ComfyDesktop2AuthState {
  if (
    session.status === 'signed_out' &&
    session.reason === 'mint_scope_missing' &&
    !signInRequiredReported
  ) {
    signInRequiredReported = true
    mainTelemetry.emit(VIEW_SIGN_IN_REQUIRED_EVENT, { reason: session.reason })
  }
  return authStateOf(session)
}

function appsPageGate(page: WebContents): SessionGate {
  return () => appsPageAdmits(page)
}

function gateForSender(event: EmbeddedSessionSender): SessionGate | null {
  if (isTrustedSender(event)) return ALWAYS_ENABLED
  if (isAppsPageSender(event.sender, event.senderFrame)) return appsPageGate(event.sender)
  return null
}

async function sessionForSender(event: EmbeddedSessionSender): Promise<ViewSession> {
  const gate = gateForSender(event)
  return gate ? viewSession(gate) : DISABLED_SESSION
}

export async function stateForSender(
  event: EmbeddedSessionSender
): Promise<ComfyDesktop2AuthState> {
  return toldToView(await sessionForSender(event))
}

export async function signInForSender(
  event: EmbeddedSessionSender,
  signIn: () => Promise<unknown>
): Promise<HostSignInResult> {
  const cloudSession = getCloudSession()
  const familyBefore = cloudSession.currentGrantFamily()
  await signIn()
  const session = await sessionForSender(event)
  const cloudIssuedGrantWithoutMintScope =
    session.status === 'signed_out' &&
    session.reason === 'mint_scope_missing' &&
    cloudSession.currentGrantFamily() !== familyBefore
  return {
    state: toldToView(session),
    notSignedInReason: cloudIssuedGrantWithoutMintScope ? 'mint_scope_missing' : 'superseded'
  }
}

function signedInGate(gate: SessionGate): SessionGate {
  return async () => (await viewSession(gate)).status === 'signed_in'
}

export async function cloudOriginForSender(event: EmbeddedSessionSender): Promise<string | null> {
  const gate = gateForSender(event)
  if (!gate || !(await gate())) return null
  return new URL(CLOUD_CONFIG.issuer).origin
}

function rejectedTokenOf(options: unknown): string | undefined {
  if (typeof options !== 'object' || options === null) return undefined
  const { rejectedToken } = options as { rejectedToken?: unknown }
  return typeof rejectedToken === 'string' && rejectedToken !== '' ? rejectedToken : undefined
}

export async function workspaceTokenForSender(
  event: EmbeddedSessionSender,
  workspaceId: unknown,
  options?: unknown
): Promise<string | null> {
  if (typeof workspaceId !== 'string' || workspaceId === '') return null
  const gate = gateForSender(event)
  if (!gate) return null
  return getViewWorkspaceGrants().tokenFor(event.sender, workspaceId, gate, {
    rejectedToken: rejectedTokenOf(options)
  })
}

export async function partnerNodeTokenForSender(
  event: EmbeddedSessionSender,
  workspaceId: unknown
): Promise<string | null> {
  if (typeof workspaceId !== 'string' || workspaceId === '') return null
  const gate = gateForSender(event)
  if (!gate) return null
  return getViewWorkspaceGrants().partnerNodeTokenFor(event.sender, workspaceId, signedInGate(gate))
}

export async function switchWorkspaceForSender(
  event: EmbeddedSessionSender,
  workspaceId: unknown,
  switchWorkspace: (workspaceId: string) => Promise<WorkspaceSwitchOutcome>
): Promise<ComfyDesktop2AuthState> {
  const state = await stateForSender(event)
  if (!isTrustedSender(event)) return state
  if (state.status !== 'signed_in' || typeof workspaceId !== 'string' || workspaceId === '')
    return state
  const grants = getViewWorkspaceGrants()
  grants.seed()
  const { reached } = await switchWorkspace(workspaceId)
  if (reached) grants.allowView(event.sender, workspaceId)
  return stateForSender(event)
}

const BILLING_HANDOFF_RECEIVERS: ReadonlySet<unknown> =
  new Set<ComfyDesktop2BillingHandoffReceiver>(['billing_web', 'platform'])

function isBillingHandoffReceiver(value: unknown): value is ComfyDesktop2BillingHandoffReceiver {
  return BILLING_HANDOFF_RECEIVERS.has(value)
}

const BILLING_HANDOFF_INTENTS: ReadonlySet<unknown> = new Set<ComfyDesktop2BillingHandoffIntent>([
  'top-up',
  'subscription'
])

function isOptionalBillingHandoffIntent(
  value: unknown
): value is ComfyDesktop2BillingHandoffIntent | undefined {
  return value === undefined || BILLING_HANDOFF_INTENTS.has(value)
}

function isOptionalTopUpAmountCents(
  value: unknown,
  intent: ComfyDesktop2BillingHandoffIntent | undefined
): value is number | undefined {
  return (
    value === undefined ||
    (intent === 'top-up' && typeof value === 'number' && Number.isSafeInteger(value) && value > 0)
  )
}

export async function billingHandoffForSender(
  event: EmbeddedSessionSender,
  workspaceId: unknown,
  receiver: unknown,
  intent: unknown,
  amountCents: unknown,
  clientVersion: string
): Promise<ComfyDesktop2BillingHandoff> {
  if (
    typeof workspaceId !== 'string' ||
    workspaceId === '' ||
    !isBillingHandoffReceiver(receiver) ||
    !isOptionalBillingHandoffIntent(intent) ||
    !isOptionalTopUpAmountCents(amountCents, intent)
  )
    return { status: 'disabled' }
  if (!isTrustedSender(event)) return { status: 'disabled' }
  const grants = getViewWorkspaceGrants()
  if (!grants.mayHold(event.sender, workspaceId)) return { status: 'disabled' }
  const accessToken = await getCloudSession().getGrantAccessToken()
  if (!accessToken) return { status: 'sign_in_again' }
  const handoff = await issueBillingHandoff(accessToken, {
    workspaceId,
    receiver,
    clientVersion,
    intent,
    amountCents
  })
  if (handoff.status === 'sign_in_again') {
    rejectAccessToken(accessToken)
    return handoff
  }
  return grants.mayHold(event.sender, workspaceId) ? handoff : { status: 'disabled' }
}

function servesLiveEntry(entry: ComfyWindowEntry): boolean {
  const contents = entry.comfyView.webContents
  return !contents.isDestroyed() && servesEntry(entry, contents.getURL())
}

function hasServedLocalEntry(): boolean {
  for (const entry of comfyWindows.values()) {
    if (servesLiveEntry(entry)) return true
  }
  return false
}

let broadcastGeneration = 0

export async function broadcastEmbeddedSessionChanged(): Promise<void> {
  const generation = ++broadcastGeneration
  if (!hasServedLocalEntry() && liveAppsPages().length === 0) return
  const session = await viewSession()
  if (generation !== broadcastGeneration) return
  for (const entry of comfyWindows.values()) {
    if (!servesLiveEntry(entry)) continue
    entry.comfyView.webContents.send(EMBEDDED_SESSION_CHANNELS.changed, toldToView(session))
  }
  await Promise.all(
    liveAppsPages().map((contents) => sendWhenAdmitted(contents, session, generation))
  )
}

async function sendWhenAdmitted(
  contents: WebContents,
  session: ViewSession,
  generation: number
): Promise<void> {
  const admitted = await appsPageAdmits(contents)
  if (!admitted || generation !== broadcastGeneration || contents.isDestroyed()) return
  contents.send(EMBEDDED_SESSION_CHANNELS.changed, toldToView(session))
}

export function _resetForTest(): void {
  signInRequiredReported = false
}
