import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

export const AGENT_WHEELHOUSE = '.agent-wheels'
const PARTIAL_DIR = '.agent-wheels-partial'
const DOWNLOAD_META_SUFFIX = '.dl-meta'

const SELECTING = /Selecting: ([A-Za-z0-9][\w.-]*)==(\S+) \[[^\]]*\] \(([^()\s]+\.whl)\)/
const SHA256 = /^[0-9a-f]{64}$/
const WHEEL_NAME = /^[\w.+!-]+\.whl$/
const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000]
export const MAX_ATTEMPTS = 8
const PAGE_TIMEOUT_MS = 30_000
const IDLE_TIMEOUT_MS = 30_000

export interface SelectedWheel {
  name: string
  version: string
  filename: string
}

export interface WheelLink {
  url: string
  sha256: string | null
}

export interface StageDeps {
  fetchText: (url: string, signal: AbortSignal) => Promise<string | null>
  downloadFile: (url: string, dest: string, signal: AbortSignal) => Promise<void>
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface StageResult {
  staged: string[]
  failed: string[]
}

export function wheelhousePath(installPath: string): string {
  return path.join(installPath, AGENT_WHEELHOUSE)
}

function partialPath(installPath: string): string {
  return path.join(installPath, PARTIAL_DIR)
}

export function stagedWheels(installPath: string): string[] {
  try {
    return fs.readdirSync(wheelhousePath(installPath)).filter((name) => WHEEL_NAME.test(name))
  } catch {
    return []
  }
}

export function stagedPins(installPath: string): Set<string> {
  const pins = new Set<string>()
  for (const name of stagedWheels(installPath)) {
    const [dist, version] = name.split('-')
    if (dist && version) pins.add(`${normalizeProjectName(dist)}==${version}`)
  }
  return pins
}

export function isStagedPin(staged: Set<string>, pin: string): boolean {
  const at = pin.indexOf('==')
  return at > 0 && staged.has(`${normalizeProjectName(pin.slice(0, at))}==${pin.slice(at + 2)}`)
}

export function findLinksArgs(installPath: string): string[] {
  return stagedWheels(installPath).length ? ['--find-links', AGENT_WHEELHOUSE] : []
}

export function parseSelectedWheels(output: string): SelectedWheel[] {
  const seen = new Set<string>()
  const wheels: SelectedWheel[] = []
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(SELECTING)
    if (!match || seen.has(match[3]!)) continue
    seen.add(match[3]!)
    wheels.push({ name: match[1]!, version: match[2]!, filename: match[3]! })
  }
  return wheels
}

export function normalizeProjectName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-')
}

export function projectPageUrl(indexUrl: string, name: string): string {
  const base = indexUrl.endsWith('/') ? indexUrl : `${indexUrl}/`
  return `${base}${normalizeProjectName(name)}/`
}

function decodeHtml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCharCode(Number(dec)))
}

