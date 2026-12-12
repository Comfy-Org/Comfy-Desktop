import { STAGING_CLOUD_PREVIEW_ORIGIN } from '../cloud/config'

const TRUSTED_CLOUD_HOSTS = new Set([
  'cloud.comfy.org',
  'stagingcloud.comfy.org',
  'testcloud.comfy.org'
])

export function isTrustedCloudUrl(value: string): boolean {
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase()
    const isTestingCloudPreview =
      hostname !== 'testingcloud.comfy.org' && hostname.endsWith('.testingcloud.comfy.org')
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.port === '' &&
      (TRUSTED_CLOUD_HOSTS.has(hostname) || isTestingCloudPreview)
    )
  } catch {
    return false
  }
}

export function isCloudHandoffUrl(value: string): boolean {
  if (isTrustedCloudUrl(value)) return true
  const url = URL.parse(value)
  return (
    STAGING_CLOUD_PREVIEW_ORIGIN !== null &&
    url !== null &&
    url.protocol === 'https:' &&
    url.origin === STAGING_CLOUD_PREVIEW_ORIGIN &&
    url.username === '' &&
    url.password === ''
  )
}
