const CLOUD_PREVIEW_ORIGIN = /^https:\/\/(?:fe-)?pr-[1-9]\d*\.testenvs\.comfy\.org$/

export function stagingCloudPreviewOrigin(mode: string, origin: string | undefined): string | null {
  if (mode !== 'staging-preview') return null
  if (!origin || !CLOUD_PREVIEW_ORIGIN.test(origin) || URL.parse(origin)?.origin !== origin) {
    throw new Error('COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN must be a Cloud PR preview HTTPS origin')
  }
  return origin
}
