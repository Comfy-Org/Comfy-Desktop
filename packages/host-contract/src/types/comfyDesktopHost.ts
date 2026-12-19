export const HOSTED_WORKSPACE_CHANNELS = {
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
  sessionToken(): Promise<string | null>
  version(): Promise<string>
  builds: { list(): Promise<HostedWorkspaceBuild[]>; open?(id: string): Promise<boolean> }
  panelReady(): Promise<void>
}
