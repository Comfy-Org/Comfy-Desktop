const CLOUD_PREVIEW_ORIGIN = /^https:\/\/(?:fe-)?pr-[1-9]\d*\.testenvs\.comfy\.org$/

export function stagingCloudPreviewOrigin(mode: string, origin: string | undefined): string | null {
  if (mode !== 'staging-preview') return null
  if (!origin || !CLOUD_PREVIEW_ORIGIN.test(origin) || URL.parse(origin)?.origin !== origin) {
    throw new Error('COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN must be a Cloud PR preview HTTPS origin')
  }
  return origin
}

export function stagingPreviewPlatformApiOrigin(
  previewOrigin: string | null,
  origin: string | undefined
): string | null {
  if (!previewOrigin) return null
  if (origin !== 'https://stagingplatformapi.comfy.org' && origin !== previewOrigin) {
    throw new Error(
      'COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN must be the staging Platform API or the pinned Cloud preview HTTPS origin'
    )
  }
  return origin
}
