import { makeOpsFlag } from './opsFlag'

export const MANAGED_BUILDS_FLAG_KEY = 'desktop_managed_builds'

const flag = makeOpsFlag<boolean>({
  key: MANAGED_BUILDS_FLAG_KEY,
  fallback: false,
  parse: (value) => value === true || value === 'on',
  persist: true
})

export const initManagedBuildsFlag = flag.init

export const isManagedBuildsEnabled = flag.get

export const _resetForTest = flag._resetForTest
