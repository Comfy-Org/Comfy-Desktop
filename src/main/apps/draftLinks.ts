import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { app } from 'electron'
import type { BrowserWindow, MessageBoxOptions, WebContents } from 'electron'

import type {
  DraftAppPasteAnswer,
  DraftAppRequest
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { identityOf, signInProviderOf } from '../cloud/claims'
import { getCloudSession } from '../devplatform/session'
import { sendToPanelDeferred } from '../host/panelView'
import { findEntryByHostWindow, isPanelSender, openOrFocusHomeHostWindow } from '../host/registry'
import { t } from '../lib/i18n'
import * as mainTelemetry from '../lib/telemetry'
import {
  confirmDraft,
  draftAskedWith,
  draftOf,
  draftsBelongTo,
  draftSourceOf,
  hasDrafts,
  isComfyAddress,
  isStaffAccount,
  OPEN_DRAFT_CHANNEL,
  parseDraftLink,
  parsePastedDraft,
  registerDraft
} from './draftApps'
import type { DraftLink, SignedInAccount } from './draftApps'

export const DRAFT_OPENED_EVENT = EVENTS.APPS.DRAFT_OPENED
export const DRAFT_REFUSED_EVENT = EVENTS.APPS.DRAFT_REFUSED

export type DraftRefusal = 'bad_link' | 'signed_out' | 'not_staff' | 'account_changed'

function refusalWords(
  reason: DraftRefusal,
  from: 'link' | 'paste'
): { title: string; message: string } {
  const domain = '@comfy.org'
  switch (reason) {
    case 'bad_link':
      return {
        title: t('draftApp.cannotOpen'),
        message: from === 'link' ? t('draftApp.invalidLink') : t('draftApp.invalidAddress')
      }
    case 'signed_out':
      return {
        title: t('draftApp.signInTitle'),
        message:
          from === 'link'
            ? t('draftApp.signInLink', { domain })
            : t('draftApp.signInPaste', { domain })
      }
    case 'not_staff':
      return { title: t('draftApp.staffOnly'), message: t('draftApp.staffSignIn', { domain }) }
    case 'account_changed':
      return { title: t('draftApp.cannotOpen'), message: t('draftApp.accountChanged') }
  }
}

export interface DraftLinkDeps {
  isPackaged: () => boolean
  signedInAccount: () => Promise<SignedInAccount | null>
  cloudIdentity: () => string | null
  homeWindow: () => BrowserWindow
  sendToPanel: (window: BrowserWindow, request: DraftAppRequest) => void
}

export async function signedInAccount(): Promise<SignedInAccount | null> {
  const grant = await getCloudSession().getGrantAccessToken()
  if (!grant) return null
  const email = identityOf(grant)?.email
  const signInProvider = signInProviderOf(grant)
  return {
    ...(email ? { email } : {}),
    ...(signInProvider ? { signInProvider } : {})
  }
}

export function cloudIdentity(): string | null {
  const session = getCloudSession()
  const subject = session.currentSubject()
  return subject === null ? null : JSON.stringify([subject, session.currentWorkspaceId()])
}

function sendToPanel(window: BrowserWindow, request: DraftAppRequest): void {
  const panelView = findEntryByHostWindow(window)?.panelView
  if (panelView) sendToPanelDeferred(panelView, OPEN_DRAFT_CHANNEL, request)
}

const defaultDeps: DraftLinkDeps = {
  isPackaged: () => app.isPackaged,
  signedInAccount,
  cloudIdentity,
  homeWindow: openOrFocusHomeHostWindow,
  sendToPanel
}

function refusalFor(link: DraftLink | null, account: SignedInAccount | null): DraftRefusal | null {
  if (!link) return 'bad_link'
  if (!account) return 'signed_out'
  return isStaffAccount(account) ? null : 'not_staff'
}

function isOtherPerson(account: SignedInAccount | null): boolean {
  return account !== null && !isStaffAccount(account)
}

export function devCopyNotRunningPrompt(path: string): MessageBoxOptions {
  return {
    type: 'info',
    buttons: [t('modal.ok')],
    message: t('draftApp.devCopyStopped'),
    detail: t('draftApp.startDevCopy', { path })
  }
}

export function draftQuestion(link: DraftLink, title: string): { title: string; message: string } {
  const about = t('draftApp.about', { title })
  return {
    title: t('draftApp.confirm', { source: draftSourceOf(link) }),
    message: isComfyAddress(link) ? about : `${about}\n${t('draftApp.external')}`
  }
}

async function questionFor(
  parsed: DraftLink,
  owner: string | null,
  deps: DraftLinkDeps
): Promise<DraftAppRequest | null> {
  const draft =
    owner === null ? null : await registerDraft(parsed, owner, () => deps.cloudIdentity() === owner)
  if (!draft) {
    mainTelemetry.capture(DRAFT_REFUSED_EVENT, { reason: 'account_changed' })
    return null
  }
  return {
    kind: 'ask',
    appId: draft.id,
    token: draft.token,
    ...draftQuestion(parsed, draft.card.title)
  }
}

async function askToOpen(
  parsed: DraftLink,
  owner: string | null,
  window: () => BrowserWindow,
  deps: DraftLinkDeps
): Promise<boolean> {
  const question = await questionFor(parsed, owner, deps)
  if (question) deps.sendToPanel(window(), question)
  return question !== null
}

export async function openDraftLink(
  link: string,
  deps: DraftLinkDeps = defaultDeps
): Promise<DraftRefusal | 'asked'> {
  const owner = deps.cloudIdentity()
  const account = await deps.signedInAccount()
  if (isOtherPerson(account)) {
    mainTelemetry.capture(DRAFT_REFUSED_EVENT, { reason: 'not_staff' })
    return 'not_staff'
  }
  const parsed = parseDraftLink(link)
  const refusal = refusalFor(parsed, account)
  const window = deps.homeWindow()
  if (refusal || !parsed) {
    const reason = refusal ?? 'bad_link'
    mainTelemetry.capture(DRAFT_REFUSED_EVENT, { reason })
    deps.sendToPanel(window, { kind: 'refused', ...refusalWords(reason, 'link') })
    return reason
  }
  return (await askToOpen(parsed, owner, () => window, deps)) ? 'asked' : 'account_changed'
}

export async function openPastedDraft(
  address: unknown,
  deps: DraftLinkDeps = defaultDeps
): Promise<DraftAppPasteAnswer> {
  const owner = deps.cloudIdentity()
  const parsed = parsePastedDraft(address)
  const refusal = refusalFor(parsed, await deps.signedInAccount())
  if (refusal || !parsed) {
    const reason = refusal ?? 'bad_link'
    mainTelemetry.capture(DRAFT_REFUSED_EVENT, { reason })
    return { kind: 'refused', ...refusalWords(reason, 'paste') }
  }
  if (await askToOpen(parsed, owner, deps.homeWindow, deps)) return { kind: 'asked' }
  return { kind: 'refused', ...refusalWords('account_changed', 'paste') }
}

export async function openStaffDraft(
  link: DraftLink,
  deps: DraftLinkDeps = defaultDeps
): Promise<DraftAppRequest> {
  const owner = deps.cloudIdentity()
  const refusal = refusalFor(link, await deps.signedInAccount())
  if (refusal) {
    mainTelemetry.capture(DRAFT_REFUSED_EVENT, { reason: refusal })
    return { kind: 'refused', ...refusalWords(refusal, 'paste') }
  }
  return (
    (await questionFor(link, owner, deps)) ?? {
      kind: 'refused',
      ...refusalWords('account_changed', 'paste')
    }
  )
}

export async function canPasteDrafts(deps: DraftLinkDeps = defaultDeps): Promise<boolean> {
  return !deps.isPackaged() || isStaffAccount(await deps.signedInAccount())
}

export async function acceptDraft(
  sender: WebContents,
  token: unknown,
  deps: DraftLinkDeps = defaultDeps
): Promise<DraftAppRequest | null> {
  if (!isPanelSender(sender) || typeof token !== 'string') return null
  const draft = draftAskedWith(token)
  const owner = deps.cloudIdentity()
  if (!draft || owner === null || draft.owner !== owner) return null
  if (!isStaffAccount(await deps.signedInAccount())) return null
  if (deps.cloudIdentity() !== owner || draftAskedWith(token) !== draft) return null
  const card = confirmDraft(token)
  if (!card) return null
  mainTelemetry.capture(DRAFT_OPENED_EVENT, { app_id: draft.id })
  return { kind: 'open', card }
}

export async function isDraftStillAllowed(
  appId: string,
  deps: DraftLinkDeps = defaultDeps
): Promise<boolean> {
  const draft = draftOf(appId)
  const owner = deps.cloudIdentity()
  if (!draft?.accepted || owner === null || draft.owner !== owner) return false
  if (!isStaffAccount(await deps.signedInAccount())) return false
  return deps.cloudIdentity() === owner && draftOf(appId) === draft && draft.accepted
}

export async function draftsStillAllowed(deps: DraftLinkDeps = defaultDeps): Promise<boolean> {
  if (!hasDrafts()) return true
  if (!draftsBelongTo(deps.cloudIdentity())) return false
  if (!isStaffAccount(await deps.signedInAccount())) return false
  return draftsBelongTo(deps.cloudIdentity())
}
