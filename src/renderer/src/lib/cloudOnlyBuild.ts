import type { DevPlatformBuild } from '../types/ipc'

const CLOUD_ARTIFACT_OS = 'linux'

export function isCloudOnlyBuild(build: DevPlatformBuild): boolean {
  const targetOs = build.targetOs ?? []
  return (
    build.state !== 'installable' &&
    targetOs.length > 0 &&
    targetOs.every((os) => os === CLOUD_ARTIFACT_OS)
  )
}
