import type * as Datadog from '@datadog/electron-sdk'
import { scrubAll } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'
import {
  ERROR_MESSAGE_MAX,
  ERROR_STACK_MAX
} from '@comfyorg/desktop-host-contract/src/shared/errorEvent'

type BuildConfig = Pick<
  Datadog.InitConfiguration,
  'applicationId' | 'clientToken' | 'site' | 'env' | 'service' | 'version'
>
declare const __DESKTOP_DATADOG__: BuildConfig | null

interface DesktopConfig {
  isPackaged: boolean
  production: boolean
  appVersion: string
  telemetryEnabled: boolean
}

let consent: 'granted' | 'not-granted' = 'not-granted'
let active: typeof Datadog | undefined

export function setDatadogConsent(granted: boolean, installationId: string | null): void {
  const next = granted ? 'granted' : 'not-granted'
  if (consent === next) return
  consent = next
  if (!active) return
  active.setTrackingConsent(consent)
  if (!granted) active.clearUserInfo()
  else if (installationId) setDatadogUser(installationId)
}

export function setDatadogUser(installationId: string): void {
  if (consent === 'granted') active?.setUserInfo({ id: installationId })
}

const beforeSendRum: Datadog.RumBeforeSend = (event, { source }) => {
  const renderer = source === 'renderer'
  if (event.execution_context) event.execution_context.name = event.execution_context.type
  if (event.view) {
    event.view.url = 'electron://desktop'
    event.view.name = 'Desktop'
    event.view.referrer = ''
  }
  if (event.type === 'action') return renderer && event.action.type === 'custom'
  if (event.type === 'vital') return renderer
  if (event.type !== 'error') return event.type === 'view' || event.type === 'execution_context'
  if (!renderer) event.context = { ...event.context, telemetry_origin: 'desktop_main' }
  if (event.error.is_crash) {
    const crashedRelease = event.context?.desktop_release
    if (typeof crashedRelease === 'string') event.version = crashedRelease
    return true
  }
  const { error } = event
  if (!renderer && (error.source_type !== 'nodejs' || error.handling !== 'unhandled')) return false
  if (error.type && scrubAll(error.type) !== error.type) return false
  error.message = scrubAll(error.message).slice(0, ERROR_MESSAGE_MAX)
  if (error.stack) error.stack = scrubAll(error.stack).slice(0, ERROR_STACK_MAX)
  return true
}

function configuration({
  isPackaged,
  production
}: DesktopConfig):
  (BuildConfig & Pick<Datadog.InitConfiguration, 'proxy' | 'uploadFrequency'>) | null {
  const build = __DESKTOP_DATADOG__
  if (!build) return null
  if (isPackaged) return production && process.env.E2E !== '1' ? build : null
  const port = Number(process.env.E2E_DATADOG_PORT)
  if (process.env.E2E !== '1' || !Number.isInteger(port) || port < 1 || port > 65535) return null
  return {
    ...build,
    env: 'test',
    clientToken: 'desktop-e2e',
    applicationId: '00000000-0000-0000-0000-000000000000',
    proxy: 'http://127.0.0.1:' + port,
    uploadFrequency: 'FREQUENT'
  }
}

export async function initDatadog(desktop: DesktopConfig): Promise<void> {
  const config = configuration(desktop)
  if (!config) return
  consent = desktop.telemetryEnabled ? 'granted' : 'not-granted'
  try {
    const sdk = await import('@datadog/electron-sdk')
    const initialConsent = consent
    const initialized = await sdk.init({
      ...config,
      trackingConsent: initialConsent,
      allowedRendererHosts: ['file://'],
      traceSampleRate: 0,
      logsSampleRate: 0,
      telemetrySampleRate: 0,
      beforeSendRum
    })
    if (!initialized) return
    active = sdk
    if (initialConsent !== consent) sdk.setTrackingConsent(consent)
    if (consent !== 'granted') sdk.clearUserInfo()
    sdk.setGlobalContext({
      product_version: desktop.appVersion,
      desktop_release: config.version
    })
  } catch {
    console.warn('Could not initialize Datadog error reporting')
  }
}
