import type { AppContext } from '../launchApp'
import type { WebContentsPage } from './cdpPages'
import { openRealApp, type Finding, type Verdict } from './realApp'
import { P2I_RESERVE_CENTS, spendGate } from './realSpend'

export { PROFILE_DIR, type Finding, type Verdict } from './realApp'
export const APP_PAGE = '/apps/prompt-to-image/desktop.html'

export interface RunOutcome {
  network?: Record<string, unknown>[]
  alerts?: string[]
  ok: boolean
  status: string
  statusIsError: boolean
  seconds: number
  stages: string[]
  versionsBefore: number
  versionsAfter: number
}

export interface Studio {
  ctx: AppContext
  page: WebContentsPage
  dir: string
  js<T>(expression: string): Promise<T>
  text(id: string): Promise<string>
  value(id: string): Promise<string>
  set(id: string, value: string | number | boolean): Promise<void>
  click(id: string): Promise<boolean>
  versions(): Promise<number>
  status(): Promise<{ text: string; error: boolean }>
  shot(name: string): Promise<void>
  note(name: string, value: unknown): Promise<void>
  saveArt(
    name: string
  ): Promise<{ width: number; height: number; bytes: number; sha: string } | null>
  balanceCents(): Promise<number | null>
  settledCents(): Promise<number | null>
  generate(options?: { timeoutMs?: number; expectNew?: number }): Promise<RunOutcome>
  waitIdle(timeoutMs?: number): Promise<void>
  netProblems(sinceMs?: number): Promise<Record<string, unknown>[]>
  failures(): Promise<string[]>
  dismissFailures(): Promise<void>
  tryRun(): Promise<{ status: string; error: boolean; queued: boolean; focus: string; run: string }>
  press(keyCode: string, modifiers?: ('control' | 'shift' | 'alt' | 'meta')[]): Promise<void>
  drag(points: [number, number][]): Promise<void>
  mouse(type: 'mouseDown' | 'mouseUp', x: number, y: number): Promise<void>
  chooseFiles(inputId: string, make: string): Promise<void>
  offline(off: boolean): Promise<void>
  finding(id: string, verdict: Verdict, title: string, details?: unknown): Promise<void>
  bugs(): Finding[]
  chooseWhere(label: string): Promise<boolean>
  close(): Promise<void>
}

export async function openStudio(evidenceName: string): Promise<Studio> {
  const app = await openRealApp('prompt-to-image', evidenceName, { ready: '#run' })
  const { page, js } = app
  await page.waitFor(
    () =>
      js<boolean>(
        `(document.getElementById('run-destination')?.innerText ?? '').trim().length > 0`
      ),
    { timeout: 30_000 }
  )
  const q = (id: string): string => `document.getElementById(${JSON.stringify(id)})`
  const hash = (id: string): string => `#${id}`

  const studio: Studio = {
    get ctx() {
      return app.ctx
    },
    page,
    dir: app.dir,
    js,
    text: (id) => app.text(hash(id)),
    value: (id) => app.value(hash(id)),
    set: (id, value) => app.set(hash(id), value),
    click: (id) => app.click(hash(id)),
    versions: () => js<number>(`${q('versions')}?.children.length ?? 0`),
    status: () =>
      js<{ text: string; error: boolean }>(`(() => {
        const el = ${q('status')}
        return { text: (el?.textContent ?? '').trim(), error: !!el?.classList.contains('error') }
      })()`),
    shot: app.shot,
    note: app.note,
    async saveArt(name) {
      const saved = await app.saveMedia('#art', name)
      return saved
        ? { width: saved.width, height: saved.height, bytes: saved.bytes, sha: saved.sha }
        : null
    },
    balanceCents: app.balanceCents,
    settledCents: app.settledCents,
    async generate(options = {}) {
      const timeoutMs = options.timeoutMs ?? 300_000
      const expectNew = options.expectNew ?? 1
      await studio.dismissFailures()
      const versionsBefore = await studio.versions()
      const stages: string[] = []
      await spendGate(app.balanceCents, P2I_RESERVE_CENTS, 'prompt to image')
      const startedAt = Date.now()
      await page.click('#run')
      let status = { text: '', error: false }
      let failures: string[] = []
      const alerts: string[] = []
      while (Date.now() - startedAt < timeoutMs) {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        const versionsNow = await studio.versions()
        status = await studio.status()
        const stage = await studio.text('activity-stage')
        const line = `${status.text} | ${stage}`
        if (stages.at(-1) !== line) stages.push(line)
        if (versionsNow >= versionsBefore + expectNew) break
        if (status.error && !alerts.includes(status.text)) alerts.push(status.text)
        failures = await studio.failures()
        if (failures.length) break
        const queueHidden = await js<boolean>(`${q('queue-panel')}?.hidden !== false`)
        if (queueHidden && Date.now() - startedAt > 8000 && versionsNow === versionsBefore) break
      }
      const seconds = Math.round((Date.now() - startedAt) / 1000)
      await new Promise((resolve) => setTimeout(resolve, 400))
      const versionsAfter = await studio.versions()
      if (!failures.length) status = await studio.status()
      if (failures.length) {
        await studio.shot(`run-failed-${Date.now()}`)
        await studio.dismissFailures()
        status = { text: failures.join(' || '), error: true }
      }
      const ok = versionsAfter >= versionsBefore + expectNew && !failures.length
      return {
        network: ok && !alerts.length ? undefined : await studio.netProblems(startedAt),
        alerts: alerts.length ? alerts : undefined,
        ok,
        status: status.text,
        statusIsError: status.error,
        seconds,
        stages,
        versionsBefore,
        versionsAfter
      }
    },
    async waitIdle(timeoutMs = 300_000) {
      await page.waitFor(() => js<boolean>(`${q('queue-panel')}?.hidden !== false`), {
        timeout: timeoutMs
      })
    },
    netProblems: app.netProblems,
    failures: () =>
      js<string[]>(
        `Array.from(document.querySelectorAll('#jobs li.error')).map((li) => (li.querySelector('small')?.textContent ?? '').trim())`
      ),
    async dismissFailures() {
      await js(`(() => {
        for (const li of document.querySelectorAll('#jobs li.error')) {
          const buttons = li.querySelectorAll('button')
          buttons[buttons.length - 1]?.click()
        }
        return true
      })()`)
    },
    async tryRun() {
      await page.click('#run')
      await new Promise((resolve) => setTimeout(resolve, 1200))
      const status = await studio.status()
      return {
        status: status.text,
        error: status.error,
        queued: await js<boolean>(`${q('queue-panel')}?.hidden === false`),
        focus: await js<string>(`document.activeElement?.id ?? ''`),
        run: await studio.text('run')
      }
    },
    press: app.press,
    drag: app.drag,
    mouse: app.mouse,
    chooseFiles: (inputId, make) => app.chooseFiles(hash(inputId), make),
    offline: app.offline,
    finding: app.finding,
    bugs: app.bugs,
    chooseWhere: app.chooseWhere,
    close: app.close
  }
  return studio
}
