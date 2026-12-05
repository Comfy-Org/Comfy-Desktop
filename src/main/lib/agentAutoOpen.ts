import fs from 'fs'
import path from 'path'
import { comfyUserDirectory } from './comfyDbLock'
import { makeOpsFlag, readPersistedFile, writePersistedEntry } from './opsFlag'

export const AGENT_AUTO_OPEN_FLAG_KEY = 'agent_auto_open'
export const AGENT_AUTO_OPEN_STATE_FILE = 'agent-auto-open.json'
export const COMPLETED_WORKFLOW_SETTING = 'Comfy.Agent.CompletedWorkflow'

const flag = makeOpsFlag<boolean>({
  key: AGENT_AUTO_OPEN_FLAG_KEY,
  fallback: false,
  parse: (value) => value === true || value === 'on'
})

let flagOn = false

function readState(): { completedWorkflow: boolean; shown: boolean } {
  const { entries } = readPersistedFile(AGENT_AUTO_OPEN_STATE_FILE, true)
  return {
    completedWorkflow: entries['completedWorkflow'] === true,
    shown: entries['shown'] === true
  }
}

export async function initAgentAutoOpen(opts: { distinctId: string }): Promise<void> {
  await flag.init(opts)
  flagOn = await flag.get()
}

export function comfySettingsFile(launch: { cwd?: string; args?: string[] }): string | null {
  if (!launch.cwd || !launch.args) return null
  const userDir = comfyUserDirectory(launch.cwd, launch.args)
  return userDir && path.join(userDir, 'default', 'comfy.settings.json')
}

async function buildCompletedWorkflow(settingsFile: string): Promise<boolean> {
  try {
    const settings: unknown = JSON.parse(await fs.promises.readFile(settingsFile, 'utf-8'))
    return (settings as Record<string, unknown> | null)?.[COMPLETED_WORKFLOW_SETTING] === true
  } catch {
    return false
  }
}

export async function recordCompletedWorkflow(settingsFile: string | null): Promise<void> {
  if (!settingsFile || !(await buildCompletedWorkflow(settingsFile))) return
  try {
    if (readState().completedWorkflow) return
    writePersistedEntry(AGENT_AUTO_OPEN_STATE_FILE, 'completedWorkflow', true, true)
  } catch (err) {
    console.warn('[agent-auto-open] could not record the completed workflow:', err)
  }
}

export function shouldAutoOpenAgent(): boolean {
  if (!flagOn) return false
  try {
    const state = readState()
    if (!state.completedWorkflow || state.shown) return false
    writePersistedEntry(AGENT_AUTO_OPEN_STATE_FILE, 'shown', true, true)
    return true
  } catch {
    return false
  }
}

export function _resetForTest(): void {
  flag._resetForTest()
  flagOn = false
}
