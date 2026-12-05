const DEFAULT_WORKSPACE_URL = 'https://app.comfy.org/workspace/'
const APPROVED_HOSTS = new Set([
  'app.comfy.org',
  'stagingplatform.comfy.org',
  'testplatform.comfy.org',
  'comfy-platform-mvp.comfy.org'
])
const PLATFORM_PREVIEW_HOST = /^platform-[a-z0-9-]+-comfyui\.vercel\.app$/

export function hostedWorkspaceUrl(env: NodeJS.ProcessEnv, isPackaged: boolean): URL | null {
  const override = env['COMFY_WORKSPACE_URL']
  if (override === undefined && env['COMFY_HOSTED_WORKSPACE'] !== '1') return null

  const url = URL.parse(override ?? DEFAULT_WORKSPACE_URL)
  if (
    !url ||
    url.pathname !== '/workspace/' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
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
