import type {
  LocalShareJob,
  LocalShareStep
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { TYPICAL_BUILD_MS } from './shareProgress'

const MINUTE_MS = 60_000
const TYPICAL_DEPLOY_MS = 3 * MINUTE_MS
const SPEED_SAMPLE_MS = 5000

function sum(parts: (number | undefined)[]): number | undefined {
  let total = 0
  for (const part of parts) {
    if (part === undefined) return undefined
    total += part
  }
  return total
}

function inMinutes(left: number | undefined): number | undefined {
  return left === undefined ? undefined : Math.max(1, Math.ceil(left / MINUTE_MS))
}

type Clock = LocalShareStep['id'] | keyof Destinations
type Destinations = NonNullable<LocalShareJob['destinations']>

const NOTHING_READY: Destinations = { windows: 'building', cloud: 'building' }

export function shareTimeLeft(cloudStartsEarly = false) {
  const starts = new Map<Clock, { at: number; done: number }>()

  function uploadLeft({ done, total }: LocalShareStep, now: number): number | undefined {
    const start = starts.get('upload')!
    const elapsed = now - start.at
    const sent = done - start.done
    if (elapsed < SPEED_SAMPLE_MS || sent <= 0) return undefined
    return ((total - done) * elapsed) / sent
  }

  function typicalLeft(id: Clock, typical: number, now: number): number | undefined {
    const left = typical - (now - (starts.get(id)?.at ?? now))
    return left > 0 ? left : undefined
  }

  function startOnce(id: Clock, now: number, done = 0): void {
    if (!starts.has(id)) starts.set(id, { at: now, done })
  }

  function destinationsLeft({ windows, cloud }: Destinations, now: number): number | undefined {
    const deployLeft = typicalLeft('deploy', TYPICAL_DEPLOY_MS, now)
    const windowsLeft =
      windows === 'building' ? typicalLeft('windows', TYPICAL_BUILD_MS.windows, now) : 0
    let cloudLeft: number | undefined = 0
    if (cloud === 'deploying') cloudLeft = deployLeft
    if (cloud === 'building')
      cloudLeft = sum([typicalLeft('cloud', TYPICAL_BUILD_MS.linux, now), deployLeft])
    if (windowsLeft === undefined || cloudLeft === undefined) return undefined
    return Math.max(windowsLeft, cloudLeft)
  }

  function startDestinations({ windows, cloud }: Destinations, now: number): void {
    if (windows === 'building') startOnce('windows', now)
    else starts.delete('windows')
    if (cloud === 'building') startOnce('cloud', now)
    if (cloud === 'deploying') startOnce('deploy', now)
  }

  return (job: LocalShareJob, now = Date.now()): number | undefined => {
    const { phase, publication, steps, destinations } = job
    const offlineBeforeBuild = job.waitingForConnection && !job.releaseId
    const buildsWhileWaitingForRoom = job.limit && job.releaseId && destinations
    if (buildsWhileWaitingForRoom) {
      startDestinations(destinations, now)
      starts.delete('deploy')
      return undefined
    }
    if (phase !== 'after' || !publication || offlineBeforeBuild) {
      starts.clear()
      return undefined
    }
    if (destinations) {
      startDestinations(destinations, now)
      return inMinutes(destinationsLeft(destinations, now))
    }
    const running = steps.find(({ state }) => state === 'running')
    if (!running) return job.minutesLeft
    startOnce(running.id, now, running.done)

    const parts: (number | undefined)[] = []
    if (running.id === 'upload') parts.push(uploadLeft(running, now))
    if (cloudStartsEarly) return inMinutes(sum([...parts, destinationsLeft(NOTHING_READY, now)]))
    if (running.id !== 'deploy')
      parts.push(
        typicalLeft('build', TYPICAL_BUILD_MS[publication.windows ? 'windows' : 'linux'], now)
      )
    if (publication.gpuClass) parts.push(typicalLeft('deploy', TYPICAL_DEPLOY_MS, now))

    return inMinutes(sum(parts))
  }
}
