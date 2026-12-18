export interface LocalShareRequest {
  name: string
  installationId: string
  reviewId: string
  removedModels: string[]
  removedNodes: string[]
}

export interface LocalShareStep {
  id: 'nodes' | 'models' | 'upload' | 'build'
  state: 'waiting' | 'running' | 'done' | 'failed'
  progress: number
  done: number
  total: number
  searching?: 'catalog' | 'fingerprint' | 'web'
  lines: {
    key: string
    text: string
    tag: string
    check?: 'git' | 'cnr' | 'file' | 'verified' | 'different' | 'unknown' | 'searching'
  }[]
}

export interface LocalShareJob {
  id: string
  name: string
  installationId: string
  sizeBytes: number
  createdAt: string
  phase: 'find' | 'ask' | 'after' | 'done' | 'failed'
  steps: LocalShareStep[]
  missingModels: { name: string; folder: string; sizeBytes: number }[]
  searchingOnline: boolean
  uploadsMissingModels: boolean
  buildId: string | null
}

export type LocalShareStartResult =
  LocalShareJob | { error: 'queue-full' } | { error: 'unsupported-model'; name: string }

export interface LocalSharing {
  options(): Promise<{ searchAvailable: boolean } | null>
  list(): Promise<LocalShareJob[]>
  start(request: LocalShareRequest): Promise<LocalShareStartResult>
  approve(id: string, names: string[]): Promise<void>
  skipSearch(id: string): Promise<void>
  cancel(id: string): Promise<void>
  onChange(callback: () => void): () => void
}
