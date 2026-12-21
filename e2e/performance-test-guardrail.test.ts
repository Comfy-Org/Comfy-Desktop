import os from 'node:os'
import path from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { launchApp, type AppContext } from './launchApp'
import { expectChooserVisible } from './support/chooserHelpers'
import { getIpcInvocations, getRunningSessionSnapshot } from './support/devHooks'
import { reserveFreePort, writeFakeComfyInstall } from './support/fakeComfyInstall'

const BENCH_ID = 'inst-perf-guard-bench'
const OTHER_ID = 'inst-perf-guard-other'
const PERF_SESSION = `performance-test:${BENCH_ID}`

let profileDir = ''
const installPaths: Record<string, string> = {}
const ports: Record<string, number> = {}
let ctx: AppContext | null = null

test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

interface LaunchResult {
  ok: boolean
  message?: string
  blockingSessions?: Array<{ sessionId: string; name: string }>
}

async function launch(installationId: string, sessionKey: string): Promise<LaunchResult> {
  const actionData =
    sessionKey === PERF_SESSION
      ? { launchModeOverride: 'console', autoPortOnConflict: true, sessionIdOverride: PERF_SESSION }
      : { launchModeOverride: 'console' }
  return await ctx!.panel.evaluate<LaunchResult>(
    `window.api.runAction(${JSON.stringify(installationId)}, 'launch', ${JSON.stringify(actionData)})`
  )
}

async function stop(sessionKey: string): Promise<void> {
  await ctx!.panel.evaluate(`window.api.stopComfyUI(${JSON.stringify(sessionKey)})`)
  await expect.poll(() => getRunningSessionSnapshot(ctx!.app, sessionKey)).toBeNull()
}

async function events(name: string): Promise<Array<Record<string, unknown>>> {
  return (await getIpcInvocations(ctx!.app, `telemetry:${name}`)) as Array<Record<string, unknown>>
}

const installation = (id: string, name: string) => ({
  id,
  name,
  sourceId: 'comfybuilder',
  sourceLabel: 'ComfyBuilder',
  installPath: installPaths[id],
  status: 'installed',
  launchArgs: `--port ${ports[id]} --enable-assets`,
  launchMode: 'console',
  seen: true
})

test.beforeAll(async () => {
  test.setTimeout(180_000)
  profileDir = await mkdtemp(path.join(os.tmpdir(), 'comfyui-perf-guard-profile-'))
  const taken = new Set<number>()
  const freshPort = async (): Promise<number> => {
    let port = await reserveFreePort()
    while (taken.has(port)) port = await reserveFreePort()
    taken.add(port)
    return port
  }
  for (const id of [BENCH_ID, OTHER_ID]) {
    installPaths[id] = await mkdtemp(path.join(os.tmpdir(), `comfyui-${id}-`))
    ports[id] = await freshPort()
    await writeFakeComfyInstall({ installPath: installPaths[id]!, port: ports[id]! })
  }
  ctx = await launchApp({
    profileDir,
    settings: {
      firstUseCompleted: true,
      telemetryEnabled: false,
      hasSeenCentralPillHint: true,
      language: 'en'
    },
    installations: [
      installation(BENCH_ID, 'Bench Install'),
      installation(OTHER_ID, 'Other Install')
    ]
  })
  await expectChooserVisible(ctx.panel)
})

test.afterAll(async () => {
  for (const key of [PERF_SESSION, BENCH_ID, OTHER_ID]) {
    await ctx?.panel.evaluate(`window.api.stopComfyUI(${JSON.stringify(key)})`).catch(() => {})
  }
  await ctx?.cleanup()
  if (profileDir) await rm(profileDir, { recursive: true, force: true })
  for (const dir of Object.values(installPaths)) await rm(dir, { recursive: true, force: true })
})

test('a Performance Test is refused while another installation runs, and named @linux @macos', async () => {
  const other = await launch(OTHER_ID, OTHER_ID)
  expect(other, other.message).toMatchObject({ ok: true })

  const bootsBefore = (await events('comfy.platform.comfyui.boot_started')).length
  const perf = await launch(BENCH_ID, PERF_SESSION)

  expect(perf.ok).toBe(false)
  expect(perf.message).toContain('Stop the running builds then run the test again.')
  expect(perf.blockingSessions).toEqual([{ sessionId: OTHER_ID, name: 'Other Install' }])
  expect(await events('comfy.platform.performance_test.refused')).toEqual([
    expect.objectContaining({ installation_id: BENCH_ID, other_count: 1 })
  ])
  expect(await getRunningSessionSnapshot(ctx!.app, PERF_SESSION)).toBeNull()
  expect(
    (await events('comfy.platform.comfyui.boot_started')).length,
    'no ComfyUI was started'
  ).toBe(bootsBefore)
  expect(await getRunningSessionSnapshot(ctx!.app, OTHER_ID)).not.toBeNull()
})

test('once that is stopped, the Performance Test boots on its installation, on its own port @linux @macos', async () => {
  await stop(OTHER_ID)

  const perf = await launch(BENCH_ID, PERF_SESSION)

  expect(perf, perf.message).toMatchObject({ ok: true })
  const boot = (await events('comfy.platform.comfyui.boot_started')).at(-1)!
  expect(boot).toMatchObject({ session_kind: 'performance_test' })
  expect(boot.port_bumped_from ?? boot.port).toBe(ports[BENCH_ID])
  expect((await getRunningSessionSnapshot(ctx!.app, PERF_SESSION))?.port).toBe(boot.port)
  expect((await events('comfy.platform.comfyui.boot_completed')).at(-1)).toMatchObject({
    session_kind: 'performance_test'
  })
})

test('another installation still launches while a Performance Test runs @linux @macos', async () => {
  const other = await launch(OTHER_ID, OTHER_ID)

  expect(other, other.message).toMatchObject({ ok: true })
  expect((await events('comfy.platform.comfyui.boot_completed')).at(-1)).toMatchObject({
    session_kind: 'normal'
  })
  await stop(OTHER_ID)
  await stop(PERF_SESSION)
})
