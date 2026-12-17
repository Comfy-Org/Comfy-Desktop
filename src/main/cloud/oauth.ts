import { openExternalUrl } from '../lib/openExternal'
import { statusFromAccessToken } from './claims'
import { CLOUD_CONFIG, STAGING_CLOUD_PREVIEW_ORIGIN } from './config'
import { startLoopbackListener } from './loopback'
import {
  buildAuthorizeUrl,
  codeChallengeFromVerifier,
  generateCodeVerifier,
  generateState
} from './pkce'
import { SignInFailure } from './signInFailure'
import type { AuthStatus, AuthTokens } from './types'
import { cloudOAuthUserAgent } from './userAgent'

const DEFAULT_SIGN_IN_TIMEOUT_MS = 600_000
export const TOKEN_REQUEST_TIMEOUT_MS = 15_000

const PERMANENT_REVOKE_ERRORS: ReadonlySet<string> = new Set([
  'invalid_request',
  'invalid_client',
  'unauthorized_client',
  'unsupported_token_type'
])

export interface OAuthOptions {
  authorizeUrl?: string
  tokenUrl?: string
  clientId?: string
  scope?: string
  resource?: string
  timeoutMs?: number
  workspaceId?: string
  onAuthorizeUrl?: (url: string) => void
  signal?: AbortSignal
}

interface TokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
}

function resolveConfig(
  o: OAuthOptions
): Required<Omit<OAuthOptions, 'workspaceId' | 'onAuthorizeUrl' | 'signal'>> {
  return {
    authorizeUrl: o.authorizeUrl ?? CLOUD_CONFIG.authorizeUrl,
    tokenUrl: o.tokenUrl ?? CLOUD_CONFIG.tokenUrl,
    clientId: o.clientId ?? CLOUD_CONFIG.clientId,
    scope: o.scope ?? CLOUD_CONFIG.scope,
    resource: o.resource ?? CLOUD_CONFIG.resource,
    timeoutMs: o.timeoutMs ?? DEFAULT_SIGN_IN_TIMEOUT_MS
  }
}

async function verifyStagingPreviewIssuer(
  authorizeUrl: string,
  tokenUrl: string,
  signal?: AbortSignal
): Promise<void> {
  const issuer = STAGING_CLOUD_PREVIEW_ORIGIN
  if (!issuer) return
  if (authorizeUrl !== CLOUD_CONFIG.authorizeUrl || tokenUrl !== CLOUD_CONFIG.tokenUrl) {
    throw new SignInFailure(
      'Staging preview OAuth endpoints must match the configured issuer',
      'server_error'
    )
  }

  const timeout = AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS)
  const reportDiscoveryFailure = (cause: unknown): never => {
    signal?.throwIfAborted()
    throw new SignInFailure(
      'Could not verify the staging preview OAuth issuer',
      timeout.aborted ? 'timeout' : 'network',
      { cause }
    )
  }
  const response = await fetch(`${issuer}/.well-known/oauth-authorization-server`, {
    redirect: 'error',
    headers: { 'User-Agent': cloudOAuthUserAgent() },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout
  }).catch(reportDiscoveryFailure)
  signal?.throwIfAborted()
  if (!response.ok) {
    throw new SignInFailure(
      `Staging preview OAuth discovery returned HTTP ${response.status}`,
      'server_error'
    )
  }
  const metadata: unknown = await response.json().catch((cause: unknown) => {
    if (cause instanceof SyntaxError && !timeout.aborted && !signal?.aborted) return null
    return reportDiscoveryFailure(cause)
  })
  signal?.throwIfAborted()
  const expected = { issuer, authorization_endpoint: authorizeUrl, token_endpoint: tokenUrl }
  if (
    !metadata ||
    typeof metadata !== 'object' ||
    Object.entries(expected).some(([key, value]) => Reflect.get(metadata, key) !== value)
  ) {
    throw new SignInFailure(
      'Staging preview OAuth metadata does not match the configured issuer',
      'server_error'
    )
  }
}

function toTokens(r: TokenResponse, fallbackRefresh?: string): AuthTokens {
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token ?? fallbackRefresh,
    expiresAt: Date.now() + r.expires_in * 1000
  }
}

function oauthErrorOf(body: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(body)
    const error =
      parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }).error : null
    return typeof error === 'string' ? error : undefined
  } catch {
    return undefined
  }
}

