import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { expect, test } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'

import {
  createShutdown,
  processStartTime,
  type ShutdownHandle,
  type ShutdownTarget
} from './appShutdown'
import { evalWithRetry } from './evalRetry'
import { FOREGROUND_PROJECTS, isBackgroundRun } from './focusMode'
import {
  guardRendererErrors,
  rendererErrorSummary,
  type RendererErrorExemption,
  type RendererErrorRecord
} from './rendererErrorGuard'
import { recordVideoOptions } from './videoRecording'

const HELPER_TRACKING_INTERVAL_MS = 5_000

export interface LauncherAppHandle {
  application: ElectronApplication
  homeDir: string
  rendererErrors: () => RendererErrorRecord[]
  cleanup: () => Promise<void>
}

export interface SeedOptions {
  posthogPort?: number
  installations?: SeedInstallation[]
  settings?: Record<string, unknown>
  usePersistedSettings?: boolean
  onSetup?: (paths: { homeDir: string; appDataDir: string }) => Promise<void>
  opsFlags?: Record<string, unknown>
  proxyServer?: string
  resetHostedWorkspaceCache?: boolean
  profileDir?: string
  userDataDir?: string
  rendererUrl?: string
  rendererErrorExemptions?: RendererErrorExemption[]
  extraArgs?: string[]
  extraEnv?: Record<string, string>
  requires?: string[]
  invisibleWindows?: boolean
}

export interface SeedInstallation {
  id?: string
  name?: string
  sourceId?: string
  installPath?: string
  status?: string
  snapshots?: SeedSnapshot[]
  [key: string]: unknown
}

export interface SeedSnapshot {
  version?: 1
  createdAt?: string
  trigger: 'boot' | 'restart' | 'manual' | 'pre-update' | 'post-update' | 'post-restore'
  label?: string | null
  comfyui: {
    ref: string
    commit: string | null
    releaseTag: string
    variant: string
    baseTag?: string
    commitsAhead?: number
  }
  customNodes?: unknown[]
  pipPackages?: Record<string, string>
  pythonVersion?: string
  updateChannel?: string
  skipPipSync?: boolean
}

function formatSeedTimestamp(date: Date): string {
  const pad = (n: number, len = 2): string => String(n).padStart(len, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}_${pad(date.getMilliseconds(), 3)}`
}

function buildIsolatedEnv(
  homeDir: string,
  settingsSeed?: Record<string, unknown>,
  opsFlagsSeed?: Record<string, unknown>
): Record<string, string> {
  const inheritedEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
  )

  const env: Record<string, string> = {
    ...inheritedEnv,
    HOME: homeDir,
    USERPROFILE: homeDir,
    XDG_CONFIG_HOME: path.join(homeDir, '.config'),
    XDG_CACHE_HOME: path.join(homeDir, '.cache'),
    XDG_DATA_HOME: path.join(homeDir, '.local', 'share'),
    XDG_STATE_HOME: path.join(homeDir, '.local', 'state'),
    E2E: '1'
  }

  delete env['ELECTRON_RENDERER_URL']

  if (process.platform === 'win32') {
    env['APPDATA'] = path.join(homeDir, 'AppData', 'Roaming')
    env['LOCALAPPDATA'] = path.join(homeDir, 'AppData', 'Local')
  }

  if (process.platform === 'darwin') {
    env['CFFIXED_USER_HOME'] = homeDir
  }

  const effectiveSeed: Record<string, unknown> = {
    firstUseCompleted: false,
    telemetryEnabled: false,
    homeTourDone: true,
    ...(settingsSeed ?? {})
  }
  env['E2E_SETTINGS_SEED'] = JSON.stringify(effectiveSeed)

  if (opsFlagsSeed) env['E2E_OPS_FLAGS_SEED'] = JSON.stringify(opsFlagsSeed)

  return env
}

async function showWindowAndLogAppEvents(application: ElectronApplication): Promise<void> {
  const page = await application.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await evalWithRetry(() =>
    application.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (win && !win.isVisible()) win.show()
    })
  )

  await evalWithRetry(() =>
    application.evaluate(({ app: electronApp, dialog }) => {
      dialog.showErrorBox = () => {}
      const marked = electronApp as typeof electronApp & {
        __e2eRendererLossLogged?: boolean
      }
      if (!marked.__e2eRendererLossLogged) {
        marked.__e2eRendererLossLogged = true
        electronApp.on('render-process-gone', (_event, contents, details) => {
          const pageWithoutSecrets = (): string => {
            if (contents.isDestroyed()) return '(destroyed)'
            try {
              const { protocol, host, pathname } = new URL(contents.getURL())
              return `${protocol}//${host}${pathname}`
            } catch {
              return '(unparsed)'
            }
          }
          console.error(
            `[e2e-harness] renderer gone reason=${details.reason} exitCode=${details.exitCode} page=${pageWithoutSecrets()}`
          )
        })
        electronApp.on('child-process-gone', (_event, details) => {
          console.error(
            `[e2e-harness] child process gone type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`
          )
        })
        for (const name of ['before-quit', 'will-quit', 'quit'] as const) {
          electronApp.on(name as 'quit', () => {
            console.error(`[e2e-harness] app ${name}\n${new Error().stack ?? ''}`)
          })
        }
        const quit = electronApp.quit.bind(electronApp)
        electronApp.quit = () => {
          console.error(`[e2e-harness] app.quit() called\n${new Error().stack ?? ''}`)
          quit()
        }
        const exit = electronApp.exit.bind(electronApp)
        electronApp.exit = (code?: number) => {
          console.error(`[e2e-harness] app.exit(${code}) called\n${new Error().stack ?? ''}`)
          exit(code)
        }
      }
    })
  )
}

