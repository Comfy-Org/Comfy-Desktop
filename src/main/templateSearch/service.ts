import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type {
  RunningSidecar,
  SidecarLaunch,
  SidecarProblem,
  SidecarReady,
  SidecarStart
} from './sidecar'
import { SidecarRequestError } from './sidecarClient'

export const IDLE_TRIM_MS = 2 * 60_000
export const IDLE_STOP_MS = 5 * 60_000

export interface SidecarPython {
  installationId: string
  python: string
}

export interface LocalBundle {
  dir: string
  version: string
  snapshotId?: string | null
  modelVersion?: string | null
}

export interface BundleSource {
  newest(): Promise<LocalBundle | null>
  discard(version: string): Promise<void>
  prepare(): Promise<TemplateSearchAvailability>
  prune?(): Promise<void>
}

export interface SearchServiceDeps {
  pyz: () => string | null
  isFlagEnabled?: () => Promise<boolean>
  cacheDir: string
  pythons: () => Promise<SidecarPython[]>
  isBusy: (installationId: string) => boolean
  bundles: BundleSource
  start: (launch: SidecarLaunch, signal: AbortSignal) => Promise<SidecarStart>
  post: (sidecar: RunningSidecar, body: unknown) => Promise<unknown>
  trim?: (sidecar: RunningSidecar) => Promise<void>
  onAvailability: (availability: TemplateSearchAvailability) => void
  onStartAttempt?: (attempt: StartAttempt) => void
  now?: () => number
  idleTrimMs?: number
  idleStopMs?: number
}

export interface StartAttempt {
  result: SidecarProblem | 'ready' | 'aborted'
  startMs: number
  bundleVersion: string
  snapshotId: string | null
  verified: boolean
}

interface Running {
  sidecar: RunningSidecar
  installationId: string
  bundle: LocalBundle
}

type Ensure =
  { ok: true; running: Running } | { ok: false; availability: TemplateSearchAvailability }

type Started = { ok: true; running: Running } | { ok: false; problem: SidecarProblem | 'busy' }

export type SidecarRequest = (ready: SidecarReady) => unknown

export type SidecarAnswer =
  | {
      kind: 'answer'
      body: unknown
      coldStart: boolean
      roundTripMs: number
      partnerSwitch: boolean
      snapshotId: string | null
      bundleVersion: string | null
    }
  | { kind: 'unavailable'; availability: TemplateSearchAvailability }

const UNSUPPORTED: TemplateSearchAvailability = {
  kind: 'unavailable',
  reason: 'runtime_unsupported'
}

function availabilityFor(problem: SidecarProblem): TemplateSearchAvailability {
  if (problem === 'runtime_unsupported') return UNSUPPORTED
  if (problem === 'incompatible') return { kind: 'unavailable', reason: 'update_desktop' }
  if (problem === 'bundle_invalid') return { kind: 'unavailable', reason: 'bundle_corrupt' }
  return { kind: 'unavailable', reason: 'failed' }
}