async function requestToken(tokenUrl: string, body: URLSearchParams): Promise<TokenResponse> {
  if (STAGING_CLOUD_PREVIEW_ORIGIN && tokenUrl !== CLOUD_CONFIG.tokenUrl) {
    throw new SignInFailure(
      'Staging preview token endpoint must match the configured issuer',
      'server_error'
    )
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TOKEN_REQUEST_TIMEOUT_MS)
  try {
    const resp = await fetch(tokenUrl, {
      method: 'POST',
      ...(STAGING_CLOUD_PREVIEW_ORIGIN ? { redirect: 'error' } : {}),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': cloudOAuthUserAgent()
      },
      body: body.toString(),
      signal: controller.signal
    }).catch((cause: unknown) => {
      throw new SignInFailure(
        `OAuth token request failed: ${String(cause)}`,
        controller.signal.aborted ? 'timeout' : 'network',
        { cause }
      )
    })
    if (!resp.ok) {
      const detail = await resp.text().catch(() => '')
      throw new SignInFailure(
        `OAuth token request failed: ${resp.status} ${detail || resp.statusText}`,
        'server_error',
        { httpStatus: resp.status, oauthError: oauthErrorOf(detail) }
      )
    }
    const data = (await resp.json().catch((cause: unknown) => {
      if (controller.signal.aborted) {
        throw new SignInFailure('OAuth token response timed out', 'timeout', { cause })
      }
      if (cause instanceof SyntaxError) {
        throw new SignInFailure('OAuth token response was not valid JSON', 'server_error', {
          cause
        })
      }
      throw new SignInFailure(
        `OAuth token response could not be read: ${String(cause)}`,
        'network',
        {
          cause
        }
      )
    })) as Partial<TokenResponse> | null
    if (typeof data !== 'object' || data === null) {
      throw new SignInFailure('OAuth token response was not an object', 'server_error')
    }
    if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
      throw new SignInFailure('OAuth token response missing access_token', 'server_error')
    }
    if (typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in)) {
      throw new SignInFailure('OAuth token response missing a valid expires_in', 'server_error')
    }
    return data as TokenResponse
  } finally {
    clearTimeout(timer)
  }
}

export function openAuthorizePage(authorizeUrl: string): Promise<void> {
  return openExternalUrl(authorizeUrl)
}

export async function signIn(
  options: OAuthOptions = {}
): Promise<{ tokens: AuthTokens; status: AuthStatus }> {
  const cfg = resolveConfig(options)
  await verifyStagingPreviewIssuer(cfg.authorizeUrl, cfg.tokenUrl, options.signal)
  const codeVerifier = generateCodeVerifier()
  const codeChallenge = codeChallengeFromVerifier(codeVerifier)
  const state = generateState()

  const listener = await startLoopbackListener({
    expectedState: state,
    timeoutMs: cfg.timeoutMs,
    signal: options.signal
  })
  try {
    const authorizeUrl = buildAuthorizeUrl({
      authorizeUrl: cfg.authorizeUrl,
      clientId: cfg.clientId,
      redirectUri: listener.redirectUri,
      scope: cfg.scope,
      resource: cfg.resource,
      state,
      codeChallenge,
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {})
    })
    options.onAuthorizeUrl?.(authorizeUrl)
    const { code } = await Promise.race([
      listener.waitForCode(),
      openAuthorizePage(authorizeUrl).then(
        () => listener.waitForCode(),
        (cause: unknown) => {
          throw new SignInFailure(
            cause instanceof Error ? cause.message : String(cause),
            'browser_unavailable',
            { cause }
          )
        }
      )
    ])

    const r = await requestToken(
      cfg.tokenUrl,
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: listener.redirectUri,
        client_id: cfg.clientId,
        code_verifier: codeVerifier,
        resource: cfg.resource
      })
    )
    return { tokens: toTokens(r), status: statusFromAccessToken(r.access_token) }
  } finally {
    listener.close()
  }
}

export async function refresh(
  refreshToken: string,
  options: OAuthOptions = {}
): Promise<AuthTokens> {
  const cfg = resolveConfig(options)
  const r = await requestToken(
    cfg.tokenUrl,
    new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      resource: cfg.resource
    })
  )
  return toTokens(r, refreshToken)
}

export type RevokeResult = 'revoked' | 'refused' | 'retry'

export async function revoke(
  refreshToken: string,
  clientId: string,
  revokeUrl: string = CLOUD_CONFIG.revokeUrl
): Promise<RevokeResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TOKEN_REQUEST_TIMEOUT_MS)
  try {
    const resp = await fetch(revokeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': cloudOAuthUserAgent()
      },
      body: new URLSearchParams({ token: refreshToken, client_id: clientId }).toString(),
      redirect: 'manual',
      signal: controller.signal
    })
    if (resp.ok) return 'revoked'
    if (resp.status !== 400 && resp.status !== 401) return 'retry'
    const detail = await resp.text().catch(() => '')
    return PERMANENT_REVOKE_ERRORS.has(oauthErrorOf(detail) ?? '') ? 'refused' : 'retry'
  } catch {
    return 'retry'
  } finally {
    clearTimeout(timer)
  }
}
