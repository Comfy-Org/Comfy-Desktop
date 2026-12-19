import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { launchApp, type AppContext } from '../launchApp'
import { findWebContentsId, waitForWebContents, WebContentsPage } from './cdpPages'
import { currentTier, reserveForShown, spendGate } from './realSpend'
import { captureHostWindow } from './windowCapture'

export const PROFILE_DIR =
  process.env['REAL_APPS_PROFILE_DIR'] ?? path.join(os.homedir(), '.comfy-desktop-real-apps-e2e')
const SIDEBAR_APPS = '[data-testid="app-sidebar-apps"]'

export type Verdict = 'pass' | 'bug' | 'odd' | 'info'
export interface Finding {
  id: string
  verdict: Verdict
  title: string
  details?: unknown
}

export interface SavedMedia {
  file: string
  kind: 'image' | 'video' | 'audio'
  type: string
  width: number
  height: number
  seconds: number | null
  bytes: number
  sha: string
}

export interface RealApp {
  ctx: AppContext
  page: WebContentsPage
  pagePath: string
  dir: string
  js<T>(expression: string): Promise<T>
  text(selector: string): Promise<string>
  value(selector: string): Promise<string>
  visible(selector: string): Promise<boolean>
  set(selector: string, value: string | number | boolean): Promise<void>
  click(selector: string): Promise<boolean>
  shot(name: string): Promise<void>
  note(name: string, value: unknown): Promise<void>
  saveMedia(selector: string, name: string): Promise<SavedMedia | null>
  balanceCents(): Promise<number | null>
  settledCents(): Promise<number | null>
  netProblems(sinceMs?: number): Promise<Record<string, unknown>[]>
  press(keyCode: string, modifiers?: ('control' | 'shift' | 'alt' | 'meta')[]): Promise<void>
  drag(points: [number, number][]): Promise<void>
  mouse(type: 'mouseDown' | 'mouseUp', x: number, y: number): Promise<void>
  center(selector: string): Promise<[number, number] | null>
  chooseFiles(selector: string, make: string): Promise<void>
  dropFiles(selector: string, make: string): Promise<void>
  offline(off: boolean): Promise<void>
  takes(): Promise<TakeSummary[]>
  run(options?: RunOptions): Promise<RunResult>
  takeFiles(takeId: string, name: string): Promise<TakeFile[]>
  chooseCloud(): Promise<boolean>
  chooseWhere(label: string): Promise<boolean>
  makeFiles(make: string): Promise<string[]>
  pickFiles(selector: string, files: string[]): Promise<boolean>
  holdRuns(on: boolean): Promise<void>
  submits(
    sinceMs?: number
  ): Promise<{ at: string; url: string; held: boolean; body: string | null }[]>
  finding(id: string, verdict: Verdict, title: string, details?: unknown): Promise<void>
  bugs(): Finding[]
  reopen(): Promise<void>
  close(): Promise<void>
}

export interface TakeSummary {
  id: string
  state: string | null
  stage: string | null
  error: string | null
  runId: string | null
  fields: Record<string, unknown>
}

export interface RunOptions {
  go?: string
  timeoutMs?: number
  expect?: number
  onTick?: (seconds: number, fresh: TakeSummary[]) => Promise<void>
}

export interface RunResult {
  takes: TakeSummary[]
  seconds: number
  timeline: string[]
  status: string
  submits: number
  network?: Record<string, unknown>[]
}

export interface TakeFile {
  field: string
  file: string
  type: string
  bytes: number
  sha: string
  probe: Record<string, unknown> | null
}

export interface OpenOptions {
  ready?: string
}

const MEDIA_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav'
}

async function launchOnApp(appId: string, pagePath: string): Promise<AppContext> {
  delete process.env['COMFY_APPS_URL']
  await mkdir(PROFILE_DIR, { recursive: true })
  const ctx = await launchApp(
    {
      profileDir: PROFILE_DIR,
      settings: { firstUseCompleted: true, telemetryEnabled: false, language: 'en' }
    },
    { stayOnHome: true }
  )
  if (process.env['REAL_APPS_SOUND'] !== '1') {
    await ctx.app.evaluate(({ app, webContents }) => {
      for (const wc of webContents.getAllWebContents()) wc.setAudioMuted(true)
      app.on('web-contents-created', (_event, wc) => wc.setAudioMuted(true))
    })
  }
  const card = `[data-testid="app-card-${appId}"]`
  await ctx.panel.waitForVisible(SIDEBAR_APPS)
  await ctx.panel.click(SIDEBAR_APPS)
  await ctx.panel.waitForVisible(card, { timeout: 30_000 })
  await ctx.panel.click(card)
  await waitForWebContents(ctx.app, pagePath)
  return ctx
}

