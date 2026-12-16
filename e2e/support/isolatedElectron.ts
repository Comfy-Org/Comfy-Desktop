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
