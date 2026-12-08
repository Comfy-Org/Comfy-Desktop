import { app, ipcMain } from 'electron'

import { findEntryByComfySender } from '../../host/registry'
import type {
  ComfyDesktop2AuthState,
  ComfyDesktop2SignInResult
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { signInFailureReport } from '../../cloud/signInFailure'
import {
  billingHandoffForSender,
  cloudOriginForSender,
  EMBEDDED_SESSION_CHANNELS,
  isTrustedSender,
  partnerNodeTokenForSender,
  signInForSender,
  stateForSender,
  switchWorkspaceForSender,
  workspaceTokenForSender
} from '../embeddedSession'
import { reportHostSignIn } from '../hostSignInTelemetry'
import { signInToCloud, signOutOfCloud, switchCloudWorkspace } from './registerDevPlatformHandlers'

const SIGN_IN_ENDINGS_THAT_ARE_NOT_ERRORS: ReadonlySet<string> = new Set([
  'cancelled',
  'superseded'
])

export function registerEmbeddedSessionHandlers(): void {
  ipcMain.handle(EMBEDDED_SESSION_CHANNELS.getState, (event) => stateForSender(event))

  ipcMain.handle(EMBEDDED_SESSION_CHANNELS.getWorkspaceToken, (event, workspaceId: unknown) =>
    workspaceTokenForSender(event, workspaceId)
  )

  ipcMain.handle(EMBEDDED_SESSION_CHANNELS.getPartnerNodeToken, (event, workspaceId: unknown) =>
    partnerNodeTokenForSender(event, workspaceId)
  )

  ipcMain.handle(EMBEDDED_SESSION_CHANNELS.getCloudOrigin, (event) => cloudOriginForSender(event))

  ipcMain.handle(
    EMBEDDED_SESSION_CHANNELS.requestSignIn,
    async (event): Promise<ComfyDesktop2SignInResult> => {
      const state = await stateForSender(event)
      if (state.status === 'disabled') return state
      return reportHostSignIn(() => signInForSender(event, signInToCloud)).catch(
        async (error: unknown): Promise<ComfyDesktop2SignInResult> => {
          const signInFailure = signInFailureReport(error).reason
          if (SIGN_IN_ENDINGS_THAT_ARE_NOT_ERRORS.has(signInFailure))
            console.info('Sign-in requested by a ComfyUI page ended:', signInFailure)
          else console.error('Sign-in requested by a ComfyUI page failed:', error)
          return { ...(await stateForSender(event)), signInFailure }
        }
      )
    }
  )

  ipcMain.handle(
    EMBEDDED_SESSION_CHANNELS.signOut,
    async (event): Promise<ComfyDesktop2AuthState> => {
      const state = await stateForSender(event)
      if (state.status === 'disabled' || !isTrustedSender(event)) return state
      await signOutOfCloud(findEntryByComfySender(event.sender) ?? undefined)
      return stateForSender(event)
    }
  )

  ipcMain.handle(EMBEDDED_SESSION_CHANNELS.switchWorkspace, (event, workspaceId: unknown) =>
    switchWorkspaceForSender(event, workspaceId, (id) => switchCloudWorkspace(id, 'requested'))
  )

  ipcMain.handle(
    EMBEDDED_SESSION_CHANNELS.issueBillingHandoff,
    (event, workspaceId: unknown, receiver: unknown, intent: unknown, amountCents: unknown) =>
      billingHandoffForSender(event, workspaceId, receiver, intent, amountCents, app.getVersion())
  )
}
