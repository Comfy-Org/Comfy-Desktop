export interface LocalShareRequest {
  name: string
  installationId: string
  reviewId: string
  removedModels: string[]
  removedNodes: string[]
  publication?: LocalPublication
}

export interface LocalPublication {
  kind: 'share' | 'run'
  windows: boolean
  cloud?: {
    gpuClass: string
    region: 'anywhere' | 'us'
    min: number
    max: number
    keepWarmSeconds: number
    startupArgs: string[]
  }
}

export interface LocalPublicationOptions {
  gpus: {
    gpuClass: string
    label: string
    vramGb: number
    pricePerHourUsd: number
    regions: string[]
  }[]
  storagePricePerGbMonth?: number
}

export interface LocalShareStep {
  id: 'nodes' | 'models' | 'upload' | 'build' | 'deploy'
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
  publication?: Pick<LocalPublication, 'kind' | 'windows'> & { gpuClass?: string }
  releaseId?: string
  deploymentId?: string
}

export type LocalShareStartResult =
  LocalShareJob | { error: 'queue-full' } | { error: 'unsupported-model'; name: string }

export interface LocalSharing {
  options(): Promise<{ searchAvailable: boolean; publication?: LocalPublicationOptions } | null>
  list(): Promise<LocalShareJob[]>
  start(request: LocalShareRequest): Promise<LocalShareStartResult>
  approve(id: string, names: string[]): Promise<void>
  skipSearch(id: string): Promise<void>
  cancel(id: string): Promise<void>
  onChange(callback: () => void): () => void
}
