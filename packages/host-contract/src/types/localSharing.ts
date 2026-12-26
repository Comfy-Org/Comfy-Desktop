import type { DevPlatformCloudBuildStatus } from './ipc'

export interface LocalBuildRevision {
  buildId: string
  workspaceId: string
  name: string
  updatedAt: string
}

export interface LocalShareRequest {
  existingBuild?: LocalBuildRevision & { targets: ('linux' | 'windows')[] }
  name: string
  installationId: string
  reviewId: string
  removedModels: string[]
  removedNodes: string[]
  publication?: LocalPublication
}

export interface LocalPublication {
  startCloudWhenLinuxReady?: true
  kind: 'share' | 'run'
  windows: boolean
  cloud?: {
    gpuClass: string
    region: string
    min: number
    max: number
    keepWarmSeconds: number
    startupArgs: string[]
  }
}

export interface LocalPublicationOptions {
  supportsIndependentTargets?: true
  gpus: {
    gpuClass: string
    label: string
    vramGb: number
    hourlyUsdByRegion: Record<string, number>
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

export type LocalShareLimit = 'builds' | 'versions' | 'deployments'

export type LocalShareLimits = Partial<Record<LocalShareLimit, { max: number; used: number }>>

export interface LocalShareOccupantDeployment {
  id: string
  name: string
  status: DevPlatformCloudBuildStatus
}

export interface LocalShareOccupants {
  builds: {
    id: string
    name: string
    versions: number
    deployments: LocalShareOccupantDeployment[]
  }[]
  versions: {
    id: string
    name: string
    version: number
    deployments: LocalShareOccupantDeployment[]
  }[]
  deployments: (LocalShareOccupantDeployment & { buildName: string; version?: number })[]
}

export interface LocalShareRoom {
  limits(): Promise<LocalShareLimits>
  list<K extends LocalShareLimit>(limit: K): Promise<LocalShareOccupants[K]>
  remove(limit: LocalShareLimit, id: string, deploymentIds: string[]): Promise<void>
  resume(jobId: string): Promise<void>
}

export type LocalShareFailure =
  | { kind: 'refused'; models?: string[]; detail?: string }
  | { kind: 'build' }
  | { kind: 'deployment'; detail?: string }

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
  destinations?: {
    windows: 'building' | 'ready' | 'failed'
    cloud: 'building' | 'deploying' | 'ready' | 'failed'
  }
  destinationProgress?: { windows: number; cloud: number }
  limit?: LocalShareLimit
  versionConflict?: 'stale' | 'already-published'
  failure?: LocalShareFailure
  waitingForConnection?: boolean
  minutesLeft?: number
}

export type LocalShareStartResult =
  LocalShareJob | { error: 'queue-full' } | { error: 'unsupported-model'; name: string }

export interface LocalSharing {
  options(): Promise<{ searchAvailable: boolean; publication?: LocalPublicationOptions } | null>
  list(): Promise<LocalShareJob[]>
  existingBuilds?(): Promise<LocalBuildRevision[]>
  takenNames?(): Promise<string[]>
  start(request: LocalShareRequest): Promise<LocalShareStartResult>
  approve(id: string, names: string[]): Promise<void>
  skipSearch(id: string): Promise<void>
  retryWindows?(id: string): Promise<void>
  cancel(id: string): Promise<void>
  onChange(callback: (versionDeletedJobId?: string) => void): () => void
  room?: LocalShareRoom
}
