import { spawn, type ChildProcess } from 'child_process'
import crypto from 'crypto'
import { app, net } from 'electron'
import fs from 'fs'
import http from 'http'
import https from 'https'
import path from 'path'
import { occupiesInstall } from '@comfyorg/desktop-host-contract/src/shared/occupiesInstall'
import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { listSearchableApps, resetSearchableAppsCooldown } from '../apps/appsCatalog'
import { currentCatalogUrl, isDevCatalogUrlOverrideActive } from '../catalog/catalogConfig'
import {
  readCloudTemplatesOverlay,
  readLocalTemplatesOverlay,
  resetCatalogOverlayCooldowns
} from '../catalog/workflows'
import { list as listInstallations, type InstallationRecord } from '../installations'
import { getBundledScriptPath } from '../lib/bundledScript'
import { _getActiveOperations } from '../lib/ipc/sessionActions'
import { _hasActiveLaunch, _operationAborts } from '../lib/ipc/shared'
import { cacheDir } from '../lib/paths'
import { killProcessTree } from '../lib/process'
import * as settings from '../settings'
import type { TerminalEnv } from '../types/sources'
import {
  BOOTSTRAP_INSTALLATION_ID,
  DEV_PYTHON_INSTALLATION_ID,
  SEARCH_VENV_DIRNAME,
  SEARCH_VENV_INSTALLATION_ID,
  bootstrapPythonExecutable,
  buildRuntime,
  devOverridePythonExecutable,
  ensureSearchVenv,
  searchVenvPythonExecutable,
  verifiedSearchVenvPython
} from './buildRuntime'
import {
  Unreachable,
  createBundleStore,
  type BackgroundTrigger,
  type BundleCheckOutcome,
  type ManifestFetchOutcome,
  type Supported,
  type TransferResult
} from './bundles'
import { asRecord } from './json'
import { reportBundleDownload, reportStartAttempt } from './searchTelemetry'
import {
  createSearchService,
  type SearchServiceDeps,
  type SidecarAnswer,
  type SidecarPython,
  type SidecarRequest
} from './service'
import { RUNTIME_UNSUPPORTED_EXIT, sidecarEnv, startSidecar } from './sidecar'
import { postToSidecar } from './sidecarClient'
import { isTemplateSearchFlagEnabled } from './templateSearchFlag'

export const SIDECAR_PATH_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_SIDECAR'
export const BUNDLED_SIDECAR_FILENAME = 'fta-sidecar.pyz'

const SEARCH_TIMEOUT_MS = 3000
const TRIM_TIMEOUT_MS = 2000
const TOOL_TIMEOUT_MS = 120_000
const MANIFEST_LIMIT_BYTES = 256 * 1024
const TRANSFER_TIMEOUT_MS = 180_000
const ACTIONS_THAT_LEAVE_THE_ENV = new Set(['rename', 'open-folder', 'launch'])

export function changesBuildEnv(actionId: string): boolean {
  return occupiesInstall(actionId) && !ACTIONS_THAT_LEAVE_THE_ENV.has(actionId)
}

export function isBuildBusy(installationId: string): boolean {
  if (
    installationId === SEARCH_VENV_INSTALLATION_ID ||
    installationId === BOOTSTRAP_INSTALLATION_ID ||
    installationId === DEV_PYTHON_INSTALLATION_ID
  ) {
    return false
  }
  return (
    _operationAborts.has(installationId) ||
    _hasActiveLaunch(installationId) ||
    _getActiveOperations().some(
      (op) => op.installationId === installationId && changesBuildEnv(op.actionId)
    )
  )
}

export function parseSupports(stdout: string): Supported | null {
  try {
    const out = asRecord(JSON.parse(stdout.trim().split('\n').at(-1) ?? ''))
    const accepts = asRecord(out?.accepts)
    if (typeof out?.sidecar !== 'string' || typeof accepts?.major !== 'number') return null
    if (typeof accepts.min_minor !== 'number') return null
    return { sidecar: out.sidecar, major: accepts.major, minMinor: accepts.min_minor }
  } catch {
    return null
  }
}

export async function readCapped(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks)
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new Error(`more than ${limit} bytes`)
    }
    chunks.push(value)
  }
}

export type FetchUrlFn = (url: string, init?: RequestInit) => Promise<Response>

