import fs from 'fs'
import path from 'path'
import { app } from 'electron'

export const AGENT_TELEMETRY_CONSENT_FILENAME = 'agent-telemetry-consent'

export function agentTelemetryConsentPath(): string {
  return path.join(app.getPath('userData'), AGENT_TELEMETRY_CONSENT_FILENAME)
}

export function writeAgentTelemetryConsent(allowed: boolean): boolean {
  let file: string
  try {
    file = agentTelemetryConsentPath()
  } catch {
    return false
  }
  const tmp = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tmp, allowed ? 'on\n' : 'off\n')
    fs.renameSync(tmp, file)
    return true
  } catch {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {}
    if (!allowed) {
      try {
        fs.writeFileSync(file, 'off\n')
        return true
      } catch {}
      try {
        fs.rmSync(file, { force: true })
      } catch {}
    }
    return false
  }
}
