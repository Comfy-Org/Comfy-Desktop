import type {
  LocalShareFailure,
  LocalShareJob
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { DraftModel } from './deployModels'

const DETAIL_LIMIT = 300
const REQUEST_TIMEOUT = 408

export class ShareStageError extends Error {
  override name = 'ShareStageError'
  constructor(readonly stage: 'build' | 'deployment') {
    super(`The ${stage} failed.`)
  }
}

function withDetail(detail?: string): { detail?: string } {
  const text = detail?.trim().slice(0, DETAIL_LIMIT)
  return text ? { detail: text } : {}
}

function isRefusal(error: unknown): error is ComfyBuilderApiError {
  return (
    error instanceof ComfyBuilderApiError &&
    error.status !== undefined &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== REQUEST_TIMEOUT
  )
}

function refusedModels({ invalid = [] }: ComfyBuilderApiError, models: DraftModel[]): string[] {
  const names = invalid.flatMap(({ field }) => {
    const index = /^models\[(\d+)\]/.exec(field)?.[1]
    const model = index
      ? models[Number(index)]
      : models.find((item) => 'blobId' in item && field === `blob:${item.blobId}`)
    return model?.filename ?? []
  })
  return [...new Set(names)]
}

export function shareFailure(
  error: unknown,
  { steps, releaseId, deploymentId }: LocalShareJob,
  models: DraftModel[]
): LocalShareFailure | undefined {
  if (error instanceof ShareStageError) return { kind: error.stage }
  const refusal = error instanceof Error && error.cause ? error.cause : error
  if (!isRefusal(refusal)) return undefined
  const deploying = steps.some((step) => step.id === 'deploy')
  if (deploying)
    return deploymentId ? undefined : { kind: 'deployment', ...withDetail(refusal.detail) }
  if (releaseId) return undefined
  const names = refusedModels(refusal, models)
  if (names.length) return { kind: 'refused', models: names }
  const [first] = refusal.invalid ?? []
  return {
    kind: 'refused',
    ...withDetail(first ? `${first.field}: ${first.reason}` : refusal.detail)
  }
}
