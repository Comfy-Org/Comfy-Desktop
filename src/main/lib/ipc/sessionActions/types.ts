import type { InstallationRecord } from '../shared'
import type {
  BlockingSession,
  NvidiaDriverLaunchHint
} from '@comfyorg/desktop-host-contract/src/types/ipc'

export interface ActionContext {
  event: Pick<Electron.IpcMainInvokeEvent, 'sender'>
  installationId: string
  sessionId?: string
  inst: InstallationRecord
  actionData?: Record<string, unknown>
}

export interface ActionResult {
  ok: boolean
  message?: string
  navigate?: string
  running?: boolean
  cancelled?: boolean
  mode?: string
  port?: number
  url?: string
  cloudDeploymentId?: string
  portConflict?: Record<string, unknown>
  newInstallationId?: string
  blockingSessions?: BlockingSession[]
  nvidiaDriverHint?: NvidiaDriverLaunchHint
}
