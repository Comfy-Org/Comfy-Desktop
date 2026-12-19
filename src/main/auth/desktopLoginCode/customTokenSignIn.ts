import { net } from 'electron'

import { postJson, type JsonPostResponse, type RequestOpts } from './client'
import type { FirebaseProjectConfig } from '../firebaseBridge/config'
import {
  assemblePersistedUser,
  expiresInSecondsOrDefault,
  mapProviderUserInfo,
  type ProviderUserInfo
} from '../firebaseBridge/oauth'

const IDP_BASE = 'https://identitytoolkit.googleapis.com/v1'
const SECURE_TOKEN_BASE = 'https://securetoken.googleapis.com/v1'
const REFRESH_TIMEOUT_MS = 8000

function assertOk(resp: JsonPostResponse, label: string): void {
  if (!resp.ok) {
    throw new Error(`${label} ${resp.status}: ${resp.bodyText || resp.statusText}`)
  }
}

export interface SignInWithCustomTokenResponse {
  idToken: string
  refreshToken: string
  expiresIn: string
}

export interface LookedUpAccount {
  localId: string
  email?: string
  emailVerified?: boolean
  displayName?: string
  photoUrl?: string
  providerUserInfo?: ProviderUserInfo[]
  createdAt?: string
  lastLoginAt?: string
}

export async function signInWithCustomToken(
  apiKey: string,
  token: string,
  opts: RequestOpts = {}
): Promise<SignInWithCustomTokenResponse> {
  const resp = await postJson(
    `${IDP_BASE}/accounts:signInWithCustomToken?key=${apiKey}`,
    { token, returnSecureToken: true },
    opts
  )
  assertOk(resp, 'signInWithCustomToken')
  const data = resp.data as Partial<SignInWithCustomTokenResponse> | null
  if (
    !data ||
    typeof data.idToken !== 'string' ||
    data.idToken.length === 0 ||
    typeof data.refreshToken !== 'string' ||
    data.refreshToken.length === 0
  ) {
    throw new Error('signInWithCustomToken returned without idToken/refreshToken')
  }
  return {
    idToken: data.idToken,
    refreshToken: data.refreshToken,
    expiresIn: typeof data.expiresIn === 'string' ? data.expiresIn : '3600'
  }
}

export async function refreshFirebaseIdToken(
  apiKey: string,
  refreshToken: string,
  opts: RequestOpts = {}
): Promise<SignInWithCustomTokenResponse> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? REFRESH_TIMEOUT_MS)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  const resp = await net.fetch(`${SECURE_TOKEN_BASE}/token?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    }).toString(),
    credentials: 'omit',
    signal
  })
  if (!resp.ok) throw new Error(`securetoken ${resp.status}`)
  const data = (await resp.json().catch(() => null)) as {
    id_token?: unknown
    refresh_token?: unknown
    expires_in?: unknown
  } | null
  if (
    !data ||
    typeof data.id_token !== 'string' ||
    data.id_token.length === 0 ||
    typeof data.refresh_token !== 'string' ||
    data.refresh_token.length === 0
  ) {
    throw new Error('securetoken returned without id_token/refresh_token')
  }
  return {
    idToken: data.id_token,
    refreshToken: data.refresh_token,
    expiresIn: typeof data.expires_in === 'string' ? data.expires_in : '3600'
  }
}

export async function lookupAccount(
  apiKey: string,
  idToken: string,
  opts: RequestOpts = {}
): Promise<LookedUpAccount> {
  const resp = await postJson(`${IDP_BASE}/accounts:lookup?key=${apiKey}`, { idToken }, opts)
  assertOk(resp, 'accounts:lookup')
  const data = resp.data as { users?: LookedUpAccount[] } | null
  const account = data?.users?.[0]
  if (!account?.localId) {
    throw new Error('accounts:lookup returned no user for the signed-in token')
  }
  return account
}

export function buildPersistedUserFromCustomToken(
  config: FirebaseProjectConfig,
  signIn: SignInWithCustomTokenResponse,
  account: LookedUpAccount
): Record<string, unknown> {
  const nowMs = Date.now()
  const expiresInSec = expiresInSecondsOrDefault(signIn.expiresIn)
  const providerData = mapProviderUserInfo(account.providerUserInfo, 'firebase', account.localId)

  return assemblePersistedUser(config.apiKey, {
    uid: account.localId,
    email: account.email ?? null,
    emailVerified: account.emailVerified ?? false,
    displayName: account.displayName ?? null,
    photoURL: account.photoUrl ?? null,
    providerData,
    refreshToken: signIn.refreshToken,
    idToken: signIn.idToken,
    expirationTime: nowMs + expiresInSec * 1000,
    createdAt: account.createdAt ?? String(nowMs),
    lastLoginAt: account.lastLoginAt ?? String(nowMs)
  })
}
