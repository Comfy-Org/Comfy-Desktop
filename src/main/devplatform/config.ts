import { STAGING_CLOUD_PREVIEW_ORIGIN } from '../cloud/config'

const PROD_BUILDER_BASE_URL = 'https://platformapi.comfy.org/builder'
const PROD_PLATFORM_WEB_BASE_URL = 'https://platform.comfy.org'
const PROD_DEPLOY_BASE_URL = 'https://platformapi.comfy.org/deploy'
const PROD_CLOUD_WEB_BASE_URL = 'https://cloud.comfy.org'

const previewPlatformApiOrigin =
  typeof __STAGING_PREVIEW_PLATFORM_API_ORIGIN__ === 'undefined'
    ? null
    : __STAGING_PREVIEW_PLATFORM_API_ORIGIN__

export const BUILDER_BASE_URL = previewPlatformApiOrigin
  ? `${previewPlatformApiOrigin}/builder`
  : process.env.COMFY_BUILDER_BASE_URL || PROD_BUILDER_BASE_URL

export const DEPLOY_BASE_URL = previewPlatformApiOrigin
  ? `${previewPlatformApiOrigin}/deploy`
  : process.env.COMFY_DEPLOY_BASE_URL || PROD_DEPLOY_BASE_URL

export const CLOUD_WEB_BASE_URL =
  STAGING_CLOUD_PREVIEW_ORIGIN ?? (process.env.COMFY_CLOUD_WEB_BASE_URL || PROD_CLOUD_WEB_BASE_URL)

const previewPlatformWebOrigin =
  typeof __STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__ === 'undefined'
    ? null
    : __STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__

export const PLATFORM_WEB_BASE_URL =
  previewPlatformWebOrigin ??
  (process.env.COMFY_PLATFORM_WEB_BASE_URL || PROD_PLATFORM_WEB_BASE_URL)

export {
  PLATFORM_SETTINGS_PATHS,
  type PlatformSettingsPage
} from '@comfyorg/desktop-host-contract/src/shared/platformSettings'
