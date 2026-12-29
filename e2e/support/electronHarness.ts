import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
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
import { isolatedElectronLaunch } from './isolatedElectron'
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

export function installedDesktopExecutable(): string | undefined {
  return process.env['DESKTOP_EXECUTABLE'] || undefined
}

const SEEDS_ONLY_SOURCE_BUILDS_READ = [
  'installations',
  'opsFlags',
  'posthogPort',
  'requires',
  'rendererUrl'
] as const satisfies readonly (keyof SeedOptions)[]

export function assertInstalledAppSupports(options: SeedOptions = {}): void {
  const unsupported = SEEDS_ONLY_SOURCE_BUILDS_READ.filter((name) => options[name] !== undefined)
  if (unsupported.length > 0) {
    throw new Error(`An installed Desktop ignores these launch options: ${unsupported.join(', ')}`)
  }
}

export function buildTestLaunch(
  homeDir: string,
  args: string[],
  projectName: string,
  options: Pick<SeedOptions, 'settings' | 'opsFlags' | 'posthogPort' | 'extraEnv'> = {},
  installed = false
) {
  const blockExternalTelemetry =
    installed || projectName !== 'real-comfy' || options.posthogPort !== undefined
  const launch = isolatedElectronLaunch(
    homeDir,
    blockExternalTelemetry && !installed
      ? ['-r', path.resolve('e2e/support/blockExternalTelemetry.cjs'), ...args]
      : args
  )
  const { env } = launch
  Object.assign(env, options.extraEnv)
  env['E2E'] = '1'
  if (blockExternalTelemetry) env['COMFY_DESKTOP_POSTHOG_ENABLED'] = '0'
  delete env['E2E_POSTHOG_PORT']
  if (options.posthogPort !== undefined) env['E2E_POSTHOG_PORT'] = String(options.posthogPort)

  const effectiveSeed: Record<string, unknown> = {
    firstUseCompleted: false,
    telemetryEnabled: false,
    homeTourDone: true,
    ...options.settings
  }
  env['E2E_SETTINGS_SEED'] = JSON.stringify(effectiveSeed)

  if (options.opsFlags) env['E2E_OPS_FLAGS_SEED'] = JSON.stringify(options.opsFlags)

  return launch
}

async function waitForWindowAndLogAppEvents(application: ElectronApplication): Promise<void> {
  await expect
    .poll(
      () =>
        evalWithRetry(() =>
          application.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some((win) => !win.isDestroyed())
          )
        ),
      { timeout: 30_000, message: 'Desktop did not create a native window' }
    )
    .toBe(true)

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
  const executablePath = installedDesktopExecutable()
  if (executablePath) assertInstalledAppSupports(options)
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
        await writeFile(path.join(snapshotsDir, filename), JSON.stringify(full, null, 2))
      }
    }
  }

  const args = executablePath ? [] : ['.']
  for (const required of options?.requires ?? []) args.unshift('-r', required)
  const projectName = test.info().project.name
  if (isBackgroundRun() && !FOREGROUND_PROJECTS.includes(projectName)) {
    args.unshift(
      '-r',
      path.resolve('e2e/support/backgroundShim.cjs'),
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows'
    )
  }
  if (options?.resetHostedWorkspaceCache) args.push('--reset-hosted-workspace-cache')
  if (options?.userDataDir || executablePath) {
    args.push(`--user-data-dir=${options?.userDataDir ?? appDataDir}`)
  }
  if (options?.extraArgs) args.push(...options.extraArgs)
  if (process.platform === 'linux') {
    if (!executablePath) args.push('--no-sandbox')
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
  const { env, args: launchArgs } = buildTestLaunch(
    homeDir,
    args,
    projectName,
    { ...options, settings: { ...persistedSettings, ...options?.settings } },
    executablePath !== undefined
  )
  if (options?.usePersistedSettings) delete env['E2E_SETTINGS_SEED']
  if (executablePath && env['E2E_SETTINGS_SEED']) {
    await writeFile(path.join(appDataDir, 'settings.json'), env['E2E_SETTINGS_SEED'])
  }
  if (seedRecords.length > 0) {
    env['E2E_INSTALLATIONS_SEED'] = JSON.stringify(seedRecords)
  }
  if (options?.rendererUrl) env['ELECTRON_RENDERER_URL'] = options.rendererUrl
  if (options?.invisibleWindows) env['E2E_INVISIBLE_WINDOWS'] = '1'

  const recordVideo = recordVideoOptions()
  const application = await electron.launch({
    args: launchArgs,
    env,
    ...(executablePath ? { executablePath, chromiumSandbox: true } : {}),
    ...(recordVideo ? { recordVideo } : {})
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
    await waitForWindowAndLogAppEvents(application)
    const appPid = await evalWithRetry(() => application.evaluate(() => globalThis.process.pid))
    const appStartTime =
      appPid === application.process()?.pid ? undefined : startTimeOrUnknown(appPid)
    shutdownHandle = createShutdown(shutdownTarget(appPid, appStartTime))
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
      await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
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
