export interface ComfyDesktopHostBuild {
  id: string
  name: string
  sourceCategory: string
  sourceLabel: string
  version?: string
  listPreview?: string
  statusTag?: { label: string; style: string }
  lastLaunchedAt?: number
  lastStoppedAt?: number
}

export type ComfyDesktopHostPage = 'workflows' | 'apps' | 'assets' | 'chooser'

export interface ComfyDesktopHost {
  version(): Promise<string>
  builds: { list(): Promise<ComfyDesktopHostBuild[]> }
  panelReady(): void
  openPage(page: ComfyDesktopHostPage): void
}

export const COMFY_DESKTOP_HOST_CHANNELS = {
  version: 'pre-comfyui:version',
  buildsList: 'pre-comfyui:builds-list',
  panelReady: 'pre-comfyui:panel-ready',
  openPage: 'pre-comfyui:open-page'
} as const