async function recordNetwork(ctx: AppContext, pagePath: string): Promise<void> {
  const target = {
    id: await findWebContentsId(ctx.app, pagePath),
    locked: currentTier() === 'free'
  }
  await ctx.app.evaluate(({ webContents }, { id, locked }) => {
    const wc = webContents.fromId(id!)!
    interface Seen {
      url: string
      method: string
    }
    const store = {
      problems: [] as Record<string, unknown>[],
      requests: new Map<string, Seen>(),
      bad: new Map<string, Record<string, unknown>>(),
      submits: [] as { at: string; url: string; held: boolean; body: string | null }[],
      hold: locked,
      locked,
      pendingFiles: null as string[] | null,
      chooserOpened: 0
    }
    ;(globalThis as unknown as { __net: typeof store }).__net = store
    wc.on('console-message', (details) => {
      if (details.level !== 'error' && details.level !== 'warning') return
      store.problems.push({
        at: new Date().toISOString(),
        kind: 'console',
        level: details.level,
        message: details.message.slice(0, 400),
        source: `${String(details.sourceId ?? '').split('?')[0]}:${details.lineNumber ?? ''}`
      })
    })
    const bare = (url: string): string => url.split('?')[0]!.slice(0, 200)
    const answers = new Map<string, Record<string, unknown>>()
    const redirects = new Map<string, string>()
    try {
      wc.debugger.attach('1.3')
    } catch {
      return
    }
    wc.debugger.on('message', (_event, method, params, sessionId) => {
      const session = sessionId || undefined
      if (method === 'Page.fileChooserOpened') {
        store.chooserOpened++
        const files = store.pendingFiles ?? []
        store.pendingFiles = null
        void wc.debugger
          .sendCommand(
            'DOM.setFileInputFiles',
            { files, backendNodeId: params.backendNodeId },
            session
          )
          .catch(() => {})
        return
      }
      if (method === 'Fetch.requestPaused') {
        const isSubmit =
          params.request.method === 'POST' && /\/api\/prompt$/.test(bare(params.request.url))
        if (isSubmit) {
          store.submits.push({
            at: new Date().toISOString(),
            url: bare(params.request.url),
            held: store.hold,
            body:
              params.request.postData ??
              ((params.request.postDataEntries as { bytes?: string }[] | undefined)
                ?.map((entry) => Buffer.from(entry.bytes ?? '', 'base64').toString('utf8'))
                .join('') ||
                null)
          })
        }
        const next =
          isSubmit && store.hold
            ? wc.debugger.sendCommand(
                'Fetch.failRequest',
                { requestId: params.requestId, errorReason: 'BlockedByClient' },
                session
              )
            : wc.debugger.sendCommand(
                'Fetch.continueRequest',
                { requestId: params.requestId },
                session
              )
        void next.catch(() => {})
        return
      }
      if (method === 'Target.attachedToTarget') {
        const child = params.sessionId as string
        void wc.debugger.sendCommand('Network.enable', {}, child).catch(() => {})
        void wc.debugger
          .sendCommand(
            'Target.setAutoAttach',
            { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
            child
          )
          .catch(() => {})
        store.problems.push({
          at: new Date().toISOString(),
          kind: 'note',
          target: `${params.targetInfo?.type} ${String(params.targetInfo?.url ?? '').split('?')[0]}`
        })
        return
      }
      if (method === 'Network.responseReceivedExtraInfo' || method === 'Network.responseReceived') {
        const raw = (
          method === 'Network.responseReceived' ? params.response.headers : params.headers
        ) as Record<string, string>
        const headers = Object.fromEntries(
          Object.entries(raw ?? {}).map(([k, v]) => [k.toLowerCase(), v])
        )
        answers.set(params.requestId, {
          status:
            method === 'Network.responseReceived' ? params.response.status : params.statusCode,
          allowOrigin: headers['access-control-allow-origin'] ?? null,
          server: headers['server'] ?? null,
          contentType: headers['content-type'] ?? null,
          location: headers['location'] ? bare(headers['location']) : null,
          retryAfter: headers['retry-after'] ?? null,
          cfCache: headers['cf-cache-status'] ?? null
        })
        if (answers.size > 4000) answers.clear()
      }
      if (method === 'Network.requestWillBeSent') {
        if (params.redirectResponse) {
          redirects.set(
            params.requestId,
            `${params.redirectResponse.status} from ${bare(params.redirectResponse.url)}`
          )
        }
        store.requests.set(params.requestId, {
          url: bare(params.request.url),
          method: params.request.method
        })
      } else if (method === 'Network.responseReceived' && params.response.status >= 400) {
        const headers = Object.fromEntries(
          Object.entries(params.response.headers as Record<string, string>).map(([k, v]) => [
            k.toLowerCase(),
            v
          ])
        )
        const entry = {
          at: new Date().toISOString(),
          kind: 'http',
          status: params.response.status,
          method: store.requests.get(params.requestId)?.method,
          url: bare(params.response.url),
          allowOrigin: headers['access-control-allow-origin'] ?? null,
          retryAfter: headers['retry-after'] ?? null,
          server: headers['server'] ?? null,
          contentType: headers['content-type'] ?? null
        }
        store.problems.push(entry)
        store.bad.set(params.requestId, entry)
      } else if (method === 'Network.loadingFinished' && store.bad.has(params.requestId)) {
        const entry = store.bad.get(params.requestId)!
        store.bad.delete(params.requestId)
        wc.debugger
          .sendCommand('Network.getResponseBody', { requestId: params.requestId }, session)
          .then(
            (got: { body: string; base64Encoded: boolean }) => {
              entry['body'] = got.base64Encoded ? '(binary)' : got.body.slice(0, 400)
            },
            () => {}
          )
      } else if (method === 'Network.loadingFailed') {
        const seen = store.requests.get(params.requestId)
        store.problems.push({
          at: new Date().toISOString(),
          kind: 'failed',
          error: params.errorText,
          canceled: params.canceled ?? false,
          blocked: params.blockedReason ?? null,
          cors: params.corsErrorStatus?.corsError ?? null,
          method: seen?.method,
          url: seen?.url,
          type: params.type,
          serverAnswered: answers.get(params.requestId) ?? null,
          redirectedBy: redirects.get(params.requestId) ?? null
        })
      }
      if (store.requests.size > 4000) store.requests.clear()
    })
    void wc.debugger.sendCommand('Network.enable')
    void wc.debugger
      .sendCommand('Page.enable')
      .then(() => wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }))
      .catch(() => {})
    void wc.debugger
      .sendCommand('Fetch.enable', {
        patterns: [{ urlPattern: '*/api/prompt*', requestStage: 'Request' }]
      })
      .catch(() => {})
    void wc.debugger
      .sendCommand('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true
      })
      .catch(() => {})
  }, target)
}

