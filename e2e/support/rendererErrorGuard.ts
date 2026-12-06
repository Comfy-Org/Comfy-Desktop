import type { BrowserContext, Request, Response, WebError } from '@playwright/test'

export interface RendererErrorExemption {
  match: RegExp
  reason: string
}

export interface RendererErrorRecord {
  message: string
  exemptedBecause?: string
}

export interface RendererErrorGuard {
  stop: () => void
  records: () => RendererErrorRecord[]
  unexpected: () => string[]
}

const GUARDED_RESOURCE_TYPES = new Set(['document', 'script', 'stylesheet'])
const ABORTED_BY_NAVIGATION_OR_CLOSE = 'net::ERR_ABORTED'

function withoutQuery(url: string): string {
  try {
    const { protocol, host, pathname } = new URL(url)
    return `${protocol}//${host}${pathname}`
  } catch {
    return url
  }
}

function appOwnedUrl(devServerOrigin: string | undefined): (url: string) => boolean {
  return (url) => {
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'file:' || parsed.origin === devServerOrigin
    } catch {
      return false
    }
  }
}

function pageUrl(error: WebError): string | null {
  const page = error.page()
  if (!page) return null
  try {
    return page.url()
  } catch {
    return null
  }
}

function errorText(error: Error): string {
  return error.stack ?? `${error.name}: ${error.message}`
}

export function guardRendererErrors(
  context: BrowserContext,
  options: { devServerOrigin?: string; exemptions?: RendererErrorExemption[] } = {}
): RendererErrorGuard {
  const isAppOwned = appOwnedUrl(options.devServerOrigin)
  const exemptions = options.exemptions ?? []
  const recorded: RendererErrorRecord[] = []

  const record = (message: string): void => {
    const exemption = exemptions.find(({ match }) => match.test(message))
    recorded.push(exemption ? { message, exemptedBecause: exemption.reason } : { message })
  }

  const onWebError = (error: WebError): void => {
    const url = pageUrl(error)
    if (url !== null && !isAppOwned(url)) return
    record(
      `uncaught error in ${url === null ? '(unknown page)' : withoutQuery(url)}: ${errorText(error.error())}`
    )
  }

  const onRequestFailed = (request: Request): void => {
    if (!GUARDED_RESOURCE_TYPES.has(request.resourceType())) return
    if (!isAppOwned(request.url())) return
    const failure = request.failure()?.errorText ?? 'unknown failure'
    if (failure === ABORTED_BY_NAVIGATION_OR_CLOSE) return
    record(`${request.resourceType()} failed to load (${failure}): ${withoutQuery(request.url())}`)
  }

  const onResponse = (response: Response): void => {
    if (response.status() < 400) return
    const request = response.request()
    if (!GUARDED_RESOURCE_TYPES.has(request.resourceType())) return
    if (!isAppOwned(response.url())) return
    record(
      `${request.resourceType()} answered ${response.status()}: ${withoutQuery(response.url())}`
    )
  }

  context.on('weberror', onWebError)
  context.on('requestfailed', onRequestFailed)
  context.on('response', onResponse)

  return {
    stop: () => {
      context.off('weberror', onWebError)
      context.off('requestfailed', onRequestFailed)
      context.off('response', onResponse)
    },
    records: () => [...recorded],
    unexpected: () =>
      recorded.filter((entry) => entry.exemptedBecause === undefined).map((entry) => entry.message)
  }
}

export function rendererErrorSummary(messages: string[]): string {
  return [
    `The app's renderer broke during this test (${messages.length}):`,
    ...messages.map((message) => `- ${message}`),
    'Fix the renderer, or pass a narrow rendererErrorExemptions entry with a reason to launchLauncherApp if the test breaks it on purpose.'
  ].join('\n')
}
