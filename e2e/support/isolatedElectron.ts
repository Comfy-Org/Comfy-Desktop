import { createHash } from 'node:crypto'
import path from 'node:path'
import process from 'node:process'

export function isolatedElectronLaunch(
  homeDir: string,
  args: string[],
  platform = process.platform
) {
  const inheritedEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )

  const env: Record<string, string> = {
    ...inheritedEnv,
    HOME: homeDir,
    USERPROFILE: homeDir,
    XDG_CONFIG_HOME: path.join(homeDir, '.config'),
    XDG_CACHE_HOME: path.join(homeDir, '.cache'),
    XDG_DATA_HOME: path.join(homeDir, '.local', 'share'),
    XDG_STATE_HOME: path.join(homeDir, '.local', 'state')
  }

  delete env['ELECTRON_RENDERER_URL']

  const issuer = env.COMFY_CLOUD_ISSUER
  if (issuer?.startsWith('http://127.0.0.1:') && issuer === env.COMFY_BUILDER_BASE_URL) {
    env.COMFY_DEPLOY_BASE_URL ||= issuer
  }

  if (platform === 'win32') {
    env['APPDATA'] = path.join(homeDir, 'AppData', 'Roaming')
    env['LOCALAPPDATA'] = path.join(homeDir, 'AppData', 'Local')
  }

  if (platform === 'darwin') {
    env['CFFIXED_USER_HOME'] = homeDir
    return { env, args: ['--use-mock-keychain', ...args] }
  }

  return { env, args }
}

const stagingProjectFingerprint = 'c5e5ffb3a84636cc48af72220da0bcb33db002dde38642f883d492c8dd88ea05'

export function stagingTelemetryLaunch(
  home: string,
  project: { id: number; name: string; api_token: string }
) {
  const fingerprint = createHash('sha256')
    .update(`${project.id}:${project.api_token}`)
    .digest('hex')
  if (fingerprint !== stagingProjectFingerprint || !/\bstaging\b/i.test(project.name)) {
    throw new Error('Expected the pinned staging PostHog project and ingestion token')
  }
  const { args, env } = isolatedElectronLaunch(home, [
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
  ])
  delete env.POSTHOG_PERSONAL_API_KEY
  delete env.E2E
  delete env.COMFY_DESKTOP_POSTHOG_HOST
  env.COMFY_CLOUD_ISSUER = 'https://stagingcloud.comfy.org'
  env.COMFY_CLOUD_WEB_BASE_URL = env.COMFY_CLOUD_ISSUER
  env.COMFY_PLATFORM_WEB_BASE_URL = 'https://stagingplatform.comfy.org'
  env.COMFY_BUILDER_BASE_URL = 'https://stagingplatformapi.comfy.org/builder'
  env.COMFY_DEPLOY_BASE_URL = 'https://stagingplatformapi.comfy.org/deploy'
  env.COMFY_DESKTOP_POSTHOG_API_KEY = project.api_token
  return { args, env }
}
