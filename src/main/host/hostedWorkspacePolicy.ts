import type { FeatureFlagValue } from '../lib/telemetry'

const DEFAULT_WORKSPACE_URL = 'https://app.comfy.org/'
const STAGING_WORKSPACE_HOST = 'stagingapp.comfy.org'
const APPROVED_HOSTS = new Set([
  'app.comfy.org',
  STAGING_WORKSPACE_HOST,
  'testplatform.comfy.org',
  'comfy-platform-mvp.comfy.org'
])
const PLATFORM_PREVIEW_HOST = /^platform-[a-z0-9-]+-comfyui\.vercel\.app$/

export function hostedWorkspaceUrl(
  env: NodeJS.ProcessEnv,
  isPackaged: boolean,
  rollout: FeatureFlagValue | undefined
): URL | null {
  const enabled = isPackaged ? rollout === true : env['COMFY_HOSTED_WORKSPACE'] === '1'
  if (!enabled) return null

  const url = URL.parse(
    isPackaged ? DEFAULT_WORKSPACE_URL : (env['COMFY_WORKSPACE_URL'] ?? DEFAULT_WORKSPACE_URL)
  )
  if (!url || url.pathname !== '/' || url.username || url.password || url.search || url.hash) {
    return null
  }
  if (
    url.protocol === 'https:' &&
    !url.port &&
    (APPROVED_HOSTS.has(url.hostname) || PLATFORM_PREVIEW_HOST.test(url.hostname))
  ) {
    return url
  }
  if (
    !isPackaged &&
    env['E2E'] === '1' &&
    url.protocol === 'http:' &&
    url.hostname === '127.0.0.1'
  ) {
    return url
  }
  return null
}

export function isHostedWorkspaceOrigin(target: string, allowedOrigin: string): boolean {
  const url = URL.parse(target)
  return (
    !!url &&
    (url.protocol === 'https:' || url.protocol === 'http:') &&
    !url.username &&
    !url.password &&
    url.origin === allowedOrigin
  )
}

export function allowsHostedSessionToken(
  origin: string,
  issuer: string,
  localTest: boolean
): boolean {
  if (issuer === 'https://cloud.comfy.org') return origin === 'https://app.comfy.org'
  if (issuer === 'https://stagingcloud.comfy.org')
    return origin === `https://${STAGING_WORKSPACE_HOST}`
  if (issuer === 'https://testcloud.comfy.org') return origin === 'https://testplatform.comfy.org'
  return (
    localTest &&
    URL.parse(issuer)?.hostname === '127.0.0.1' &&
    URL.parse(origin)?.hostname === '127.0.0.1'
  )
}
