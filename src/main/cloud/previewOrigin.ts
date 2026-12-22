const STAGING_CLOUD_ORIGIN = 'https://stagingcloud.comfy.org'
export const STAGING_PLATFORM_API_ORIGIN = 'https://stagingplatformapi.comfy.org'
const STAGING_PLATFORM_WEB_ORIGIN = 'https://stagingplatform.comfy.org'

const CLOUD_PREVIEW_ORIGIN = /^https:\/\/(?:fe-)?pr-[1-9]\d*\.testenvs\.comfy\.org$/

export function stagingCloudPreviewOrigin(mode: string, origin: string | undefined): string | null {
  if (mode !== 'staging-preview') return null
  if (origin === STAGING_CLOUD_ORIGIN) return origin
  if (!origin || !CLOUD_PREVIEW_ORIGIN.test(origin) || URL.parse(origin)?.origin !== origin) {
    throw new Error(
      'COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN must be a Cloud PR preview HTTPS origin or the staging Cloud origin'
    )
  }
  return origin
}

export function stagingPreviewPlatformApiOrigin(
  previewOrigin: string | null,
  origin: string | undefined
): string | null {
  if (!previewOrigin) return null
  if (
    origin !== STAGING_PLATFORM_API_ORIGIN &&
    (previewOrigin === STAGING_CLOUD_ORIGIN || origin !== previewOrigin)
  ) {
    throw new Error(
      'COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN must be the staging Platform API or the pinned Cloud preview HTTPS origin'
    )
  }
  return origin
}

export function stagingPreviewPlatformWebOrigin(
  apiOrigin: string | null,
  origin: string | undefined
): string | null {
  if (!apiOrigin) return null
  if (apiOrigin === STAGING_PLATFORM_API_ORIGIN) {
    if (origin === STAGING_CLOUD_ORIGIN) return origin
    if (!origin || origin === STAGING_PLATFORM_WEB_ORIGIN) return STAGING_PLATFORM_WEB_ORIGIN
  } else if (origin === apiOrigin) {
    return origin
  }
  throw new Error(
    'COMFY_PLATFORM_WEB_BASE_URL must match the non-production Platform API environment'
  )
}

export function stagingShareBucket(
  previewOrigin: string | null,
  apiOrigin: string | null,
  bucket: string | undefined
): string | null {
  if (
    previewOrigin !== STAGING_CLOUD_ORIGIN ||
    apiOrigin !== STAGING_PLATFORM_API_ORIGIN ||
    !bucket
  )
    return null
  if (bucket.length > 63 || !/^comfy-builder-[a-z0-9]+(?:-[a-z0-9]+)*-stg$/.test(bucket))
    throw new Error('COMFY_DESKTOP_STAGING_SHARE_BUCKET must identify a staging Builder bucket')
  return bucket
}
