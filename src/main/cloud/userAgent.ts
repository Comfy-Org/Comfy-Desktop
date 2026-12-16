import { app } from 'electron'

export const DESKTOP_USER_AGENT_PRODUCT = 'ComfyUI-Desktop'

export function cloudOAuthUserAgent(): string {
  return `${DESKTOP_USER_AGENT_PRODUCT}/${app.getVersion()}`
}
