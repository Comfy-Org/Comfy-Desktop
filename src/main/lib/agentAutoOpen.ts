import { makeOpsFlag, readPersistedFile, writePersistedEntry } from './opsFlag'

export const AGENT_AUTO_OPEN_FLAG_KEY = 'agent_auto_open'
export const AGENT_AUTO_OPEN_STATE_FILE = 'agent-auto-open.json'
export const FIRST_AUTO_OPEN_LAUNCH = 2

const flag = makeOpsFlag<boolean>({
  key: AGENT_AUTO_OPEN_FLAG_KEY,
  fallback: false,
  parse: (value) => value === true || value === 'on',
  persist: true
})

let flagOn = false
let launchNumber = 0
let grantedTo: number | undefined

function readState(): { launches: number; shown: boolean } {
  const { entries } = readPersistedFile(AGENT_AUTO_OPEN_STATE_FILE)
  const launches = entries['launches']
  return {
    launches: typeof launches === 'number' && Number.isSafeInteger(launches) ? launches : 0,
    shown: entries['shown'] === true
  }
}

function recordLaunch(): number {
  try {
    const launches = readState().launches + 1
    writePersistedEntry(AGENT_AUTO_OPEN_STATE_FILE, 'launches', launches)
    return launches
  } catch {
    return 0
  }
}

export async function initAgentAutoOpen(opts: { distinctId: string }): Promise<void> {
  launchNumber = recordLaunch()
  await flag.init(opts)
  flagOn = await flag.get()
}

export function shouldAutoOpenAgent(pageId: number): boolean {
  if (grantedTo !== undefined) return grantedTo === pageId
  if (!flagOn || launchNumber < FIRST_AUTO_OPEN_LAUNCH) return false
  try {
    if (readState().shown) return false
    writePersistedEntry(AGENT_AUTO_OPEN_STATE_FILE, 'shown', true)
  } catch {
    return false
  }
  grantedTo = pageId
  return true
}

export function _resetForTest(): void {
  flag._resetForTest()
  flagOn = false
  launchNumber = 0
  grantedTo = undefined
}
