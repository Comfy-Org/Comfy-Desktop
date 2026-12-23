import type {
  LocalShareJob,
  LocalShareStep
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { TYPICAL_BUILD_MS } from './shareProgress'

const MINUTE_MS = 60_000
const TYPICAL_DEPLOY_MS = 3 * MINUTE_MS
const SPEED_SAMPLE_MS = 5000

export function shareTimeLeft() {
  const starts = new Map<LocalShareStep['id'], { at: number; done: number }>()

  function uploadLeft({ done, total }: LocalShareStep, now: number): number | undefined {
    const start = starts.get('upload')!
    const elapsed = now - start.at
    const sent = done - start.done
    if (elapsed < SPEED_SAMPLE_MS || sent <= 0) return undefined
    return ((total - done) * elapsed) / sent
  }

  function typicalLeft(id: 'build' | 'deploy', typical: number, now: number): number | undefined {
    const left = typical - (now - (starts.get(id)?.at ?? now))
    return left > 0 ? left : undefined
  }

  return (job: LocalShareJob, now = Date.now()): number | undefined => {
    const { phase, publication, steps, destinations } = job
    const offlineBeforeBuild = job.waitingForConnection && !job.releaseId
    if (phase !== 'after' || !publication || destinations || offlineBeforeBuild) {
      starts.clear()
      return undefined
    }
    const running = steps.find(({ state }) => state === 'running')
    if (!running) return job.minutesLeft
    if (!starts.has(running.id)) starts.set(running.id, { at: now, done: running.done })

    const parts: (number | undefined)[] = []
    if (running.id === 'upload') parts.push(uploadLeft(running, now))
    if (running.id !== 'deploy')
      parts.push(
        typicalLeft('build', TYPICAL_BUILD_MS[publication.windows ? 'windows' : 'linux'], now)
      )
    if (publication.gpuClass) parts.push(typicalLeft('deploy', TYPICAL_DEPLOY_MS, now))

    let left = 0
    for (const part of parts) {
      if (part === undefined) return undefined
      left += part
    }
    return Math.max(1, Math.ceil(left / MINUTE_MS))
  }
}
