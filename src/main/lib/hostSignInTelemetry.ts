import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import type { ComfyDesktop2AuthState } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { SignInFailure } from '../cloud/signInFailure'
import type { SignInFailureReason } from '../cloud/signInFailure'
import * as mainTelemetry from './telemetry'

export const HOST_SIGN_IN_EVENT = EVENTS.AUTH.HOST_SIGN_IN

export type HostSignInFailureReason =
  SignInFailureReason | 'superseded' | 'mint_scope_missing' | 'unknown'

export interface HostSignInResult {
  state: ComfyDesktop2AuthState
  notSignedInReason: Extract<HostSignInFailureReason, 'superseded' | 'mint_scope_missing'>
}

type HostSignInOutcome =
  | { stage: 'requested' | 'completed' }
  | { stage: 'failed'; reason: HostSignInFailureReason; httpStatus?: number }

function report(outcome: HostSignInOutcome): void {
  const properties: mainTelemetry.TelemetryContext = { stage: outcome.stage, host: 'desktop' }
  if (outcome.stage === 'failed') {
    properties.reason = outcome.reason
    if (outcome.httpStatus !== undefined) properties.http_status = outcome.httpStatus
  }
  mainTelemetry.emit(HOST_SIGN_IN_EVENT, properties)
}

function failureOf(error: unknown): HostSignInOutcome {
  if (!(error instanceof SignInFailure)) return { stage: 'failed', reason: 'unknown' }
  return { stage: 'failed', reason: error.reason, httpStatus: error.httpStatus }
}

let attemptInFlight = false

export async function reportHostSignIn(
  signIn: () => Promise<HostSignInResult>
): Promise<ComfyDesktop2AuthState> {
  if (attemptInFlight) return (await signIn()).state
  attemptInFlight = true
  report({ stage: 'requested' })
  try {
    const { state, notSignedInReason } = await signIn()
    report(
      state.status === 'signed_in'
        ? { stage: 'completed' }
        : { stage: 'failed', reason: notSignedInReason }
    )
    return state
  } catch (error) {
    report(failureOf(error))
    throw error
  } finally {
    attemptInFlight = false
  }
}
