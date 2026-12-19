export const HOSTED_WORKSPACE_CHANNELS = {
  openBilling: 'pre-comfyui:open-billing',
  sessionToken: 'pre-comfyui:session-token',
  version: 'pre-comfyui:version',
  listBuilds: 'pre-comfyui:list-builds',
  openBuild: 'pre-comfyui:open-build',
  panelReady: 'pre-comfyui:panel-ready'
} as const

export interface HostedWorkspaceBuild {
  id: string
  name: string
}

export interface ComfyDesktopHost {
  openBilling(page: 'billing' | 'plans', workspaceId: string): Promise<boolean>
  sessionToken(): Promise<string | null>
  version(): Promise<string>
  builds: { list(): Promise<HostedWorkspaceBuild[]>; open?(id: string): Promise<boolean> }
  panelReady(): Promise<void>
}
