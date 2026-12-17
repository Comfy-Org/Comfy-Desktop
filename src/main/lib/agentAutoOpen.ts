import { makeOpsFlag, readPersistedFile, writePersistedEntry } from './opsFlag'

export const AGENT_AUTO_OPEN_FLAG_KEY = 'agent_auto_open'
export const AGENT_AUTO_OPEN_STATE_FILE = 'agent-auto-open.json'
export const FIRST_AUTO_OPEN_LAUNCH = 2

export interface AgentAutoOpenPage {
  viewId: number
  installationId: string
}

const flag = makeOpsFlag<boolean>({
  key: AGENT_AUTO_OPEN_FLAG_KEY,
  fallback: false,
  parse: (value) => value === true || value === 'on',
  persist: true
})

const STRICT = true

let launchNumber = 0
let grantedTo: AgentAutoOpenPage | undefined

function readState(): { launches: number; shown: boolean } {
  const { entries } = readPersistedFile(AGENT_AUTO_OPEN_STATE_FILE, STRICT)
  const launches = entries['launches']
  return {
    launches: typeof launches === 'number' && Number.isSafeInteger(launches) ? launches : 0,
    shown: entries['shown'] === true
  }
}

function writeState(key: 'launches' | 'shown', value: number | boolean): void {
  writePersistedEntry(AGENT_AUTO_OPEN_STATE_FILE, key, value, STRICT)
}

function recordLaunch(): number {
  try {
    const launches = readState().launches + 1
    writeState('launches', launches)
    return launches
  } catch {
    return 0
  }
}

function isGrantedPage(page: AgentAutoOpenPage): boolean {
  return grantedTo?.viewId === page.viewId && grantedTo.installationId === page.installationId
}

export async function initAgentAutoOpen(opts: { distinctId: string }): Promise<void> {
  launchNumber = recordLaunch()
  await flag.init(opts)
}

export function shouldAutoOpenAgent(page: AgentAutoOpenPage): boolean {
  if (grantedTo !== undefined) return isGrantedPage(page)
  if (flag.current() !== true || launchNumber < FIRST_AUTO_OPEN_LAUNCH) return false
  try {
    if (readState().shown) return false
    writeState('shown', true)
  } catch {
    return false
  }
  grantedTo = { ...page }
  return true
}

export function _resetForTest(): void {
  flag._resetForTest()
  launchNumber = 0
  grantedTo = undefined
}
