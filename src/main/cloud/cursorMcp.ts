import type { CursorConnectResult } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { CLOUD_CONFIG, CLOUD_ISSUER } from './config'

export const CURSOR_KEY_NAME = 'Cursor'
const CURSOR_SERVER_NAME = 'comfy'

export interface CursorKeySession {
  isSignedIn(): boolean
  currentSubject(): string | null
  currentWorkspaceId(): string | null
  getAccessToken(): Promise<string | null>
  rejectAccessToken(accessToken: string): void
}

export function cursorInstallLink(apiKey: string): string {
  const server = { url: `${CLOUD_ISSUER}/mcp`, headers: { 'X-API-Key': apiKey } }
  const config = encodeURIComponent(Buffer.from(JSON.stringify(server)).toString('base64'))
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${CURSOR_SERVER_NAME}&config=${config}`
}

function keyOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const key = (body as { key?: unknown }).key
  return typeof key === 'string' && key.length > 0 ? key : null
}

export class CursorConnector {
  private readonly made = new Map<string, string>()

  constructor(
    private readonly session: CursorKeySession,
    private readonly openLink: (href: string) => Promise<void>
  ) {}

  async connect(): Promise<CursorConnectResult> {
    if (!this.session.isSignedIn()) return 'signed-out'
    const apiKey = await this.keyForCurrentWorkspace()
    if (!apiKey) return 'key-failed'
    try {
      await this.openLink(cursorInstallLink(apiKey))
      return 'opened'
    } catch {
      return 'open-failed'
    }
  }

  private async keyForCurrentWorkspace(): Promise<string | null> {
    const owner = `${this.session.currentSubject()}:${this.session.currentWorkspaceId()}`
    const held = this.made.get(owner)
    if (held) return held
    const apiKey = await this.createKey().catch(() => null)
    if (apiKey) this.made.set(owner, apiKey)
    return apiKey
  }

  private async createKey(): Promise<string | null> {
    const accessToken = await this.session.getAccessToken()
    if (!accessToken) return null
    const res = await fetch(`${CLOUD_CONFIG.apiBase}/workspace/api-keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: CURSOR_KEY_NAME }),
      signal: AbortSignal.timeout(15_000)
    })
    if (res.status === 401) this.session.rejectAccessToken(accessToken)
    return res.ok ? keyOf(await res.json().catch(() => null)) : null
  }
}
