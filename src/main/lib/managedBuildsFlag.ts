import { makeOpsFlag } from './opsFlag'

export const MANAGED_BUILDS_FLAG_KEY = 'desktop_managed_builds'

export const MANAGED_BUILDS_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

function savedTooOld(fetchedAt: number | undefined): boolean {
  return fetchedAt !== undefined && Date.now() - fetchedAt > MANAGED_BUILDS_SAVED_MAX_AGE_MS
}

const flag = makeOpsFlag<boolean>({
  key: MANAGED_BUILDS_FLAG_KEY,
  fallback: false,
  parse: (value, _payload, fetchedAt) =>
    savedTooOld(fetchedAt) ? undefined : value === true || value === 'on',
  logLabel: 'managed-builds',
  persist: true
})

let booted = false
let sessionAnswer: Promise<boolean> | undefined

export function initManagedBuildsFlag(opts: { distinctId: string; timeoutMs?: number }) {
  booted = true
  return flag.init(opts)
}

export function isManagedBuildsEnabled(): Promise<boolean> {
  if (!booted) return flag.getLive()
  sessionAnswer ??= flag.getLive()
  return sessionAnswer
}

export function _resetForTest(): void {
  booted = false
  sessionAnswer = undefined
  flag._resetForTest()
}
