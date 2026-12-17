import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { hasProcessDump } from './crashDumps'
import { isPidAlive } from './processIdentity'
import type { TelemetryContext } from './telemetry'

export interface CrashWatch {
  pid: number
  startedAt: number
  dumpsDir: string
  posthog: { apiKey: string; host: string }
  properties: TelemetryContext & { launch_id: string }
}

interface CrashLogs {
  enabled: boolean
  token: string
  site: string
  service: string
  version: string
  env: string
}

declare const __DESKTOP_CRASH_LOGS__: CrashLogs

async function sendPostHogEvent(
  watch: CrashWatch,
  event: string,
  properties: TelemetryContext,
  timestamp: Date
): Promise<void> {
  const { PostHog } = await import('posthog-node')
  const client = new PostHog(watch.posthog.apiKey, {
    host: watch.posthog.host,
    requestTimeout: 5000,
    fetchRetryCount: 0
  })
  await client.captureImmediate({
    event,
    properties,
    distinctId: watch.properties.launch_id,
    timestamp
  })
}

async function sendDatadogLog(
  logs: CrashLogs,
  event: string,
  properties: TelemetryContext
): Promise<void> {
  if (!logs.enabled || !logs.token || !properties.is_packaged || properties.env !== 'prod') return
  const parts = logs.site.split('.')
  const suffix = parts.pop()
  const domain = parts.join('-') + '.' + suffix
  const url = new URL('https://browser-intake-' + domain + '/api/v2/logs')
  url.searchParams.set('dd-api-key', logs.token)
  url.searchParams.set('ddsource', 'browser')
  url.searchParams.set('dd-evp-origin', 'browser')
  url.searchParams.set('dd-request-id', randomUUID())
  url.searchParams.set('ddtags', 'env:' + logs.env + ',version:' + logs.version)
  const body = {
    ...properties,
    env: logs.env,
    service: logs.service,
    version: logs.version,
    usr: { id: properties.installation_id },
    message: event,
    status: event === EVENTS.APP.CRASHED ? 'error' : 'warn'
  }
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify(body)
  })
}

export async function reportUnexpectedExit(
  watch: CrashWatch,
  logs = __DESKTOP_CRASH_LOGS__
): Promise<void> {
  const exitedAt = Date.now()
  const { pid, startedAt, dumpsDir } = watch
  let crashed = hasProcessDump(dumpsDir, pid, startedAt)
  for (const waitMs of [100, 400, 1000]) {
    if (crashed) break
    await delay(waitMs)
    crashed = hasProcessDump(dumpsDir, pid, startedAt)
  }
  if (!crashed && isPidAlive(pid)) return
  const event = crashed ? EVENTS.APP.CRASHED : EVENTS.APP.UNCLEAN_EXIT
  const properties = {
    ...watch.properties,
    uptime_ms: Math.max(0, exitedAt - startedAt)
  }
  await Promise.allSettled([
    sendDatadogLog(logs, event, properties),
    sendPostHogEvent(watch, event, properties, new Date(exitedAt))
  ])
}
