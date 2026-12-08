export const HOSTED_WORKSPACE_CHANNELS = {
  version: 'pre-comfyui:version',
  listBuilds: 'pre-comfyui:list-builds',
  panelReady: 'pre-comfyui:panel-ready'
} as const

export interface HostedWorkspaceBuild {
  id: string
  name: string
}

export interface ComfyDesktopHost {
  version(): Promise<string>
  builds: { list(): Promise<HostedWorkspaceBuild[]> }
  panelReady(): Promise<void>
}