export function findWheelLink(html: string, pageUrl: string, filename: string): WheelLink | null {
  for (const match of html.matchAll(/<a\s[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const href = decodeHtml(match[1]!)
    let url: URL
    try {
      url = new URL(href, pageUrl)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    if (decodeURIComponent(url.pathname.split('/').pop() ?? '') !== filename) continue
    const hash = url.hash.match(/sha256=([0-9a-fA-F]{64})/)?.[1]?.toLowerCase() ?? null
    url.hash = ''
    return { url: url.toString(), sha256: hash }
  }
  return null
}

async function sha256Of(file: string): Promise<string> {
  const hash = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

async function removeQuietly(file: string): Promise<void> {
  await fs.promises.rm(file, { force: true }).catch(() => {})
}

export async function clearWheelhouse(installPath: string): Promise<void> {
  await Promise.all(
    [wheelhousePath(installPath), partialPath(installPath)].map((dir) =>
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {})
    )
  )
}

async function locate(
  wheel: SelectedWheel,
  indexUrls: string[],
  deps: StageDeps,
  signal: AbortSignal
): Promise<WheelLink | null> {
  for (const indexUrl of indexUrls) {
    if (signal.aborted) return null
    const pageUrl = projectPageUrl(indexUrl, wheel.name)
    const html = await deps.fetchText(pageUrl, signal).catch(() => null)
    const link = html ? findWheelLink(html, pageUrl, wheel.filename) : null
    if (link?.sha256 && SHA256.test(link.sha256)) return link
  }
  return null
}

export async function stageWheels(
  installPath: string,
  wheels: SelectedWheel[],
  indexUrls: string[],
  {
    signal,
    deadline,
    deps = activeDeps
  }: { signal: AbortSignal; deadline: number; deps?: StageDeps }
): Promise<StageResult> {
  const house = wheelhousePath(installPath)
  const partial = partialPath(installPath)
  await fs.promises.mkdir(house, { recursive: true })
  await fs.promises.mkdir(partial, { recursive: true })
  const staged: string[] = []
  const failed: string[] = []
  for (const wheel of wheels) {
    if (signal.aborted || Date.now() >= deadline) {
      failed.push(wheel.filename)
      continue
    }
    if (!WHEEL_NAME.test(wheel.filename)) {
      failed.push(wheel.filename)
      continue
    }
    const target = path.join(house, wheel.filename)
    if (fs.existsSync(target)) {
      staged.push(wheel.filename)
      continue
    }
    const lookup = new AbortController()
    const stopLookup = (): void => lookup.abort()
    signal.addEventListener('abort', stopLookup, { once: true })
    const lookupTimer = setTimeout(stopLookup, Math.max(0, deadline - Date.now()))
    const link = await locate(wheel, indexUrls, deps, lookup.signal).finally(() => {
      clearTimeout(lookupTimer)
      signal.removeEventListener('abort', stopLookup)
    })
    if (!link) {
      failed.push(wheel.filename)
      continue
    }
    const part = path.join(partial, wheel.filename)
    let done = false
    for (
      let attempt = 0;
      attempt < MAX_ATTEMPTS && !signal.aborted && Date.now() < deadline;
      attempt++
    ) {
      const stop = new AbortController()
      const onAbort = (): void => stop.abort()
      signal.addEventListener('abort', onAbort, { once: true })
      const timer = setTimeout(() => stop.abort(), Math.max(0, deadline - Date.now()))
      try {
        await deps.downloadFile(link.url, part, stop.signal)
        if ((await sha256Of(part)) === link.sha256) {
          await fs.promises.rename(part, target)
          done = true
        } else {
          await removeQuietly(part)
          await removeQuietly(`${part}${DOWNLOAD_META_SUFFIX}`)
        }
      } catch {
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
      }
      if (done || signal.aborted) break
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]!
      if (Date.now() + delay >= deadline) break
      await deps.sleep(delay, signal).catch(() => {})
    }
    if (done) staged.push(wheel.filename)
    else failed.push(wheel.filename)
  }
  return { staged, failed }
}

const defaultDeps: StageDeps = {
  fetchText: async (url, signal) => {
    const { net } = await import('electron')
    const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS)
    const response = await net.fetch(url, {
      signal: AbortSignal.any([signal, timeout]),
      headers: { Accept: 'text/html', 'User-Agent': 'ComfyUI-Desktop-2' }
    })
    return response.ok ? await response.text() : null
  },
  downloadFile: async (url, dest, signal) => {
    const { download } = await import('./download')
    await download(url, dest, null, { signal, idleTimeoutMs: IDLE_TIMEOUT_MS, _skipMirror: true })
  },
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true }
      )
    })
}

let activeDeps: StageDeps = defaultDeps

export function _setStageDepsForTest(deps: StageDeps | null): void {
  activeDeps = deps ?? defaultDeps
}

export function indexUrlsFromArgs(args: string[]): string[] {
  const urls: string[] = []
  for (let i = 0; i < args.length - 1; i++) {
    if (args[i] === '--index-url' || args[i] === '--extra-index-url') urls.push(args[i + 1]!)
  }
  return urls
}
