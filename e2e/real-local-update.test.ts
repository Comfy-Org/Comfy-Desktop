import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { test } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { PROFILE_DIR } from './support/realApp'
import { captureHostWindow } from './support/windowCapture'

const INSTALL = process.env['REAL_LOCAL_INSTALL'] ?? ''
const dir = path.resolve('real-evidence', 'real-local-update')
let ctx: AppContext
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

interface Installation {
  id: string
  name: string
  installPath?: string
  version?: string
  status?: string
  statusTag?: unknown
}

test.beforeAll(async () => {
  test.setTimeout(180_000)
  await mkdir(dir, { recursive: true })
  ctx = await launchApp({
    profileDir: PROFILE_DIR,
    settings: { firstUseCompleted: true, telemetryEnabled: false, language: 'en' }
  })
})

test.afterAll(async () => {
  await ctx?.cleanup()
})

async function shot(name: string): Promise<void> {
  await captureHostWindow(ctx.app, ctx.panel, path.join(dir, `${name}.png`)).catch(() => null)
}

const buttons = (): Promise<{ text: string; testid: string | null }[]> =>
  ctx.panel.evaluate(
    `[...document.querySelectorAll('button, [role="menuitem"], a')].filter((b) => b.getBoundingClientRect().width > 0).map((b) => ({ text: (b.innerText || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 60), testid: b.getAttribute('data-testid') })).filter((b) => b.text || b.testid)`
  )

async function clickMatching(pattern: RegExp): Promise<string | null> {
  const picked = await ctx.panel.evaluate<string | null>(`(() => {
    document.querySelectorAll('[data-e2e-pick]').forEach((el) => el.removeAttribute('data-e2e-pick'))
    const re = new RegExp(${JSON.stringify(pattern.source)}, 'i')
    const el = [...document.querySelectorAll('button, [role="menuitem"], a')].find((b) => b.getBoundingClientRect().width > 0 && !b.disabled && re.test((b.innerText || b.getAttribute('aria-label') || '').trim()))
    if (!el) return null
    el.setAttribute('data-e2e-pick', '1')
    return (el.innerText || el.getAttribute('aria-label') || '').trim()
  })()`)
  if (picked) await ctx.panel.click('[data-e2e-pick="1"]')
  return picked
}

const mine = async (): Promise<Installation | undefined> =>
  (await ctx.panel.evaluate<Installation[]>(`window.api.getInstallations()`)).find(
    (i) => !!i.installPath && path.resolve(i.installPath) === path.resolve(INSTALL)
  )

test('@real-apps update the local ComfyUI through Desktop', async () => {
  test.skip(!INSTALL, 'REAL_LOCAL_INSTALL not set')
  test.setTimeout(1_800_000)
  const log: unknown[] = []
  const start = await mine()
  log.push({ step: 'start', version: start?.version, tag: start?.statusTag })
  await wait(3000)
  await shot('1-opened')
  log.push({ step: 'opened', buttons: await buttons() })
  if (process.env['REAL_LOCAL_UPDATE_GO'] !== '1') {
    await ctx.panel.click('[data-testid="build-actions-menu-trigger"]')
    await wait(1000)
    await shot('1b-menu')
    log.push({ step: 'menu (look only)', buttons: await buttons() })
    await writeFile(path.join(dir, 'log.json'), JSON.stringify(log, null, 2))
    return
  }
  let clicked: string | null = (await ctx.panel.click('[data-testid="build-update-open"]'))
    ? 'build-update-open'
    : null
  log.push({ step: 'click update', clicked })
  if (!clicked) {
    await ctx.panel.click('[data-testid="build-actions-menu-trigger"]')
    await wait(1000)
    log.push({ step: 'menu', buttons: await buttons() })
    clicked = await clickMatching(/update/)
    log.push({ step: 'menu update', clicked })
  }
  await wait(2500)
  await shot('2-after-update-click')
  log.push({ step: 'after click', buttons: await buttons() })
  const confirm = await clickMatching(/^update/)
  log.push({ step: 'confirm', confirm })
  const started = Date.now()
  let last = ''
  while (Date.now() - started < 1_500_000) {
    await wait(10_000)
    const now = await mine()
    const text = await ctx.panel.evaluate<string>(
      `document.body.innerText.replace(/\\s+/g, ' ').slice(0, 600)`
    )
    const line = `${now?.version} ${now?.status} ${JSON.stringify(now?.statusTag ?? null)}`
    if (line !== last) {
      log.push({ step: 'poll', seconds: Math.round((Date.now() - started) / 1000), line, text })
      last = line
      await shot(`3-progress-${Math.round((Date.now() - started) / 1000)}s`)
    }
    if (now?.version === 'v0.47.2' && now.status === 'installed') break
    if (/failed|error/i.test(text) && Date.now() - started > 30_000) {
      log.push({ step: 'error text', text })
    }
  }
  await shot('4-end')
  const end = await mine()
  log.push({ step: 'end', version: end?.version, status: end?.status, tag: end?.statusTag })
  await writeFile(path.join(dir, 'log.json'), JSON.stringify(log, null, 2))
  console.log(`[local-update] ${start?.version} -> ${end?.version} (${end?.status})`)
})
