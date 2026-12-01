export const HOSTED_HOME_URL_ENV = 'COMFY_PRE_COMFYUI_URL'
export const HOSTED_HOME_PARTITION = 'persist:pre-comfyui'
export const HOSTED_HOME_READY_DEADLINE_MS = 10_000

const PLATFORM_HOSTS: ReadonlySet<string> = new Set([
  'app.comfy.org',
  'platform.comfy.org',
  'stagingplatform.comfy.org',
  'testplatform.comfy.org',
  'comfy-platform-poc.comfy.org'
])
const PLATFORM_PREVIEW_HOST = /^platform-[a-z0-9-]+-comfyui\.vercel\.app$/
const SIGN_IN_HOST = /^(?:[a-z0-9-]+\.cloudflareaccess\.com|accounts\.google\.com)$/
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export function isAllowedHostedUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') {
    return PLATFORM_HOSTS.has(parsed.hostname) || PLATFORM_PREVIEW_HOST.test(parsed.hostname)
  }
  return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)
}

export function isSignInUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && SIGN_IN_HOST.test(parsed.hostname)
  } catch {
    return false
  }
}

export function apiVersionSupported(reported: unknown, supported: number): boolean {
  const version = reported === undefined ? 1 : reported
  return Number.isInteger(version) && (version as number) >= 1 && (version as number) <= supported
}

export function hostedHomeUrl(env: Record<string, string | undefined>): string | null {
  const url = env[HOSTED_HOME_URL_ENV]?.trim()
  return url && isAllowedHostedUrl(url) ? url : null
}

export type HostedHomeRefusal = 'unknown-sender' | 'subframe' | 'origin'

export function refusalFor(sender: {
  isHostedView: boolean
  isMainFrame: boolean
  frameUrl: string | undefined
  allowedOrigin: string
}): HostedHomeRefusal | null {
  if (!sender.isHostedView) return 'unknown-sender'
  if (!sender.isMainFrame) return 'subframe'
  return sender.frameUrl !== undefined && originOf(sender.frameUrl) === sender.allowedOrigin
    ? null
    : 'origin'
}

export function shouldShowHostedHome(state: {
  ready: boolean
  failed: boolean
  signingIn: boolean
}): boolean {
  return (state.ready || state.signingIn) && !state.failed
}
