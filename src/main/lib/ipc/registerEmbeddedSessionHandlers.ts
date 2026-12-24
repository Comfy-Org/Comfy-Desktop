import { app } from 'electron'
import { handleBridge } from './comfyBridge'

import { findEntryByComfySender } from '../../host/registry'
import type { ComfyDesktop2AuthState } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { cloudAuthEvents } from '../cloudAuthEvents'
import {
  billingHandoffForSender,
  broadcastEmbeddedSessionChanged,
  cloudLaunchAccountForSender,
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

const DISABLED: ComfyDesktop2AuthState = { status: 'disabled' }

export function registerEmbeddedSessionHandlers(): void {
  cloudAuthEvents.on('profile-changed', broadcastEmbeddedSessionChanged)

  handleBridge(EMBEDDED_SESSION_CHANNELS.getState, DISABLED, (event) => stateForSender(event))
  handleBridge(EMBEDDED_SESSION_CHANNELS.getCloudLaunchAccount, null, (event) =>
    cloudLaunchAccountForSender(event)
  )

  handleBridge(
    EMBEDDED_SESSION_CHANNELS.getWorkspaceToken,
    null,
    (event, workspaceId: unknown, options: unknown) =>
      workspaceTokenForSender(event, workspaceId, options)
  )

  handleBridge(EMBEDDED_SESSION_CHANNELS.getPartnerNodeToken, null, (event, workspaceId: unknown) =>
    partnerNodeTokenForSender(event, workspaceId)
  )

  handleBridge(EMBEDDED_SESSION_CHANNELS.getCloudOrigin, null, (event) =>
    cloudOriginForSender(event)
  )

  handleBridge(
    EMBEDDED_SESSION_CHANNELS.requestSignIn,
    DISABLED,
    async (event): Promise<ComfyDesktop2AuthState> => {
      if ((await stateForSender(event)).status === 'disabled') return { status: 'disabled' }
      return reportHostSignIn(() => signInForSender(event, signInToCloud))
    }
  )

  handleBridge(
    EMBEDDED_SESSION_CHANNELS.signOut,
    DISABLED,
    async (event): Promise<ComfyDesktop2AuthState> => {
      const state = await stateForSender(event)
      if (state.status === 'disabled' || !isTrustedSender(event)) return state
      await signOutOfCloud(findEntryByComfySender(event.sender) ?? undefined)
      return stateForSender(event)
    }
  )

  handleBridge(EMBEDDED_SESSION_CHANNELS.switchWorkspace, DISABLED, (event, workspaceId: unknown) =>
    switchWorkspaceForSender(event, workspaceId, (id) => switchCloudWorkspace(id, 'requested'))
  )

  handleBridge(
    EMBEDDED_SESSION_CHANNELS.issueBillingHandoff,
    { status: 'disabled' },
    (event, workspaceId: unknown, receiver: unknown, intent: unknown, amountCents: unknown) =>
      billingHandoffForSender(event, workspaceId, receiver, intent, amountCents, app.getVersion())
  )
}
