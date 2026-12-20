const DEFAULT_ISSUER = 'https://cloud.comfy.org'
const DEFAULT_CLIENT_ID = 'comfy-desktop'

export const CLOUD_REFRESH_TOKEN_LIFETIME_MS = 720 * 60 * 60_000

export const WORKSPACE_MINT_SCOPE = 'comfy-cloud:workspace-token:mint'

export const PARTNER_NODE_MINT_SCOPE = 'comfy-cloud:jobs:write'

export const BILLING_WRITE_SCOPE = 'comfy-cloud:billing:write'

export const WEB_SESSION_SCOPE = 'comfy-cloud:web-session:mint'

export const STAGING_CLOUD_PREVIEW_ORIGIN =
  typeof __STAGING_CLOUD_PREVIEW_ORIGIN__ === 'undefined' ? null : __STAGING_CLOUD_PREVIEW_ORIGIN__

export const STAGING_CLOUD_PREVIEW_URL = STAGING_CLOUD_PREVIEW_ORIGIN
  ? `${STAGING_CLOUD_PREVIEW_ORIGIN}/`
  : null

export const CLOUD_LAUNCH_URL = STAGING_CLOUD_PREVIEW_URL ?? `${DEFAULT_ISSUER}/`

export const CLOUD_ISSUER =
  STAGING_CLOUD_PREVIEW_ORIGIN ?? (process.env.COMFY_CLOUD_ISSUER || DEFAULT_ISSUER)

export function revokeUrlOf(issuer: string): string {
  return `${issuer}/oauth/revoke`
}

export const CLOUD_CONFIG = {
  issuer: CLOUD_ISSUER,
  authorizeUrl: `${CLOUD_ISSUER}/oauth/authorize`,
  tokenUrl: `${CLOUD_ISSUER}/oauth/token`,
  revokeUrl: revokeUrlOf(CLOUD_ISSUER),
  jwksUrl: `${CLOUD_ISSUER}/.well-known/jwks.json`,
  apiBase: `${CLOUD_ISSUER}/api`,
  clientId: process.env.COMFY_CLOUD_CLIENT_ID || DEFAULT_CLIENT_ID,
  scope: `comfy-cloud:user:read ${PARTNER_NODE_MINT_SCOPE} ${WORKSPACE_MINT_SCOPE} ${BILLING_WRITE_SCOPE} ${WEB_SESSION_SCOPE}`,
  resource: `${CLOUD_ISSUER}/api`,
  audience: 'comfy-cloud'
} as const

export function cloudEnvironment(issuer: string): 'prod' | 'staging' | 'test' | undefined {
  switch (URL.parse(issuer)?.origin) {
    case DEFAULT_ISSUER:
      return 'prod'
    case 'https://stagingcloud.comfy.org':
      return 'staging'
    case 'https://testcloud.comfy.org':
      return 'test'
  }
}
