export const HOSTED_WORKSPACE_CHANNELS = {
  openBilling: 'pre-comfyui:open-billing',
  sessionToken: 'pre-comfyui:session-token',
  version: 'pre-comfyui:version',
  listBuilds: 'pre-comfyui:list-builds',
  openBuild: 'pre-comfyui:open-build',
  action: 'pre-comfyui:action',
  buildsChanged: 'pre-comfyui:builds-changed',
  offline: 'pre-comfyui:offline',
  account: 'pre-comfyui:account',
  panelReady: 'pre-comfyui:panel-ready'
} as const

export interface HostedWorkspaceBuild {
  id: string
  name: string
  state?: 'running' | 'starting' | 'stopping' | 'ready'
  workspaceId?: string
}

export type DesktopHomeAction =
  | { page: 'assets' | 'chooser' | 'new-install' | 'settings' | 'search' | 'sign-in' | 'sign-out' }
  | { page: 'template' | 'stop' | 'build'; id: string }

export interface DesktopHomeAccount {
  signedIn: boolean
  workspaceId?: string
}

export interface ComfyDesktopHost {
  openBilling(page: 'billing' | 'plans', workspaceId: string): Promise<boolean>
  sessionToken(): Promise<string | null>
  version(): Promise<string>
  account?(): Promise<DesktopHomeAccount>
  showDesktop?(action: DesktopHomeAction): Promise<boolean>
  builds: {
    list(): Promise<HostedWorkspaceBuild[]>
    open?(id: string): Promise<boolean>
    onChanged?(callback: () => void): () => void
  }
  panelReady(): Promise<void>
}