export async function launchLauncherApp(options?: SeedOptions): Promise<LauncherAppHandle> {
  const reuseDir = options?.profileDir ?? process.env['REAL_COMFY_REUSE_DIR']
  const homeDir = reuseDir
    ? path.resolve(reuseDir)
    : await mkdtemp(path.join(os.tmpdir(), 'comfyui-launcher-e2e-'))
  if (reuseDir) {
    console.log(`[e2e-harness] reusing profile dir: ${homeDir}`)
  } else {
    console.log(`[e2e-harness] fresh profile dir: ${homeDir}`)
    console.log(
      `[e2e-harness] re-export as REAL_COMFY_REUSE_DIR=${homeDir} to rerun individual tests against this profile`
    )
  }

  const appDataDir =
    process.platform === 'win32'
      ? path.join(homeDir, 'AppData', 'Roaming', 'comfyui-desktop-2')
      : process.platform === 'darwin'
        ? path.join(homeDir, 'Library', 'Application Support', 'comfyui-desktop-2')
        : path.join(homeDir, '.config', 'comfyui-desktop-2')
  await mkdir(appDataDir, { recursive: true })

  if (options?.onSetup) {
    await options.onSetup({ homeDir, appDataDir })
  }

  const seedRecords = (options?.installations ?? []).map((inst, i) => {
    const { snapshots: _snapshots, ...rest } = inst
    return {
      id: inst.id ?? `inst-test-${i}`,
      name: inst.name ?? `Test Install ${i + 1}`,
      createdAt: new Date().toISOString(),
      installPath: inst.installPath ?? path.join(homeDir, `install-${i}`),
      sourceId: inst.sourceId ?? 'standalone',
      status: inst.status ?? 'installed',
      ...rest
    }
  })

  for (const record of seedRecords) {
    if (!record.installPath) continue
    try {
      await stat(record.installPath)
    } catch {
      continue
    }
    await mkdir(path.join(record.installPath, '.launcher'), { recursive: true })
  }

  if (options?.installations) {
    const { writeFile: writeFileFs } = await import('node:fs/promises')
    for (let i = 0; i < options.installations.length; i++) {
      const snaps = options.installations[i]!.snapshots
      if (!snaps || snaps.length === 0) continue
      const installPath = seedRecords[i]!.installPath
      const snapshotsDir = path.join(installPath, '.launcher', 'snapshots')
      await mkdir(snapshotsDir, { recursive: true })
      for (let j = 0; j < snaps.length; j++) {
        const s = snaps[j]!
        const createdAt =
          s.createdAt ?? new Date(Date.now() - (snaps.length - j) * 1000).toISOString()
        const full = {
          version: 1,
          createdAt,
          trigger: s.trigger,
          label: s.label ?? null,
          comfyui: s.comfyui,
          customNodes: s.customNodes ?? [],
          pipPackages: s.pipPackages ?? {},
          pythonVersion: s.pythonVersion,
          updateChannel: s.updateChannel ?? 'stable',
          ...(s.skipPipSync ? { skipPipSync: true } : {})
        }
        const filename = `${formatSeedTimestamp(new Date(createdAt))}-${s.trigger}-${(j + 1).toString(16).padStart(6, '0')}.json`
        await writeFileFs(path.join(snapshotsDir, filename), JSON.stringify(full, null, 2))
      }
    }
  }

  const args = ['.']
  for (const required of options?.requires ?? []) args.unshift('-r', required)
  if (options?.posthogPort !== undefined) {
    args.unshift('-r', path.resolve('e2e/support/blockExternalTelemetry.cjs'))
  }
  if (isBackgroundRun() && !FOREGROUND_PROJECTS.includes(test.info().project.name)) {
    args.unshift(
      '-r',
      path.resolve('e2e/support/backgroundShim.cjs'),
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows'
    )
  }
  if (options?.proxyServer)
    args.push('--proxy-server=' + options.proxyServer, '--proxy-bypass-list=<-loopback>')
  if (options?.resetHostedWorkspaceCache) args.push('--reset-hosted-workspace-cache')
  if (options?.userDataDir) {
    args.push(`--user-data-dir=${options.userDataDir}`)
  }
  if (options?.extraArgs) args.push(...options.extraArgs)
  if (process.platform === 'darwin') args.push('--use-mock-keychain')
  if (process.platform === 'linux') {
    args.push('--no-sandbox')
    const ozone = process.env['E2E_OZONE_PLATFORM']
    if (ozone) args.push(`--ozone-platform=${ozone}`)
  }

  let persistedSettings: Record<string, unknown> = {}
  if (reuseDir && !options?.usePersistedSettings) {
    try {
      const parsed: unknown = JSON.parse(
        await readFile(path.join(appDataDir, 'settings.json'), 'utf-8')
      )
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        persistedSettings = parsed as Record<string, unknown>
      }
    } catch {}
    delete persistedSettings['telemetryEnabled']
  }
  const env = buildIsolatedEnv(
    homeDir,
    { ...persistedSettings, ...(options?.settings ?? {}) },
    options?.opsFlags
  )
  delete env['E2E_POSTHOG_PORT']
  if (options?.usePersistedSettings) delete env['E2E_SETTINGS_SEED']
  if (options?.posthogPort !== undefined) env['E2E_POSTHOG_PORT'] = String(options.posthogPort)
  if (seedRecords.length > 0) {
    env['E2E_INSTALLATIONS_SEED'] = JSON.stringify(seedRecords)
  }
  if (options?.rendererUrl) env['ELECTRON_RENDERER_URL'] = options.rendererUrl
  if (options?.invisibleWindows) env['E2E_INVISIBLE_WINDOWS'] = '1'
  Object.assign(env, options?.extraEnv ?? {})

  const recordVideo = recordVideoOptions()
  const application = await electron.launch({
    args,
    env,
    ...(recordVideo ? { recordVideo } : {})
  })
  application.on('console', (message) => {
    if (message.text().startsWith('[hosted-workspace] Falling back to bundled Home:')) {
      console.warn(message.text())
    }
  })
  const rendererGuard = guardRendererErrors(application.context(), {
    devServerOrigin: options?.rendererUrl ? new URL(options.rendererUrl).origin : undefined,
    exemptions: options?.rendererErrorExemptions
  })

  let connectionClosed = false
  application.once('close', () => {
    connectionClosed = true
  })
  const shutdownTarget = (appPid?: number, appStartTime?: string): ShutdownTarget => ({
    launcher: application.process() ?? undefined,
    appPid,
    appStartTime,
    profileDir: homeDir,
    closeGracefully: () => application.close(),
    connectionClosed: () => connectionClosed
  })

  application.process()?.once('exit', (code, signal) => {
    console.log(
      `[e2e-harness] app process ended at ${new Date().toISOString()} code=${code} signal=${signal}`
    )
  })

  let shutdownHandle: ShutdownHandle
  try {
    await showWindowAndLogAppEvents(application)
    const appPid = await evalWithRetry(() => application.evaluate(() => globalThis.process.pid))
    shutdownHandle = createShutdown(shutdownTarget(appPid, startTimeOrUnknown(appPid)))
  } catch (error) {
    rendererGuard.stop()
    await createShutdown(shutdownTarget())
      .shutdown()
      .catch((stopError: unknown) => {
        console.error(`[e2e-harness] could not stop the app after a failed launch: ${stopError}`)
      })
    throw error
  }
  const { shutdown, trackHelpers } = shutdownHandle
  const trackHelpersNow = (): void => {
    try {
      trackHelpers()
    } catch {}
  }
  trackHelpersNow()
  const helperWatch = setInterval(trackHelpersNow, HELPER_TRACKING_INTERVAL_MS)
  helperWatch.unref()

  const cleanup = async (): Promise<void> => {
    clearInterval(helperWatch)
    rendererGuard.stop()
    await shutdown()
    if (!reuseDir) {
      await rm(homeDir, { recursive: true, force: true })
    }
    const unexpected = rendererGuard.unexpected()
    expect.soft(unexpected, rendererErrorSummary(unexpected)).toEqual([])
  }

  return { application, homeDir, rendererErrors: rendererGuard.records, cleanup }
}

function startTimeOrUnknown(appPid: number): string | undefined {
  try {
    return processStartTime(appPid)
  } catch (error) {
    console.warn(
      `[e2e-harness] could not read the start time of app process ${appPid}, so cleanup goes through the launcher only: ${error}`
    )
    return undefined
  }
}

export async function waitForAppExit(
  application: ElectronApplication,
  timeoutMs = 10_000
): Promise<void> {
  const child = application.process()
  if (child.exitCode !== null) return

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit)
      reject(new Error(`Electron app did not exit within ${timeoutMs}ms`))
    }, timeoutMs)

    const onExit = (): void => {
      clearTimeout(timer)
      resolve()
    }

    child.once('exit', onExit)
  })
}
