import { Buffer } from 'node:buffer'

import { PARTNER_NODE_MINT_SCOPE, WEB_SESSION_SCOPE, WORKSPACE_MINT_SCOPE } from './config'
import type { AuthStatus } from './types'

interface AccessTokenClaims {
  sub?: string
  email?: string
  name?: unknown
  workspace_id?: string
  workspace_type?: string
  role?: string
  scope?: string
  sign_in_provider?: string
  fam?: unknown
  iat?: unknown
  exp?: unknown
}

function decodeJwtPayload(token: string): AccessTokenClaims | null {
  const segment = token.split('.')[1]
  if (!segment) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8'))
    if (!parsed || typeof parsed !== 'object') return null
    return parsed as AccessTokenClaims
  } catch {
    return null
  }
}

export function statusFromAccessToken(accessToken: string): AuthStatus {
  const claims = decodeJwtPayload(accessToken)
  return {
    signedIn: true,
    email: claims?.email,
    workspaceId: claims?.workspace_id,
    workspaceType: claims?.workspace_type,
    role: claims?.role
  }
}

export function workspaceIdOf(accessToken: string): string | null {
  return decodeJwtPayload(accessToken)?.workspace_id ?? null
}

function holdsScope(accessToken: string, scope: string): boolean {
  const granted = decodeJwtPayload(accessToken)?.scope
  return typeof granted === 'string' && granted.split(' ').includes(scope)
}

export function canMintWorkspaceTokens(accessToken: string): boolean {
  return holdsScope(accessToken, WORKSPACE_MINT_SCOPE)
}

export function holdsPartnerNodeScope(accessToken: string): boolean {
  return holdsScope(accessToken, PARTNER_NODE_MINT_SCOPE)
}

export function holdsWebSessionScope(accessToken: string): boolean {
  return holdsScope(accessToken, WEB_SESSION_SCOPE)
}

export function isCurrentWebSessionToken(token: string): boolean {
  const { iat, exp } = decodeJwtPayload(token) ?? {}
  const now = Date.now() / 1000
  return (
    typeof iat === 'number' &&
    typeof exp === 'number' &&
    iat <= now &&
    now < exp &&
    exp - iat <= 3600
  )
}

export function lifetimeSecondsOf(accessToken: string): number | null {
  const { iat, exp } = decodeJwtPayload(accessToken) ?? {}
  if (typeof iat !== 'number' || typeof exp !== 'number') return null
  const lifetime = exp - iat
  return Number.isFinite(lifetime) ? lifetime : null
}

export function grantFamilyOf(accessToken: string): string | null {
  const fam = decodeJwtPayload(accessToken)?.fam
  return typeof fam === 'string' ? fam : null
}

export function subjectOf(accessToken: string): string | null {
  return decodeJwtPayload(accessToken)?.sub ?? null
}

export function signInProviderOf(accessToken: string): string | null {
  const provider = decodeJwtPayload(accessToken)?.sign_in_provider
  return typeof provider === 'string' ? provider : null
}

export interface TokenIdentity {
  userId: string
  email?: string
  name?: string
  workspaceId?: string
}

export function identityOf(accessToken: string): TokenIdentity | null {
  const claims = decodeJwtPayload(accessToken)
  if (!claims?.sub) return null
  const name = typeof claims.name === 'string' ? claims.name.trim() : undefined
  return {
    userId: claims.sub,
    ...(claims.email ? { email: claims.email } : {}),
    ...(name && name !== claims.email ? { name } : {}),
    ...(claims.workspace_id ? { workspaceId: claims.workspace_id } : {})
  }
}
