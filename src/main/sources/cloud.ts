import { CLOUD_LAUNCH_URL } from '../cloud/config'
import { withCloudDistributionUtm } from '../lib/cloudUrl'
import { createUrlSource } from './common/urlSource'

export const cloud = createUrlSource({
  id: 'cloud',
  labelKey: 'cloud.label',
  descKey: 'cloud.desc',
  category: 'cloud',
  defaultUrl: CLOUD_LAUNCH_URL,
  transformUrl: withCloudDistributionUtm
})
