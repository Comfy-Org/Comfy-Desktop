import { isLocalInstall } from '../../host/localInstall'
import { findEntryByComfySender } from '../../host/registry'
import * as installations from '../../installations'
import * as settings from '../../settings'
import { ensureLocalMcpTools } from '../localMcpTools'
import type { LocalMcpTools } from '../localMcpTools'
import { handleBridge } from './comfyBridge'

export function registerLocalMcpHandlers(): void {
  handleBridge<[], LocalMcpTools | null>('desktop2-get-local-mcp-tools', null, async (event) => {
    const entry = findEntryByComfySender(event.sender)
    if (!isLocalInstall(entry)) return null
    const installation = await installations.get(entry.installationId)
    if (!installation) return null
    return ensureLocalMcpTools(installation, settings.getMirrorConfig())
  })
}
