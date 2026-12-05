import type { Installation } from '../types/ipc'

type Translate = (key: string, params?: Record<string, unknown>) => string

export function isFirstInstallRunning(build: Installation, progressKind?: string): boolean {
  return build.status === 'installing' || progressKind === 'install'
}

export function getsNewerComfyOnInstall(build: Installation): boolean {
  return build.autoUpdateComfyUI === true
}

export function installTargetTag(build: Installation): string | undefined {
  const tag = build.comfyVersionTag
  return getsNewerComfyOnInstall(build) && typeof tag === 'string' && tag ? tag : undefined
}

export function installTargetLabel(build: Installation, t: Translate): string | null {
  if (!getsNewerComfyOnInstall(build)) return null
  const tag = installTargetTag(build)
  return tag ? t('home.buildGettingVersion', { version: tag }) : t('home.buildGettingLatest')
}

export function versionWhileInstalling(
  build: Installation,
  installing: boolean,
  t: Translate
): string | undefined {
  if (!installing) return build.version
  return installTargetLabel(build, t) ?? build.version
}
