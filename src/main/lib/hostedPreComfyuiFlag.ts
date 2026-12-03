import { makeOpsFlag } from './opsFlag'

export const HOSTED_PRE_COMFYUI_FLAG_KEY = 'desktop_hosted_pre_comfyui'

const flag = makeOpsFlag<boolean>({
  key: HOSTED_PRE_COMFYUI_FLAG_KEY,
  fallback: false,
  persist: true,
  parse: (value) => value === true || value === 'on'
})

export const initHostedPreComfyuiFlag = flag.init

export const isHostedPreComfyuiEnabled = flag.get

export const _resetForTest = flag._resetForTest