async function mustBeSignedIn(page: WebContentsPage): Promise<void> {
  const status = (): Promise<string> =>
    page.evaluate<string>(
      `Promise.resolve(window.comfyDesktopAuth?.getState?.()).then((s) => s?.status ?? 'no sign-in bridge')`
    )
  await page
    .waitFor(async () => (await status()) === 'signed_in', { timeout: 60_000 })
    .catch(async () => {
      throw new Error(`the test profile is not signed in to Comfy Cloud: ${await status()}`)
    })
}

async function balanceOf(ctx: AppContext): Promise<number | null> {
  const state = await ctx.panel.evaluate<{ status: string; cents?: number }>(
    `window.api.refreshCreditBalance()`
  )
  return state.status === 'ready' && typeof state.cents === 'number' ? state.cents : null
}

export async function openRealApp(
  appId: string,
  evidenceName: string,
  options: OpenOptions = {}
): Promise<RealApp> {
  const pagePath = `/apps/${appId}/desktop.html`
  const dir = path.resolve('real-evidence', evidenceName)
  await mkdir(dir, { recursive: true })
  let ctx = await launchOnApp(appId, pagePath)
  let page = new WebContentsPage(ctx.app, pagePath)
  const js = <T>(expression: string): Promise<T> => page.evaluate<T>(expression)
  const q = (selector: string): string => `document.querySelector(${JSON.stringify(selector)})`
  const ready = async (): Promise<void> => {
    await page.waitFor(() => js<boolean>(`document.readyState === 'complete'`), {
      timeout: 30_000
    })
    if (options.ready) await page.waitForVisible(options.ready, { timeout: 30_000 })
    await recordNetwork(ctx, pagePath)
  }
  await ready()
  if (process.env['REAL_APPS_REQUIRE_SIGN_IN'] === '1') await mustBeSignedIn(page)
  if (currentTier() === 'paid') await spendGate(() => balanceOf(ctx), 0, `open ${appId}`)
  const findings: Finding[] = await readFile(path.join(dir, 'findings.json'), 'utf8').then(
    (text) => JSON.parse(text) as Finding[],
    () => []
  )
  const pageId = async (): Promise<number> => {
    const id = await findWebContentsId(ctx.app, pagePath)
    if (id === null) throw new Error(`no web contents for ${pagePath}`)
    return id
  }

  const app: RealApp = {
    get ctx() {
      return ctx
    },
    get page() {
      return page
    },
    pagePath,
    dir,
    js,
    text: (selector) =>
      js<string>(
        `(${q(selector)}?.innerText ?? ${q(selector)}?.textContent ?? '').replace(/\\s+/g, ' ').trim()`
      ),
    value: (selector) => js<string>(`String(${q(selector)}?.value ?? '')`),
    visible: (selector) => page.isVisible(selector),
    async set(selector, value) {
      await js(`(() => {
        const el = ${q(selector)}
        if (!el) throw new Error('no ' + ${JSON.stringify(selector)})
        const v = ${JSON.stringify(value)}
        if (el.type === 'checkbox' || el.type === 'radio') {
          if (el.checked !== Boolean(v)) el.click()
          return true
        }
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
          : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v))
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    },
    click: (selector) => page.click(selector),
    async shot(name) {
      await captureHostWindow(ctx.app, ctx.panel, path.join(dir, `${name}.png`)).catch(
        (err: unknown) => console.warn(`[real-app] no screenshot ${name}:`, err)
      )
    },
    async note(name, value) {
      await writeFile(path.join(dir, `${name}.json`), JSON.stringify(value, null, 2))
    },
    async saveMedia(selector, name) {
      const got = await js<{
        b64: string
        type: string
        kind: 'image' | 'video' | 'audio'
        width: number
        height: number
        seconds: number | null
        sha: string
      } | null>(`(async () => {
        const el = ${q(selector)}
        if (!el) return null
        const src = el.currentSrc || el.src || el.querySelector?.('source')?.src
        if (!src) return null
        const blob = await (await fetch(src)).blob()
        const buf = await blob.arrayBuffer()
        const hash = await crypto.subtle.digest('SHA-256', buf)
        const sha = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
        let bin = ''
        const bytes = new Uint8Array(buf)
        for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        const kind = el instanceof HTMLVideoElement ? 'video' : el instanceof HTMLAudioElement ? 'audio' : 'image'
        return {
          b64: btoa(bin),
          type: blob.type,
          kind,
          width: el.naturalWidth || el.videoWidth || 0,
          height: el.naturalHeight || el.videoHeight || 0,
          seconds: Number.isFinite(el.duration) ? el.duration : null,
          sha
        }
      })()`)
      if (!got) return null
      const bytes = Buffer.from(got.b64, 'base64')
      const ext =
        MEDIA_EXTENSIONS[got.type] ??
        (got.kind === 'video' ? 'mp4' : got.kind === 'audio' ? 'mp3' : 'png')
      const file = path.join(dir, `${name}.${ext}`)
      await writeFile(file, bytes)
      return {
        file,
        kind: got.kind,
        type: got.type,
        width: got.width,
        height: got.height,
        seconds: got.seconds,
        bytes: bytes.length,
        sha: got.sha
      }
    },
    balanceCents: () => balanceOf(ctx),
    async settledCents() {
      await new Promise((resolve) => setTimeout(resolve, 31_000))
      return app.balanceCents()
    },
    netProblems: (sinceMs = 0) =>
      ctx.app.evaluate((_electron, since) => {
        const store = (globalThis as unknown as { __net?: { problems: Record<string, unknown>[] } })
          .__net
        return (store?.problems ?? []).filter(
          (entry) =>
            (entry['kind'] === 'note' && since === 0) ||
            (entry['kind'] !== 'note' &&
              Date.parse(String(entry['at'])) >= since &&
              !(entry['kind'] === 'failed' && entry['canceled']))
        )
      }, sinceMs),
    async press(keyCode, modifiers = []) {
      await ctx.app.evaluate(
        ({ webContents }, payload) => {
          const wc = webContents.fromId(payload.id)!
          wc.focus()
          wc.sendInputEvent({
            type: 'keyDown',
            keyCode: payload.keyCode,
            modifiers: payload.modifiers
          })
          if (payload.keyCode === 'Enter' && payload.modifiers.length === 0) {
            wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: payload.modifiers })
          }
          wc.sendInputEvent({
            type: 'keyUp',
            keyCode: payload.keyCode,
            modifiers: payload.modifiers
          })
        },
        { id: await pageId(), keyCode, modifiers }
      )
      await new Promise((resolve) => setTimeout(resolve, 150))
    },
    async drag(points) {
      await ctx.app.evaluate(
        async ({ webContents }, payload) => {
          const wc = webContents.fromId(payload.id)!
          wc.focus()
          const at = (p: number[]): { x: number; y: number } => ({
            x: Math.round(p[0]!),
            y: Math.round(p[1]!)
          })
          const [first, ...rest] = payload.points
          wc.sendInputEvent({ type: 'mouseMove', ...at(first!) })
          wc.sendInputEvent({ type: 'mouseDown', ...at(first!), button: 'left', clickCount: 1 })
          for (const p of rest) {
            await new Promise((resolve) => setTimeout(resolve, 25))
            wc.sendInputEvent({
              type: 'mouseMove',
              ...at(p),
              button: 'left',
              modifiers: ['leftbuttondown']
            })
          }
          await new Promise((resolve) => setTimeout(resolve, 25))
          wc.sendInputEvent({
            type: 'mouseUp',
            ...at(rest.at(-1) ?? first!),
            button: 'left',
            clickCount: 1
          })
        },
        { id: await pageId(), points }
      )
      await new Promise((resolve) => setTimeout(resolve, 300))
    },
    async mouse(type, x, y) {
      await ctx.app.evaluate(
        ({ webContents }, payload) => {
          const wc = webContents.fromId(payload.id)!
          wc.focus()
          const at = { x: Math.round(payload.x), y: Math.round(payload.y) }
          if (payload.type === 'mouseDown') wc.sendInputEvent({ type: 'mouseMove', ...at })
          wc.sendInputEvent({ type: payload.type, ...at, button: 'left', clickCount: 1 })
        },
        { id: await pageId(), type, x, y }
      )
      await new Promise((resolve) => setTimeout(resolve, 200))
    },
    center: (selector) =>
      js<[number, number] | null>(`(() => {
        const el = ${q(selector)}
        if (!el) return null
        el.scrollIntoView({ block: 'center', inline: 'center' })
        const r = el.getBoundingClientRect()
        return [r.left + r.width / 2, r.top + r.height / 2]
      })()`),
    async chooseFiles(selector, make) {
      await js(`(async () => {
        const input = ${q(selector)}
        if (!input) throw new Error('no ' + ${JSON.stringify(selector)})
        const files = await (${make})()
        const transfer = new DataTransfer()
        for (const file of files) transfer.items.add(file)
        input.files = transfer.files
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return files.length
      })()`)
    },
    async dropFiles(selector, make) {
      await js(`(async () => {
        const target = ${q(selector)}
        if (!target) throw new Error('no ' + ${JSON.stringify(selector)})
        const files = await (${make})()
        const transfer = new DataTransfer()
        for (const file of files) transfer.items.add(file)
        for (const type of ['dragenter', 'dragover', 'drop']) {
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }))
        }
        return files.length
      })()`)
    },
    async offline(off) {
      await ctx.app.evaluate(
        async ({ webContents }, payload) => {
          const wc = webContents.fromId(payload.id)!
          await wc.debugger
            .sendCommand('Network.emulateNetworkConditions', {
              offline: payload.off,
              latency: 0,
              downloadThroughput: -1,
              uploadThroughput: -1
            })
            .catch(() => wc.session.enableNetworkEmulation({ offline: payload.off }))
        },
        { id: await pageId(), off }
      )
    },
    takes: () =>
      js<TakeSummary[]>(`(async () => {
        const db = await new Promise((ok, no) => {
          const r = indexedDB.open('comfy-apps-takes', 1)
          r.onupgradeneeded = () => r.result.createObjectStore('takes')
          r.onsuccess = () => ok(r.result)
          r.onerror = () => no(r.error)
        })
        const rows = await new Promise((ok, no) => {
          const out = []
          const req = db.transaction('takes').objectStore('takes').openCursor()
          req.onsuccess = () => {
            const c = req.result
            if (!c) return ok(out)
            if (String(c.key[0]).startsWith(${JSON.stringify(appId)})) out.push(c.value)
            c.continue()
          }
          req.onerror = () => no(req.error)
        })
        db.close()
        const brief = (v, depth) => {
          if (v instanceof Blob) return { blob: v.size, type: v.type }
          if (v == null || typeof v !== 'object') return typeof v === 'string' && v.length > 400 ? v.slice(0, 400) + '...' : v
          if (depth > 2) return '...'
          if (Array.isArray(v)) return v.slice(0, 12).map((x) => brief(x, depth + 1))
          return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'graph').slice(0, 60).map(([k, x]) => [k, brief(x, depth + 1)]))
        }
        return rows.map((t) => ({
          id: String(t.id),
          state: t.state ?? null,
          stage: t.stage ?? null,
          error: t.error ?? null,
          runId: t.runId ?? null,
          fields: brief(t, 0)
        }))
      })()`),
    async run(options = {}) {
      const go = options.go ?? '#go'
      const timeoutMs = options.timeoutMs ?? 600_000
      const expect = options.expect ?? 1
      const before = new Set((await app.takes()).map((t) => t.id))
      const startedAt = Date.now()
      const submitsBefore = (await app.submits(0)).length
      const shown = await js<string>(`document.getElementById('goPrice')?.title ?? ''`)
      await spendGate(app.balanceCents, reserveForShown(shown), `run ${appId}`)
      await app.click(go)
      const timeline: string[] = []
      let fresh: TakeSummary[] = []
      while (Date.now() - startedAt < timeoutMs) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        fresh = (await app.takes()).filter((t) => !before.has(t.id))
        const status = await app.text('#status')
        const live = await app.text('.live .stages li.on, .stages li.on, .cs-wait b')
        const line = `${status} | ${live} | ${fresh.map((t) => `${t.state}/${t.stage}`).join(',')}`
        const seconds = Math.round((Date.now() - startedAt) / 1000)
        if (timeline.at(-1)?.replace(/^\d+s /, '') !== line) timeline.push(`${seconds}s ${line}`)
        if (options.onTick) await options.onTick(seconds, fresh)
        const settled = fresh.filter(
          (t) => t.state && !['waiting', 'sending', 'queued'].includes(t.state)
        )
        if (fresh.length >= expect && settled.length === fresh.length) break
        if (!fresh.length && seconds > 25) break
      }
      const status = await app.text('#status')
      const allOk = fresh.length >= expect && fresh.every((t) => t.state === 'done')
      return {
        takes: fresh,
        seconds: Math.round((Date.now() - startedAt) / 1000),
        timeline,
        status,
        submits: (await app.submits(0)).length - submitsBefore,
        network: allOk ? undefined : await app.netProblems(startedAt)
      }
    },
    async takeFiles(takeId, name) {
      const got = await js<
        {
          field: string
          type: string
          b64: string
          sha: string
          probe: Record<string, unknown> | null
          sheet: string | null
        }[]
      >(`(async () => {
        const db = await new Promise((ok, no) => {
          const r = indexedDB.open('comfy-apps-takes', 1)
          r.onsuccess = () => ok(r.result)
          r.onerror = () => no(r.error)
        })
        const take = await new Promise((ok, no) => {
          let found = null
          const req = db.transaction('takes').objectStore('takes').openCursor()
          req.onsuccess = () => {
            const c = req.result
            if (!c) return ok(found)
            if (String(c.key[0]).startsWith(${JSON.stringify(appId)}) && String(c.key[2]) === ${JSON.stringify(takeId)}) found = c.value
            c.continue()
          }
          req.onerror = () => no(req.error)
        })
        db.close()
        if (!take) return []
        const blobs = []
        const walk = (v, at, depth) => {
          if (v instanceof Blob) return blobs.push([at, v])
          if (!v || typeof v !== 'object' || depth > 3) return
          for (const [k, x] of Object.entries(v)) walk(x, at ? at + '.' + k : k, depth + 1)
        }
        walk(take, '', 0)
        const mb = await import('/apps/vendor/mediabunny.min.mjs').catch(() => null)
        const probe = async (blob) => {
          if (blob.type.startsWith('image/')) {
            const bmp = await createImageBitmap(blob).catch(() => null)
            if (!bmp) return { undecodable: true }
            const c = new OffscreenCanvas(Math.min(256, bmp.width), Math.min(256, bmp.height))
            const g = c.getContext('2d')
            g.drawImage(bmp, 0, 0, c.width, c.height)
            const px = g.getImageData(0, 0, c.width, c.height).data
            let clear = 0
            for (let i = 3; i < px.length; i += 4) if (px[i] < 250) clear++
            return { width: bmp.width, height: bmp.height, seeThrough: Math.round((1000 * clear) / (px.length / 4)) / 1000 }
          }
          if (!mb) return null
          try {
            const input = new mb.Input({ source: new mb.BlobSource(blob), formats: mb.ALL_FORMATS })
            const v = await input.getPrimaryVideoTrack()
            const a = await input.getPrimaryAudioTrack()
            const stats = v ? await v.computePacketStats(400).catch(() => null) : null
            return {
              format: (await input.getFormat()).name,
              seconds: await input.computeDuration(),
              video: v ? { codec: v.codec, width: v.displayWidth, height: v.displayHeight, fps: stats?.averagePacketRate ?? null, frames: stats?.packetCount ?? null } : null,
              audio: a ? { codec: a.codec, channels: a.numberOfChannels, rate: a.sampleRate } : null
            }
          } catch (err) {
            return { error: String(err).slice(0, 200) }
          }
        }
        const sheetAlpha = new Map()
        const sheet = async (blob) => {
          if (!blob.type.startsWith('video/')) return null
          const video = document.createElement('video')
          video.muted = true
          video.preload = 'auto'
          video.src = URL.createObjectURL(blob)
          const ok = await new Promise((r) => { video.onloadeddata = () => r(true); video.onerror = () => r(false); setTimeout(() => r(false), 15000) })
          if (!ok || !video.videoWidth) return null
          const n = 6
          const w = 360
          const h = Math.round((w * video.videoHeight) / video.videoWidth)
          const canvas = document.createElement('canvas')
          canvas.width = w * 3
          canvas.height = h * 2
          const ctx = canvas.getContext('2d')
          for (let i = 0; i < n; i++) {
            const t = Math.min(video.duration - 0.05, (video.duration * i) / (n - 1))
            await new Promise((r) => { video.onseeked = () => r(); video.currentTime = Math.max(0, t); setTimeout(r, 5000) })
            ctx.drawImage(video, (i % 3) * w, Math.floor(i / 3) * h, w, h)
            ctx.fillStyle = 'rgba(0,0,0,0.6)'
            ctx.fillRect((i % 3) * w, Math.floor(i / 3) * h, 70, 22)
            ctx.fillStyle = '#fff'
            ctx.font = '14px sans-serif'
            ctx.fillText(t.toFixed(1) + ' s', (i % 3) * w + 6, Math.floor(i / 3) * h + 16)
          }
          const probe = document.createElement('canvas')
          probe.width = 128
          probe.height = Math.max(1, Math.round((128 * video.videoHeight) / video.videoWidth))
          const pg = probe.getContext('2d')
          pg.drawImage(video, 0, 0, probe.width, probe.height)
          const px = pg.getImageData(0, 0, probe.width, probe.height).data
          let clear = 0
          for (let i = 3; i < px.length; i += 4) if (px[i] < 250) clear++
          sheetAlpha.set(blob, Math.round((1000 * clear) / (px.length / 4)) / 1000)
          URL.revokeObjectURL(video.src)
          return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
        }
        const out = []
        for (const [field, blob] of blobs) {
          const buf = await blob.arrayBuffer()
          const hash = await crypto.subtle.digest('SHA-256', buf)
          const sha = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
          let bin = ''
          const bytes = new Uint8Array(buf)
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          const probed = await probe(blob)
          const drawn = await sheet(blob)
          if (probed && sheetAlpha.has(blob)) probed.lastFrameSeeThrough = sheetAlpha.get(blob)
          out.push({ field, type: blob.type, b64: btoa(bin), sha, probe: probed, sheet: drawn })
        }
        return out
      })()`)
      const files: TakeFile[] = []
      for (const item of got) {
        const bytes = Buffer.from(item.b64, 'base64')
        const ext = MEDIA_EXTENSIONS[item.type] ?? item.type.split('/')[1] ?? 'bin'
        const file = path.join(dir, `${name}-${item.field.replace(/[^A-Za-z0-9_-]/g, '_')}.${ext}`)
        await writeFile(file, bytes)
        if (item.sheet)
          await writeFile(file.replace(/\.[^.]+$/, '-sheet.jpg'), Buffer.from(item.sheet, 'base64'))
        files.push({
          field: item.field,
          file,
          type: item.type,
          bytes: bytes.length,
          sha: item.sha,
          probe: item.probe
        })
      }
      return files
    },
    chooseCloud: () => app.chooseWhere('Comfy Cloud'),
    async chooseWhere(label) {
      const trigger = '.where-run > button'
      if (!(await page.exists(trigger))) return false
      await app.click(trigger)
      await new Promise((resolve) => setTimeout(resolve, 600))
      const marked = await js<boolean>(`(() => {
        document.querySelectorAll('[data-e2e-pick]').forEach((el) => el.removeAttribute('data-e2e-pick'))
        const pick = [...document.querySelectorAll('button, [role="menuitem"], [role="option"]')].find((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && !el.disabled && (el.innerText || '').trim().startsWith(${JSON.stringify(label)}) && !el.closest('.where-run > button')
        })
        if (!pick) return false
        pick.setAttribute('data-e2e-pick', 'where')
        return true
      })()`)
      if (!marked) {
        await app.press('Escape')
        return false
      }
      await app.click('[data-e2e-pick="where"]')
      await new Promise((resolve) => setTimeout(resolve, 800))
      return js<boolean>(
        `!document.querySelector('.where-run.unchosen, .unchosen .where-run') && ([...document.querySelectorAll('.where-run [role="menuitemradio"][aria-checked="true"]')].some((el) => (el.innerText || '').trim().startsWith(${JSON.stringify(label)})))`
      )
    },
    async makeFiles(make) {
      const made = await js<{ name: string; b64: string }[]>(`(async () => {
        const files = await (${make})()
        const out = []
        for (const file of files) {
          const bytes = new Uint8Array(await file.arrayBuffer())
          let bin = ''
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
          out.push({ name: file.name, b64: btoa(bin) })
        }
        return out
      })()`)
      const folder = path.join(dir, 'inputs')
      await mkdir(folder, { recursive: true })
      const paths: string[] = []
      for (const item of made) {
        const file = path.join(folder, item.name)
        await writeFile(file, Buffer.from(item.b64, 'base64'))
        paths.push(file)
      }
      return paths
    },
    async pickFiles(selector, files) {
      const opened = () =>
        ctx.app.evaluate(
          () =>
            (globalThis as unknown as { __net?: { chooserOpened: number } }).__net?.chooserOpened ??
            0
        )
      const before = await opened()
      await ctx.app.evaluate((_electron, list) => {
        const store = (globalThis as unknown as { __net?: { pendingFiles: string[] | null } }).__net
        if (store) store.pendingFiles = list
      }, files)
      await app.click(selector)
      for (let i = 0; i < 25; i++) {
        await new Promise((resolve) => setTimeout(resolve, 200))
        if ((await opened()) > before) {
          await new Promise((resolve) => setTimeout(resolve, 800))
          return true
        }
      }
      await ctx.app.evaluate(() => {
        const store = (globalThis as unknown as { __net?: { pendingFiles: string[] | null } }).__net
        if (store) store.pendingFiles = null
      })
      return false
    },
    async holdRuns(on) {
      await ctx.app.evaluate((_electron, value) => {
        const store = (globalThis as unknown as { __net?: { hold: boolean; locked: boolean } })
          .__net
        if (store) store.hold = store.locked || value
      }, on)
    },
    submits: (sinceMs = 0) =>
      ctx.app.evaluate((_electron, since) => {
        const store = (
          globalThis as unknown as {
            __net?: { submits: { at: string; url: string; held: boolean; body: string | null }[] }
          }
        ).__net
        return (store?.submits ?? []).filter((entry) => Date.parse(entry.at) >= since)
      }, sinceMs),
    async finding(id, verdict, title, details) {
      const old = findings.findIndex((entry) => entry.id === id)
      if (old >= 0) findings.splice(old, 1)
      findings.push({ id, verdict, title, details })
      console.log(`[finding] ${verdict.toUpperCase()} ${id} ${title}`)
      await writeFile(path.join(dir, 'findings.json'), JSON.stringify(findings, null, 2))
    },
    bugs: () => findings.filter((entry) => entry.verdict === 'bug'),
    async reopen() {
      await ctx.cleanup()
      ctx = await launchOnApp(appId, pagePath)
      page = new WebContentsPage(ctx.app, pagePath)
      await ready()
    },
    async close() {
      const problems = await app.netProblems(0).catch(() => [])
      await writeFile(
        path.join(dir, `network-problems-${Date.now()}.json`),
        JSON.stringify(problems, null, 2)
      ).catch(() => {})
      await ctx.cleanup()
    }
  }
  return app
}