function runtimeFetch(): FetchUrlFn {
  return Boolean(app) && typeof net?.fetch === 'function'
    ? (url, init) => net.fetch(url, init)
    : (url, init) => globalThis.fetch(url, init)
}

async function fetchManifestFromCatalog(
  url: string,
  ifNoneMatch: string | null
): Promise<ManifestFetchOutcome> {
  const headers: Record<string, string> = {}
  if (ifNoneMatch) headers['if-none-match'] = ifNoneMatch
  const response = await runtimeFetch()(url, {
    headers,
    signal: AbortSignal.timeout(15_000)
  }).catch((err: unknown) => {
    throw new Unreachable(String(err))
  })
  if (response.status === 304) {
    return {
      kind: 'not_modified',
      etag: response.headers.get('etag'),
      snapshotId: response.headers.get('x-catalog-snapshot')
    }
  }
  if (response.status === 503) {
    return { kind: 'disabled' }
  }
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`)
  }
  const raw = await readCapped(response, MANIFEST_LIMIT_BYTES)
  return {
    kind: 'ok',
    body: raw.toString('utf8'),
    etag: response.headers.get('etag'),
    snapshotId: response.headers.get('x-catalog-snapshot')
  }
}

function transferErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return String(err)
  const code = (err as NodeJS.ErrnoException).code
  if (typeof code === 'string' && code && !err.message.includes(code)) {
    return `${code}: ${err.message}`
  }
  const cause = (err as { cause?: unknown }).cause
  if (cause instanceof Error) {
    const causeCode = (cause as NodeJS.ErrnoException).code
    if (typeof causeCode === 'string' && causeCode && !err.message.includes(causeCode)) {
      return `${causeCode}: ${err.message}`
    }
  }
  return err.message
}

function downloadViaNodeHttp(
  url: string,
  tempPath: string,
  expectedBytes: number,
  expectedSha256: string,
  onProgress: (received: number) => void,
  redirectsLeft = 5
): Promise<TransferResult> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (outcome: TransferResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(outcome)
    }

    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      finish({ ok: false, error: 'invalid download URL' })
      return
    }

    const client = parsedUrl.protocol === 'https:' ? https : http
    const req = client.get(parsedUrl, (res) => {
      const status = res.statusCode ?? 0
      const location = res.headers.location
      if (status >= 300 && status < 400 && location) {
        res.resume()
        if (redirectsLeft <= 0) {
          finish({ ok: false, error: 'too many redirects' })
          return
        }
        let nextUrl: URL
        try {
          nextUrl = new URL(location, parsedUrl)
        } catch {
          finish({ ok: false, error: 'invalid redirect URL' })
          return
        }
        if (parsedUrl.protocol === 'https:' && nextUrl.protocol !== 'https:') {
          finish({ ok: false, error: 'refused downgrade redirect' })
          return
        }
        clearTimeout(timer)
        settled = true
        resolve(
          downloadViaNodeHttp(
            nextUrl.toString(),
            tempPath,
            expectedBytes,
            expectedSha256,
            onProgress,
            redirectsLeft - 1
          )
        )
        return
      }

      if (status !== 200) {
        res.resume()
        finish({ ok: false, error: `HTTP ${status}` })
        return
      }

      const hash = crypto.createHash('sha256')
      let received = 0
      const writer = fs.createWriteStream(tempPath)

      const abortStream = (message: string): void => {
        res.destroy()
        const closed = writer.closed
          ? Promise.resolve()
          : new Promise<void>((done) => {
              writer.once('close', () => done())
              writer.destroy()
            })
        void closed
          .then(() => fs.promises.rm(tempPath, { force: true }))
          .catch(() => {})
          .finally(() => finish({ ok: false, error: message }))
      }

      writer.on('error', (err) => abortStream(err.message))
      res.on('error', (err) => abortStream(err.message))

      res.on('data', (chunk: Buffer) => {
        received += chunk.length
        if (received > expectedBytes) {
          abortStream(`exceeded expected ${expectedBytes} bytes`)
          return
        }
        hash.update(chunk)
        onProgress(received)
        if (!writer.write(chunk)) {
          res.pause()
          writer.once('drain', () => res.resume())
        }
      })

      res.on('end', () => {
        writer.end(() => {
          if (received !== expectedBytes) {
            abortStream(`expected ${expectedBytes} bytes, got ${received}`)
            return
          }
          const actualSha = hash.digest('hex')
          if (actualSha !== expectedSha256) {
            abortStream(`sha256 mismatch: expected ${expectedSha256}, got ${actualSha}`)
            return
          }
          finish({ ok: true })
        })
      })
    })

    const timer = setTimeout(() => {
      req.destroy(new Error('transfer timed out'))
    }, TRANSFER_TIMEOUT_MS)

    req.on('error', (err) => {
      void fs.promises
        .rm(tempPath, { force: true })
        .catch(() => {})
        .finally(() => finish({ ok: false, error: transferErrorMessage(err) }))
    })
  })
}

function downloadViaElectronNet(
  url: string,
  tempPath: string,
  expectedBytes: number,
  expectedSha256: string,
  onProgress: (received: number) => void,
  redirectsLeft = 5
): Promise<TransferResult> {
  return new Promise((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (outcome: TransferResult): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(outcome)
    }

    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      finish({ ok: false, error: 'invalid download URL' })
      return
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      finish({ ok: false, error: 'invalid download URL' })
      return
    }

    let currentUrl = parsedUrl
    let remainingRedirects = redirectsLeft

    const validateRedirectUrl = (
      rawLocation: string
    ): { ok: true; nextUrl: URL } | { ok: false; error: string } => {
      if (remainingRedirects <= 0) {
        return { ok: false, error: 'too many redirects' }
      }
      let nextUrl: URL
      try {
        nextUrl = new URL(rawLocation, currentUrl)
      } catch {
        return { ok: false, error: 'invalid redirect URL' }
      }
      if (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') {
        return { ok: false, error: 'invalid redirect URL' }
      }
      if (currentUrl.protocol === 'https:' && nextUrl.protocol !== 'https:') {
        return { ok: false, error: 'refused downgrade redirect' }
      }
      return { ok: true, nextUrl }
    }

    const request = net.request({ url: parsedUrl.toString(), method: 'GET', redirect: 'manual' })
    timer = setTimeout(() => {
      request.abort()
      void fs.promises
        .rm(tempPath, { force: true })
        .catch(() => {})
        .finally(() => finish({ ok: false, error: 'transfer timed out' }))
    }, TRANSFER_TIMEOUT_MS)

    request.on('redirect', (_statusCode, _method, redirectUrl) => {
      if (settled) return
      const check = validateRedirectUrl(redirectUrl)
      if (!check.ok) {
        request.abort()
        finish(check)
        return
      }
      remainingRedirects -= 1
      currentUrl = check.nextUrl
      request.followRedirect()
    })

    request.on('response', (response) => {
      const status = response.statusCode
      const rawLocation = (response as { headers?: Record<string, string | string[] | undefined> })
        .headers?.['location']
      const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation
      if (status >= 300 && status < 400 && location) {
        request.abort()
        const check = validateRedirectUrl(location)
        if (!check.ok) {
          finish(check)
          return
        }
        if (timer) clearTimeout(timer)
        settled = true
        resolve(
          downloadViaElectronNet(
            check.nextUrl.toString(),
            tempPath,
            expectedBytes,
            expectedSha256,
            onProgress,
            remainingRedirects - 1
          )
        )
        return
      }

      if (status !== 200) {
        request.abort()
        finish({ ok: false, error: `HTTP ${status}` })
        return
      }
      const hash = crypto.createHash('sha256')
      let received = 0
      let aborted = false
      const writer = fs.createWriteStream(tempPath)
      const pausable = response as unknown as {
        pause?: () => void
        resume?: () => void
      }

      const abortStream = (message: string): void => {
        if (aborted) return
        aborted = true
        request.abort()
        const closed = writer.closed
          ? Promise.resolve()
          : new Promise<void>((done) => {
              writer.once('close', () => done())
              writer.destroy()
            })
        void closed
          .then(() => fs.promises.rm(tempPath, { force: true }))
          .catch(() => {})
          .finally(() => finish({ ok: false, error: message }))
      }

      writer.on('error', (err) => abortStream(err.message))
      response.on('error', (err: Error) => abortStream(err.message))

      response.on('data', (chunk: Buffer) => {
        if (aborted) return
        received += chunk.length
        if (received > expectedBytes) {
          abortStream(`exceeded expected ${expectedBytes} bytes`)
          return
        }
        hash.update(chunk)
        onProgress(received)
        if (!writer.write(chunk) && typeof pausable.pause === 'function') {
          pausable.pause()
          writer.once('drain', () => {
            if (!aborted) pausable.resume?.()
          })
        }
      })

      response.on('end', () => {
        if (aborted) return
        writer.end(() => {
          if (aborted) return
          if (received !== expectedBytes) {
            abortStream(`expected ${expectedBytes} bytes, got ${received}`)
            return
          }
          const actualSha = hash.digest('hex')
          if (actualSha !== expectedSha256) {
            abortStream(`sha256 mismatch: expected ${expectedSha256}, got ${actualSha}`)
            return
          }
          finish({ ok: true })
        })
      })
    })

    request.on('error', (err: Error) => {
      void fs.promises
        .rm(tempPath, { force: true })
        .catch(() => {})
        .finally(() => finish({ ok: false, error: transferErrorMessage(err) }))
    })

    request.end()
  })
}

export async function streamTransferToTemp(file: {
  url: string
  tempPath: string
  bytes: number
  sha256: string
  onProgress: (received: number) => void
  fetcher?: FetchUrlFn
}): Promise<TransferResult> {
  await fs.promises.mkdir(path.dirname(file.tempPath), { recursive: true })
  if (!file.fetcher && Boolean(app) && typeof net?.request === 'function') {
    return downloadViaElectronNet(file.url, file.tempPath, file.bytes, file.sha256, file.onProgress)
  }
  if (!file.fetcher) {
    return downloadViaNodeHttp(file.url, file.tempPath, file.bytes, file.sha256, file.onProgress)
  }
  let response: Response
  try {
    response = await file.fetcher(file.url, {
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS)
    })
  } catch (err) {
    return { ok: false, error: transferErrorMessage(err) }
  }
  if (!response.ok || !response.body) {
    return { ok: false, error: `HTTP ${response.status}` }
  }
  const hash = crypto.createHash('sha256')
  let received = 0
  const reader = response.body.getReader()
  let handle: fs.promises.FileHandle | null = null
  try {
    handle = await fs.promises.open(file.tempPath, 'w')
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > file.bytes) {
        await reader.cancel().catch(() => {})
        throw new Error(`exceeded expected ${file.bytes} bytes`)
      }
      hash.update(value)
      await handle.write(value)
      file.onProgress(received)
    }
    await handle.close()
    handle = null
  } catch (err) {
    if (handle) await handle.close().catch(() => {})
    await fs.promises.rm(file.tempPath, { force: true }).catch(() => {})
    return { ok: false, error: (err as Error).message }
  }
  if (received !== file.bytes) {
    await fs.promises.rm(file.tempPath, { force: true }).catch(() => {})
    return { ok: false, error: `expected ${file.bytes} bytes, got ${received}` }
  }
  const actualSha = hash.digest('hex')
  if (actualSha !== file.sha256) {
    await fs.promises.rm(file.tempPath, { force: true }).catch(() => {})
    return { ok: false, error: `sha256 mismatch: expected ${file.sha256}, got ${actualSha}` }
  }
  return { ok: true }
}

export interface HelperResult {
  code: number
  stdout: string
}

export type SpawnHelper = (python: string, args: string[]) => ChildProcess

export const spawnHelperProcess: SpawnHelper = (python, args) =>
  spawn(python, args, {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: sidecarEnv(),
    windowsHide: true,
    detached: process.platform !== 'win32'
  })

export function helperResult(child: ChildProcess, timeoutMs: number): Promise<HelperResult> {
  return new Promise((resolve) => {
    let stdout = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 1024 * 1024) stdout += chunk.toString('utf8')
    })
    const timer = setTimeout(() => void killProcessTree(child), timeoutMs)
    const finish = (code: number | null): void => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, stdout })
    }
    child.once('error', () => finish(1))
    child.once('close', (code) => finish(code))
  })
}

function byLastLaunch(a: InstallationRecord, b: InstallationRecord): number {
  return (b.lastLaunchedAt ?? 0) - (a.lastLaunchedAt ?? 0)
}

export function resolveSidecarZipappPath(options?: {
  isPackaged?: boolean
  envPath?: string | undefined
  bundledPath?: string
  exists?: (candidate: string) => boolean
}): string | null {
  const isPackaged = options?.isPackaged ?? Boolean(app?.isPackaged)
  const exists = options?.exists ?? fs.existsSync
  if (!isPackaged) {
    const override = (options?.envPath ?? process.env[SIDECAR_PATH_ENV])?.trim()
    if (override) return exists(override) ? override : null
  }
  const bundled = options?.bundledPath ?? getBundledScriptPath(BUNDLED_SIDECAR_FILENAME)
  return exists(bundled) ? bundled : null
}

export function templateSearchPartnersOn(): boolean {
  return settings.get('templateSearchPartners') !== false
}

export function sidecarPythons(
  builds: InstallationRecord[],
  isLocalInstallation: (installation: InstallationRecord) => boolean,
  terminalEnvOf: (installation: InstallationRecord) => TerminalEnv | null,
  extraCandidates: SidecarPython[] = []
): SidecarPython[] {
  const seen = new Set<string>()
  const out: SidecarPython[] = []
  const push = (candidate: SidecarPython): void => {
    if (seen.has(candidate.python)) return
    seen.add(candidate.python)
    out.push(candidate)
  }
  for (const candidate of extraCandidates) {
    if (candidate.installationId === DEV_PYTHON_INSTALLATION_ID) push(candidate)
  }
  for (const candidate of extraCandidates) {
    if (candidate.installationId === SEARCH_VENV_INSTALLATION_ID) push(candidate)
  }
  for (const candidate of extraCandidates) {
    if (candidate.installationId === BOOTSTRAP_INSTALLATION_ID) push(candidate)
  }
  for (const build of builds.filter(isLocalInstallation).sort(byLastLaunch)) {
    const runtime = buildRuntime(build, terminalEnvOf(build))
    if (runtime) push({ installationId: build.id, python: runtime.python })
  }
  for (const candidate of extraCandidates) {
    if (
      candidate.installationId !== DEV_PYTHON_INSTALLATION_ID &&
      candidate.installationId !== SEARCH_VENV_INSTALLATION_ID &&
      candidate.installationId !== BOOTSTRAP_INSTALLATION_ID
    ) {
      push(candidate)
    }
  }
  return out
}

export function rememberOnceFound<T>(find: () => Promise<T | null>): () => Promise<T | null> {
  let found: Promise<T | null> | null = null
  return () => {
    const attempt = found ?? find()
    found = attempt
    void attempt.then((value) => {
      if (value === null && found === attempt) found = null
    })
    return attempt
  }
}

export interface SearchProcessOptions {
  isLocalInstallation: (installation: InstallationRecord) => boolean
  terminalEnvOf: (installation: InstallationRecord) => TerminalEnv | null
  broadcast: (availability: TemplateSearchAvailability) => void
  isFlagEnabled?: () => Promise<boolean>
  resolvePyz?: () => string | null
  catalogBaseUrl?: () => string | null
  allowHttpDownloads?: () => boolean
  useChineseMirrors?: () => boolean
  fetchManifest?: (url: string, ifNoneMatch: string | null) => Promise<ManifestFetchOutcome>
  transferFile?: typeof streamTransferToTemp
  spawnHelper?: SpawnHelper
  start?: SearchServiceDeps['start']
  post?: SearchServiceDeps['post']
  extraPythons?: () => SidecarPython[]
  ensureVenv?: () => Promise<string | null>
  storeRoot?: string
  cacheRoot?: string
  venvRoot?: string
  isOnline?: () => boolean
  refreshCatalog?: () => Promise<void>
}

export function createSearchProcess({
  isLocalInstallation,
  terminalEnvOf,
  broadcast,
  isFlagEnabled = isTemplateSearchFlagEnabled,
  resolvePyz = () => resolveSidecarZipappPath(),
  catalogBaseUrl = () => currentCatalogUrl(),
  allowHttpDownloads = () => isDevCatalogUrlOverrideActive(),
  useChineseMirrors = () => settings.get('useChineseMirrors') === true,
  fetchManifest = fetchManifestFromCatalog,
  transferFile = streamTransferToTemp,
  spawnHelper = spawnHelperProcess,
  start = (launch, signal) => startSidecar(launch, { signal }),
  post = (sidecar, body) => postToSidecar(sidecar.ready, '/api/search', body, SEARCH_TIMEOUT_MS),
  extraPythons,
  ensureVenv,
  storeRoot = path.join(cacheDir(), 'template-search'),
  cacheRoot = path.join(cacheDir(), 'template-search-cache'),
  venvRoot = path.join(cacheDir(), SEARCH_VENV_DIRNAME),
  isOnline = () => (Boolean(app) && typeof net?.isOnline === 'function' ? net.isOnline() : true),
  refreshCatalog
}: SearchProcessOptions) {
  const helpers = new Map<string, Set<ChildProcess>>()
  const cancelled = new WeakSet<ChildProcess>()

  const warmCatalogOnRetry =
    refreshCatalog ??
    (async (): Promise<void> => {
      resetCatalogOverlayCooldowns()
      resetSearchableAppsCooldown()
      if (!isOnline()) return
      await Promise.all([
        readLocalTemplatesOverlay({ force: true }).catch(() => null),
        readCloudTemplatesOverlay({ force: true }).catch(() => null),
        listSearchableApps({ force: true }).catch(() => [])
      ])
    })

  let resolvedSearchVenv: string | null = null

  const baseResolveSearchVenv: () => Promise<string | null> =
    ensureVenv ??
    (extraPythons
      ? async () => null
      : () =>
          ensureSearchVenv({
            isFlagEnabled,
            venvDir: venvRoot,
            isOnline,
            getMirrorConfig: () => ({
              ...settings.getMirrorConfig(),
              useChineseMirrors: useChineseMirrors()
            })
          }))

  async function resolveSearchVenv(): Promise<string | null> {
    const py = await baseResolveSearchVenv()
    if (py) resolvedSearchVenv = py
    return py
  }

  function readySearchVenvPython(): string | null {
    if (resolvedSearchVenv) return resolvedSearchVenv
    if (!ensureVenv && !extraPythons) {
      return verifiedSearchVenvPython(venvRoot)
    }
    return null
  }

  function defaultExtraPythons(searchVenvPython: string | null): SidecarPython[] {
    const out: SidecarPython[] = []
    const devPython = devOverridePythonExecutable()
    if (devPython) out.push({ installationId: DEV_PYTHON_INSTALLATION_ID, python: devPython })
    if (searchVenvPython) {
      out.push({ installationId: SEARCH_VENV_INSTALLATION_ID, python: searchVenvPython })
    }
    const bootstrap = bootstrapPythonExecutable()
    if (bootstrap) out.push({ installationId: BOOTSTRAP_INSTALLATION_ID, python: bootstrap })
    return out
  }

  function assemblePythons(
    installations: InstallationRecord[],
    searchVenvPython: string | null
  ): SidecarPython[] {
    const extra = extraPythons ? extraPythons() : defaultExtraPythons(searchVenvPython)
    const injectedVenv: SidecarPython[] =
      extraPythons && searchVenvPython
        ? [{ installationId: SEARCH_VENV_INSTALLATION_ID, python: searchVenvPython }, ...extra]
        : extra
    return sidecarPythons(installations, isLocalInstallation, terminalEnvOf, injectedVenv)
  }

  function hasUsableRuntime(candidates: SidecarPython[]): boolean {
    return candidates.some(
      (candidate) =>
        candidate.installationId !== BOOTSTRAP_INSTALLATION_ID &&
        !serviceRef?.isUnsupported(candidate.python)
    )
  }

  async function pythons(): Promise<SidecarPython[]> {
    const flagOn = await isFlagEnabled()
    const installations = await listInstallations()
    const readyVenv = flagOn ? readySearchVenvPython() : null
    const immediate = assemblePythons(installations, readyVenv)
    if (!flagOn) return immediate
    if (hasUsableRuntime(immediate)) {
      if (!readyVenv && isOnline()) {
        void resolveSearchVenv().catch(() => null)
      }
      return immediate
    }
    if (!isOnline() && searchVenvPythonExecutable(venvRoot) === null) {
      return immediate
    }
    const venvPy = await resolveSearchVenv()
    return assemblePythons(installations, venvPy)
  }

  function runHelper(candidate: SidecarPython, args: string[]): Promise<HelperResult | null> {
    const active = helpers.get(candidate.installationId) ?? new Set<ChildProcess>()
    helpers.set(candidate.installationId, active)
    const child = spawnHelper(candidate.python, args)
    active.add(child)
    return helperResult(child, TOOL_TIMEOUT_MS)
      .then((out) => (cancelled.has(child) ? null : out))
      .finally(() => active.delete(child))
  }

  async function withPyz(args: string[]): Promise<HelperResult | null> {
    if (!(await isFlagEnabled())) return null
    for (const candidate of await service.freePythons()) {
      const zipapp = resolvePyz()
      if (!zipapp) return null
      if (isBuildBusy(candidate.installationId)) continue
      const out = await runHelper(candidate, ['-I', '-B', zipapp, ...args])
      if (!out) continue
      if (out.code !== RUNTIME_UNSUPPORTED_EXIT) return out
      service.markUnsupported(candidate.python)
    }
    return null
  }

  let serviceRef: ReturnType<typeof createSearchService> | null = null

  const store = createBundleStore({
    root: storeRoot,
    base: catalogBaseUrl,
    allowHttp: allowHttpDownloads,
    useChineseMirrors,
    fetchManifest,
    transfer: (file) => transferFile(file),
    check: async (dir): Promise<BundleCheckOutcome> => {
      const out = await withPyz(['check', dir, '--cache-dir', cacheRoot])
      if (out === null) return 'deferred'
      if (out.code === 0) return 'ok'
      if (out.code === 4) return 'incompatible'
      return 'invalid'
    },
    activeBundleVersion: () => serviceRef?.activeBundleVersion() ?? null,
    onDownloadStart: () => {
      if (isOnline()) void resolveSearchVenv().catch(() => null)
    },
    onBundlePromoted: (version) => serviceRef?.onBundlePromoted(version),
    onAvailability: (availability) => {
      if (serviceRef) serviceRef.onBundleAvailability(availability)
      else broadcast(availability)
    },
    onDownloaded: reportBundleDownload,
    isOnline
  })

  const service = createSearchService({
    pyz: resolvePyz,
    isFlagEnabled,
    cacheDir: cacheRoot,
    pythons,
    isBusy: isBuildBusy,
    bundles: store,
    start,
    post,
    trim: (sidecar) =>
      postToSidecar(sidecar.ready, '/api/trim', {}, TRIM_TIMEOUT_MS).then(() => undefined),
    onAvailability: broadcast,
    onStartAttempt: reportStartAttempt
  })
  serviceRef = service

  async function onBuildAction(installationId: string): Promise<void> {
    const active = [...(helpers.get(installationId) ?? [])]
    for (const child of active) cancelled.add(child)
    await Promise.all([
      service.onBuildAction(installationId),
      ...active.map((child) => killProcessTree(child))
    ])
  }

  async function stopAll(): Promise<void> {
    const allChildren: ChildProcess[] = []
    for (const set of helpers.values()) {
      for (const child of set) {
        cancelled.add(child)
        allChildren.push(child)
      }
    }
    await Promise.all([service.stop(), ...allChildren.map((child) => killProcessTree(child))])
  }

  async function download(): Promise<TemplateSearchAvailability> {
    if (!(await isFlagEnabled()) || !resolvePyz()) {
      await stopAll()
      return { kind: 'off' }
    }
    const venvTask = resolveSearchVenv().catch(() => null)
    const catalogTask = warmCatalogOnRetry().catch(() => {})
    await store.download()
    if ((await store.newest()) === null && (await venvTask) !== null) {
      await store.download({ quietly: true, trigger: 'build_ready' })
    }
    await catalogTask
    return service.availability()
  }

  async function downloadInBackground(trigger: BackgroundTrigger): Promise<boolean> {
    if (!(await isFlagEnabled())) return false
    if (!resolvePyz() || !store.hasBase() || !isOnline()) return false
    const venvTask = resolveSearchVenv().catch(() => null)
    await store.download({ quietly: true, trigger })
    if ((await store.newest()) === null && (await venvTask) !== null) {
      await store.download({ quietly: true, trigger })
    }
    const ready = (await store.newest()) !== null
    if (ready) {
      resetCatalogOverlayCooldowns()
      resetSearchableAppsCooldown()
    }
    return ready
  }

  async function prepare(): Promise<TemplateSearchAvailability> {
    if (isOnline() && (await isFlagEnabled())) {
      void resolveSearchVenv().catch(() => null)
    }
    return service.prepare()
  }

  return {
    search: (request: SidecarRequest): Promise<SidecarAnswer> => service.search(request),
    prepare,
    availability: (): Promise<TemplateSearchAvailability> => service.availability(),
    download,
    downloadInBackground,
    onBuildAction,
    onBuildActionEnd: (): void => service.onBuildActionEnd(),
    stopAll
  }
}

export type SearchProcess = ReturnType<typeof createSearchProcess>
