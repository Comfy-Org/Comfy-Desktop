import { STAGING_CLOUD_PREVIEW_ORIGIN } from '../cloud/config'
import { withCloudDistributionUtm } from '../lib/cloudUrl'
import { createUrlSource } from './common/urlSource'

export const cloud = createUrlSource({
  id: 'cloud',
  labelKey: 'cloud.label',
  descKey: 'cloud.desc',
  category: 'cloud',
  defaultUrl: STAGING_CLOUD_PREVIEW_ORIGIN
    ? `${STAGING_CLOUD_PREVIEW_ORIGIN}/`
    : 'https://cloud.comfy.org/',
  transformUrl: withCloudDistributionUtm
})
