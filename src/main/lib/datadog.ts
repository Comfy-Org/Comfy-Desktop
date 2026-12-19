import type * as Datadog from '@datadog/electron-sdk'

type BuildConfig = Pick<
  Datadog.InitConfiguration,
  'applicationId' | 'clientToken' | 'site' | 'env' | 'service' | 'version'
>
declare const __DESKTOP_DATADOG__: BuildConfig | null

interface DesktopConfig {
  isPackaged: boolean
  production: boolean
  installationId: string
  appVersion: string
}

let consent: 'granted' | 'not-granted' = 'not-granted'
let active: { sdk: typeof Datadog; installationId: string } | undefined

export function setDatadogConsent(granted: boolean): void {
  consent = granted ? 'granted' : 'not-granted'
  if (!active) return
  const { sdk, installationId } = active
  sdk.setTrackingConsent(consent)
  if (granted) sdk.setUserInfo({ id: installationId })
  else sdk.clearUserInfo()
}

const keepNativeCrashes: Datadog.RumBeforeSend = (event) => {
  if (event.execution_context) event.execution_context.name = event.execution_context.type
  if (event.view) {
    event.view.url = 'electron://desktop'
    event.view.name = 'Desktop'
    event.view.referrer = ''
  }
  if (event.type === 'error' && event.error.is_crash) {
    const crashedRelease = event.context?.desktop_release
    if (typeof crashedRelease === 'string') event.version = crashedRelease
    return true
  }
  return event.type === 'view' || event.type === 'execution_context'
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
  try {
    const sdk = await import('@datadog/electron-sdk')
    const initialized = await sdk.init({
      ...config,
      trackingConsent: consent,
      allowedRendererHosts: [],
      traceSampleRate: 0,
      logsSampleRate: 0,
      telemetrySampleRate: 0,
      beforeSendRum: keepNativeCrashes
    })
    if (!initialized) return
    active = { sdk, installationId: desktop.installationId }
    sdk.setGlobalContext({
      product_version: desktop.appVersion,
      desktop_release: config.version,
      telemetry_origin: 'desktop_main'
    })
    setDatadogConsent(consent === 'granted')
  } catch {
    console.warn('Could not initialize Datadog crash reporting')
  }
}
