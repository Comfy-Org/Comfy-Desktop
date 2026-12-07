import type { DevPlatformBuild } from '../types/ipc'

export function isCloudOnlyBuild(build: DevPlatformBuild): boolean {
  return (
    build.state !== 'installable' &&
    build.runsOnCloud === true &&
    (build.targetOs ?? []).length === 0
  )
}
