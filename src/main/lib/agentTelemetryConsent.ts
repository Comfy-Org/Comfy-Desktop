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

const WITHDRAWAL_RETRY_MS = 1000
const WITHDRAWAL_ATTEMPTS = 5
let consentGeneration = 0

export function recordAgentTelemetryConsent(allowed: boolean): void {
  const generation = ++consentGeneration
  const attempt = (left: number): void => {
    if (generation !== consentGeneration) return
    if (writeAgentTelemetryConsent(allowed) || allowed) return
    console.warn(
      `Agent telemetry: could not record the opt-out for running agents (${left - 1} retries left)`
    )
    if (left > 1) setTimeout(() => attempt(left - 1), WITHDRAWAL_RETRY_MS).unref?.()
  }
  attempt(WITHDRAWAL_ATTEMPTS)
}
