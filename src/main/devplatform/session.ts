import { BUILDER_BASE_URL, DEPLOY_BASE_URL } from './config'
import { CloudSession } from '../cloud'
import { ComfyBuilderClient } from '../comfybuilder'
import { ComfyDeployClient } from '../comfydeploy/client'
import type { TokenProvider } from '../comfybuilder'

let session: CloudSession | null = null
let client: ComfyBuilderClient | null = null
let deployClient: ComfyDeployClient | null = null
let unauthorizedHandler: (() => void) | null = null

export function getCloudSession(): CloudSession {
  if (!session) {
    session = new CloudSession()
    session.setSignedOutHandler(() => unauthorizedHandler?.())
  }
  return session
}

function tokenProvider(): TokenProvider {
  return getCloudSession().asTokenProvider(() => unauthorizedHandler?.())
}

export function getBuilderClient(): ComfyBuilderClient {
  if (!client) client = new ComfyBuilderClient({ baseUrl: BUILDER_BASE_URL, auth: tokenProvider() })
  return client
}

export function getDeployClient(): ComfyDeployClient {
  if (!deployClient) {
    deployClient = new ComfyDeployClient({ baseUrl: DEPLOY_BASE_URL, auth: tokenProvider() })
  }
  return deployClient
}

export function rejectAccessToken(accessToken: string): void {
  tokenProvider().onUnauthorized?.(accessToken)
}

export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler
}

export function _resetForTest(): void {
  session = null
  client = null
  deployClient = null
  unauthorizedHandler = null
}