export function createSearchService(deps: SearchServiceDeps) {
  const idleStopMs = deps.idleStopMs ?? IDLE_STOP_MS
  const idleTrimMs = deps.idleTrimMs ?? Math.min(IDLE_TRIM_MS, idleStopMs)
  const now = deps.now ?? Date.now
  const unsupportedPythons = new Set<string>()
  let running: Running | null = null
  let starting: Promise<Ensure> | null = null
  let spawning: {
    installationId: string
    bundleVersion: string
    abort: AbortController
    settled: Promise<unknown>
  } | null = null
  let activeSearches = 0
  let cycleWhenIdle = false
  let idleTrimTimer: ReturnType<typeof setTimeout> | undefined
  let idleStopTimer: ReturnType<typeof setTimeout> | undefined
  let verifyNext = false
  let waitingForBuild = false
  let currentAvailability: TemplateSearchAvailability = { kind: 'idle' }

  function announce(availability: TemplateSearchAvailability): void {
    currentAvailability = availability
    deps.onAvailability(availability)
  }

  function onBundleAvailability(availability: TemplateSearchAvailability): void {
    if (running) return
    announce(availability)
  }

  function clearIdleTimers(): void {
    clearTimeout(idleTrimTimer)
    clearTimeout(idleStopTimer)
    idleTrimTimer = undefined
    idleStopTimer = undefined
  }

  function armIdleTimers(): void {
    clearIdleTimers()
    if (deps.trim && idleTrimMs > 0 && idleTrimMs < idleStopMs) {
      idleTrimTimer = setTimeout(() => {
        if (running) void deps.trim?.(running.sidecar).catch(() => {})
      }, idleTrimMs)
      idleTrimTimer.unref?.()
    }
    idleStopTimer = setTimeout(() => void stop(), idleStopMs)
    idleStopTimer.unref?.()
  }

  async function stop(): Promise<void> {
    clearIdleTimers()
    cycleWhenIdle = false
    if (spawning) {
      spawning.abort.abort()
      await spawning.settled
    }
    const current = running
    running = null
    if (current) {
      await current.sidecar.stop()
      await deps.bundles.prune?.().catch(() => {})
    }
  }

  function watchExit(current: Running): void {
    void current.sidecar.exited.then(() => {
      if (running !== current) return
      running = null
      clearIdleTimers()
      verifyNext = true
      void deps.bundles.prune?.().catch(() => {})
      announce({ kind: 'idle' })
    })
  }

  function activeBundleVersion(): string | null {
    return running?.bundle.version ?? spawning?.bundleVersion ?? null
  }

  function onBundlePromoted(newVersion: string): void {
    if (!running || running.bundle.version === newVersion) return
    if (activeSearches > 0) {
      cycleWhenIdle = true
      return
    }
    void stop().then(() => {
      if (!running) announce({ kind: 'idle' })
    })
  }

  function waitForBuild(): Ensure {
    waitingForBuild = true
    return { ok: false, availability: { kind: 'waiting_for_build' } }
  }

  async function isEnabled(): Promise<boolean> {
    if (!deps.isFlagEnabled) return deps.pyz() !== null
    return (await deps.isFlagEnabled()) && deps.pyz() !== null
  }

  async function freePythons(): Promise<SidecarPython[]> {
    return (await deps.pythons()).filter(
      (p) => !unsupportedPythons.has(p.python) && !deps.isBusy(p.installationId)
    )
  }

  function markUnsupported(python: string): void {
    unsupportedPythons.add(python)
  }

  function isUnsupported(python: string): boolean {
    return unsupportedPythons.has(python)
  }

  async function startOn(
    pyz: string,
    bundle: LocalBundle,
    candidates: SidecarPython[]
  ): Promise<Started> {
    let unsupported = false
    for (const candidate of candidates) {
      if (unsupportedPythons.has(candidate.python) || deps.isBusy(candidate.installationId)) {
        continue
      }
      const abort = new AbortController()
      const startedAt = now()
      const verify = verifyNext
      const attempt = deps.start(
        {
          python: candidate.python,
          pyz,
          dataDir: bundle.dir,
          cacheDir: deps.cacheDir,
          verify
        },
        abort.signal
      )
      spawning = {
        installationId: candidate.installationId,
        bundleVersion: bundle.version,
        abort,
        settled: attempt.catch(() => null)
      }
      const started = await attempt.finally(() => {
        spawning = null
      })
      deps.onStartAttempt?.({
        result: abort.signal.aborted ? 'aborted' : started.ok ? 'ready' : started.problem,
        startMs: Math.round(now() - startedAt),
        bundleVersion: bundle.version,
        snapshotId: bundle.snapshotId ?? null,
        verified: verify
      })
      if (abort.signal.aborted) return { ok: false, problem: 'busy' }
      if (started.ok) {
        verifyNext = false
        return {
          ok: true,
          running: {
            sidecar: started.sidecar,
            installationId: candidate.installationId,
            bundle
          }
        }
      }
      if (started.problem !== 'runtime_unsupported') return { ok: false, problem: started.problem }
      unsupportedPythons.add(candidate.python)
      unsupported = true
    }
    return { ok: false, problem: unsupported ? 'runtime_unsupported' : 'busy' }
  }

  async function launch(pyz: string): Promise<Ensure> {
    let bundle = await deps.bundles.newest()
    if (!bundle) {
      const prepared = await deps.bundles.prepare()
      bundle = await deps.bundles.newest()
      if (!bundle && (prepared.kind === 'downloading' || prepared.kind === 'unavailable')) {
        return { ok: false, availability: prepared }
      }
    }

    const allPythons = await deps.pythons()
    if (allPythons.length === 0) return { ok: false, availability: { kind: 'no_local_build' } }
    const unblocked = allPythons.filter((p) => !unsupportedPythons.has(p.python))
    if (unblocked.length === 0) return { ok: false, availability: UNSUPPORTED }
    const candidates = unblocked.filter((p) => !deps.isBusy(p.installationId))
    if (candidates.length === 0) return waitForBuild()

    if (!bundle) {
      const prepared = await deps.bundles.prepare()
      bundle = await deps.bundles.newest()
      if (!bundle) {
        return {
          ok: false,
          availability: prepared.kind === 'ready' ? { kind: 'idle' } : prepared
        }
      }
    }

    announce({ kind: 'starting' })
    let started = await startOn(pyz, bundle, candidates)
    if (!started.ok && started.problem === 'bundle_invalid') {
      await deps.bundles.discard(bundle.version)
      const fallbackBundle = await deps.bundles.newest()
      if (!fallbackBundle) {
        const nextAvailability = await deps.bundles.prepare()
        return {
          ok: false,
          availability:
            nextAvailability.kind === 'ready'
              ? { kind: 'unavailable', reason: 'bundle_corrupt' }
              : nextAvailability
        }
      }
      bundle = fallbackBundle
      started = await startOn(pyz, bundle, candidates)
    }

    if (started.ok) return { ok: true, running: started.running }
    if (started.problem === 'busy') return waitForBuild()
    if (started.problem === 'bundle_invalid') {
      await deps.bundles.discard(bundle.version)
    }
    return { ok: false, availability: availabilityFor(started.problem) }
  }

  async function ensureRunning(): Promise<Ensure> {
    const pyz = deps.pyz()
    if (!pyz || !(await isEnabled())) {
      await stop()
      announce({ kind: 'off' })
      return { ok: false, availability: { kind: 'off' } }
    }
    if (running) {
      const newestBundle = await deps.bundles.newest()
      if (newestBundle && newestBundle.version !== running.bundle.version && activeSearches === 0) {
        await stop()
      } else {
        if (newestBundle && newestBundle.version !== running.bundle.version) {
          cycleWhenIdle = true
        }
        armIdleTimers()
        return { ok: true, running }
      }
    }
    if (!starting) {
      starting = launch(pyz).finally(() => {
        starting = null
      })
    }
    const result = await starting
    if (!result.ok) {
      announce(result.availability)
      return result
    }
    if (running !== result.running) {
      if (deps.isBusy(result.running.installationId)) {
        await result.running.sidecar.stop()
        announce({ kind: 'waiting_for_build' })
        return waitForBuild()
      }
      running = result.running
      waitingForBuild = false
      watchExit(running)
      announce({
        kind: 'ready',
        snapshotId: running.sidecar.ready.catalogSnapshotId ?? running.bundle.snapshotId ?? null,
        modelVersion: running.bundle.modelVersion ?? null
      })
    }
    armIdleTimers()
    return { ok: true, running }
  }

  async function search(request: SidecarRequest): Promise<SidecarAnswer> {
    let coldStart = running === null
    for (let attempt = 0; attempt < 2; attempt++) {
      const ensured = await ensureRunning()
      if (!ensured.ok) return { kind: 'unavailable', availability: ensured.availability }
      const { sidecar, bundle } = ensured.running
      activeSearches += 1
      try {
        const postedAt = now()
        const answer = await deps.post(sidecar, request(sidecar.ready))
        armIdleTimers()
        return {
          kind: 'answer',
          body: answer,
          coldStart,
          roundTripMs: Math.round(now() - postedAt),
          partnerSwitch: sidecar.ready.partner,
          snapshotId: sidecar.ready.catalogSnapshotId ?? bundle.snapshotId ?? null,
          bundleVersion: bundle.version || sidecar.ready.bundleVersion
        }
      } catch (err) {
        if (!(err instanceof SidecarRequestError) || !err.unreachable) throw err
        coldStart = true
        if (running === ensured.running) {
          running = null
          clearIdleTimers()
          verifyNext = true
          await ensured.running.sidecar.stop()
          await deps.bundles.prune?.().catch(() => {})
        }
      } finally {
        activeSearches = Math.max(0, activeSearches - 1)
        if (activeSearches === 0 && cycleWhenIdle && running) {
          cycleWhenIdle = false
          void stop().then(() => {
            if (!running) announce({ kind: 'idle' })
          })
        }
      }
    }
    throw new Error('the search stopped answering')
  }

  async function prepare(): Promise<TemplateSearchAvailability> {
    if (!(await isEnabled())) {
      await stop()
      announce({ kind: 'off' })
      return { kind: 'off' }
    }
    if (running) {
      void deps.bundles.prepare().catch(() => {})
      if (running) {
        const readyState: TemplateSearchAvailability = {
          kind: 'ready',
          snapshotId: running.sidecar.ready.catalogSnapshotId ?? running.bundle.snapshotId ?? null,
          modelVersion: running.bundle.modelVersion ?? null
        }
        announce(readyState)
        return readyState
      }
    }
    const existingBundle = await deps.bundles.newest()
    if (!existingBundle) {
      const prepared = await deps.bundles.prepare()
      if (prepared.kind !== 'ready') {
        if (prepared.kind === 'off') {
          const allPythons = await deps.pythons()
          if (allPythons.length === 0) {
            announce({ kind: 'no_local_build' })
            return { kind: 'no_local_build' }
          }
        }
        announce(prepared)
        return prepared
      }
    }
    const allPythons = await deps.pythons()
    if (allPythons.length === 0) {
      announce({ kind: 'no_local_build' })
      return { kind: 'no_local_build' }
    }
    const unblocked = allPythons.filter((p) => !unsupportedPythons.has(p.python))
    if (unblocked.length === 0) {
      announce(UNSUPPORTED)
      return UNSUPPORTED
    }
    const prepared = await deps.bundles.prepare()
    if (prepared.kind === 'ready') {
      const ensured = await ensureRunning()
      return ensured.ok ? currentAvailability : ensured.availability
    }
    announce(prepared)
    return prepared
  }

  async function availability(): Promise<TemplateSearchAvailability> {
    if (!(await isEnabled())) return { kind: 'off' }
    if (running) {
      return {
        kind: 'ready',
        snapshotId: running.sidecar.ready.catalogSnapshotId ?? running.bundle.snapshotId ?? null,
        modelVersion: running.bundle.modelVersion ?? null
      }
    }
    const bundle = await deps.bundles.newest()
    if (bundle) {
      return currentAvailability.kind === 'starting' ||
        currentAvailability.kind === 'waiting_for_build'
        ? currentAvailability
        : {
            kind: 'idle'
          }
    }
    return currentAvailability
  }

  async function onBuildAction(installationId: string): Promise<void> {
    if (spawning?.installationId === installationId) {
      spawning.abort.abort()
      await spawning.settled
    }
    if (running?.installationId === installationId) {
      await stop()
      announce({ kind: 'waiting_for_build' })
    }
  }

  function onBuildActionEnd(): void {
    if (!waitingForBuild) return
    waitingForBuild = false
    announce({ kind: 'idle' })
  }

  return {
    search,
    prepare,
    availability,
    stop,
    freePythons,
    markUnsupported,
    isUnsupported,
    activeBundleVersion,
    onBundleAvailability,
    onBundlePromoted,
    onBuildAction,
    onBuildActionEnd
  }
}
