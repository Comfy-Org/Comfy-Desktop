import { makeOpsFlag } from './opsFlag'

export const RECENT_WORKFLOWS_FLAG_KEY = 'desktop_recent_workflows'

const flag = makeOpsFlag<boolean>({
  key: RECENT_WORKFLOWS_FLAG_KEY,
  fallback: false,
  parse: (value) => value === true || value === 'on'
})

export const initRecentWorkflowsFlag = flag.init

export const isRecentWorkflowsEnabled = flag.get

export const _resetForTest = flag._resetForTest
