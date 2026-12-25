import { EventEmitter } from 'node:events'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { WriteStream } from 'fs'

const electronHome = vi.hoisted(() => {
  const overrides = [
    'XDG_CONFIG_HOME',
    'XDG_CACHE_HOME',
    'XDG_DATA_HOME',
    'XDG_STATE_HOME',
    'LOCALAPPDATA'
  ]
  const saved = Object.fromEntries(overrides.map((name) => [name, process.env[name]]))
  for (const name of overrides) delete process.env[name]
  return { dir: '', saved }
})
afterAll(() => {
  for (const [name, value] of Object.entries(electronHome.saved)) {
    if (value !== undefined) process.env[name] = value
  }
  if (electronHome.dir) {
    fs.rmSync(electronHome.dir, { recursive: true, force: true, maxRetries: 3 })
  }
})

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () =>
      (electronHome.dir ||= fs.mkdtempSync(path.join(os.tmpdir(), 'core-beta-launch-test-'))),
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en',
    on: () => {}
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

const modelStartup = vi.hoisted(() => ({
  impl: null as null | (() => Promise<{ safe: boolean; unsafePaths: string[] }>)
}))
vi.mock('../../comfyDownloadManager', async (importOriginal) => {
  const actual = await importOriginal<typeof ComfyDownloadManagerModule>()
  return {
    ...actual,
    initializeModelDownloads: () =>
      modelStartup.impl ? modelStartup.impl() : actual.initializeModelDownloads()
  }
})

const launchHarness = vi.hoisted(() => ({
  onLaunch: null as null | ((info: { url?: string }) => void),
  launchCommand: null as null | Record<string, unknown>,
  plans: [] as unknown[],
  schemaNames: ['enable-assets', 'listen', 'feature-flag'] as string[],
  schemaThrows: false,
  registryThrows: false,
  registryCalls: 0,
  betaEnabled: true,
  betaEnabledThrows: false,
  readSettled: null as null | ((signal?: AbortSignal) => Promise<unknown>),
  grants: [] as CoreBetaGrant[],
  commits: null as null | CoreCommitState,
  commitShas: [] as string[][],
  duringResourceAcquire: null as null | (() => void),
  spawn: null as null | ((...args: unknown[]) => unknown),
  spawnFails: false,
  waitForPort: null as null | ((...args: unknown[]) => Promise<void>),
  nextPort: 48999,
  busyPorts: null as null | number[],
  portFreeWaits: [] as number[],
  busyPids: [31337] as number[],
  portLockPid: null as null | number,
  killExits: true,
  killGate: null as null | ((proc: unknown) => Promise<void>),
  campaigns: { registry: [] as unknown[], answers: new Map<string, unknown>() },
  campaignRecords: {} as Record<string, Record<string, { epoch: number; enrolledAt: number }>>,
  recordWrites: [] as Array<[string, string, number]>,
  recordWriteThrows: false,
  idClass: 'machine_derived' as string,
  campaignFetches: 0,
  campaignScopes: [] as unknown[],
  records: null as null | Map<string, Record<string, unknown>>,
  recordsUpdateThrows: false,
  recordsUpdateGate: null as null | Promise<void>,
  campaignsReject: false,
  installRecords: null as null | Record<string, { name: string; sourceId: string }>,
  listGate: null as null | Promise<void>,
  waitForUrl: null as null | (() => Promise<void>)
}))

vi.mock('../../coreBetaCampaignFlags', () => ({
  getCoreBetaCampaigns: async (opts: { betaEnabled: boolean }) => {
    launchHarness.campaignFetches++
    launchHarness.campaignScopes.push(opts.betaEnabled)
    if (launchHarness.campaignsReject) throw new Error('campaign fetch failed')
    return launchHarness.campaigns
  },
  readCampaignRecords: () => launchHarness.campaignRecords,
  writeCampaignRecord: (key: string, arg: string, epoch: number) => {
    if (launchHarness.recordWriteThrows) throw new Error('EIO')
    if (launchHarness.campaignRecords[key]?.[arg]?.epoch === epoch) return false
    launchHarness.recordWrites.push([key, arg, epoch])
    return true
  }
}))

vi.mock('../../deviceId', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getIdClass: () => launchHarness.idClass
}))

const sessionPaths = vi.hoisted(() => ({ made: 0 }))
const deploymentPick = vi.hoisted(() => ({
  preset: vi.fn(async (..._args: unknown[]) => true),
  restore: vi.fn(async (..._args: unknown[]) => {}),
  undo: vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({}))
}))
vi.mock('../../../cloud/deploymentPick', () => ({
  undoDesktopDeploymentPicks: (inst: unknown) => deploymentPick.undo(inst),
  reapplyDesktopDeploymentPicks: vi.fn(async () => {}),
  pickDeploymentForLaunch: async (
    inst: unknown,
    pageUrl: string,
    workspaceId: string,
    deploymentId: string,
    stillWanted: () => boolean
  ) => {
    await deploymentPick.preset(inst, pageUrl, workspaceId, deploymentId)
    if (stillWanted()) return 'picked'
    await deploymentPick.restore(inst, pageUrl, workspaceId)
    return 'abandoned'
  }
}))

vi.mock('../shared', async (importOriginal) => {
  const actual = await importOriginal<typeof SharedModule>()
  return {
    ...actual,
    get _onLaunch() {
      return launchHarness.onLaunch ?? actual._onLaunch
    },
    createSessionPath: () => `${actual.createSessionPath()}-${process.pid}-${++sessionPaths.made}`,
    sourceMap: {
      ...actual.sourceMap,
      'harness-source': {
        skipInstall: true,
        getDefaults: () => ({}),
        getLaunchCommand: () => launchHarness.launchCommand
      }
    },
    settings: new Proxy(actual.settings, {
      get(target, key) {
        if (key === 'readSettled' && launchHarness.readSettled) return launchHarness.readSettled
        if (key === 'resolveBetaFeaturesEnabled') {
          return () => {
            if (launchHarness.betaEnabledThrows) throw new Error('settings write failed: EROFS')
            return launchHarness.betaEnabled
          }
        }
        const value = Reflect.get(target, key) as unknown
        return typeof value === 'function' ? value.bind(target) : value
      }
    }),
    spawnProcess: (...args: unknown[]) => {
      const proc = launchHarness.spawn?.(...args) as
        | { emit?: (event: string, err?: Error) => void; listenerCount?: (event: string) => number }
        | undefined
      if (typeof proc?.emit !== 'function') return proc
      if (!launchHarness.spawnFails) queueMicrotask(() => proc.emit!('spawn'))
      else
        setImmediate(() => {
          if ((proc.listenerCount?.('error') ?? 0) > 0)
            proc.emit!('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
        })
      return proc
    },
    waitForUrl: (...args: Parameters<typeof actual.waitForUrl>) =>
      launchHarness.waitForUrl ? launchHarness.waitForUrl() : actual.waitForUrl(...args),
    waitForPort: (...args: Parameters<typeof actual.waitForPort>) =>
      launchHarness.waitForPort ? launchHarness.waitForPort(...args) : actual.waitForPort(...args),
    getComfyFeatureFlagRegistry: async () => {
      launchHarness.registryCalls += 1
      if (launchHarness.registryThrows) throw new Error('feature registry unavailable')
      return {}
    },
    findAvailablePort: async () => launchHarness.nextPort,
    installations: new Proxy(actual.installations, {
      get(target, key) {
        if (key === 'list' && launchHarness.installRecords) {
          const records = launchHarness.installRecords
          return async () => {
            await launchHarness.listGate
            return Object.entries(records).map(([id, r]) => ({ id, ...r }))
          }
        }
        const records = launchHarness.records
        if (records && key === 'get') return async (id: string) => records.get(id) ?? null
        if (records && key === 'update') {
          return async (id: string, data: Record<string, unknown>) => {
            if (launchHarness.recordsUpdateThrows) throw new Error('EIO')
            await launchHarness.recordsUpdateGate
            const next = { ...(records.get(id) ?? { id }), ...data }
            records.set(id, next)
            return next
          }
        }
        return Reflect.get(target, key) as unknown
      }
    }),
    waitForPortFree: async (port: number) => {
      launchHarness.portFreeWaits.push(port)
      if (launchHarness.busyPorts) {
        launchHarness.busyPorts = launchHarness.busyPorts.filter((p) => p !== port)
      }
      return true
    },
    isPortListening: (...args: Parameters<typeof actual.isPortListening>) =>
      launchHarness.busyPorts
        ? Promise.resolve(launchHarness.busyPorts.includes(args[0]))
        : actual.isPortListening(...args),
    findPidsByPort: (...args: Parameters<typeof actual.findPidsByPort>) =>
      launchHarness.busyPorts
        ? Promise.resolve(launchHarness.busyPorts.includes(args[0]) ? launchHarness.busyPids : [])
        : actual.findPidsByPort(...args),
    readPortLock: (...args: Parameters<typeof actual.readPortLock>) =>
      launchHarness.busyPorts
        ? launchHarness.portLockPid !== null && launchHarness.busyPorts.includes(args[0])
          ? { pid: launchHarness.portLockPid, installationName: 'Other', timestamp: 0 }
          : null
        : actual.readPortLock(...args),
    getProcessInfo: (...args: Parameters<typeof actual.getProcessInfo>) =>
      launchHarness.busyPorts
        ? Promise.resolve({ name: 'python', commandLine: 'python -s ComfyUI/main.py' })
        : actual.getProcessInfo(...args),
    killProcessTree: async (proc: unknown) => {
      if (launchHarness.killGate) await launchHarness.killGate(proc)
      return { exited: launchHarness.killExits, waitMs: 0 }
    }
  }
})

const ownership = vi.hoisted(() => ({
  prior: null as null | Record<string, unknown>,
  priorCalls: [] as Array<{ sessionKey: string; opts: unknown }>,
  priorThrows: false,
  onResolve: null as null | ((opts: unknown) => unknown),
  holderIsInstall: false as boolean | ((pid: number) => boolean),
  tracked: [] as Array<Record<string, unknown>>
}))
vi.mock('../../comfyProcessRecord', () => ({
  resolvePriorProcess: async (sessionKey: string, opts: unknown) => {
    ownership.priorCalls.push({ sessionKey, opts })
    ownership.onResolve?.(opts)
    if (ownership.priorThrows) throw new Error('state dir unreadable')
    return ownership.prior
  },
  holderIsInstall: async (pid: number) =>
    typeof ownership.holderIsInstall === 'function'
      ? ownership.holderIsInstall(pid)
      : ownership.holderIsInstall,
  trackSpawn: (_proc: unknown, info: Record<string, unknown>) => {
    ownership.tracked.push(info)
  },
  markStopRequested: () => {},
  listRecords: () => []
}))

const dbLockLeftover = vi.hoisted(() => ({
  cleared: false,
  calls: 0
}))
vi.mock('../../comfyDbLock', async (importOriginal) => ({
  ...(await importOriginal<typeof ComfyDbLockModule>()),
  clearUpdateLeftover: async () => {
    dbLockLeftover.calls += 1
    return {
      holder: dbLockLeftover.cleared
        ? {
            pid: 5151,
            source: 'restart_manager',
            sameInstall: true,
            name: 'python.exe',
            runsMainPy: true,
            ageS: 900,
            startedMs: null,
            startToken: 'start-5151'
          }
        : null,
      cleared: dbLockLeftover.cleared
    }
  }
}))

const vcRuntime = vi.hoisted(() => ({
  missing: [] as string[],
  auditThrows: false,
  audited: Promise.resolve()
}))

vi.mock('../../vcRuntimeAudit', async (importOriginal) => ({
  ...(await importOriginal<typeof VcRuntimeAuditModule>()),
  auditVcRuntime: async () => {
    await vcRuntime.audited
    if (vcRuntime.auditThrows) throw new Error('System32 unreadable')
    return vcRuntime.missing
  }
}))

vi.mock('../../comfy-args', async (importOriginal) => {
  const actual = await importOriginal<typeof ComfyArgsModule>()
  return {
    ...actual,
    getComfyArgsSchema: async () => {
      if (launchHarness.schemaThrows) throw new Error('schema discovery unavailable')
      return schemaOf(...launchHarness.schemaNames)
    },
    getComfyFeatureFlagRegistry: async () => ({}),
    peekComfyArgsSchema: () =>
      launchHarness.schemaThrows ? null : schemaOf(...launchHarness.schemaNames)
  }
})

vi.mock('../../coreBetaGrants', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreBetaGrantsModule>()
  return {
    ...actual,
    getCoreBetaGrantsAsync: () => Promise.resolve(launchHarness.grants),
    planCoreBetaArgs: (facts: Parameters<typeof actual.planCoreBetaArgs>[0]) => {
      launchHarness.plans.push(facts)
      return actual.planCoreBetaArgs(facts)
    }
  }
})

const pipHarness = vi.hoisted(() => ({
  calls: [] as unknown[][],
  checks: [] as unknown[][],
  result: { code: 0, output: '' },
  respond: null as null | ((args: unknown[]) => { code: number; output: string }),
  installed: '[]',
  duringInstall: null as null | (() => void)
}))

vi.mock('../../pip', async (importOriginal) => {
  const actual = await importOriginal<typeof PipModule>()
  return {
    ...actual,
    installFilteredRequirementsDetailed: async (...args: unknown[]) => {
      const launchCheck =
        String(args[4]).startsWith('.launch-agent-reqs') &&
        (args[8] as string[]).includes('--dry-run')
      ;(launchCheck ? pipHarness.checks : pipHarness.calls).push(args)
      pipHarness.duringInstall?.()
      return pipHarness.respond?.(args) ?? pipHarness.result
    },
    runUvPipDetailed: async () => ({ code: 0, output: pipHarness.installed })
  }
})

const prefetchHarness = vi.hoisted(() => ({
  requests: [] as { installationId: string; request: unknown }[],
  onStart: null as null | ((request: unknown) => void)
}))

vi.mock('../../agentPrefetch', () => ({
  startAgentPrefetch: (installationId: string, request: unknown) => {
    prefetchHarness.requests.push({ installationId, request })
    prefetchHarness.onStart?.(request)
    return new Promise(() => {})
  }
}))

vi.mock('../../coreBetaAncestry', async (importOriginal) => {
  const actual = await importOriginal<typeof CoreBetaAncestryModule>()
  return {
    ...actual,
    resolveCoreCommitState: (...args: Parameters<typeof actual.resolveCoreCommitState>) => {
      launchHarness.commitShas.push([...args[2]])
      const { commits } = launchHarness
      if (commits === null) return actual.resolveCoreCommitState(...args)
      const asked = new Set(args[2])
      return Promise.resolve({
        head: commits.head,
        ancestry: new Map([...commits.ancestry].filter(([sha]) => asked.has(sha)))
      })
    }
  }
})

vi.mock('../../hardwareTap', async (importOriginal) => {
  const actual = await importOriginal<typeof HardwareTapModule>()
  return {
    ...actual,
    createHardwareTap: (...args: Parameters<typeof actual.createHardwareTap>) => {
      launchHarness.duringResourceAcquire?.()
      return actual.createHardwareTap(...args)
    }
  }
})

import {
  attachLaunchStreams,
  createAgentTapSafe,
  createAssetsTapSafe,
  buildLaunchArgs,
  desktopFeatureFlags,
  emitCoreBetaRecords,
  emitCoreBetaTelemetry,
  handleLaunch,
  recordCampaignEnrolments,
  isCrashedExit,
  isPortInUseOutput,
  launchedCoreCommit,
  onProcessTerminated,
  writeLog,
  describeLockHolder,
  describePriorOutcome,
  _cleanupFailedLaunchSetup,
  _resolveLaunchMode,
  _resolvePortConflictPolicy
} from './launch'
import * as assetsTapModule from '../../assetsTap'
import * as agentTapModule from '../../agentTap'
import {
  BETA_NOTICE_ANNOUNCED_ARGS_KEY,
  _resetForTest as _resetBetaNotice,
  acknowledgeBetaActivationNotice,
  armBetaActivationNotice,
  peekBetaActivationNotice
} from '../../betaActivationNotice'
import * as settingsModule from '../../../settings'
import * as installationsModule from '../../../installations'
import { setHardwareProbe } from '../../agentClientContext'
import { getAppVersion } from '../shared'
import { instanceModelPathsYaml } from '../../models'
import { lookupEnMessage } from '../../localeTestHelper'
import { previewCoreBetaArgs } from '../../coreBetaPreview'
import type { ActionContext } from './types'
import type { BlockingSession } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type * as ComfyDownloadManagerModule from '../../comfyDownloadManager'
import type * as ComfyDbLockModule from '../../comfyDbLock'
import type { createExecutionTap } from '../../executionTap'
import type { createHardwareTap } from '../../hardwareTap'
import type { LaunchProgressTracker } from '@comfyorg/desktop-host-contract/src/shared/launchProgress'
import type { WaitForPortOptions } from '../../process'
import type { ComfyArgsSchema } from '../../comfy-args'
import type { LaunchCommand } from '../../../types/sources'
import { ASSETS_MIN_CORE_COMMIT, NO_CORE_COMMITS } from '../../coreBetaGrants'
import { appliedPassThrough, parseCampaignAnswer } from '../../coreBetaCampaigns'
import type { CoreBetaGrant, CoreCommitState } from '../../coreBetaGrants'
import * as telemetry from '../../telemetry'
import * as i18nModule from '../../i18n'
import { getCloudSession } from '../../../devplatform/session'
import {
  COMFY_BOOT_QUIET_MS,
  COMFY_BOOT_TIMEOUT_MS,
  makeSendOutput,
  _getLaunchingInstallationIds,
  _getLaunchingSessionStartedAt,
  _clearLaunchingFailed,
  _markLaunching,
  _operationAborts,
  _pendingPorts,
  _runningSessions,
  _reservePort,
  _beginLaunch,
  _endLaunch,
  _hasActiveLocalLaunch,
  _setActiveLaunchPickerWorkspace,
  _stoppingInstallationIds,
  cancelAll,
  noteWindowClosed,
  sessionLifecycleEvents,
  setCallbacks,
  stopRunning
} from '../shared'
import { clearCrash, getCrash } from '../../crashBuffer'
import type { InstanceStartedCallbackInfo, SessionInfo } from '../shared'
import type { ChildProcess, InstallationRecord } from '../shared'
import type * as SharedModule from '../shared'
import type * as ComfyArgsModule from '../../comfy-args'
import type * as CoreBetaGrantsModule from '../../coreBetaGrants'
import type * as CoreBetaAncestryModule from '../../coreBetaAncestry'
import type * as HardwareTapModule from '../../hardwareTap'
import type * as PipModule from '../../pip'
import type * as VcRuntimeAuditModule from '../../vcRuntimeAudit'
import { getUvPath, getVenvPythonPath } from '../../pythonEnv'
import {
  _resetAgentPrefetchesForTest,
  holdAgentPrefetch,
  prefetchAgentRequirements,
  stopAgentPrefetches
} from '../../agentRequirementsLaunch'
import type { PrefetchRequest } from '../../agentRequirementsLaunch'
import { getLogDir } from '../../logRotation'
import en from '@comfyorg/shell-ui/locales/en.json'

const switchAgent = (enabled: boolean): void => {
  settingsModule.set('agentEnabled', enabled)
  onTestFinished(() => settingsModule.set('agentEnabled', undefined))
}

const installOf = (sourceId: string) => ({ sourceId }) as InstallationRecord

type FakeChild = EventEmitter & {
  stdout: EventEmitter
  stderr: EventEmitter
  pid: number
  kill: () => boolean
  killed: boolean
}

describe('desktopFeatureFlags', () => {
  const withConsent = (consent: boolean | undefined): void => {
    vi.spyOn(settingsModule, 'telemetryConsent').mockReturnValue(consent)
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('always injects the unconditional desktop flags', () => {
    withConsent(false)
    const flags = desktopFeatureFlags(installOf('standalone'))
    expect(flags.show_signin_button).toBe('true')
    expect(flags.supports_terminal).toBe('false')
  })

  it.each(['standalone', 'desktop'])(
    'turns on the local MCP connect tab for %s installs',
    (sourceId) => {
      withConsent(false)
      expect(desktopFeatureFlags(installOf(sourceId)).local_mcp_connect).toBe('true')
    }
  )

  it('injects enable_telemetry only for standalone installs that opted in', () => {
    withConsent(true)
    expect(desktopFeatureFlags(installOf('standalone')).enable_telemetry).toBe('true')
  })

  it.each([false, undefined])('omits enable_telemetry with telemetry consent %s', (consent) => {
    withConsent(consent)
    expect(desktopFeatureFlags(installOf('standalone'))).not.toHaveProperty('enable_telemetry')
  })

  it('omits enable_telemetry when settings serve a consent the accessor withholds', () => {
    settingsModule.set('telemetryEnabled', true)
    onTestFinished(() => settingsModule.set('telemetryEnabled', undefined))
    expect(settingsModule.get('telemetryEnabled'), 'settings serve the opt-in').toBe(true)
    withConsent(undefined)
    expect(desktopFeatureFlags(installOf('standalone'))).not.toHaveProperty('enable_telemetry')
  })

  it('omits enable_telemetry for non-standalone installs even when opted in', () => {
    withConsent(true)
    expect(desktopFeatureFlags(installOf('portable'))).not.toHaveProperty('enable_telemetry')
    expect(desktopFeatureFlags(installOf('git'))).not.toHaveProperty('enable_telemetry')
  })
})

describe('_resolveLaunchMode', () => {
  it.each([
    ['window', 'console'],
    ['console', 'window']
  ])('overrides %s with %s for one launch', (configured, override) => {
    const installation = { ...installOf('standalone'), launchMode: configured }

    expect(_resolveLaunchMode(installation, { launchModeOverride: override })).toBe(override)
    expect(installation.launchMode).toBe(configured)
  })

  it('uses the persisted mode for unsupported overrides', () => {
    const installation = { ...installOf('standalone'), launchMode: 'window' }

    expect(_resolveLaunchMode(installation, { launchModeOverride: 'external' })).toBe('window')
  })
})

describe('_resolvePortConflictPolicy', () => {
  it('allows a launch-scoped automatic port without changing the installation', () => {
    const installation = {
      ...installOf('standalone'),
      launchArgs: '--enable-manager --port 8188',
      portConflict: 'prompt'
    }

    expect(
      _resolvePortConflictPolicy(
        installation,
        { portConflict: 'prompt' },
        {
          autoPortOnConflict: true
        }
      )
    ).toEqual({ mode: 'auto', portIsExplicit: false })
    expect(installation).toMatchObject({
      launchArgs: '--enable-manager --port 8188',
      portConflict: 'prompt'
    })
  })

  it('preserves the configured policy and explicit port for normal launches', () => {
    const installation = {
      ...installOf('standalone'),
      launchArgs: '--port=8188',
      portConflict: 'prompt'
    }

    expect(_resolvePortConflictPolicy(installation, { portConflict: 'auto' })).toEqual({
      mode: 'prompt',
      portIsExplicit: true
    })
  })
})

describe('isCrashedExit', () => {
  it('treats a clean exit (code 0, no signal) as not crashed', () => {
    expect(isCrashedExit(0, null)).toBe(false)
  })

  it('treats a non-zero exit code (Linux/macOS normal crash) as crashed', () => {
    expect(isCrashedExit(1, null)).toBe(true)
    expect(isCrashedExit(137, null)).toBe(true)
  })

  it('treats a POSIX signal-only kill (code null, signal set) as crashed', () => {
    expect(isCrashedExit(null, 'SIGKILL')).toBe(true)
    expect(isCrashedExit(null, 'SIGTERM')).toBe(true)
  })

  it('treats both code and signal present (signal-with-code path) as crashed', () => {
    expect(isCrashedExit(137, 'SIGKILL')).toBe(true)
  })

  it('treats Windows TerminateProcess (numeric code, null signal) as crashed', () => {
    expect(isCrashedExit(4294967295, null)).toBe(true)
    expect(isCrashedExit(0xc0000005, null)).toBe(true)
  })
})

describe('onProcessTerminated', () => {
  it('prefers close and invokes the callback once', () => {
    const proc = new EventEmitter() as unknown as ChildProcess
    const callback = vi.fn()
    onProcessTerminated(proc, callback)

    proc.emit('exit', 1, null)
    proc.emit('close', 2, 'SIGTERM')
    proc.emit('close', 3, null)

    expect(callback).toHaveBeenCalledOnce()
    expect(callback).toHaveBeenCalledWith(2, 'SIGTERM', { pipesHeld: false })
  })

  it('handles rejected async termination callbacks', async () => {
    const proc = new EventEmitter() as unknown as ChildProcess
    const failure = new Error('callback failed')
    const callback = vi.fn(async () => Promise.reject(failure))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      onProcessTerminated(proc, callback)
      proc.emit('close', 1, null)

      expect(callback).toHaveBeenCalledOnce()
      await vi.waitFor(() =>
        expect(consoleError).toHaveBeenCalledWith('Process termination callback failed:', failure)
      )
    } finally {
      consoleError.mockRestore()
    }
  })

  it('falls back to exit when inherited pipes prevent close', () => {
    vi.useFakeTimers()
    try {
      const proc = new EventEmitter() as unknown as ChildProcess
      const callback = vi.fn()
      onProcessTerminated(proc, callback)

      proc.emit('exit', null, 'SIGKILL')
      expect(callback).not.toHaveBeenCalled()
      vi.runAllTimers()

      expect(callback).toHaveBeenCalledOnce()
      expect(callback).toHaveBeenCalledWith(null, 'SIGKILL', { pipesHeld: true })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('launching session start', () => {
  const INSTALL = 'launch-attempt-under-test'

  afterEach(() => {
    _clearLaunchingFailed(INSTALL)
    vi.useRealTimers()
  })

  it('keeps the start of a launch marked again and gives a retry after a failure its own start', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100)
    _markLaunching(INSTALL, 'Attempt Test')
    vi.setSystemTime(150)
    _markLaunching(INSTALL, 'Attempt Test')
    expect(_getLaunchingSessionStartedAt()[INSTALL]).toBe(100)

    _clearLaunchingFailed(INSTALL)
    expect(_getLaunchingSessionStartedAt()).not.toHaveProperty(INSTALL)
    vi.setSystemTime(200)
    _markLaunching(INSTALL, 'Attempt Test')
    expect(_getLaunchingSessionStartedAt()[INSTALL]).toBe(200)
  })
})

describe('_cleanupFailedLaunchSetup', () => {
  const INSTALL = 'cleanup-under-test'
  const PORT = 59_311

  afterEach(() => {
    _operationAborts.delete(INSTALL)
    _pendingPorts.delete(PORT)
  })

  it('releases the port, clears the launching marker, frees the slot, and aborts', () => {
    const abort = new AbortController()
    _reservePort(PORT, 'Cleanup Test')
    _markLaunching(INSTALL, 'Cleanup Test')
    _operationAborts.set(INSTALL, abort)

    _cleanupFailedLaunchSetup(INSTALL, abort, { port: PORT })

    expect(_pendingPorts.has(PORT)).toBe(false)
    expect(_getLaunchingInstallationIds()).not.toContain(INSTALL)
    expect(_operationAborts.has(INSTALL)).toBe(false)
    expect(abort.signal.aborted).toBe(true)
  })

  it('drops a beta claim armed by a launch that then failed to spawn', () => {
    _resetBetaNotice()
    armBetaActivationNotice(INSTALL, [{ arg: '--enable-assets', minCoreVersion: '0.3.80' }])
    expect(peekBetaActivationNotice(INSTALL)?.args).toEqual(['--enable-assets'])

    _cleanupFailedLaunchSetup(INSTALL, new AbortController())

    expect(peekBetaActivationNotice(INSTALL)).toBeNull()
  })

  it('ends the log stream when one was opened', () => {
    const end = vi.fn()
    _cleanupFailedLaunchSetup(INSTALL, new AbortController(), { logStream: { end } })
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('never evicts an operation slot a newer operation already claimed', () => {
    const stale = new AbortController()
    const newer = new AbortController()
    _operationAborts.set(INSTALL, newer)

    _cleanupFailedLaunchSetup(INSTALL, stale)

    expect(_operationAborts.get(INSTALL)).toBe(newer)
    expect(newer.signal.aborted).toBe(false)
    expect(stale.signal.aborted).toBe(true)
  })

  it('is safe when nothing was acquired yet', () => {
    expect(() => _cleanupFailedLaunchSetup(INSTALL, new AbortController())).not.toThrow()
  })
})

describe('handleLaunch model-download startup await (#1322)', () => {
  const ctxFor = (installationId: string): ActionContext => ({
    event: { sender: { send: vi.fn() } } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    inst: installOf('not-a-real-source'),
    actionData: {}
  })

  afterEach(() => {
    modelStartup.impl = null
  })

  it('never blocks the launch while incomplete files are visible under final model names', async () => {
    modelStartup.impl = async () => ({
      safe: false,
      unsafePaths: ['C:\\models\\checkpoints\\broken.safetensors']
    })
    const res = await handleLaunch(ctxFor('gate-unsafe-paths'))
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/unknownSource|unrecognized source/)
  })

  it('never blocks the launch when the startup pass itself could not certify safety', async () => {
    modelStartup.impl = async () => ({ safe: false, unsafePaths: [] })
    const res = await handleLaunch(ctxFor('gate-unsafe-nopaths'))
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/unknownSource|unrecognized source/)
  })

  it('never blocks the launch when the startup pass throws outright', async () => {
    modelStartup.impl = async () => {
      throw new Error('startup pass exploded')
    }
    const res = await handleLaunch(ctxFor('gate-throw'))
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/unknownSource|unrecognized source/)
  })

  it('lets a safe pass proceed beyond the startup await', async () => {
    modelStartup.impl = async () => ({ safe: true, unsafePaths: [] })
    const res = await handleLaunch(ctxFor('gate-safe'))
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/unknownSource|unrecognized source/)
  })

  it('releases the operation slot after a launch that failed past the startup await', async () => {
    modelStartup.impl = async () => ({ safe: false, unsafePaths: [] })
    await handleLaunch(ctxFor('gate-slot-release'))
    expect(_operationAborts.has('gate-slot-release')).toBe(false)
  })
})

describe('handleLaunch of a start whose window was left', () => {
  const ctxFor = (installationId: string): ActionContext => ({
    event: {
      sender: { send: vi.fn(), isDestroyed: () => true }
    } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    inst: { ...installOf('not-a-real-source'), name: 'Studio' },
    actionData: {}
  })

  afterEach(() => {
    modelStartup.impl = null
  })

  it('records its failure where a Home opened later reads it', async () => {
    const id = 'left-start-fails'
    onTestFinished(() => clearCrash(id))
    modelStartup.impl = async () => {
      noteWindowClosed(id)
      return { safe: true, unsafePaths: [] }
    }

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(false)
    expect(getCrash(id)).toMatchObject({
      installationId: id,
      installationName: 'Studio',
      message: res.message,
      startFailed: true
    })
  })

  it('records nothing when the window that started it is still there', async () => {
    const id = 'kept-start-fails'
    modelStartup.impl = async () => ({ safe: true, unsafePaths: [] })

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(false)
    expect(getCrash(id)).toBeNull()
  })
})

describe('createAssetsTapSafe', () => {
  const BASE = {
    installationId: 'assets-tap-base',
    variant: 'nvidia',
    release: '0.3.68',
    coreBetaFlags: ['--enable-assets']
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('forwards the launch-gated core-beta flags with the base context', () => {
    const create = vi.spyOn(assetsTapModule, 'createAssetsTap')
    createAssetsTapSafe(BASE)
    expect(create).toHaveBeenCalledWith({
      installationId: 'assets-tap-base',
      variant: 'nvidia',
      release: '0.3.68',
      coreBetaFlags: ['--enable-assets']
    })
  })

  it('hands back the constructed tap when construction succeeds', () => {
    const real = { ingest: vi.fn(), beginBoot: vi.fn(), flushSummary: vi.fn() }
    vi.spyOn(assetsTapModule, 'createAssetsTap').mockReturnValue(real)
    expect(createAssetsTapSafe(BASE)).toBe(real)
  })

  it('substitutes an inert tap when construction throws, letting no exception escape', () => {
    vi.spyOn(assetsTapModule, 'createAssetsTap').mockImplementation(() => {
      throw new Error('assets tap construction exploded')
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    let tap: ReturnType<typeof createAssetsTapSafe> | null = null
    expect(() => {
      tap = createAssetsTapSafe(BASE)
    }).not.toThrow()
    expect(consoleError).toHaveBeenCalled()

    const inert = tap as unknown as ReturnType<typeof createAssetsTapSafe>
    expect(() => {
      inert.beginBoot()
      inert.ingest('[assets-event] assets.enabled hashing_enabled=true\n', 'stdout')
      inert.ingest(
        '[assets-event] scanner.stat_failed error_type=OSError site=discovery\n',
        'stderr'
      )
      inert.flushSummary()
    }).not.toThrow()
  })
})

describe('createAgentTapSafe', () => {
  const BASE = {
    installationId: 'agent-tap-base',
    variant: 'nvidia',
    release: '0.3.68',
    coreBetaFlags: []
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('forwards the base context to the agent tap', () => {
    const create = vi.spyOn(agentTapModule, 'createAgentTap')
    createAgentTapSafe(BASE)
    expect(create).toHaveBeenCalledWith(BASE)
  })

  it('substitutes an inert tap when construction throws, letting no exception escape', () => {
    vi.spyOn(agentTapModule, 'createAgentTap').mockImplementation(() => {
      throw new Error('agent tap construction exploded')
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    let tap: ReturnType<typeof createAgentTapSafe> | null = null
    expect(() => {
      tap = createAgentTapSafe(BASE)
    }).not.toThrow()
    expect(consoleError).toHaveBeenCalled()

    const inert = tap as unknown as ReturnType<typeof createAgentTapSafe>
    expect(() => {
      inert.beginBoot()
      inert.ingest('[agent-event] agent_started duration_ms=12\n', 'stdout')
    }).not.toThrow()
  })
})

describe('attachLaunchStreams event-log tap wiring', () => {
  function fakeTap() {
    return { ingest: vi.fn(), beginBoot: vi.fn(), flushSummary: vi.fn() }
  }

  function harness(assetsTap = fakeTap(), agentTap = fakeTap()) {
    const stdout = new EventEmitter()
    const stderr = new EventEmitter()
    const proc = { stdout, stderr } as unknown as ChildProcess
    const logStream = { writableEnded: false, write: vi.fn() } as unknown as WriteStream
    const execTap = fakeTap()
    const hwTap = fakeTap()
    const tracker = { ingest: vi.fn() } as unknown as LaunchProgressTracker
    const sendOutput = vi.fn()

    const { getStderr, lastOutputAt } = attachLaunchStreams(
      proc,
      logStream,
      sendOutput,
      execTap as unknown as ReturnType<typeof createExecutionTap>,
      hwTap as unknown as ReturnType<typeof createHardwareTap>,
      assetsTap,
      agentTap,
      tracker
    )
    return { stdout, stderr, execTap, hwTap, assetsTap, agentTap, getStderr, lastOutputAt }
  }

  it('stamps lastOutputAt at attach and on every chunk from either stream', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    onTestFinished(() => now.mockRestore())
    const h = harness()
    expect(h.lastOutputAt()).toBe(1_000)
    now.mockReturnValue(2_000)
    h.stderr.emit('data', Buffer.from('Loading: ComfyUI-Impact-Pack\n'))
    expect(h.lastOutputAt()).toBe(2_000)
    now.mockReturnValue(3_000)
    h.stdout.emit('data', Buffer.from('still importing\n'))
    expect(h.lastOutputAt()).toBe(3_000)
    now.mockReturnValue(9_000)
    expect(h.lastOutputAt()).toBe(3_000)
  })

  it('feeds stdout chunks to the assets tap tagged as stdout', () => {
    const h = harness()
    h.stdout.emit('data', Buffer.from('[assets-event] assets.enabled hashing_enabled=true\n'))
    expect(h.assetsTap.ingest).toHaveBeenCalledWith(
      '[assets-event] assets.enabled hashing_enabled=true\n',
      'stdout'
    )
  })

  it('feeds stderr chunks to the assets tap tagged as stderr', () => {
    const h = harness()
    h.stderr.emit(
      'data',
      Buffer.from('[assets-event] scanner.stat_failed error_type=OSError site=discovery\n')
    )
    expect(h.assetsTap.ingest).toHaveBeenCalledWith(
      '[assets-event] scanner.stat_failed error_type=OSError site=discovery\n',
      'stderr'
    )
  })

  it('feeds both streams to the agent tap with their source tags', () => {
    const h = harness()
    h.stdout.emit('data', Buffer.from('[agent-event] agent_started duration_ms=12\n'))
    h.stderr.emit('data', Buffer.from('[agent-event] agent_exited code=1\n'))
    expect(h.agentTap.ingest).toHaveBeenCalledWith(
      '[agent-event] agent_started duration_ms=12\n',
      'stdout'
    )
    expect(h.agentTap.ingest).toHaveBeenCalledWith('[agent-event] agent_exited code=1\n', 'stderr')
  })

  it('leaves the hardware and execution taps receiving both streams unchanged', () => {
    const h = harness()
    h.stdout.emit('data', Buffer.from('out\n'))
    h.stderr.emit('data', Buffer.from('err\n'))
    for (const tap of [h.execTap, h.hwTap]) {
      expect(tap.ingest).toHaveBeenCalledWith('out\n', 'stdout')
      expect(tap.ingest).toHaveBeenCalledWith('err\n', 'stderr')
    }
    expect(h.getStderr()).toBe('err\n')
  })

  it('keeps piping both streams when the inert substitute tap is attached', () => {
    vi.spyOn(assetsTapModule, 'createAssetsTap').mockImplementation(() => {
      throw new Error('assets tap construction exploded')
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const inert = createAssetsTapSafe({
        installationId: 'inert',
        variant: null,
        release: null,
        coreBetaFlags: []
      })
      const h = harness(inert as unknown as ReturnType<typeof fakeTap>)
      expect(() => {
        h.stdout.emit('data', Buffer.from('out\n'))
        h.stderr.emit('data', Buffer.from('err\n'))
      }).not.toThrow()
      expect(h.execTap.ingest).toHaveBeenCalledWith('out\n', 'stdout')
      expect(h.hwTap.ingest).toHaveBeenCalledWith('err\n', 'stderr')
      expect(h.getStderr()).toBe('err\n')
    } finally {
      consoleError.mockRestore()
      vi.restoreAllMocks()
    }
  })
})

const schemaOf = (...names: string[]): ComfyArgsSchema => ({
  args: names.map((name) => ({
    name,
    flag: `--${name}`,
    help: '',
    type: 'boolean' as const,
    category: 'other'
  })),
  knownFlags: new Set(names)
})

const ASSETS_GRANT: CoreBetaGrant = { arg: '--enable-assets', minCoreVersion: '0.3.80' }
const PREFIX = ['/opt/py', '-s', 'ComfyUI/main.py']
const DESKTOP_FLAGS = ['--feature-flag', 'show_signin_button=true']

const build = (over: {
  userArgs?: string[]
  schema: ComfyArgsSchema
  betaFlags?: CoreBetaGrant[]
  coreVersion?: string | null
  coreVersionExact?: boolean
  coreVersionVerified?: boolean
  coreVersionCurrent?: boolean
  coreCommits?: CoreCommitState
  betaEnabled?: boolean
  campaign?: Parameters<typeof buildLaunchArgs>[0]['campaign']
}): ReturnType<typeof buildLaunchArgs> =>
  buildLaunchArgs({
    prefixArgs: PREFIX,
    userArgs: over.userArgs ?? [],
    desktopFlagArgs: DESKTOP_FLAGS,
    schema: over.schema,
    betaFlags: over.betaFlags ?? [ASSETS_GRANT],
    coreVersion: over.coreVersion === undefined ? '0.3.81' : over.coreVersion,
    coreVersionExact: over.coreVersionExact ?? true,
    coreVersionVerified: over.coreVersionVerified ?? true,
    coreVersionCurrent: over.coreVersionCurrent ?? true,
    coreCommits: over.coreCommits ?? NO_CORE_COMMITS,
    betaEnabled: over.betaEnabled ?? true,
    ...(over.campaign && { campaign: over.campaign })
  })

describe('buildLaunchArgs user args', () => {
  const schema: ComfyArgsSchema = {
    args: [
      { name: 'cuda-device', flag: '--cuda-device', help: '', type: 'value', category: 'gpuVram' }
    ],
    knownFlags: new Set(['cuda-device'])
  }

  it('never passes a --cuda-device with no value to ComfyUI', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { args } = build({ userArgs: ['--cuda-device'], schema, betaFlags: [] })
      expect(args, 'argparse would exit: "expected one argument"').not.toContain('--cuda-device')
    } finally {
      warn.mockRestore()
    }
  })

  it("drops only from the user's args, never Desktop's or a grant's", () => {
    const valueTyped: ComfyArgsSchema = {
      args: [
        ...schema.args,
        { name: 'enable-assets', flag: '--enable-assets', help: '', type: 'value', category: 'x' }
      ],
      knownFlags: new Set(['cuda-device', 'enable-assets'])
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { args } = build({ userArgs: ['--cuda-device'], schema: valueTyped })
      expect(args, 'a grant is never filtered for a missing value').toContain('--enable-assets')
      expect(args).not.toContain('--cuda-device')
    } finally {
      warn.mockRestore()
    }
  })

  it('passes --cuda-device with its value through', () => {
    const { args } = build({ userArgs: ['--cuda-device', '1'], schema, betaFlags: [] })
    expect(args.slice(-2)).toEqual(['--cuda-device', '1'])
  })

  it("passes every user --feature-flag after Desktop's, so the user's value wins", () => {
    const userArgs = [
      '--feature-flag',
      'open_on_cloud_enabled=true',
      '--feature-flag',
      'show_signin_button=false'
    ]
    const { args } = build({
      userArgs,
      schema: {
        args: [
          {
            name: 'feature-flag',
            flag: '--feature-flag',
            help: '',
            type: 'value',
            category: 'other',
            hidden: true
          }
        ],
        knownFlags: new Set(['feature-flag', 'list-feature-flags'])
      },
      betaFlags: []
    })
    expect(args).toEqual([...PREFIX, ...DESKTOP_FLAGS, ...userArgs])
  })
})

describe('buildLaunchArgs campaigns', () => {
  const KEY = 'desktop_core_beta_agent'
  const schema = schemaOf('enable-assets', 'enable-agent', 'disable-agent')
  const campaign = (variant = 'enrol', answer?: unknown) => ({
    registry: [{ key: KEY, args: ['--enable-agent'] }],
    answers: new Map([
      [
        KEY,
        (answer ??
          parseCampaignAnswer(
            variant,
            {
              grants: [
                {
                  arg: '--enable-agent',
                  min_core_version: '0.3.60',
                  requires_args: ['--enable-assets'],
                  enrolment: { epoch: 1, epochs: [1] }
                }
              ]
            },
            Date.now()
          )) as NonNullable<ReturnType<typeof parseCampaignAnswer>>
      ]
    ]),
    records: {},
    idClass: 'machine_derived' as const,
    now: Date.now()
  })

  it("never injects the arg when the user's own args opt out", () => {
    const built = build({ userArgs: ['--disable-agent'], schema, campaign: campaign() })
    expect(built.args, 'the user opt-out wins').not.toContain('--enable-agent')
    expect(built.beta.campaign.misses).toMatchObject([{ reason: 'present' }])
  })

  it("counts the user's own --enable-assets for requires_args while slot #0 grants nothing", () => {
    const built = build({
      userArgs: ['--enable-assets'],
      betaFlags: [],
      schema,
      campaign: campaign()
    })
    expect(built.args).toContain('--enable-agent')
    expect(built.beta.campaign.applied).toMatchObject([{ key: KEY, enrolledNow: true }])
  })

  it("counts Desktop's own --enable-assets for requires_args", () => {
    const built = build({
      betaFlags: [],
      coreCommits: { head: 'e'.repeat(40), ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]]) },
      schema,
      campaign: campaign()
    })
    expect(built.args).toEqual(expect.arrayContaining(['--enable-assets', '--enable-agent']))
    expect(built.beta.campaign.applied).toMatchObject([{ key: KEY, enrolledNow: true }])
  })

  it.each([
    ['on', true],
    ['off', false]
  ])(
    "applies a mixed agent campaign's beta-only grant, and reports its held record, only with beta %s",
    (_label, beta) => {
      const other = 'desktop_core_beta_other'
      const hashing = '--enable-asset-hashing'
      const now = Date.now()
      const built = build({
        userArgs: ['--enable-assets'],
        betaFlags: [],
        betaEnabled: beta,
        schema: schemaOf('enable-assets', 'enable-agent', 'enable-asset-hashing'),
        campaign: {
          registry: [
            { key: KEY, args: ['--enable-agent', hashing] },
            { key: other, args: [hashing] }
          ],
          answers: new Map([
            [
              KEY,
              parseCampaignAnswer(
                'enrol',
                {
                  grants: [
                    {
                      arg: '--enable-agent',
                      min_core_version: '0.3.60',
                      enrolment: { epoch: 1, epochs: [1] }
                    },
                    {
                      arg: hashing,
                      min_core_version: '0.3.0',
                      enrolment: { epoch: 1, epochs: [1] }
                    }
                  ]
                },
                now
              )!
            ]
          ]),
          records: { [other]: { [hashing]: { epoch: 1, enrolledAt: now } } },
          idClass: 'machine_derived',
          now
        }
      })

      expect(built.args).toContain('--enable-agent')
      expect(built.args.includes(hashing), 'the beta-only grant').toBe(beta)
      expect(
        built.beta.campaign.misses.some((miss) => miss.arg === hashing),
        'the held beta-only record'
      ).toBe(beta)
    }
  )

  it("keeps slot #0's args when campaign planning throws", () => {
    const broken = { enrol: true, grants: null, payload: null }
    const built = build({ schema, campaign: campaign('enrol', broken) })
    expect(built.args, 'slot #0 survives a campaign failure').toContain('--enable-assets')
    expect(built.beta.campaign).toEqual({ applied: [], misses: [] })
  })
})

describe('buildLaunchArgs core beta injection', () => {
  afterEach(() => {
    telemetry.setConsentState('undecided')
  })

  it('places the granted beta arg after the desktop flags and before the user args', () => {
    const built = build({
      userArgs: ['--listen'],
      schema: schemaOf('enable-assets', 'listen', 'feature-flag')
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets', '--listen'])
    expect(built.beta.applied).toEqual([ASSETS_GRANT])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it("places Desktop's own --enable-assets after the desktop flags and before beta grants", () => {
    const hashing = { arg: '--enable-asset-hashing', minCoreVersion: '0.3.80' }
    const built = build({
      userArgs: ['--listen'],
      schema: schemaOf('enable-assets', 'enable-asset-hashing', 'listen'),
      betaFlags: [hashing],
      coreCommits: { head: 'e'.repeat(40), ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]]) }
    })

    expect(built.args).toEqual([
      ...PREFIX,
      ...DESKTOP_FLAGS,
      '--enable-assets',
      '--enable-asset-hashing',
      '--listen'
    ])
  })

  it('injects nothing when the beta toggle is off', () => {
    const built = build({
      userArgs: ['--listen'],
      schema: schemaOf('enable-assets', 'listen'),
      betaEnabled: false
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--listen'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: core 0.3.81 proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n'
    ])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it('injects nothing when the running core is below the grant floor', () => {
    const built = build({ schema: schemaOf('enable-assets'), coreVersion: '0.3.79' })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS])
    expect(built.beta.applied).toEqual([])
  })

  it('injects nothing when the install version is unparseable', () => {
    const built = build({ schema: schemaOf('enable-assets'), coreVersion: null })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: core unknown proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n',
      '[core-beta] --enable-assets withheld: entry 1: core version unknown\n'
    ])
  })

  it("injects nothing when the install's base tag was not established by ancestry", () => {
    const built = build({ schema: schemaOf('enable-assets'), coreVersionVerified: false })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: core 0.3.81 proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n',
      '[core-beta] --enable-assets withheld: entry 1: no ancestry-proven release (base 0.3.81)\n'
    ])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it('injects nothing when the live checkout contradicts the recorded commit', () => {
    const built = build({ schema: schemaOf('enable-assets'), coreVersionCurrent: false })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: core 0.3.81 proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n',
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record\n'
    ])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it('drops a granted arg the running core does not accept, and reports it', () => {
    const built = build({ userArgs: ['--listen'], schema: schemaOf('listen') })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--listen'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: not supported by this core\n',
      '[core-beta] --enable-assets withheld: not supported by this core\n'
    ])
    expect(built.beta.droppedUnsupported).toEqual(['--enable-assets'])
  })

  it('keeps a supported grant while dropping an unsupported one from the same payload', () => {
    const hashing: CoreBetaGrant = { arg: '--enable-asset-hashing', minCoreVersion: '0.3.80' }
    const built = build({
      schema: schemaOf('enable-assets'),
      betaFlags: [ASSETS_GRANT, hashing]
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets'])
    expect(built.beta.applied).toEqual([ASSETS_GRANT])
    expect(built.beta.droppedUnsupported).toEqual(['--enable-asset-hashing'])
  })

  it('builds one newline-terminated record per applied grant, naming the matched floor', () => {
    const built = build({ schema: schemaOf('enable-assets') })

    expect(built.beta.logRecords).toEqual([
      '[assets] --enable-assets withheld: core 0.3.81 proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n',
      '[core-beta] --enable-assets (core 0.3.81 >= 0.3.80, opted in)\n'
    ])
  })

  it('names the matched HEAD in the record of a commit-bound grant', () => {
    const head = 'e'.repeat(40)
    const lower = 'a'.repeat(40)
    const commitGrant: CoreBetaGrant = { arg: '--enable-assets', commitRanges: [[lower, null]] }
    const built = build({
      schema: schemaOf('enable-assets'),
      betaFlags: [commitGrant],
      coreVersion: null,
      coreCommits: { head, ancestry: new Map([[lower, true]]) }
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets'])
    expect(built.beta.applied, 'a commit grant reads HEAD, so needs no usable version').toEqual([
      commitGrant
    ])
    expect(built.beta.logRecords).toEqual([
      `[assets] --enable-assets withheld: core ${'e'.repeat(12)} proves neither 7897b4ee3527 nor a verified v0.38.0+ release\n`,
      '[core-beta] --enable-assets (core eeeeeeeeeeee in a granted commit range, opted in)\n'
    ])
  })

  it.each([
    [
      'version',
      { arg: '--enable-agent', min_core_version: '0.3.60', enrolment: { epoch: 1, epochs: [1] } },
      NO_CORE_COMMITS,
      '[core-campaign] --enable-agent (core 0.3.81 >= 0.3.60)\n'
    ],
    [
      'commit',
      {
        arg: '--enable-agent',
        commit_ranges: [['a'.repeat(40), null]],
        enrolment: { epoch: 1, epochs: [1] }
      },
      { head: 'e'.repeat(40), ancestry: new Map([['a'.repeat(40), true]]) },
      '[core-campaign] --enable-agent (core eeeeeeeeeeee in a granted commit range)\n'
    ]
  ])(
    'records a %s-bound agent campaign grant with beta off as a campaign, not a beta feature',
    (_kind, grant, coreCommits, record) => {
      const key = 'desktop_core_beta_agent'
      const now = Date.now()
      const built = build({
        schema: schemaOf('enable-assets', 'enable-agent'),
        betaEnabled: false,
        coreCommits,
        campaign: {
          registry: [{ key, args: ['--enable-agent'] }],
          answers: new Map([[key, parseCampaignAnswer('enrol', { grants: [grant] }, now)!]]),
          records: {},
          idClass: 'machine_derived',
          now
        }
      })
      expect(built.args).toContain('--enable-agent')
      expect(built.beta.logRecords).toContain(record)
      expect(built.beta.logRecords.join('')).not.toContain('[core-beta]')
    }
  )

  it('reports the core version the grants were matched against', () => {
    expect(build({ schema: schemaOf('enable-assets') }).beta.coreVersion).toBe('0.3.81')
  })

  it('lands the arg exactly once when the user and the grant both supply it', () => {
    const built = build({
      userArgs: ['--enable-assets'],
      schema: schemaOf('enable-assets')
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets'])
    expect(built.args.filter((arg) => arg === '--enable-assets')).toHaveLength(1)
    expect(built.beta.applied).toEqual([])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it("keeps the user's own --enable-assets when the beta toggle is off", () => {
    const built = build({
      userArgs: ['--enable-assets', '--listen'],
      schema: schemaOf('enable-assets', 'listen'),
      betaEnabled: false
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets', '--listen'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it("keeps the user's own --enable-assets when the grant is revoked from the payload", () => {
    const built = build({
      userArgs: ['--enable-assets', '--listen'],
      schema: schemaOf('enable-assets', 'listen'),
      betaFlags: []
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets', '--listen'])
    expect(built.beta.applied).toEqual([])
  })

  it("keeps the user's own --enable-assets when the install is outside the version window", () => {
    const built = build({
      userArgs: ['--enable-assets'],
      schema: schemaOf('enable-assets'),
      coreVersion: '0.3.79'
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets'])
    expect(built.beta.applied).toEqual([])
  })

  it('drops a user arg the running core cannot parse', () => {
    const built = build({
      userArgs: ['--enable-assets', '--listen'],
      schema: schemaOf('listen'),
      betaFlags: []
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--listen'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it('suppresses the grant when the user typed the opposite the core cannot parse', () => {
    const built = build({
      userArgs: ['--disable-assets', '--listen'],
      schema: schemaOf('enable-assets', 'listen')
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--listen'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it("suppresses the grant and lands only the user's token when the core knows both", () => {
    const built = build({
      userArgs: ['--disable-assets'],
      schema: schemaOf('enable-assets', 'disable-assets')
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--disable-assets'])
    expect(built.beta.applied).toEqual([])
    expect(built.beta.droppedUnsupported).toEqual([])
  })

  it("suppresses a granted --disable-assets against the user's own --enable-assets", () => {
    const built = build({
      userArgs: ['--enable-assets'],
      betaFlags: [{ arg: '--disable-assets', minCoreVersion: '0.3.80' }],
      schema: schemaOf('enable-assets', 'disable-assets')
    })

    expect(built.args).toEqual([...PREFIX, ...DESKTOP_FLAGS, '--enable-assets'])
    expect(built.beta.applied).toEqual([])
  })

  it('never touches user args the grants have no opinion about', () => {
    const built = build({
      userArgs: ['--listen', '--port', '8188'],
      schema: schemaOf('enable-assets', 'listen', 'port')
    })

    expect(built.args).toEqual([
      ...PREFIX,
      ...DESKTOP_FLAGS,
      '--enable-assets',
      '--listen',
      '--port',
      '8188'
    ])
  })

  it.each([
    ['opted in', true],
    ['opted out', false]
  ])('carries the resolved beta toggle on the DTO when %s', (_label, betaEnabled) => {
    expect(build({ schema: schemaOf('enable-assets'), betaEnabled }).beta.optedIn).toBe(betaEnabled)
  })

  it('keeps injecting for a user who declined telemetry but opted into beta features', () => {
    telemetry.setConsentState('denied')
    const built = build({ schema: schemaOf('enable-assets') })

    expect(built.args).toContain('--enable-assets')
    expect(built.beta.logRecords).toHaveLength(2)
  })
})

const RECORD = '[core-beta] --enable-assets (core 0.3.81 >= 0.3.80, opted in)\n'
const CHILD_LINE = 'Total VRAM 24576 MB, total RAM 64000 MB\n'

describe('emitCoreBetaRecords', () => {
  const sinksWithBuffers = (): {
    sinks: { writeLog: (text: string) => void; sendOutput: (text: string) => void }
    logged: string[]
    sent: string[]
  } => {
    const logged: string[] = []
    const sent: string[] = []
    const logStream = {
      writableEnded: false,
      write: (text: string) => logged.push(text)
    } as unknown as WriteStream
    const sender = {
      isDestroyed: () => false,
      send: (_channel: string, payload: { text: string }) => sent.push(payload.text)
    } as unknown as Electron.WebContents
    return {
      sinks: {
        writeLog: (text: string) => writeLog(logStream, text),
        sendOutput: makeSendOutput(sender, 'inst-core-beta')
      },
      logged,
      sent
    }
  }

  it('delivers each record exactly once to the log file and the renderer', () => {
    const { sinks, logged, sent } = sinksWithBuffers()

    emitCoreBetaRecords([RECORD], sinks)

    expect(logged).toEqual([RECORD])
    expect(sent).toEqual([RECORD])
  })

  it('keeps the record on its own line ahead of the first child-process output', () => {
    const { sinks, logged, sent } = sinksWithBuffers()

    emitCoreBetaRecords([RECORD], sinks)
    sinks.writeLog(CHILD_LINE)
    sinks.sendOutput(CHILD_LINE)

    const expected = [
      '[core-beta] --enable-assets (core 0.3.81 >= 0.3.80, opted in)',
      'Total VRAM 24576 MB, total RAM 64000 MB',
      ''
    ]
    expect(logged.join('').split('\n')).toEqual(expected)
    expect(sent.join('').split('\n')).toEqual(expected)
  })

  it('writes nothing when no grant applied', () => {
    const { sinks, logged, sent } = sinksWithBuffers()

    emitCoreBetaRecords([], sinks)

    expect(logged).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('core beta report placement', () => {
  const HARNESS_GRANT = { arg: '--enable-assets', minCoreVersion: '0.3.80' }
  let installDir = ''
  let sent: string[] = []
  let events: { event: string; properties?: Record<string, unknown> }[] = []
  let spawnArgs: string[] = []

  const harnessInstall = (): InstallationRecord =>
    ({
      id: 'harness-inst',
      name: 'Harness',
      sourceId: 'harness-source',
      installPath: installDir,
      version: '0.3.81',
      comfyVersion: {
        commit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
        baseTag: 'v0.3.81',
        commitsAhead: 0,
        baseTagVerified: true
      }
    }) as unknown as InstallationRecord

  const ctxFor = (installationId: string): ActionContext => ({
    event: {
      sender: {
        isDestroyed: () => false,
        send: (_channel: string, payload: { text?: string }) => {
          if (typeof payload?.text === 'string') sent.push(payload.text)
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    inst: harnessInstall(),
    actionData: {}
  })

  beforeEach(() => {
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-beta-launch-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    sent = []
    events = []
    launchHarness.schemaThrows = false
    launchHarness.registryThrows = false
    launchHarness.registryCalls = 0
    launchHarness.betaEnabled = true
    launchHarness.betaEnabledThrows = false
    launchHarness.readSettled = null
    launchHarness.schemaNames = ['enable-assets', 'listen', 'feature-flag']
    spawnArgs = []
    launchHarness.grants = [HARNESS_GRANT]
    launchHarness.campaigns = { registry: [], answers: new Map() }
    launchHarness.campaignRecords = {}
    launchHarness.recordWrites = []
    launchHarness.recordWriteThrows = false
    launchHarness.idClass = 'machine_derived'
    launchHarness.campaignFetches = 0
    launchHarness.campaignScopes = []
    launchHarness.campaignsReject = false
    launchHarness.commits = null
    launchHarness.commitShas = []
    launchHarness.duringResourceAcquire = null
    launchHarness.waitForPort = null
    _resetBetaNotice()
    settingsModule.set(BETA_NOTICE_ANNOUNCED_ARGS_KEY, [])
    launchHarness.spawn = (_cmd: unknown, args: unknown) => {
      spawnArgs = args as string[]
      return fakeChild()
    }
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: true
    }
    vi.spyOn(telemetry, 'getConsentState').mockReturnValue('granted')
    vi.spyOn(telemetry, 'emit').mockImplementation(((
      event: string,
      properties?: Record<string, unknown>
    ) => {
      events.push({ event, properties })
    }) as unknown as typeof telemetry.emit)
    vi.spyOn(telemetry, 'capture').mockImplementation(((
      event: string,
      properties?: Record<string, unknown>
    ) => {
      events.push({ event, properties })
    }) as unknown as typeof telemetry.capture)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    launchHarness.waitForUrl = null
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  const reportedEvents = (): string[] => events.map((e) => e.event)

  describe.each([
    ['skip-port', true],
    ['port-wait', false]
  ])('agent client context (%s path)', (pathName, skipPortWait) => {
    let spawnEnv: Record<string, string | undefined> | undefined
    let port = 48240 + (skipPortWait ? 0 : 10)
    beforeEach(() => {
      spawnEnv = undefined
      launchHarness.spawn = (_cmd: unknown, _args: unknown, _cwd: unknown, env: unknown) => {
        spawnEnv = env as Record<string, string | undefined>
        return fakeChild()
      }
      launchHarness.launchCommand = { ...launchHarness.launchCommand, skipPortWait, port: ++port }
      launchHarness.waitForPort = async () => {}
      launchHarness.busyPorts = []
    })
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllEnvs()
      settingsModule.set('telemetryEnabled', undefined)
      setHardwareProbe(null)
      launchHarness.busyPorts = null
    })

    it('hands the agent its channel and the probed GPU tier with telemetry consent', async () => {
      settingsModule.set('telemetryEnabled', true)
      setHardwareProbe(async () => ({ gpu_tier: 'mid' }))
      expect((await handleLaunch(ctxFor(`harness-client-context-on-${pathName}`))).ok).toBe(true)
      expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
      expect(spawnEnv!.AGENT_CLIENT_CONTEXT).toBe('desktop')
      expect(spawnEnv!.AGENT_CLIENT_CHANNEL).toBe(telemetry.deriveAppChannel(getAppVersion()))
      expect(spawnEnv!.AGENT_CLIENT_GPU_TIER).toBe('mid')
    })

    it('lets the agent export traces with telemetry consent', async () => {
      vi.stubEnv('AGENT_TELEMETRY', undefined)
      settingsModule.set('telemetryEnabled', true)
      expect((await handleLaunch(ctxFor(`harness-agent-telemetry-on-${pathName}`))).ok).toBe(true)
      expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
      expect(spawnEnv).not.toHaveProperty('AGENT_TELEMETRY')
    })

    it.each([false, undefined])(
      'turns agent trace export off with telemetry consent %s',
      async (consent) => {
        settingsModule.set('telemetryEnabled', consent)
        const res = await handleLaunch(ctxFor(`harness-agent-telemetry-${consent}-${pathName}`))
        expect(res.ok, 'the agent still launches; only its export is off').toBe(true)
        expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
        expect(spawnEnv!.AGENT_TELEMETRY).toBe('off')
      }
    )

    it('turns agent trace export off when reading consent throws', async () => {
      vi.spyOn(settingsModule, 'telemetryConsent').mockImplementation(() => {
        throw new Error('EPERM: settings.json write failed')
      })
      const res = await handleLaunch(ctxFor(`harness-agent-telemetry-throws-${pathName}`))
      expect(res.ok, 'a failed consent read must not fail the launch').toBe(true)
      expect(spawnEnv!.AGENT_TELEMETRY).toBe('off')
    })

    it('still launches, without the context, when reading consent throws', async () => {
      vi.spyOn(settingsModule, 'telemetryConsent').mockImplementation(() => {
        throw new Error('EPERM: settings.json write failed')
      })
      const res = await handleLaunch(ctxFor(`harness-client-context-throws-${pathName}`))
      expect(res.ok, 'a failed consent read must not fail the launch').toBe(true)
      expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
      expect(spawnEnv).not.toHaveProperty('AGENT_CLIENT_CONTEXT')
    })

    it('sends none when settings serve a consent the accessor withholds', async () => {
      settingsModule.set('telemetryEnabled', true)
      vi.spyOn(settingsModule, 'telemetryConsent').mockReturnValue(undefined)
      setHardwareProbe(async () => ({ gpu_tier: 'mid' }))
      const res = await handleLaunch(ctxFor(`harness-client-context-withheld-${pathName}`))
      expect(res.ok).toBe(true)
      expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
      expect(spawnEnv).not.toHaveProperty('AGENT_CLIENT_CONTEXT')
    })

    it.each([false, undefined])('sends none with telemetry consent %s', async (consent) => {
      settingsModule.set('telemetryEnabled', consent)
      setHardwareProbe(async () => ({ gpu_tier: 'mid' }))
      const res = await handleLaunch(ctxFor(`harness-client-context-${consent}-${pathName}`))
      expect(res.ok).toBe(true)
      expect(spawnEnv, 'ComfyUI was spawned').toBeDefined()
      for (const name of [
        'AGENT_CLIENT_CONTEXT',
        'AGENT_CLIENT_CHANNEL',
        'AGENT_CLIENT_GPU_TIER'
      ]) {
        expect(spawnEnv).not.toHaveProperty(name)
      }
    })
  })

  function fakeChild(): FakeChild {
    const proc = new EventEmitter() as FakeChild
    proc.stdout = new EventEmitter()
    proc.stderr = new EventEmitter()
    proc.pid = 4242
    proc.killed = false
    proc.kill = () => true
    return proc
  }

  describe('campaigns', () => {
    const KEY = 'desktop_core_beta_agent'
    const agentAnswer = (variant: string): unknown =>
      parseCampaignAnswer(
        variant,
        {
          grants: [
            {
              arg: '--enable-agent',
              min_core_version: '0.3.60',
              requires_args: ['--enable-assets'],
              enrolment: { epoch: 1, epochs: [1] }
            }
          ]
        },
        Date.now() - 5_000
      )
    const serveCampaign = (variant: string): void => {
      launchHarness.campaigns = {
        registry: [{ key: KEY, args: ['--enable-agent'] }],
        answers: new Map([[KEY, agentAnswer(variant)]])
      }
    }
    const appliedEvent = (): Record<string, unknown> | undefined =>
      events.filter((e) => e.event === 'comfy.platform.core_beta.applied').at(-1)?.properties

    const missedEvent = (): Record<string, unknown> | undefined =>
      events.find((e) => e.event === 'comfy.platform.core_beta.campaign_missed')?.properties

    const HASHING = { arg: '--enable-asset-hashing', minCoreVersion: '0.3.80' }
    const belowFloor = { head: 'e'.repeat(40), ancestry: new Map<string, boolean>() }

    beforeEach(() => {
      launchHarness.schemaNames = [
        'enable-assets',
        'enable-asset-hashing',
        'enable-agent',
        'listen',
        'feature-flag'
      ]
      launchHarness.grants = []
      launchHarness.commits = {
        head: 'e'.repeat(40),
        ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]])
      }
    })

    it('enrols an assets-on machine on enrol: arg after slot #0, a record, and the enrolled event', async () => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 9, 12))
      onTestFinished(() => clock.mockRestore())
      serveCampaign('enrol')
      const id = 'campaign-enrol'
      expect((await handleLaunch(ctxFor(id))).ok).toBe(true)
      expect(spawnArgs).toEqual(expect.arrayContaining(['--enable-assets', '--enable-agent']))
      expect(spawnArgs.indexOf('--enable-agent')).toBe(spawnArgs.indexOf('--enable-assets') + 1)
      expect(launchHarness.recordWrites).toEqual([[KEY, '--enable-agent', 1]])
      expect(
        events.find((e) => e.event === 'comfy.platform.core_beta.enrolled')?.properties
      ).toEqual({
        key: KEY,
        arg: '--enable-agent',
        epoch: 1,
        lag_ms: 5_000
      })
      expect(appliedEvent()).toMatchObject({
        args: ['--enable-agent'],
        campaign_args: [`${KEY}:--enable-agent:1`]
      })
      expect(missedEvent()).toBeUndefined()
      expect(_runningSessions.get(id)?.coreBetaArgs?.map((view) => view.arg)).toEqual([
        '--enable-agent'
      ])
      expect(peekBetaActivationNotice(id)?.args).toEqual(['--enable-agent'])
      expect(sent.join('')).toContain('[core-beta] --enable-agent')
    })

    it.each([
      ['skip-port', true],
      ['normal', false]
    ])('makes no member of a launch cancelled at the %s pre-spawn gate', async (_path, skip) => {
      serveCampaign('enrol')
      const id = `campaign-cancelled-${String(skip)}`
      if (!skip)
        launchHarness.launchCommand = {
          cmd: process.execPath,
          args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
          cwd: installDir,
          skipPortWait: false,
          port: 48232
        }
      launchHarness.duringResourceAcquire = () => {
        _operationAborts.get(id)?.abort()
      }
      expect(await handleLaunch(ctxFor(id))).toMatchObject({ ok: false, cancelled: true })
      expect(launchHarness.recordWrites).toEqual([])
      expect(reportedEvents()).not.toContain('comfy.platform.core_beta.enrolled')
    })

    it.each([
      ['skip-port', true],
      ['normal', false]
    ])('makes no member on the %s path when the process is never created', async (_path, skip) => {
      serveCampaign('enrol')
      launchHarness.spawnFails = true
      onTestFinished(() => {
        launchHarness.spawnFails = false
      })
      if (!skip) {
        launchHarness.launchCommand = {
          cmd: process.execPath,
          args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
          cwd: installDir,
          skipPortWait: false,
          port: 48233
        }
        launchHarness.waitForPort = () => new Promise<void>(() => {})
      }
      await handleLaunch(ctxFor(`campaign-spawn-failed-${String(skip)}`))
      await new Promise((resolve) => setImmediate(resolve))
      expect(spawnArgs).toContain('--enable-agent')
      expect(launchHarness.recordWrites).toEqual([])
      expect(reportedEvents()).not.toContain('comfy.platform.core_beta.enrolled')
      expect(sent.join(''), 'the decision is still logged').toContain('[core-beta] --enable-agent')
    })

    it('holds for an enrolled machine on hold, writing nothing new', async () => {
      serveCampaign('hold')
      launchHarness.campaignRecords = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } } }
      await handleLaunch(ctxFor('campaign-hold'))
      expect(spawnArgs).toContain('--enable-agent')
      expect(launchHarness.recordWrites).toEqual([])
      expect(reportedEvents()).not.toContain('comfy.platform.core_beta.enrolled')
      expect(appliedEvent()).toMatchObject({ campaign_args: [`${KEY}:--enable-agent:1`] })
      expect(missedEvent()).toBeUndefined()
    })

    it('refuses enrolment while assets is off, and reports why', async () => {
      launchHarness.commits = belowFloor
      serveCampaign('enrol')
      await handleLaunch(ctxFor('campaign-assets-off'))
      expect(spawnArgs).not.toContain('--enable-agent')
      expect(launchHarness.recordWrites).toEqual([])
      expect(appliedEvent(), 'nothing applied, so the applied event stays silent').toBeUndefined()
      expect(missedEvent()).toEqual({
        idle: [],
        enrol_refused: [`${KEY}:--enable-agent:requires_args`]
      })
    })

    it('idles an enrolled machine while assets is off, keeping its record', async () => {
      launchHarness.commits = belowFloor
      serveCampaign('hold')
      launchHarness.campaignRecords = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } } }
      await handleLaunch(ctxFor('campaign-idle'))
      expect(spawnArgs).not.toContain('--enable-agent')
      expect(missedEvent()).toEqual({
        idle: [`${KEY}:--enable-agent:requires_args`],
        enrol_refused: []
      })
    })

    it('reports an enrolled machine with no campaign answer as idle', async () => {
      launchHarness.campaignRecords = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } } }
      await handleLaunch(ctxFor('campaign-no-answer'))
      expect(spawnArgs).not.toContain('--enable-agent')
      expect(missedEvent()).toEqual({
        idle: [`${KEY}:--enable-agent:no_answer`],
        enrol_refused: []
      })
    })

    describe('with the Comfy Agent setting off', () => {
      it.each([
        ['on', true],
        ['off', false]
      ])(
        'leaves an enrolled member without the agent with beta %s, then gives it back once switched on',
        async (label, beta) => {
          launchHarness.betaEnabled = beta
          serveCampaign('hold')
          launchHarness.campaignRecords = {
            [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } }
          }
          switchAgent(false)

          expect((await handleLaunch(ctxFor(`campaign-switched-off-${label}`))).ok).toBe(true)
          expect(spawnArgs).not.toContain('--enable-agent')
          expect(spawnArgs, 'core has no such flag').not.toContain('--disable-agent')
          expect(missedEvent()).toEqual({
            idle: [`${KEY}:--enable-agent:present`],
            enrol_refused: []
          })

          switchAgent(true)
          await handleLaunch(ctxFor(`campaign-switched-on-${label}`))
          expect(spawnArgs, 'the saved membership still applies').toContain('--enable-agent')
          expect(launchHarness.recordWrites).toEqual([])
        }
      )

      it.each([
        ['on', true],
        ['off', false]
      ])('never enrols a machine on an enrol draw with beta %s', async (label, beta) => {
        launchHarness.betaEnabled = beta
        serveCampaign('enrol')
        switchAgent(false)

        expect((await handleLaunch(ctxFor(`campaign-switched-off-enrol-${label}`))).ok).toBe(true)

        expect(spawnArgs).not.toContain('--enable-agent')
        expect(launchHarness.recordWrites).toEqual([])
        expect(reportedEvents()).not.toContain('comfy.platform.core_beta.enrolled')
      })

      it('withholds the agent the beta flag grants, until switched back on', async () => {
        launchHarness.grants = [{ arg: '--enable-agent', minCoreVersion: '0.3.60' }]
        switchAgent(false)
        expect((await handleLaunch(ctxFor('beta-agent-switched-off'))).ok).toBe(true)
        expect(spawnArgs).not.toContain('--enable-agent')

        switchAgent(true)
        await handleLaunch(ctxFor('beta-agent-switched-on'))
        expect(spawnArgs).toContain('--enable-agent')
      })
    })

    it('never enrols a random_fallback launch', async () => {
      launchHarness.idClass = 'random_fallback'
      serveCampaign('enrol')
      await handleLaunch(ctxFor('campaign-fallback-id'))
      expect(spawnArgs).not.toContain('--enable-agent')
      expect(launchHarness.recordWrites).toEqual([])
    })

    it('leaves a non-member launch exactly as a launch without campaigns', async () => {
      launchHarness.grants = [HASHING]
      const commandBeforeLaunchMutatesIt = structuredClone(launchHarness.launchCommand)
      await handleLaunch(ctxFor('campaign-none'))
      const without = spawnArgs
      const withoutApplied = appliedEvent()
      launchHarness.launchCommand = commandBeforeLaunchMutatesIt
      serveCampaign('hold')
      await handleLaunch(ctxFor('campaign-non-member'))
      const normalise = (args: string[]): string[] =>
        args.map((arg) => arg.replace('campaign-non-member', 'campaign-none'))
      expect(normalise(spawnArgs)).toEqual(without)
      expect(appliedEvent()).toEqual(withoutApplied)
      expect(events.filter((e) => e.event === 'comfy.platform.core_beta.applied')).toHaveLength(2)
    })

    it('applies the arg but counts no enrolment when the record cannot be written', async () => {
      launchHarness.recordWriteThrows = true
      serveCampaign('enrol')
      await handleLaunch(ctxFor('campaign-write-fails'))
      expect(spawnArgs).toContain('--enable-agent')
      expect(reportedEvents()).not.toContain('comfy.platform.core_beta.enrolled')
      expect(appliedEvent(), 'running, but not counted as active').not.toHaveProperty(
        'campaign_args'
      )
      expect(missedEvent()).toEqual({
        idle: [],
        enrol_refused: [`${KEY}:--enable-agent:record_failed`]
      })
    })

    it.each([
      ['on', true],
      ['off', false]
    ])('proves a campaign commit range against the live HEAD with beta %s', async (label, beta) => {
      const head = gitInitComfyUI()
      launchHarness.commits = null
      launchHarness.betaEnabled = beta
      launchHarness.campaigns = {
        registry: [{ key: KEY, args: ['--enable-agent'] }],
        answers: new Map([
          [
            KEY,
            parseCampaignAnswer(
              'enrol',
              {
                grants: [
                  {
                    arg: '--enable-agent',
                    commit_ranges: [[head, null]],
                    enrolment: { epoch: 1, epochs: [1] }
                  }
                ]
              },
              Date.now()
            )
          ]
        ])
      }
      await handleLaunch(ctxFor(`campaign-commit-range-${label}`))
      expect(spawnArgs).toContain('--enable-agent')
    })

    describe('recordCampaignEnrolments', () => {
      const enrolment = {
        key: KEY,
        grant: { arg: '--enable-agent', minCoreVersion: '0.3.60' },
        epoch: 1,
        enrolledNow: true,
        payload: { agent_requirements_override: { 'comfy-agent': '0.2.3' } },
        fetchedAt: Date.now()
      }

      it('keeps an unrecorded enrolment in applied, so its pass-through still reaches the override', () => {
        launchHarness.recordWriteThrows = true
        const result = recordCampaignEnrolments({ applied: [enrolment], misses: [] })
        expect(appliedPassThrough(result.applied, '--enable-agent')).toEqual({
          'comfy-agent': '0.2.3'
        })
        expect(result.misses).toEqual([
          { key: KEY, arg: '--enable-agent', member: false, reason: 'record_failed' }
        ])
      })

      it('writes and counts nothing when a concurrent launch already recorded it', () => {
        launchHarness.campaignRecords = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 7 } } }
        const result = recordCampaignEnrolments({ applied: [enrolment], misses: [] })
        expect(launchHarness.recordWrites).toEqual([])
        expect(reportedEvents(), 'no second enrolled event').not.toContain(
          'comfy.platform.core_beta.enrolled'
        )
        expect(result).toEqual({ applied: [enrolment], misses: [] })
      })

      it('survives a telemetry sink that throws', () => {
        vi.mocked(telemetry.emit).mockImplementation(() => {
          throw new Error('sink down')
        })
        let result: ReturnType<typeof recordCampaignEnrolments> | undefined
        expect(() => {
          result = recordCampaignEnrolments({ applied: [enrolment], misses: [] })
        }).not.toThrow()
        expect(launchHarness.recordWrites).toEqual([[KEY, '--enable-agent', 1]])
        expect(result, 'a recorded enrolment is not record_failed').toEqual({
          applied: [enrolment],
          misses: []
        })
      })
    })

    it("keeps slot #0's args when the campaign fetch fails", async () => {
      launchHarness.grants = [HASHING]
      launchHarness.campaignsReject = true
      await handleLaunch(ctxFor('campaign-fetch-fails'))
      expect(spawnArgs, 'a campaign failure never costs slot #0').toContain(
        '--enable-asset-hashing'
      )
      expect(spawnArgs).not.toContain('--enable-agent')
    })

    it("keeps slot #0's args when a campaign answer is malformed", async () => {
      launchHarness.grants = [HASHING]
      launchHarness.campaigns = {
        registry: [{ key: KEY, args: ['--enable-agent'] }],
        answers: new Map([[KEY, { enrol: true, grants: null, payload: null }]])
      }
      await handleLaunch(ctxFor('campaign-malformed'))
      expect(spawnArgs, 'a campaign failure never costs slot #0').toContain(
        '--enable-asset-hashing'
      )
      expect(spawnArgs).not.toContain('--enable-agent')
    })

    it.each([
      ['skip-port', true],
      ['port-wait', false]
    ])(
      'applies the agent campaign with beta off on the %s path, but shows it nowhere as a beta feature',
      async (_path, skip) => {
        launchHarness.betaEnabled = false
        launchHarness.grants = [HASHING]
        serveCampaign('enrol')
        if (!skip) {
          launchHarness.launchCommand = {
            cmd: process.execPath,
            args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
            cwd: installDir,
            skipPortWait: false,
            port: 48237
          }
          launchHarness.waitForPort = async () => {}
          launchHarness.busyPorts = []
          onTestFinished(() => {
            launchHarness.busyPorts = null
          })
        }
        const id = `campaign-beta-off-${String(skip)}`
        onTestFinished(() => {
          _runningSessions.delete(id)
        })
        expect((await handleLaunch(ctxFor(id))).ok).toBe(true)
        expect(
          launchHarness.campaignScopes,
          'the campaigns are read in the beta-off scope'
        ).toEqual([false])
        expect(spawnArgs).toContain('--enable-agent')
        expect(spawnArgs, 'slot #0 stays beta-only').not.toContain('--enable-asset-hashing')
        expect(launchHarness.recordWrites).toEqual([[KEY, '--enable-agent', 1]])
        expect(appliedEvent()).toMatchObject({ campaign_args: [`${KEY}:--enable-agent:1`] })
        expect(_runningSessions.get(id)?.coreBetaArgs).toEqual([])
        expect(peekBetaActivationNotice(id)).toBeNull()
        expect(sent.join('')).toContain('[core-campaign] --enable-agent')
        expect(sent.join('')).not.toContain('[core-beta] --enable-agent')
        expect(sent.join('')).not.toContain('opted in')
      }
    )
  })

  it('reports on a launch that reaches the skip-port spawn', async () => {
    const res = await handleLaunch(ctxFor('harness-skip-port-spawns'))

    expect(res.ok).toBe(true)
    expect(sent.join('')).toContain('[core-beta] --enable-assets')
    expect(reportedEvents()).toContain('comfy.platform.core_beta.applied')
    expect(reportedEvents()).toContain('comfy.platform.core_beta.opt_state')
  })

  describe('settings.json and its .bak unreadable', () => {
    let spawned = false
    beforeEach(() => {
      spawned = false
      launchHarness.spawn = () => {
        spawned = true
        return fakeChild()
      }
      launchHarness.readSettled = async () => null
    })

    it('refuses to launch, with a translated message', async () => {
      const res = await handleLaunch(ctxFor('harness-settings-unreadable'))

      expect(res).toEqual({ ok: false, message: i18nModule.t('errors.settingsUnreadable') })
      expect(lookupEnMessage('errors.settingsUnreadable')).toMatch(/settings file/)
      expect(spawned).toBe(false)
      expect(fs.existsSync(instanceModelPathsYaml('harness-settings-unreadable'))).toBe(false)
    })

    it('reports a cancel during the wait as cancelled, not as a failure', async () => {
      let waitSignal: AbortSignal | undefined
      launchHarness.readSettled = async (signal?: AbortSignal) => {
        waitSignal = signal
        _operationAborts.get('harness-settings-cancelled')?.abort()
        return null
      }

      const res = await handleLaunch(ctxFor('harness-settings-cancelled'))

      expect(res).toEqual({ ok: false, cancelled: true })
      expect(waitSignal?.aborted).toBe(true)
      expect(spawned).toBe(false)
    })

    it('does not wait for settings for a Remote or Cloud connection', async () => {
      launchHarness.launchCommand = {
        remote: true,
        url: 'http://127.0.0.1:8188/',
        host: '127.0.0.1',
        port: '8188'
      }
      launchHarness.waitForUrl = async () => {}
      let reads = 0
      launchHarness.readSettled = async () => {
        reads++
        return null
      }

      const res = await handleLaunch(ctxFor('harness-settings-remote'))

      expect(res.ok).toBe(true)
      expect(reads).toBe(0)
    })

    it('does not count a Cloud connection that is still connecting as a local start', async () => {
      const installationId = 'harness-cloud-not-local'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      let localWhileConnecting: boolean | undefined
      launchHarness.waitForUrl = async () => {
        localWhileConnecting = _hasActiveLocalLaunch()
      }

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a' }
      })

      expect(result.ok).toBe(true)
      expect(localWhileConnecting).toBe(false)
    })

    it('picks the deployment for the Cloud page before it opens there', async () => {
      const installationId = 'harness-cloud-deployment'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      const inst = {
        ...ctx.inst,
        id: installationId,
        sourceId: 'cloud',
        remoteUrl: 'https://cloud.comfy.org/'
      }

      const result = await handleLaunch({
        ...ctx,
        inst,
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result.ok).toBe(true)
      expect(result.cloudDeploymentId).toBe('d1')
      expect(deploymentPick.preset).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: installationId }),
        result.url,
        'team-a',
        'd1'
      )
    })

    it('undoes the build pick Desktop made before plain Comfy Cloud opens', async () => {
      const installationId = 'harness-cloud-plain-undo'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      const steps: string[] = []
      deploymentPick.undo.mockClear()
      deploymentPick.undo.mockImplementationOnce(async () => {
        steps.push('undo')
        return {}
      })
      launchHarness.onLaunch = () => steps.push('open')
      onTestFinished(() => {
        launchHarness.onLaunch = null
      })

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a' }
      })

      expect(result.ok).toBe(true)
      expect(deploymentPick.undo).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: installationId })
      )
      expect(steps).toEqual(['undo', 'open'])
    })

    it('opens the workspace picked while the build pick is being undone', async () => {
      const installationId = 'harness-cloud-plain-undo-moved'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      deploymentPick.undo.mockClear()
      deploymentPick.undo.mockImplementationOnce(async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-b')
        return {}
      })
      const launched: Array<string | undefined> = []
      launchHarness.onLaunch = (info) => launched.push(info.url)
      onTestFinished(() => {
        launchHarness.onLaunch = null
      })

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a' }
      })

      expect(result.ok).toBe(true)
      expect(deploymentPick.undo).toHaveBeenCalledOnce()
      expect(new URL(result.url!).searchParams.get('workspace')).toBe('team-b')
      expect(launched).toHaveLength(1)
      expect(new URL(launched[0]!).searchParams.get('workspace')).toBe('team-b')
    })

    it('keeps the build pick when Comfy Cloud opens at a deployment', async () => {
      const installationId = 'harness-cloud-deployment-keeps-pick'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      deploymentPick.undo.mockClear()

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result.cloudDeploymentId).toBe('d1')
      expect(deploymentPick.undo).not.toHaveBeenCalled()
    })

    it('stays cancelled when Cancel lands while the deployment is being picked', async () => {
      const installationId = 'harness-cloud-deployment-cancel'
      deploymentPick.restore.mockClear()
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      deploymentPick.preset.mockImplementationOnce(async () => {
        _operationAborts.get(installationId)?.abort()
        return true
      })

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result).toEqual({ ok: false, cancelled: true })
      expect(_runningSessions.has(installationId)).toBe(false)
      expect(deploymentPick.restore).toHaveBeenCalledOnce()
    })

    it('opens the settled picker workspace, without the deployment, when it changes during the pick', async () => {
      const installationId = 'harness-cloud-deployment-moved'
      const ctx = ctxFor(installationId)
      const session = getCloudSession()
      vi.spyOn(session, 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      deploymentPick.restore.mockClear()
      deploymentPick.undo.mockClear()
      deploymentPick.preset.mockImplementationOnce(async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'personal')
        vi.spyOn(session, 'listWorkspaces').mockImplementationOnce(async () => {
          _setActiveLaunchPickerWorkspace(installationId, 'team-c')
          throw new Error('Workspace list unavailable')
        })
        return true
      })
      const launched: Array<string | undefined> = []
      launchHarness.onLaunch = (info) => launched.push(info.url)
      onTestFinished(() => {
        launchHarness.onLaunch = null
      })

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result.ok).toBe(true)
      expect(new URL(result.url!).searchParams.get('workspace')).toBe('team-c')
      expect(result.cloudDeploymentId).toBeUndefined()
      expect(launched).toHaveLength(1)
      expect(new URL(launched[0]!).searchParams.get('workspace')).toBe('team-c')
      expect(new URL(launched[0]!).searchParams.has('deployment')).toBe(false)
      expect(deploymentPick.restore).toHaveBeenCalledWith(
        expect.anything(),
        expect.any(String),
        'team-a'
      )
      expect(deploymentPick.undo).toHaveBeenCalledOnce()
    })

    it('picks the deployment again when the picker comes back while the earlier pick is restored', async () => {
      const installationId = 'harness-cloud-deployment-back'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {}
      deploymentPick.preset.mockClear()
      deploymentPick.preset.mockImplementationOnce(async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-b')
        return true
      })
      deploymentPick.restore.mockImplementationOnce(async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-a')
      })

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result.ok).toBe(true)
      expect(result.cloudDeploymentId).toBe('d1')
      expect(deploymentPick.preset).toHaveBeenCalledTimes(2)
      expect(deploymentPick.preset).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.any(String),
        'team-a',
        'd1'
      )
    })

    it('opens the new picker workspace without the deployment when it changes before the pick', async () => {
      const installationId = 'harness-cloud-deployment-moved-early'
      const ctx = ctxFor(installationId)
      vi.spyOn(getCloudSession(), 'status').mockReturnValue({ signedIn: true })
      deploymentPick.preset.mockClear()
      launchHarness.waitForUrl = async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-b')
      }

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a', cloudDeploymentId: 'd1' }
      })

      expect(result.ok).toBe(true)
      expect(new URL(result.url!).searchParams.get('workspace')).toBe('team-b')
      expect(result.cloudDeploymentId).toBeUndefined()
      expect(deploymentPick.preset).not.toHaveBeenCalled()
    })

    it('opens Cloud in the latest picker workspace requested while it connects', async () => {
      const installationId = 'harness-cloud-picker'
      const ctx = ctxFor(installationId)
      const session = getCloudSession()
      vi.spyOn(session, 'status').mockReturnValue({ signedIn: true })
      launchHarness.waitForUrl = async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-b')
      }

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'team-a' }
      })

      expect(result.ok).toBe(true)
      expect(new URL(result.url!).searchParams.get('workspace')).toBe('team-b')
    })

    it('opens the newer picker workspace even when the superseded Personal lookup fails', async () => {
      const installationId = 'harness-cloud-picker-after-personal'
      const ctx = ctxFor(installationId)
      const session = getCloudSession()
      vi.spyOn(session, 'status').mockReturnValue({
        signedIn: true,
        workspaceId: 'team-a',
        workspaceType: 'team'
      })
      vi.spyOn(session, 'listWorkspaces').mockImplementationOnce(async () => {
        _setActiveLaunchPickerWorkspace(installationId, 'team-b')
        throw new Error('Workspace list unavailable')
      })
      launchHarness.waitForUrl = async () => {}

      const result = await handleLaunch({
        ...ctx,
        inst: {
          ...ctx.inst,
          id: installationId,
          sourceId: 'cloud',
          remoteUrl: 'https://cloud.comfy.org/'
        },
        actionData: { pickerWorkspaceId: 'personal' }
      })

      expect(result.ok).toBe(true)
      expect(new URL(result.url!).searchParams.get('workspace')).toBe('team-b')
    })

    it('still launches a command that takes none of the folder arguments', async () => {
      launchHarness.launchCommand = { ...launchHarness.launchCommand, skipSharedPaths: true }
      let reads = 0
      launchHarness.readSettled = async () => {
        reads++
        return null
      }

      const res = await handleLaunch(ctxFor('harness-settings-skip-shared'))

      expect(res.ok).toBe(true)
      expect(spawned).toBe(true)
      expect(reads).toBe(0)
    })
  })

  it('launches with the folders from settings', async () => {
    const inputDir = path.join(installDir, 'custom-input')
    const outputDir = path.join(installDir, 'custom-output')
    fs.mkdirSync(inputDir)
    fs.mkdirSync(outputDir)
    settingsModule.set('inputDir', inputDir)
    settingsModule.set('outputDir', outputDir)
    try {
      const res = await handleLaunch(ctxFor('harness-settings-folders'))

      expect(res.ok).toBe(true)
      expect(spawnArgs).toEqual(
        expect.arrayContaining(['--input-directory', inputDir, '--output-directory', outputDir])
      )
    } finally {
      settingsModule.set('inputDir', undefined)
      settingsModule.set('outputDir', undefined)
    }
  })

  function gitInitComfyUI(): string {
    const cwd = path.join(installDir, 'ComfyUI')
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@example.com',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: os.devNull
    }
    execFileSync('git', ['init', '-q'], { cwd, env })
    execFileSync('git', ['commit', '--allow-empty', '-q', '-m', 'c'], { cwd, env })
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, env, encoding: 'utf-8' }).trim()
  }

  it('grants a commit-bound entry the live HEAD falls inside', async () => {
    const head = gitInitComfyUI()
    launchHarness.grants = [{ arg: '--enable-assets', commitRanges: [[head, null]] }]

    const res = await handleLaunch(ctxFor('harness-commit-grant'))

    expect(res.ok).toBe(true)
    expect(
      spawnArgs,
      'the record contradicts the checkout, which refuses version entries but not commit entries'
    ).toContain('--enable-assets')
    expect(sent.join('')).toContain(
      `[core-beta] --enable-assets (core ${head.slice(0, 12)} in a granted commit range`
    )
  })

  it('attributes the beta and boot events to the live HEAD, not the recorded commit', async () => {
    const head = gitInitComfyUI()
    launchHarness.grants = [{ arg: '--enable-assets', commitRanges: [[head, null]] }]
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48233
    }
    launchHarness.waitForPort = async () => {}

    await handleLaunch(ctxFor('harness-commit-attribution'))

    const applied = events.find((e) => e.event === 'comfy.platform.core_beta.applied')
    expect(applied?.properties).toMatchObject({ core_commit: head, core_version_label: 'v0.3.81' })
    const boot = events.find((e) => e.event === 'comfy.platform.comfyui.boot_started')
    expect(boot?.properties).toMatchObject({ core_commit: head, core_version_label: 'v0.3.81' })
  })

  it('launches a legacy record whose version carries no commit', async () => {
    const ctx = ctxFor('harness-legacy-record')
    ctx.inst = {
      ...ctx.inst,
      comfyVersion: { baseTag: 'v0.3.81' }
    } as unknown as InstallationRecord

    const res = await handleLaunch(ctx)

    expect(res.ok).toBe(true)
    expect(spawnArgs.length).toBeGreaterThan(0)
  })

  it("attributes a not-git install's events to its recorded commit", async () => {
    await handleLaunch(ctxFor('harness-record-attribution'))

    const applied = events.find((e) => e.event === 'comfy.platform.core_beta.applied')
    expect(applied?.properties).toMatchObject({
      core_commit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
    })
  })

  it('reports a commit-bound grant withheld because HEAD is past its upper bound', async () => {
    const head = gitInitComfyUI()
    launchHarness.grants = [{ arg: '--enable-assets', commitRanges: [[head, head]] }]

    const res = await handleLaunch(ctxFor('harness-commit-past-upper'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    const short = head.slice(0, 12)
    expect(sent.join('')).toContain(
      `[core-beta] --enable-assets withheld: entry 1: commit range ${short}..${short}: HEAD past upper ${short}\n`
    )
  })

  it('withholds a commit-bound entry on a not-git install', async () => {
    launchHarness.grants = [{ arg: '--enable-assets', commitRanges: [['a'.repeat(40), null]] }]

    const res = await handleLaunch(ctxFor('harness-commit-grant-not-git'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
  })

  it('still grants through a version entry for the same arg on a not-git install', async () => {
    launchHarness.grants = [
      { arg: '--enable-assets', commitRanges: [['a'.repeat(40), null]] },
      HARNESS_GRANT
    ]

    const res = await handleLaunch(ctxFor('harness-mixed-not-git'))

    expect(res.ok).toBe(true)
    expect(spawnArgs.filter((arg) => arg === '--enable-assets')).toHaveLength(1)
    expect(sent.join('')).toContain(RECORD)
  })

  it('stops writing to a log stream that has errored', () => {
    const stream = fs.createWriteStream(path.join(installDir, 'destroyed.log'))
    stream.on('error', () => {})
    stream.destroy(new Error('disk gone'))
    const write = vi.spyOn(stream, 'write')

    writeLog(stream, 'a line of ComfyUI output\n')

    expect(
      write,
      'each write to a destroyed stream would raise another error'
    ).not.toHaveBeenCalled()
  })

  it('launches without a log file when the log directory cannot be created', async () => {
    fs.writeFileSync(path.join(installDir, 'logs'), '')

    const res = await handleLaunch(ctxFor('harness-logdir-blocked'))
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(res.ok, 'a log directory problem must not fail the launch').toBe(true)
  })

  it('launches without a log file, rather than crashing, when comfyui.log cannot be opened', async () => {
    const logs = path.join(installDir, 'logs')
    fs.mkdirSync(logs, { recursive: true })
    fs.chmodSync(logs, 0o500)
    try {
      const res = await handleLaunch(ctxFor('harness-log-unopenable'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(res.ok, 'a log file problem must not fail the launch').toBe(true)
    } finally {
      fs.chmodSync(logs, 0o700)
    }
  })

  it('arms the activation notice from the same latch that reports the grant', async () => {
    const id = 'harness-arms-beta-notice'
    expect(peekBetaActivationNotice(id)).toBeNull()

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(true)
    expect(peekBetaActivationNotice(id)?.args).toEqual(['--enable-assets'])
  })

  it('arms nothing on a launch whose grants the args schema refused', async () => {
    launchHarness.schemaNames = ['listen', 'feature-flag']
    const id = 'harness-schema-refused'

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(peekBetaActivationNotice(id)).toBeNull()
  })

  it('arms nothing for an install that opted out of beta features', async () => {
    launchHarness.betaEnabled = false
    const id = 'harness-opted-out'

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(true)
    expect(peekBetaActivationNotice(id)).toBeNull()
  })

  describe('assets without a grant', () => {
    const atFloor: CoreCommitState = {
      head: 'e'.repeat(40),
      ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]])
    }
    const forceOff: CoreBetaGrant = {
      arg: '--disable-assets',
      commitRanges: [[ASSETS_MIN_CORE_COMMIT, null]]
    }

    beforeEach(() => {
      launchHarness.betaEnabled = false
      launchHarness.grants = []
      launchHarness.commits = atFloor
    })

    it('asks an opted-out install with no grant for assets once its core has the floor commit', async () => {
      const res = await handleLaunch(ctxFor('harness-assets-floor'))

      expect(res.ok).toBe(true)
      expect(launchHarness.commitShas).toEqual([[ASSETS_MIN_CORE_COMMIT], []])
      expect(spawnArgs).toContain('--enable-assets')
      expect(peekBetaActivationNotice('harness-assets-floor')).toBeNull()
    })

    it('says why a launch whose schema discovery failed starts without the assets flag', async () => {
      launchHarness.schemaThrows = true
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const res = await handleLaunch(ctxFor('harness-assets-schema-failure'))

      expect(res.ok).toBe(true)
      expect(spawnArgs).not.toContain('--enable-assets')
      expect(warn).toHaveBeenCalledWith(
        '[launch] flag planning failed; launching without Desktop-planned flags or the unsupported-arg filter:',
        expect.objectContaining({ message: 'schema discovery unavailable' })
      )
    })

    it('does not ask a core without the floor commit', async () => {
      launchHarness.commits = { head: 'e'.repeat(40), ancestry: new Map() }

      const res = await handleLaunch(ctxFor('harness-assets-below-floor'))

      expect(res.ok).toBe(true)
      expect(spawnArgs).not.toContain('--enable-assets')
    })

    it('asks a core whose verified release is at the floor without proving its ancestry', async () => {
      launchHarness.commits = null
      const ctx = ctxFor('harness-assets-release')
      ctx.inst = {
        ...ctx.inst,
        version: '0.38.0',
        comfyVersion: { ...ctx.inst.comfyVersion!, baseTag: 'v0.38.0' }
      }

      const res = await handleLaunch(ctx)

      expect(res.ok).toBe(true)
      expect(launchHarness.commitShas).toEqual([[], []])
      expect(spawnArgs).toContain('--enable-assets')
    })

    it('proves no floor when the user already turned assets off', async () => {
      launchHarness.launchCommand!.args = [
        '-s',
        path.join(installDir, 'ComfyUI', 'main.py'),
        '--disable-assets'
      ]

      await handleLaunch(ctxFor('harness-assets-user-off'))

      expect(launchHarness.commitShas).toEqual([[], []])
      expect(spawnArgs).not.toContain('--enable-assets')
    })

    it('resolves no SHA of a beta grant an opted-out install cannot receive', async () => {
      launchHarness.grants = [{ arg: '--enable-agent', commitRanges: [['a'.repeat(40), null]] }]

      await handleLaunch(ctxFor('harness-assets-opted-out-shas'))

      expect(launchHarness.commitShas).toEqual([[ASSETS_MIN_CORE_COMMIT], []])
    })

    it('proves the floor in its own resolve, apart from a payload as large as the grant SHA cap', async () => {
      launchHarness.betaEnabled = true
      const sha = (i: number): string => i.toString(16).padStart(40, '0')
      const ranges = Array.from({ length: 8 }, (_, i): [string, string] => [
        sha(2 * i + 1),
        sha(2 * i + 2)
      ])
      launchHarness.grants = [{ arg: '--enable-agent', commitRanges: ranges }]

      await handleLaunch(ctxFor('harness-assets-full-payload'))

      expect(launchHarness.commitShas[0]).toEqual([ASSETS_MIN_CORE_COMMIT])
      expect(launchHarness.commitShas[1]).toHaveLength(16)
      expect(spawnArgs).toContain('--enable-assets')
    })

    it.each([
      ['opted out', false],
      ['opted in', true]
    ])(
      'applies a force-off %s, once, without presenting it as beta',
      async (label, betaEnabled) => {
        launchHarness.betaEnabled = betaEnabled
        launchHarness.grants = [
          { arg: '--disable-assets', minCoreVersion: '0.3.80', notice: { description: 'Assets' } }
        ]
        launchHarness.schemaNames = ['enable-assets', 'disable-assets', 'listen', 'feature-flag']
        const id = `harness-assets-force-off-${label}`

        const res = await handleLaunch(ctxFor(id))

        expect(res.ok).toBe(true)
        expect(spawnArgs.filter((arg) => arg === '--disable-assets')).toHaveLength(1)
        expect(spawnArgs).not.toContain('--enable-assets')
        expect(peekBetaActivationNotice(id)).toBeNull()
        expect(_runningSessions.get(id)?.coreBetaArgs).toEqual([])
        expect(sent.join('')).not.toContain('[core-beta]')
        _runningSessions.delete(id)
      }
    )

    it('stops the ask with a force-off grant the core cannot parse', async () => {
      launchHarness.grants = [forceOff]

      const res = await handleLaunch(ctxFor('harness-assets-force-off-unparsed'))

      expect(res.ok).toBe(true)
      expect(spawnArgs).not.toContain('--disable-assets')
      expect(spawnArgs).not.toContain('--enable-assets')
    })
  })

  it('arms nothing when the payload asked for a silent grant', async () => {
    launchHarness.grants = [{ ...HARNESS_GRANT, notice: { silent: true } }]
    const id = 'harness-silent-grant'

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
    expect(peekBetaActivationNotice(id)).toBeNull()
  })

  it('carries the payload feature name onto the pending card', async () => {
    launchHarness.grants = [{ ...HARNESS_GRANT, notice: { description: 'Asset library' } }]
    const id = 'harness-named-grant'

    await handleLaunch(ctxFor(id))

    expect(peekBetaActivationNotice(id)).toEqual({
      args: ['--enable-assets'],
      direction: 'enabled',
      description: 'Asset library'
    })
  })

  it('stays silent on the NEXT launch once the notice has been acknowledged', async () => {
    const id = 'harness-announces-once'
    await handleLaunch(ctxFor(id))
    acknowledgeBetaActivationNotice(id)
    expect(settingsModule.get(BETA_NOTICE_ANNOUNCED_ARGS_KEY)).toEqual(['--enable-assets'])

    await handleLaunch(ctxFor(id))

    expect(peekBetaActivationNotice(id)).toBeNull()
  })

  const RECORDED_COMMIT = '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
  const PULLED_COMMIT = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c'

  function writeGitHead(sha: string): void {
    const gitDir = path.join(installDir, 'ComfyUI', '.git')
    fs.mkdirSync(gitDir, { recursive: true })
    fs.writeFileSync(path.join(gitDir, 'HEAD'), `${sha}\n`)
  }

  function writeUnreadableGitHead(): void {
    const gitDir = path.join(installDir, 'ComfyUI', '.git')
    fs.mkdirSync(gitDir, { recursive: true })
    fs.writeFileSync(path.join(gitDir, 'HEAD'), '')
  }

  it('withholds grants when the live checkout has moved off the recorded commit', async () => {
    writeGitHead(PULLED_COMMIT)

    const res = await handleLaunch(ctxFor('harness-record-superseded'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(sent.join(''), 'no grant record').not.toContain('[core-beta] --enable-assets (')
    expect(sent.join(''), 'the refusal is reported with its reason').toContain(
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record'
    )
  })

  it('applies grants when the live checkout is still at the recorded commit', async () => {
    writeGitHead(RECORDED_COMMIT)

    const res = await handleLaunch(ctxFor('harness-record-current'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
  })

  it('applies grants to a standalone install, which has no HEAD to contradict the record', async () => {
    expect(fs.existsSync(path.join(installDir, 'ComfyUI', '.git'))).toBe(false)

    const res = await handleLaunch(ctxFor('harness-standalone-no-git'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
  })

  it('withholds grants when the install is git-managed but its HEAD cannot be read', async () => {
    writeUnreadableGitHead()

    const res = await handleLaunch(ctxFor('harness-git-head-unreadable'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(sent.join(''), 'no grant record').not.toContain('[core-beta] --enable-assets (')
    expect(sent.join(''), 'the refusal is reported with its reason').toContain(
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record'
    )
  })

  it('withholds grants when .git is a pointer file the git dir cannot be resolved from', async () => {
    const dotGit = path.join(installDir, 'ComfyUI', '.git')
    fs.writeFileSync(dotGit, 'this file is not a gitdir pointer\n')

    const res = await handleLaunch(ctxFor('harness-git-pointer-unresolvable'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(sent.join(''), 'no grant record').not.toContain('[core-beta] --enable-assets (')
    expect(sent.join(''), 'the refusal is reported with its reason').toContain(
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record'
    )
  })

  it('withholds grants when .git is a dangling symlink', async () => {
    const dotGit = path.join(installDir, 'ComfyUI', '.git')
    try {
      fs.symlinkSync(path.join(installDir, 'no-such-git-dir'), dotGit)
    } catch {
      return
    }
    expect(fs.existsSync(dotGit)).toBe(false)

    const res = await handleLaunch(ctxFor('harness-git-dangling-symlink'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(sent.join(''), 'no grant record').not.toContain('[core-beta] --enable-assets (')
    expect(sent.join(''), 'the refusal is reported with its reason').toContain(
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record'
    )
  })

  it('withholds grants when the .git entry cannot be stat-ed at all', async () => {
    const realLstatSync = fs.lstatSync
    vi.spyOn(fs, 'lstatSync').mockImplementation(((target: fs.PathLike, opts?: object) => {
      if (String(target).endsWith(`${path.sep}.git`)) {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      }
      return realLstatSync(target, opts as never)
    }) as typeof fs.lstatSync)

    const res = await handleLaunch(ctxFor('harness-git-stat-indeterminate'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).not.toContain('--enable-assets')
    expect(sent.join(''), 'no grant record').not.toContain('[core-beta] --enable-assets (')
    expect(sent.join(''), 'the refusal is reported with its reason').toContain(
      '[core-beta] --enable-assets withheld: entry 1: checkout does not confirm the record'
    )
  })

  it('continues a skip-port launch when renderer reporting throws', async () => {
    const ctx = ctxFor('harness-skip-port-report-throws')
    const send = ctx.event.sender.send.bind(ctx.event.sender)
    ctx.event.sender.send = vi.fn((channel: string, payload: { text?: string }) => {
      if (payload.text?.startsWith('[core-beta]')) throw new Error('renderer unavailable')
      send(channel, payload)
    })

    const res = await handleLaunch(ctx)

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
    expect(reportedEvents()).toContain('comfy.platform.core_beta.applied')
    expect(reportedEvents()).toContain('comfy.platform.core_beta.opt_state')
  })

  it('continues a skip-port launch when beta telemetry reporting throws', async () => {
    vi.mocked(telemetry.emit).mockImplementation((event) => {
      if (event === 'comfy.platform.core_beta.applied') throw new Error('sink unavailable')
    })

    const res = await handleLaunch(ctxFor('harness-skip-port-telemetry-throws'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
    expect(sent.join('')).toContain('[core-beta] --enable-assets')
  })

  it.each([
    ['supported grant only', true, [HARNESS_GRANT], ['--enable-assets']],
    [
      'mixed supported and unsupported grants',
      true,
      [HARNESS_GRANT, { arg: '--enable-asset-hashing', minCoreVersion: '0.3.80' }],
      ['--enable-assets']
    ],
    ['revoked grant', true, [], []],
    ['beta opt-out', false, [HARNESS_GRANT], []],
    ['outside version window', true, [{ ...HARNESS_GRANT, minCoreVersion: '0.3.82' }], []]
  ])('attributes assets events to %s', async (_name, optedIn, grants, expected) => {
    launchHarness.betaEnabled = optedIn
    launchHarness.grants = grants
    launchHarness.launchCommand!.args = [
      '-s',
      path.join(installDir, 'ComfyUI', 'main.py'),
      '--listen'
    ]
    const child = fakeChild()
    launchHarness.spawn = (_cmd, args) => {
      spawnArgs = args as string[]
      return child
    }

    const res = await handleLaunch(ctxFor(`harness-assets-context-${_name}`))
    expect(res.ok).toBe(true)
    child.stdout.emit('data', Buffer.from('[assets-event] assets.enabled hashing_enabled=false\n'))

    const assetsEvents = events.filter(
      (e) => e.event === 'comfy.platform.comfyui.assets.assets.enabled'
    )
    expect(assetsEvents).toHaveLength(1)
    expect(assetsEvents[0]!.properties).toMatchObject({ core_beta_flags: expected })
    expect(
      spawnArgs.filter((arg) => arg === '--enable-assets' || arg === '--enable-asset-hashing')
    ).toEqual(expected)
  })

  it("reports no beta flags when assets run from the user's own argument", async () => {
    launchHarness.betaEnabled = false
    launchHarness.grants = []
    launchHarness.launchCommand!.args = [
      '-s',
      path.join(installDir, 'ComfyUI', 'main.py'),
      '--listen',
      '--enable-assets'
    ]
    const child = fakeChild()
    launchHarness.spawn = (_cmd, args) => {
      spawnArgs = args as string[]
      return child
    }

    const res = await handleLaunch(ctxFor('harness-assets-context-user-owned'))
    expect(res.ok).toBe(true)
    child.stdout.emit('data', Buffer.from('[assets-event] assets.enabled hashing_enabled=false\n'))

    expect(spawnArgs).toContain('--enable-assets')

    const assetsEvents = events.filter(
      (e) => e.event === 'comfy.platform.comfyui.assets.assets.enabled'
    )
    expect(assetsEvents).toHaveLength(1)
    expect(assetsEvents[0]!.properties).toMatchObject({ core_beta_flags: [] })
  })

  it('forwards agent events from both streams of the launched core', async () => {
    const child = fakeChild()
    launchHarness.spawn = () => child

    const ctx = ctxFor('harness-agent-events')
    Object.assign(ctx.inst, { variant: 'harness-variant', release: 'harness-release' })
    const res = await handleLaunch(ctx)
    expect(res.ok).toBe(true)
    child.stdout.emit('data', Buffer.from('[agent-event] agent_started duration_ms=12\n'))
    child.stderr.emit('data', Buffer.from('[agent-event] agent_exited code=1\n'))

    const agentEvents = events.filter((e) => e.event.startsWith('comfy.platform.comfyui.agent.'))
    expect(agentEvents.map((e) => [e.event, e.properties])).toEqual([
      ['comfy.platform.comfyui.agent.agent_started', expect.objectContaining({ duration_ms: 12 })],
      ['comfy.platform.comfyui.agent.agent_exited', expect.objectContaining({ code: 1 })]
    ])
    for (const { properties } of agentEvents) {
      expect(properties, "the launch's own attribution, not a default").toMatchObject({
        installation_id: 'harness-agent-events',
        variant: 'harness-variant',
        release: 'harness-release',
        core_beta_flags: ['--enable-assets']
      })
    }
  })

  it("reports an unknown agent event as the launch's unknown_events_dropped", async () => {
    const child = fakeChild()
    launchHarness.spawn = () => child

    const res = await handleLaunch(ctxFor('harness-agent-unknown'))
    expect(res.ok).toBe(true)
    child.stdout.emit('data', Buffer.from('[agent-event] mystery_event\n'))

    expect(
      events
        .filter((e) => e.event === 'comfy.platform.comfyui.agent.unknown_events_dropped')
        .map((e) => e.properties),
      'reported as it is seen, with no flush to wait for'
    ).toEqual([
      expect.objectContaining({
        count: 1,
        installation_id: 'harness-agent-unknown',
        core_beta_flags: ['--enable-assets']
      })
    ])
  })

  it("drops a killed attempt's unterminated agent line before a port-conflict retry", async () => {
    const children: FakeChild[] = []
    let attempt = 0
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48233
    }
    launchHarness.spawn = () => {
      const child = fakeChild()
      children.push(child)
      return child
    }
    launchHarness.waitForPort = async () => {
      attempt++
      if (attempt > 1) return
      const first = children[0]!
      first.stderr.emit('data', Buffer.from('OSError: [Errno 98] Address already in use\n'))
      first.stdout.emit('data', Buffer.from('[agent-event] agent_exited code=1'))
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('harness-agent-retry-drops-tail'))

    expect(res.ok).toBe(true)
    expect(children).toHaveLength(2)
    children[1]!.stdout.emit('data', Buffer.from('2\n'))
    children[1]!.stdout.emit('data', Buffer.from('[agent-event] agent_started\n'))
    expect(
      events.filter((e) => e.event.startsWith('comfy.platform.comfyui.agent.')).map((e) => e.event),
      'the cut-off code=1 must not complete as code=12 after the respawn'
    ).toEqual(['comfy.platform.comfyui.agent.agent_started'])
  })

  it.each([
    ['schema', true, false],
    ['feature registry', false, true]
  ])(
    'launches the user args verbatim after failed %s discovery without mutating stored args',
    async (_discovery, schemaThrows, registryThrows) => {
      const storedArgs = [
        '--enable-assets',
        '-s',
        path.join(installDir, 'ComfyUI', 'main.py'),
        '--listen',
        '--enable-assets',
        '--enable-asset-hashing',
        '--cpu'
      ]
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: storedArgs,
        cwd: installDir,
        skipPortWait: true
      }
      launchHarness.schemaNames = [
        'enable-assets',
        'enable-asset-hashing',
        'listen',
        'cpu',
        'feature-flag',
        'list-feature-flags'
      ]
      launchHarness.schemaThrows = schemaThrows
      launchHarness.registryThrows = registryThrows

      const res = await handleLaunch(ctxFor(`harness-${_discovery}-failure`))

      expect(res.ok).toBe(true)
      expect(launchHarness.registryCalls).toBe(schemaThrows ? 0 : 1)
      expect(spawnArgs.slice(0, 3)).toEqual([
        '--enable-assets',
        '-s',
        path.join(installDir, 'ComfyUI', 'main.py')
      ])
      expect(spawnArgs).toContain('--listen')
      expect(spawnArgs).toContain('--cpu')
      expect(spawnArgs.slice(3)).toContain('--enable-assets')
      expect(spawnArgs).toContain('--enable-asset-hashing')
      expect(storedArgs).toEqual([
        '--enable-assets',
        '-s',
        path.join(installDir, 'ComfyUI', 'main.py'),
        '--listen',
        '--enable-assets',
        '--enable-asset-hashing',
        '--cpu'
      ])
      expect(reportedEvents()).not.toContain('comfy.platform.core_beta.applied')
    }
  )

  it('does not report when cancelled at the skip-port pre-spawn gate', async () => {
    launchHarness.duringResourceAcquire = () => {
      _operationAborts.get('harness-skip-port-cancelled')?.abort()
    }

    const res = await handleLaunch(ctxFor('harness-skip-port-cancelled'))

    expect(res).toMatchObject({ ok: false, cancelled: true })
    expect(sent.join('')).not.toContain('[core-beta]')
    expect(reportedEvents()).not.toContain('comfy.platform.core_beta.applied')
    expect(reportedEvents()).not.toContain('comfy.platform.core_beta.opt_state')
  })

  it('does not report when cancelled at the normal-path pre-spawn gate', async () => {
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48231
    }
    launchHarness.duringResourceAcquire = () => {
      _operationAborts.get('harness-normal-cancelled')?.abort()
    }

    const res = await handleLaunch(ctxFor('harness-normal-cancelled'))

    expect(res).toMatchObject({ ok: false, cancelled: true })
    expect(sent.join('')).not.toContain('[core-beta]')
    expect(reportedEvents()).not.toContain('comfy.platform.core_beta.applied')
    expect(reportedEvents()).not.toContain('comfy.platform.core_beta.opt_state')
  })

  it('reports once and drops both unterminated assets tails before a port-conflict retry without resetting caps', async () => {
    const children: FakeChild[] = []
    let attempt = 0
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48232
    }
    launchHarness.spawn = () => {
      if (children.length === 1) {
        expect(
          events.filter((e) => e.event === 'comfy.platform.comfyui.assets.assets.enabled'),
          "a killed attempt's unterminated line is never parsed"
        ).toHaveLength(0)
        expect(
          events.filter((e) => e.event === 'comfy.platform.comfyui.assets.scanner.stat_failed'),
          "a killed attempt's unterminated line is never parsed"
        ).toHaveLength(0)
      }
      const child = fakeChild()
      children.push(child)
      return child
    }
    launchHarness.waitForPort = async () => {
      attempt++
      if (attempt > 1) return
      const first = children[0]!
      first.stderr.emit('data', Buffer.from('OSError: [Errno 98] Address already in use\n'))
      first.stdout.emit(
        'data',
        Buffer.from('[assets-event] seeder.scan_started root=models\n'.repeat(60))
      )
      first.stdout.emit('data', Buffer.from('[assets-event] assets.enabled hashing_enabled=true'))
      first.stderr.emit(
        'data',
        Buffer.from('[assets-event] scanner.stat_failed error_type=OSError site=discovery')
      )
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('harness-retry-reports-once'))

    expect(res.ok).toBe(true)
    expect(attempt).toBe(2)
    expect(children).toHaveLength(2)
    expect(events.filter((e) => e.event === 'comfy.platform.core_beta.opt_state')).toHaveLength(1)
    expect(sent.join('').match(/\[core-beta\]/g) ?? []).toHaveLength(1)
    children[1]!.stdout.emit(
      'data',
      Buffer.from('[assets-event] seeder.scan_started root=models\n')
    )
    children[1]!.stdout.emit('data', Buffer.from('\n'))
    children[1]!.stderr.emit('data', Buffer.from('\n'))
    expect(
      events.filter(
        (e) =>
          e.event === 'comfy.platform.comfyui.assets.assets.enabled' ||
          e.event === 'comfy.platform.comfyui.assets.scanner.stat_failed'
      ),
      "beginBoot must drop the killed attempt's tails; each is a valid record once a newline arrives"
    ).toEqual([])
    expect(
      events.filter((e) => e.event === 'comfy.platform.comfyui.assets.seeder.scan_started')
    ).toHaveLength(60)
    const bootEvents = events.filter((e) => e.event.startsWith('comfy.platform.comfyui.boot_'))
    expect(bootEvents.map((e) => e.event)).toEqual([
      'comfy.platform.comfyui.boot_started',
      'comfy.platform.comfyui.boot_started',
      'comfy.platform.comfyui.boot_completed'
    ])
    expect(bootEvents.every((e) => e.properties?.assets_enabled === true)).toBe(true)
    expect(bootEvents.map((e) => e.properties?.core_beta_flags)).toEqual([
      ['--enable-assets'],
      ['--enable-assets'],
      ['--enable-assets']
    ])
    for (const { properties } of bootEvents) {
      expect(properties).toMatchObject({ core_beta_opted_in: true, core_version: '0.3.81' })
    }
  })

  it.each([
    ['opted out without a flag', false, false, false, true, false],
    ['opted out with a manual flag', false, true, false, true, true],
    ['discovery fails with a manual flag', true, true, true, true, true],
    ['discovery fails without a flag', true, false, true, true, false],
    ['schema removes an unsupported manual flag', false, true, false, false, false],
    ['opted in without a grant', true, false, false, true, false]
  ] as const)(
    'tags boot arguments independently of grants: %s',
    async (_description, optedIn, manualFlag, discoveryFails, supported, expected) => {
      launchHarness.betaEnabled = optedIn
      launchHarness.grants = []
      launchHarness.schemaThrows = discoveryFails
      launchHarness.schemaNames = supported ? ['enable-assets', 'listen'] : ['listen']
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: [
          '-s',
          path.join(installDir, 'ComfyUI', 'main.py'),
          '--listen',
          ...(manualFlag ? ['--enable-assets'] : [])
        ],
        cwd: installDir,
        skipPortWait: false,
        port: 48233
      }
      launchHarness.waitForPort = async () => {}

      const res = await handleLaunch(ctxFor(`harness-assets-cohort-${_description}`))

      expect(res.ok).toBe(true)
      expect(spawnArgs.includes('--enable-assets')).toBe(expected)
      const bootEvents = events.filter((e) => e.event.startsWith('comfy.platform.comfyui.boot_'))
      expect(bootEvents.map((e) => e.event)).toEqual([
        'comfy.platform.comfyui.boot_started',
        'comfy.platform.comfyui.boot_completed'
      ])
      for (const { properties } of bootEvents) {
        expect(properties).toMatchObject({
          assets_enabled: expected,
          core_beta_flags: [],
          core_beta_opted_in: optedIn,
          core_version: '0.3.81'
        })
      }
    }
  )

  it("tags Desktop's own --enable-assets as assets, never as a beta grant", async () => {
    launchHarness.grants = []
    launchHarness.commits = {
      head: 'e'.repeat(40),
      ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]])
    }
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48234
    }
    launchHarness.waitForPort = async () => {}
    const id = 'harness-assets-cohort-desktop-ask'

    const res = await handleLaunch(ctxFor(id))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-assets')
    const booted = events.find((e) => e.event === 'comfy.platform.comfyui.boot_started')
    expect(booted?.properties).toMatchObject({ assets_enabled: true, core_beta_flags: [] })
    expect(events.some((e) => e.event === 'comfy.platform.core_beta.applied')).toBe(false)
    expect(peekBetaActivationNotice(id)).toBeNull()
    expect(_runningSessions.get(id)?.coreBetaArgs).toEqual([])
    expect(sent.join('')).toContain('[assets] --enable-assets passed')
    _runningSessions.delete(id)
  })

  it('keeps the applied Assets cohort on terminal boot failure', async () => {
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: false,
      port: 48234
    }
    launchHarness.waitForPort = async () => {
      throw new Error('boot timed out')
    }

    const res = await handleLaunch(ctxFor('harness-assets-failed'))

    expect(res.ok).toBe(false)
    const bootEvents = events.filter((e) =>
      ['comfy.platform.comfyui.boot_started', 'comfy.platform.comfyui.boot_failed'].includes(
        e.event
      )
    )
    expect(bootEvents.map((e) => e.event)).toEqual([
      'comfy.platform.comfyui.boot_started',
      'comfy.platform.comfyui.boot_failed'
    ])
    expect(bootEvents.every((e) => e.properties?.assets_enabled === true)).toBe(true)
    expect(bootEvents.map((e) => e.properties?.core_beta_flags)).toEqual([
      ['--enable-assets'],
      ['--enable-assets']
    ])
    for (const { properties } of bootEvents) {
      expect(properties).toMatchObject({ core_beta_opted_in: true, core_version: '0.3.81' })
    }
  })

  it('still filters user args, injecting nothing, when the beta setting cannot be resolved', async () => {
    launchHarness.betaEnabledThrows = true
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: [
        '-s',
        path.join(installDir, 'ComfyUI', 'main.py'),
        '--listen',
        '--not-a-real-comfy-flag'
      ],
      cwd: installDir,
      skipPortWait: true
    }

    const res = await handleLaunch(ctxFor('harness-beta-setting-throws'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--listen')
    expect(spawnArgs).not.toContain('--not-a-real-comfy-flag')
    expect(spawnArgs).not.toContain('--enable-assets')
  })

  it('reports opt_state true when schema discovery is unavailable', async () => {
    launchHarness.schemaThrows = true
    launchHarness.betaEnabled = true

    const res = await handleLaunch(ctxFor('harness-schema-unavailable'))

    expect(res.ok).toBe(true)
    const optState = events.find((e) => e.event === 'comfy.platform.core_beta.opt_state')
    expect(optState?.properties).toMatchObject({ opted_in: true })
    expect(reportedEvents()).not.toContain('comfy.platform.core_beta.applied')
  })

  describe('session record of the applied grants (settings beta-args pill)', () => {
    const launched: string[] = []
    const launch = async (id: string): Promise<void> => {
      launched.push(id)
      const res = await handleLaunch(ctxFor(id))
      expect(res.ok).toBe(true)
    }
    const recorded = (id: string): unknown => _runningSessions.get(id)?.coreBetaArgs

    afterEach(() => {
      while (launched.length) _runningSessions.delete(launched.pop()!)
    })

    it('still prints the selection trace that explains each grant', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      await launch('harness-session-trace')
      expect(log.mock.calls.map((call) => String(call[0]))).toContain(
        '[core-beta] window --enable-assets: >=0.3.80 version=0.3.81 exact=true'
      )
    })

    it('records each applied grant with its payload name on the skip-port spawn', async () => {
      launchHarness.grants = [{ ...HARNESS_GRANT, notice: { description: 'Asset browser' } }]
      await launch('harness-session-skip-port')
      expect(recorded('harness-session-skip-port')).toEqual([
        { arg: '--enable-assets', name: 'Asset browser' }
      ])
    })

    it('records the grants on the port-wait spawn too', async () => {
      launchHarness.grants = [{ ...HARNESS_GRANT, notice: { description: 'Asset browser' } }]
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
        cwd: installDir,
        skipPortWait: false,
        port: 48236
      }
      launchHarness.waitForPort = async () => {}
      await launch('harness-session-port-wait')
      expect(recorded('harness-session-port-wait')).toEqual([
        { arg: '--enable-assets', name: 'Asset browser' }
      ])
    })

    it('records a silent grant, since it is still on the command line', async () => {
      launchHarness.grants = [{ ...HARNESS_GRANT, notice: { silent: true } }]
      await launch('harness-session-silent')
      expect(recorded('harness-session-silent')).toEqual([{ arg: '--enable-assets', name: null }])
    })

    it('records no grants for an opted-out launch', async () => {
      launchHarness.betaEnabled = false
      await launch('harness-session-opted-out')
      expect(recorded('harness-session-opted-out')).toEqual([])
    })

    it("omits a grant the user's own args override", async () => {
      launchHarness.schemaNames = ['enable-assets', 'disable-assets', 'listen', 'feature-flag']
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--disable-assets'],
        cwd: installDir,
        skipPortWait: true
      }
      await launch('harness-session-user-override')
      expect(spawnArgs).not.toContain('--enable-assets')
      expect(recorded('harness-session-user-override')).toEqual([])
    })
  })

  describe('the next-launch preview decides from the facts the launch uses', () => {
    afterEach(() => {
      _runningSessions.delete('harness-equivalence')
    })

    it('hands planCoreBetaArgs the same facts as the launch that follows it, on a git-less install', async () => {
      settingsModule.set('betaFeaturesEnabled', true)
      launchHarness.grants = [{ ...HARNESS_GRANT, notice: { description: 'Asset browser' } }]
      launchHarness.plans = []

      const preview = await previewCoreBetaArgs(
        'harness-equivalence',
        harnessInstall(),
        launchHarness.launchCommand as LaunchCommand
      )
      const res = await handleLaunch(ctxFor('harness-equivalence'))
      expect(res.ok).toBe(true)

      expect(launchHarness.plans).toHaveLength(2)
      const [previewFacts, launchFacts] = launchHarness.plans
      expect(previewFacts).toEqual(launchFacts)
      expect(preview).toEqual(_runningSessions.get('harness-equivalence')?.coreBetaArgs)
      expect(preview).toEqual([{ arg: '--enable-assets', name: 'Asset browser' }])
    })

    it("lists a held campaign's arg exactly as the launch then passes it", async () => {
      settingsModule.set('betaFeaturesEnabled', true)
      const key = 'desktop_core_beta_agent'
      launchHarness.schemaNames = ['enable-asset-hashing', 'enable-agent', 'listen', 'feature-flag']
      launchHarness.grants = [{ arg: '--enable-asset-hashing', minCoreVersion: '0.3.80' }]
      launchHarness.campaigns = {
        registry: [{ key, args: ['--enable-agent'] }],
        answers: new Map([
          [
            key,
            parseCampaignAnswer(
              'hold',
              {
                grants: [
                  {
                    arg: '--enable-agent',
                    min_core_version: '0.3.60',
                    requires_args: ['--enable-asset-hashing'],
                    enrolment: { epoch: 1, epochs: [1] }
                  }
                ]
              },
              Date.now()
            )
          ]
        ])
      }
      launchHarness.campaignRecords = { [key]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } } }

      const preview = await previewCoreBetaArgs(
        'harness-equivalence',
        harnessInstall(),
        launchHarness.launchCommand as LaunchCommand
      )
      expect((await handleLaunch(ctxFor('harness-equivalence'))).ok).toBe(true)

      expect(launchHarness.campaignScopes, 'preview and launch read the beta-on scope').toEqual([
        true,
        true
      ])
      expect(preview.map((view) => view.arg)).toEqual(['--enable-asset-hashing', '--enable-agent'])
      expect(preview).toEqual(_runningSessions.get('harness-equivalence')?.coreBetaArgs)
    })
  })
})

describe('Performance Test guardrail', () => {
  let events: { event: string; properties?: Record<string, unknown> }[] = []
  let spawned = 0
  let child: FakeChild | null = null
  let started: InstanceStartedCallbackInfo[] = []
  let installDir = ''
  let bootLogs: unknown[] = []
  const launches: [string, { abort: AbortController }][] = []
  let leftRunning: [string, SessionInfo][] = []
  let leftStopping: string[] = []

  const PERF = 'performance-test:guard-bench'

  const ctxFor = (installationId: string, sessionId?: string): ActionContext => ({
    event: {
      sender: {
        isDestroyed: () => false,
        send: (channel: string, payload: unknown) => {
          if (channel === 'comfy-boot-log') bootLogs.push(payload)
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    sessionId,
    inst: {
      id: installationId,
      name: 'Bench',
      sourceId: 'harness-source',
      installPath: installDir,
      version: '0.17.0'
    } as unknown as InstallationRecord,
    actionData: {}
  })

  function runSession(id: string, name: string): void {
    _runningSessions.set(id, {
      proc: {} as ChildProcess,
      port: 48300,
      mode: 'window',
      installationName: name,
      startedAt: Date.now()
    })
  }

  beforeEach(() => {
    leftRunning = [..._runningSessions]
    leftStopping = [..._stoppingInstallationIds]
    _runningSessions.clear()
    _stoppingInstallationIds.clear()
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'perf-guard-launch-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    events = []
    spawned = 0
    child = null
    started = []
    bootLogs = []
    setCallbacks({ onInstanceStarted: (info) => started.push(info) })
    launchHarness.installRecords = {
      'guard-bench': { name: 'Bench', sourceId: 'standalone' },
      'guard-other': { name: 'Other Install', sourceId: 'standalone' },
      'guard-remote': { name: 'Remote Box', sourceId: 'remote' },
      'guard-cloud': { name: 'Cloud', sourceId: 'cloud' },
      'guard-unknown': { name: 'Unknown Source', sourceId: 'no-such-source' }
    }
    launchHarness.schemaThrows = false
    launchHarness.registryThrows = false
    launchHarness.betaEnabled = true
    launchHarness.betaEnabledThrows = false
    launchHarness.readSettled = null
    launchHarness.schemaNames = ['enable-assets', 'listen', 'feature-flag']
    launchHarness.grants = []
    launchHarness.duringResourceAcquire = null
    launchHarness.waitForPort = async () => {}
    launchHarness.busyPorts = []
    ownership.prior = null
    ownership.onResolve = null
    launchHarness.spawn = () => {
      spawned++
      const proc = new EventEmitter() as FakeChild
      proc.stdout = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.pid = 4244
      proc.killed = false
      proc.kill = () => true
      child = proc
      return proc
    }
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--enable-assets'],
      cwd: installDir,
      skipPortWait: false,
      port: 48234
    }
    for (const kind of ['emit', 'capture'] as const) {
      vi.spyOn(telemetry, kind).mockImplementation(((
        event: string,
        properties?: Record<string, unknown>
      ) => {
        events.push({ event, properties })
      }) as unknown as typeof telemetry.emit)
    }
    vi.spyOn(i18nModule, 't').mockImplementation((key, params) =>
      params ? `${key} ${JSON.stringify(params)}` : key
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    launchHarness.busyPorts = null
    launchHarness.installRecords = null
    launchHarness.listGate = null
    launchHarness.waitForUrl = null
    setCallbacks({})
    for (const [id, launch] of launches.splice(0)) {
      _endLaunch(id, launch)
      if (_operationAborts.get(id) === launch.abort) _operationAborts.delete(id)
    }
    _runningSessions.clear()
    _stoppingInstallationIds.clear()
    for (const [key, session] of leftRunning) _runningSessions.set(key, session)
    for (const key of leftStopping) _stoppingInstallationIds.add(key)
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  async function expectRefused(blockingSessions: BlockingSession[]): Promise<void> {
    const res = await handleLaunch(ctxFor('guard-bench', PERF))
    expect(res).toEqual({
      ok: false,
      message: 'errors.performanceTestOtherInstanceRunning',
      blockingSessions
    })
    expect(spawned, 'no ComfyUI was started').toBe(0)
    expect(events).toEqual([
      {
        event: 'comfy.platform.performance_test.refused',
        properties: { installation_id: 'guard-bench', other_count: blockingSessions.length }
      }
    ])
    expect(_operationAborts.has(PERF), 'no operation slot claimed').toBe(false)
    expect(_getLaunchingInstallationIds()).not.toContain(PERF)
  }

  const other = { sessionId: 'guard-other', name: 'Other Install' }
  const otherPerf = { sessionId: 'performance-test:guard-other', name: 'Other Install' }

  it('refuses to start a performance session while its installation is being updated', async () => {
    _operationAborts.set('guard-bench', new AbortController())
    try {
      expect(await handleLaunch(ctxFor('guard-bench', PERF))).toMatchObject({ ok: false })
      expect(spawned).toBe(0)
    } finally {
      _operationAborts.delete('guard-bench')
    }
  })

  it('refuses while another installation is running, and names it', async () => {
    runSession('guard-other', 'Other Install')
    await expectRefused([other])
  })

  function preparing(id: string): void {
    const launch = _beginLaunch(id)
    _operationAborts.set(id, launch.abort)
    launches.push([id, launch])
  }

  it('refuses while another installation is still preparing or starting', async () => {
    preparing('guard-other')
    await expectRefused([other])
  })

  it('does not count a launch handler still running after its session was stopped', async () => {
    launches.push(['guard-other', _beginLaunch('guard-other')])

    const res = await handleLaunch(ctxFor('guard-bench', PERF))

    expect(res.ok).toBe(true)
  })

  it('refuses while another installation is stopping', async () => {
    _stoppingInstallationIds.add('guard-other')
    await expectRefused([other])
  })

  it('names a running Performance Test of another installation by its session', async () => {
    runSession('performance-test:guard-other', 'Other Install')
    await expectRefused([otherPerf])
  })

  it("names another installation's Performance Test that is still starting by that installation", async () => {
    preparing('performance-test:guard-other')
    await expectRefused([otherPerf])
  })

  it('lists Performance Tests after the installations', async () => {
    runSession('performance-test:guard-other', 'Other Install')
    runSession('guard-gone', 'Gone Install')
    await expectRefused([{ sessionId: 'guard-gone', name: 'Gone Install' }, otherPerf])
  })

  it('counts an installation of an unknown source as local', async () => {
    runSession('guard-unknown', 'Unknown Source')
    await expectRefused([{ sessionId: 'guard-unknown', name: 'Unknown Source' }])
  })

  it('counts a session whose installation record is gone, by its session name', async () => {
    runSession('guard-gone', 'Gone Install')
    await expectRefused([{ sessionId: 'guard-gone', name: 'Gone Install' }])
  })

  it('lets only one of two Performance Tests started together through', async () => {
    let open!: () => void
    launchHarness.listGate = new Promise<void>((resolve) => (open = resolve))
    const first = handleLaunch(ctxFor('guard-bench', PERF))
    const second = handleLaunch(ctxFor('guard-other', 'performance-test:guard-other'))
    open()

    const results = await Promise.all([first, second])

    expect(results.map((r) => r.ok)).toEqual([true, false])
    expect(events.filter((e) => e.event === 'comfy.platform.performance_test.refused')).toEqual([
      {
        event: 'comfy.platform.performance_test.refused',
        properties: { installation_id: 'guard-other', other_count: 1 }
      }
    ])
    expect(results[1]!.blockingSessions).toEqual([{ sessionId: PERF, name: 'Bench' }])
    expect(spawned).toBe(1)
  })

  it('refuses while the same installation runs its own session', async () => {
    runSession('guard-bench', 'Bench')
    await expectRefused([{ sessionId: 'guard-bench', name: 'Bench' }])
  })

  it.each([
    ['remote', 'guard-remote'],
    ['cloud', 'guard-cloud']
  ])('does not count a %s installation, which runs elsewhere', async (_category, id) => {
    _runningSessions.set(id, {
      proc: null,
      port: 8188,
      mode: 'window',
      installationName: 'Elsewhere',
      startedAt: Date.now()
    })

    const res = await handleLaunch(ctxFor('guard-bench', PERF))

    expect(res.ok).toBe(true)
    expect(spawned).toBe(1)
  })

  it('does not guard a Performance Test of a remote installation', async () => {
    runSession('guard-other', 'Other Install')
    launchHarness.waitForUrl = async () => {}

    const res = await handleLaunch({
      ...ctxFor('guard-remote', 'performance-test:guard-remote'),
      inst: { id: 'guard-remote', name: 'Remote Box', sourceId: 'remote' } as InstallationRecord
    })

    expect(res).toMatchObject({ ok: true })
  })

  it('refuses while its own earlier run is still stopping', async () => {
    _stoppingInstallationIds.add(PERF)
    await expectRefused([{ sessionId: PERF, name: 'Bench' }])
  })

  it('does not count its own earlier run', async () => {
    runSession(PERF, 'Bench')

    const res = await handleLaunch(ctxFor('guard-bench', PERF))

    expect(res).toEqual({ ok: false, message: 'errors.alreadyRunning' })
  })

  it('never refuses a normal launch while a Performance Test runs', async () => {
    runSession('performance-test:guard-other', 'Other Install')

    const res = await handleLaunch(ctxFor('guard-bench'))

    expect(res.ok).toBe(true)
    expect(spawned).toBe(1)
  })

  it('tags a Performance Test run as one in its boot, start and tap events', async () => {
    const createAssetsTap = vi.spyOn(assetsTapModule, 'createAssetsTap')
    const res = await handleLaunch(ctxFor('guard-bench', PERF))
    expect(res.ok).toBe(true)

    const boots = events.filter((e) => /comfyui\.boot_(started|completed)$/.test(e.event))
    expect(boots).toHaveLength(2)
    for (const boot of boots)
      expect(boot.properties).toMatchObject({ session_kind: 'performance_test' })
    expect(started).toEqual([expect.objectContaining({ sessionKind: 'performance_test' })])
    expect(bootLogs).toEqual([{ installationId: PERF, bootStderr: expect.any(String) }])
    expect(createAssetsTap).toHaveBeenCalledWith(
      expect.objectContaining({ sessionKind: 'performance_test' })
    )
    child!.stderr.emit(
      'data',
      '[WARNING] Asset scan error: phase=discovery_stat error_type=permission_denied\n'
    )
    child!.stdout.emit('data', 'got prompt\n')
    child!.emit('close', 0, null)
    await vi.waitFor(() => {
      for (const name of [
        'comfy.platform.comfyui.asset_scan_error',
        'comfy.platform.execution.session_summary'
      ]) {
        expect(events.find((e) => e.event === name)?.properties, name).toMatchObject({
          session_kind: 'performance_test'
        })
      }
    })
  })

  it.each([
    ['waits for its port', false],
    ['skips the port wait', true]
  ])('tags the exit of a Performance Test that %s', async (_label, skipPortWait) => {
    launchHarness.launchCommand = { ...launchHarness.launchCommand!, skipPortWait }

    const res = await handleLaunch(ctxFor('guard-bench', PERF))
    expect(res.ok).toBe(true)
    child!.emit('close', 0, null)

    await vi.waitFor(() =>
      expect(
        events.find((e) => e.event === 'comfy.platform.comfyui.exited')?.properties
      ).toMatchObject({ session_kind: 'performance_test' })
    )
  })

  it('ends a crashed session as a crash when it is stopped while Desktop reads why it crashed', async () => {
    const ACCESS_VIOLATION = 0xc0000005
    const ended: unknown[][] = []
    const onChanged = (...crashed: unknown[]): void => void ended.push(crashed)
    let audited = (): void => {}
    vcRuntime.audited = new Promise((resolve) => (audited = resolve))
    expect((await handleLaunch(ctxFor('guard-bench'))).ok).toBe(true)
    sessionLifecycleEvents.on('changed', onChanged)

    Object.assign(child!, { killed: true })
    child!.emit('close', ACCESS_VIOLATION, null)
    await stopRunning('guard-bench')
    audited()
    await vi.waitFor(() =>
      expect(events.some((e) => e.event === 'comfy.platform.comfyui.exited')).toBe(true)
    )
    sessionLifecycleEvents.off('changed', onChanged)

    expect(ended).toEqual([['guard-bench']])
  })

  it('names every other ComfyUI running', async () => {
    runSession('guard-other', 'Other Install')
    _stoppingInstallationIds.add('guard-bench')
    await expectRefused([other, { sessionId: 'guard-bench', name: 'Bench' }])
  })

  it.each([
    ['waits for its port', false],
    ['skips the port wait', true]
  ])("tags the user's own session as normal when it %s", async (_label, skipPortWait) => {
    launchHarness.launchCommand = { ...launchHarness.launchCommand!, skipPortWait }
    const createAssetsTap = vi.spyOn(assetsTapModule, 'createAssetsTap')
    const res = await handleLaunch(ctxFor('guard-bench'))
    expect(res.ok).toBe(true)

    const boots = events.filter((e) => /comfyui\.boot_(started|completed)$/.test(e.event))
    expect(boots).toHaveLength(skipPortWait ? 0 : 2)
    for (const boot of boots) expect(boot.properties).toMatchObject({ session_kind: 'normal' })
    if (!skipPortWait) expect(started).toEqual([expect.objectContaining({ sessionKind: 'normal' })])
    expect(createAssetsTap).toHaveBeenCalledWith(expect.objectContaining({ sessionKind: 'normal' }))
    child!.stdout.emit('data', 'got prompt\n')
    child!.emit('close', 0, null)
    await vi.waitFor(() => {
      for (const name of [
        'comfy.platform.comfyui.exited',
        'comfy.platform.execution.session_summary'
      ]) {
        expect(events.find((e) => e.event === name)?.properties, name).toMatchObject({
          session_kind: 'normal'
        })
      }
    })
  })
})

describe('emitCoreBetaTelemetry', () => {
  const COMMIT = '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
  let captured: Array<{ event: string; ctx: Record<string, unknown> }>

  beforeEach(() => {
    captured = []
    vi.spyOn(telemetry, 'emit').mockImplementation((event, ctx) => {
      captured.push({ event, ctx: ctx as Record<string, unknown> })
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    telemetry.setConsentState('undecided')
  })

  it('reports the applied grants with the core version they matched', () => {
    emitCoreBetaTelemetry({
      appliedArgs: ['--enable-assets'],
      droppedUnsupported: [],
      coreVersion: '0.3.81',
      coreCommit: COMMIT,
      coreVersionLabel: 'v0.3.81+15',
      optedIn: true
    })

    const applied = captured.find((c) => c.event === 'comfy.platform.core_beta.applied')
    expect(applied!.ctx).toEqual({
      args: ['--enable-assets'],
      core_version: '0.3.81',
      core_commit: COMMIT,
      core_version_label: 'v0.3.81+15',
      dropped_unsupported: []
    })
  })

  it('reports a grant the core rejected even though nothing was applied', () => {
    emitCoreBetaTelemetry({
      appliedArgs: [],
      droppedUnsupported: ['--enable-assets'],
      coreVersion: '0.3.81',
      coreCommit: COMMIT,
      coreVersionLabel: 'v0.3.81+15',
      optedIn: true
    })

    const applied = captured.find((c) => c.event === 'comfy.platform.core_beta.applied')
    expect(applied!.ctx).toMatchObject({ args: [], dropped_unsupported: ['--enable-assets'] })
  })

  it('emits the opt state on a grantless launch and no applied event', () => {
    emitCoreBetaTelemetry({
      appliedArgs: [],
      droppedUnsupported: [],
      coreVersion: null,
      coreCommit: null,
      coreVersionLabel: null,
      optedIn: false
    })

    expect(captured.map((c) => c.event)).toEqual(['comfy.platform.core_beta.opt_state'])
    expect(captured[0]!.ctx).toEqual({ opted_in: false })
  })

  it('emits the opt state once per launch alongside an applied event', () => {
    emitCoreBetaTelemetry({
      appliedArgs: ['--enable-assets'],
      droppedUnsupported: [],
      coreVersion: '0.3.81',
      coreCommit: COMMIT,
      coreVersionLabel: 'v0.3.81+15',
      optedIn: true
    })

    expect(captured.map((c) => c.event)).toEqual([
      'comfy.platform.core_beta.applied',
      'comfy.platform.core_beta.opt_state'
    ])
  })

  it('hands both events to the consent-gated emit path without consulting consent itself', () => {
    telemetry.setConsentState('denied')

    emitCoreBetaTelemetry({
      appliedArgs: ['--enable-assets'],
      droppedUnsupported: [],
      coreVersion: '0.3.81',
      coreCommit: COMMIT,
      coreVersionLabel: 'v0.3.81+15',
      optedIn: true
    })

    expect(captured.map((c) => c.event)).toEqual([
      'comfy.platform.core_beta.applied',
      'comfy.platform.core_beta.opt_state'
    ])
  })
})

describe('agent requirements at launch', () => {
  const AGENT_GRANT: CoreBetaGrant = { arg: '--enable-agent', minCoreVersion: '0.3.80' }
  let installDir = ''
  let sent: string[] = []
  let progress: { phase: string; steps?: { phase: string }[] }[] = []
  let spawnArgs: string[] = []
  let spawned = 0

  const touch = (target: string): void => {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '')
  }

  const agentReqPath = (): string => path.join(installDir, 'ComfyUI', 'agent_requirements.txt')
  const frontendRestores = (): unknown[] =>
    pipHarness.calls.filter((args) => String(args[4]).startsWith('.launch-frontend-restore-'))

  const harnessInstall = (): InstallationRecord =>
    ({
      id: 'agent-reqs-inst',
      name: 'Agent Harness',
      sourceId: 'harness-source',
      installPath: installDir,
      version: '0.3.81',
      comfyVersion: {
        commit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
        baseTag: 'v0.3.81',
        commitsAhead: 0,
        baseTagVerified: true
      }
    }) as unknown as InstallationRecord

  const ctxFor = (installationId: string): ActionContext => ({
    event: {
      sender: {
        isDestroyed: () => false,
        send: (channel: string, payload: { text?: string; phase?: string }) => {
          if (typeof payload?.text === 'string') sent.push(payload.text)
          if (channel === 'install-progress' && typeof payload?.phase === 'string') {
            progress.push(payload as { phase: string; steps?: { phase: string }[] })
          }
        }
      }
    } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    inst: harnessInstall(),
    actionData: {}
  })

  beforeEach(() => {
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-reqs-launch-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    touch(getUvPath(installDir))
    touch(getVenvPythonPath(installDir))
    fs.writeFileSync(agentReqPath(), 'comfyui-agent==1.0.0\n')
    sent = []
    progress = []
    spawnArgs = []
    spawned = 0
    pipHarness.calls = []
    pipHarness.checks = []
    prefetchHarness.requests = []
    prefetchHarness.onStart = null
    pipHarness.result = { code: 0, output: '' }
    pipHarness.duringInstall = null
    pipHarness.respond = null
    launchHarness.records = null
    launchHarness.schemaThrows = false
    launchHarness.registryThrows = false
    launchHarness.betaEnabled = true
    launchHarness.betaEnabledThrows = false
    launchHarness.schemaNames = ['enable-agent', 'listen', 'feature-flag']
    launchHarness.grants = []
    launchHarness.duringResourceAcquire = null
    launchHarness.spawn = (_cmd: unknown, args: unknown) => {
      spawned += 1
      spawnArgs = args as string[]
      const proc = new EventEmitter() as FakeChild
      proc.stdout = new EventEmitter()
      proc.stderr = new EventEmitter()
      proc.pid = 4243
      proc.killed = false
      proc.kill = () => true
      return proc
    }
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--enable-agent', '--listen'],
      cwd: installDir,
      skipPortWait: true
    }
    vi.spyOn(telemetry, 'emit').mockImplementation((() => {}) as unknown as typeof telemetry.emit)
  })

  afterEach(async () => {
    if (spawned > 0) {
      const logFile = path.join(getLogDir(installDir), 'comfyui.log')
      await vi.waitFor(() => expect(fs.existsSync(logFile)).toBe(true), { timeout: 10_000 })
    }
    vi.restoreAllMocks()
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  it('installs the requirements when the user typed the flag by hand', async () => {
    const res = await handleLaunch(ctxFor('agent-reqs-hand-typed'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toHaveLength(1)
    expect(pipHarness.calls[0]![0]).toBe(agentReqPath())
    expect(pipHarness.calls[0]![1]).toBe(getUvPath(installDir))
    expect(pipHarness.calls[0]![2]).toBe(getVenvPythonPath(installDir))
    expect(spawnArgs).toContain('--enable-agent')
  })

  it('installs the requirements when a beta grant added the flag', async () => {
    launchHarness.grants = [AGENT_GRANT]
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: true
    }

    const res = await handleLaunch(ctxFor('agent-reqs-granted'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toHaveLength(1)
    expect(spawnArgs).toContain('--enable-agent')
  })

  it('installs nothing when the flag never reaches the final args', async () => {
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
      cwd: installDir,
      skipPortWait: true
    }

    const res = await handleLaunch(ctxFor('agent-reqs-flag-absent'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toEqual([])
  })

  it('installs nothing when the running core cannot parse the flag', async () => {
    launchHarness.schemaNames = ['listen', 'feature-flag']

    const res = await handleLaunch(ctxFor('agent-reqs-unsupported-core'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toEqual([])
    expect(spawnArgs).not.toContain('--enable-agent')
  })

  it('installs nothing when core ships no agent requirements file', async () => {
    fs.rmSync(agentReqPath())

    const res = await handleLaunch(ctxFor('agent-reqs-file-absent'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toEqual([])
    expect(spawnArgs).toContain('--enable-agent')
  })

  it('installs nothing for an install with no Desktop-managed Python environment', async () => {
    fs.rmSync(getUvPath(installDir))

    const res = await handleLaunch(ctxFor('agent-reqs-unmanaged-env'))

    expect(res.ok).toBe(true)
    expect(pipHarness.calls).toEqual([])
    expect(spawnArgs).toContain('--enable-agent')
  })

  it('launches with the flag still set, and downloads in the background, when the cache misses', async () => {
    pipHarness.result = { code: 2, output: 'error: Failed to fetch\n' }
    vi.spyOn(i18nModule, 't').mockImplementation(((key: string) => key) as never)

    const res = await handleLaunch(ctxFor('agent-reqs-install-failed'))

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-agent')
    expect(sent.join('')).toContain('exited with code 2')
    expect(sent.join('')).toContain('Downloading the agent in the background')
    expect(prefetchHarness.requests.map((r) => r.request)).toEqual([
      expect.objectContaining({ steps: [{ text: 'comfyui-agent==1.0.0\n' }], signature: 'core' })
    ])
    expect(progress.filter((p) => p.phase === 'agentRequirements').at(-1)).toMatchObject({
      status: 'launch.agentRequirements.deferred'
    })
    expect(
      vi.mocked(telemetry.emit).mock.calls.map(([event]) => event),
      'a download failure is handed to the background download, not reported as a core failure'
    ).not.toContain('comfy.platform.agent_requirements_core')
  })

  it('launches with a failure caption, and reports it, when no download can fix core file', async () => {
    pipHarness.result = {
      code: 1,
      output: 'error: No solution found when resolving dependencies\n'
    }
    vi.spyOn(i18nModule, 't').mockImplementation(((key: string) => key) as never)
    settingsModule.set('pypiMirror', 'https://mirror.example/simple/')

    const res = await handleLaunch(ctxFor('agent-reqs-core-unsolvable')).finally(() =>
      settingsModule.set('pypiMirror', '')
    )

    expect(res.ok).toBe(true)
    expect(spawnArgs).toContain('--enable-agent')
    expect(prefetchHarness.requests, 'no download can fix it, so none is handed over').toEqual([])
    expect(progress.filter((p) => p.phase === 'agentRequirements').at(-1)).toMatchObject({
      status: 'launch.agentRequirements.failed'
    })
    expect(
      vi
        .mocked(telemetry.emit)
        .mock.calls.filter(([event]) => event === 'comfy.platform.agent_requirements_core')
    ).toEqual([
      [
        'comfy.platform.agent_requirements_core',
        {
          installation_id: 'agent-reqs-core-unsolvable',
          install_outcome: 'exited',
          exit_code: 1,
          elapsed_ms: expect.any(Number),
          budget_ms: expect.any(Number),
          error_tail: 'error: No solution found when resolving dependencies',
          index: 'custom'
        }
      ]
    ])
  })

  it('publishes the install as a step the renderer can show', async () => {
    await handleLaunch(ctxFor('agent-reqs-step-published'))

    const lastSteps = progress.filter((p) => p.phase === 'steps').at(-1)
    expect(lastSteps?.steps?.map((s) => s.phase)).toContain('agentRequirements')
    expect(progress.some((p) => p.phase === 'agentRequirements')).toBe(true)
  })

  it('cancels the launch without spawning when it is aborted mid-install', async () => {
    pipHarness.duringInstall = () => _operationAborts.get('agent-reqs-cancelled')?.abort()

    const res = await handleLaunch(ctxFor('agent-reqs-cancelled'))

    expect(res).toEqual({ ok: false, cancelled: true })
    expect(spawned).toBe(0)
  })

  describe('with a version override from the agent campaign', { timeout: 15_000 }, () => {
    const KEY = 'desktop_core_beta_agent'
    const ID = 'agent-override-inst'
    const CORE_FILE = 'comfy-agent==0.2.0\ncomfy-cli==1.21.0\n'
    const CORE_WITH_GO = 'comfy-agent[go-nonfree]==0.2.0\ncomfy-cli==1.21.0\n'
    const OVERRIDDEN = 'comfy-agent==0.2.3\ncomfy-cli==1.21.0\n'
    let proc: FakeChild | null = null
    let spawnCount = 0
    let sessionFile = ''
    const settle = async (): Promise<void> => {
      for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
    }

    const serveCampaign = (override: unknown): void => {
      const answer = parseCampaignAnswer(
        'enrol',
        {
          grants: [
            {
              arg: '--enable-agent',
              min_core_version: '0.3.60',
              enrolment: { epoch: 1, epochs: [1] }
            }
          ],
          agent_requirements_override: override
        },
        Date.now()
      )
      launchHarness.campaigns = {
        registry: [{ key: KEY, args: ['--enable-agent'] }],
        answers: new Map([[KEY, answer]])
      }
    }

    let installed: string[] = []
    const overrideEvents = (): Record<string, unknown>[] =>
      vi
        .mocked(telemetry.emit)
        .mock.calls.filter(([event]) => event === 'comfy.platform.agent_requirements_override')
        .map(([, props]) => props as Record<string, unknown>)
    const overrideState = (): unknown => {
      const state = launchHarness.records!.get(ID)?.agentRequirementsOverride as
        Record<string, unknown> | undefined
      if (!state) return state
      const { desktopVersion, ...counts } = state
      expect(desktopVersion, 'the count belongs to the running Desktop').toBe(getAppVersion())
      return counts
    }

    const launchCommand = (...extra: string[]): Record<string, unknown> => ({
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), ...extra, '--listen'],
      cwd: installDir,
      skipPortWait: true
    })

    const launchAndPrint = async (
      opts: {
        lines?: string[]
        stream?: 'stdout' | 'stderr'
        handTyped?: boolean
        portWait?: boolean
      } = {}
    ): Promise<void> => {
      launchHarness.launchCommand = opts.handTyped
        ? launchCommand('--enable-agent')
        : launchCommand()
      if (opts.portWait) {
        launchHarness.launchCommand = {
          ...launchHarness.launchCommand,
          skipPortWait: false,
          port: 48233
        }
        launchHarness.waitForPort = async () => {}
      }
      const ctx = ctxFor(ID)
      ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never
      expect((await handleLaunch(ctx)).ok).toBe(true)
      for (const line of opts.lines ?? []) {
        proc![opts.stream ?? 'stderr'].emit('data', Buffer.from(`[INFO] ${line}\n`))
      }
      await settle()
      proc!.emit('exit', 0, null)
      proc!.emit('close', 0, null)
      await vi.waitFor(() => expect(_runningSessions.has(ID)).toBe(false), { timeout: 10_000 })
    }

    beforeEach(() => {
      fs.writeFileSync(agentReqPath(), CORE_FILE)
      launchHarness.schemaNames = ['enable-agent', 'listen', 'feature-flag']
      launchHarness.campaignRecords = {}
      launchHarness.recordWrites = []
      launchHarness.idClass = 'machine_derived'
      launchHarness.records = new Map([[ID, { id: ID }]])
      const spawn = launchHarness.spawn!
      spawnCount = 0
      launchHarness.spawn = (...args: unknown[]) => {
        spawnCount++
        sessionFile = (args[3] as Record<string, string> | undefined)?.__COMFY_CLI_SESSION__ ?? ''
        proc = spawn(...args) as FakeChild
        return proc
      }
      installed = []
      pipHarness.installed = JSON.stringify([
        { name: 'comfy-agent', version: '0.2.0' },
        { name: 'comfy-cli', version: '1.21.0' },
        { name: 'requests', version: '2.32.0' }
      ])
      pipHarness.respond = (args) => {
        if (!(args[8] as string[]).includes('--dry-run'))
          installed.push(fs.readFileSync(args[0] as string, 'utf-8'))
        return { code: 0, output: '' }
      }
    })

    afterEach(() => {
      launchHarness.campaigns = { registry: [], answers: new Map() }
      launchHarness.recordWriteThrows = false
      launchHarness.recordsUpdateThrows = false
      launchHarness.recordsUpdateGate = null
      launchHarness.waitForPort = null
      launchHarness.records = null
      pipHarness.installed = '[]'
    })

    it.each([
      ['on', true],
      ['off', false]
    ])(
      'installs the overridden version the campaign applied with beta %s, and reports it',
      async (_label, beta) => {
        launchHarness.betaEnabled = beta
        serveCampaign({ 'comfy-agent': '0.2.3' })

        await launchAndPrint()

        expect(spawnArgs).toContain('--enable-agent')
        expect(installed).toEqual([OVERRIDDEN])
        expect(overrideEvents()).toEqual([
          expect.objectContaining({ decision: 'applied', pins: 'comfy-agent==0.2.3' })
        ])
      }
    )

    it('installs nothing for the agent when the switch is off', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      switchAgent(false)

      await launchAndPrint()

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(installed).toEqual([])
      expect(overrideEvents()).toEqual([])
    })

    it('keeps an --enable-agent the user typed into the launch args, with the switch off', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      switchAgent(false)

      await launchAndPrint({ handTyped: true })

      expect(spawnArgs).toContain('--enable-agent')
    })

    it("defers to core file on a fresh install, then applies once core's packages are in", async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.installed = JSON.stringify([{ name: 'requests', version: '2.32.0' }])

      await launchAndPrint({ lines: ['[agent-event] agent_started duration_ms=1'] })

      expect(installed).toEqual([CORE_WITH_GO])
      expect(overrideEvents()).toEqual([
        expect.objectContaining({ decision: 'refused', reason: 'core_first' })
      ])
      expect(overrideState(), 'deferring is not a failure').toBeUndefined()

      pipHarness.installed = JSON.stringify([
        { name: 'comfy-agent', version: '0.2.0' },
        { name: 'comfy-cli', version: '1.21.0' }
      ])
      await launchAndPrint({ lines: ['[agent-event] agent_started duration_ms=1'] })

      expect(installed).toEqual([CORE_WITH_GO, OVERRIDDEN])
      expect(overrideEvents().at(-1)).toEqual(
        expect.objectContaining({ decision: 'applied', pins: 'comfy-agent==0.2.3' })
      )
    })

    it('applies the override for an enrolment whose record could not be saved', async () => {
      launchHarness.recordWriteThrows = true
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint()

      expect(spawnArgs, 'the unrecorded enrolment still starts the agent').toContain(
        '--enable-agent'
      )
      expect(installed).toEqual([OVERRIDDEN])
    })

    it('installs core file unchanged when the campaign carries no override', async () => {
      serveCampaign(undefined)

      await launchAndPrint()

      expect(installed).toEqual([CORE_WITH_GO])
      expect(overrideEvents()).toEqual([])
    })

    it('ignores the campaign override when the user typed the flag themselves', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint({ handTyped: true })

      expect(spawnArgs).toContain('--enable-agent')
      expect(installed).toEqual([CORE_WITH_GO])
      expect(overrideEvents()).toEqual([])
    })

    it('refuses an invalid override and installs core file', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3 --index-url https://evil.example/simple' })

      await launchAndPrint()

      expect(installed).toEqual([CORE_WITH_GO])
      expect(overrideEvents()).toEqual([
        expect.objectContaining({ decision: 'refused', reason: 'bad_version' })
      ])
    })

    it('goes back to core file after two failed starts of the same version', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint({ lines: ['[agent-event] health_check_failed reason=crashed'] })
      expect(overrideState()).toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 1,
        startFailures: 1
      })

      await launchAndPrint({ lines: ['[agent-event] agent_error reason=spawn_failed'] })
      expect(overrideEvents().at(-1)).toEqual(
        expect.objectContaining({ decision: 'reverted', reason: 'start_failed', failures: 2 })
      )

      installed = []
      await launchAndPrint()
      expect(installed).toEqual([CORE_WITH_GO])
    })

    it('tries the same version again once Desktop has been upgraded', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.records!.set(ID, {
        id: ID,
        agentRequirementsOverride: {
          signature: 'comfy-agent==0.2.3',
          failures: 2,
          startFailures: 2,
          desktopVersion: `${getAppVersion()}-before-the-upgrade`
        }
      } as never)

      await launchAndPrint({ lines: ['[agent-event] agent_started duration_ms=1'] })

      expect(installed).toEqual([OVERRIDDEN])
      expect(overrideEvents()).toEqual([
        expect.objectContaining({ decision: 'applied', pins: 'comfy-agent==0.2.3' })
      ])
      expect(overrideState()).toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 0,
        startFailures: 0
      })
    })

    it('goes back to core file through the standalone launch path too', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint({ portWait: true, lines: ['[agent-event] agent_error reason=crashed'] })
      await launchAndPrint({ portWait: true, lines: ['[agent-event] agent_error reason=crashed'] })

      expect(overrideState()).toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 2,
        startFailures: 2
      })
    })

    it("counts a respawned ComfyUI's agent start on its own", async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.launchCommand = { ...launchCommand(), skipPortWait: false, port: 48233 }
      launchHarness.waitForPort = async () => {}
      const ctx = ctxFor(ID)
      ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never
      expect((await handleLaunch(ctx)).ok).toBe(true)

      proc!.stderr.emit('data', Buffer.from('[INFO] [agent-event] agent_error reason=crashed\n'))
      await settle()
      expect(overrideState()).toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 1,
        startFailures: 1
      })

      fs.writeFileSync(`${sessionFile}.reboot`, '')
      const first = proc!
      first.emit('exit', 0, null)
      first.emit('close', 0, null)
      await vi.waitFor(() => expect(spawnCount).toBe(2), { timeout: 10_000 })
      proc!.stderr.emit('data', Buffer.from('[INFO] [agent-event] agent_started duration_ms=1\n'))
      await settle()

      expect(overrideState(), 'the respawn started fine, so the count resets').toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 0,
        startFailures: 0
      })
      proc!.emit('exit', 0, null)
      proc!.emit('close', 0, null)
      await vi.waitFor(() => expect(_runningSessions.has(ID)).toBe(false), { timeout: 10_000 })
    })

    it('counts two outcomes that land at once, one after the other', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.launchCommand = { ...launchCommand(), skipPortWait: false, port: 48233 }
      launchHarness.waitForPort = async () => {}
      let release = (): void => {}
      launchHarness.recordsUpdateGate = new Promise((resolve) => (release = resolve))
      try {
        const ctx = ctxFor(ID)
        ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never
        expect((await handleLaunch(ctx)).ok).toBe(true)

        proc!.stderr.emit('data', Buffer.from('[INFO] [agent-event] agent_error reason=crashed\n'))
        fs.writeFileSync(`${sessionFile}.reboot`, '')
        const first = proc!
        first.emit('exit', 0, null)
        first.emit('close', 0, null)
        await vi.waitFor(() => expect(spawnCount).toBe(2), { timeout: 10_000 })
        proc!.stderr.emit('data', Buffer.from('[INFO] [agent-event] agent_error reason=crashed\n'))
      } finally {
        release()
      }
      await vi.waitFor(
        () =>
          expect(overrideState(), 'neither failure is lost').toEqual({
            signature: 'comfy-agent==0.2.3',
            failures: 2,
            startFailures: 2
          }),
        { timeout: 10_000 }
      )
      proc!.emit('exit', 0, null)
      proc!.emit('close', 0, null)
      await vi.waitFor(() => expect(_runningSessions.has(ID)).toBe(false), { timeout: 10_000 })
    })

    const missesOverride = (args: unknown[]): boolean =>
      (args[8] as string[]).includes('--constraint')

    it('hands a cache miss of the override to the background download, for this install', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = () => ({ code: 2, output: '' })
      vi.spyOn(i18nModule, 't').mockImplementation(((key: string) => key) as never)

      await launchAndPrint()

      expect(
        progress.filter((p) => p.phase === 'agentRequirements').at(-1),
        "core's agent runs now; only the newer version waits"
      ).toMatchObject({ status: 'launch.agentRequirements.deferredUpdate' })
      expect(prefetchHarness.requests).toEqual([
        {
          installationId: ID,
          request: expect.objectContaining({
            steps: [{ text: OVERRIDDEN, constraints: 'requests>=2.32.0\n' }],
            signature: 'comfy-agent==0.2.3'
          })
        }
      ])
    })

    it('shows the failed caption when core file cannot install after the override was deferred', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.installed = JSON.stringify([
        { name: 'comfy-agent', version: '0.1.0' },
        { name: 'comfy-cli', version: '1.20.0' },
        { name: 'requests', version: '2.32.0' }
      ])
      pipHarness.respond = (args) =>
        missesOverride(args)
          ? { code: 2, output: 'error: Failed to fetch: `comfy-agent`\n' }
          : { code: 1, output: 'error: No solution found when resolving dependencies\n' }
      vi.spyOn(i18nModule, 't').mockImplementation(((key: string) => key) as never)

      await launchAndPrint()

      expect(
        progress
          .filter((p) => p.phase === 'agentRequirements')
          .map((p) => (p as { status?: string }).status),
        "the deferral's caption is replaced: core's agent is not running either"
      ).toEqual(expect.arrayContaining(['launch.agentRequirements.deferredUpdate']))
      expect(progress.filter((p) => p.phase === 'agentRequirements').at(-1)).toMatchObject({
        status: 'launch.agentRequirements.failed'
      })
      expect(overrideEvents()).toEqual([
        expect.objectContaining({ decision: 'deferred', reason: 'not_cached' })
      ])
      expect(
        prefetchHarness.requests,
        "the override's download is still handed back: core's failure does not cancel it"
      ).toEqual([
        {
          installationId: ID,
          request: expect.objectContaining({
            steps: [{ text: OVERRIDDEN, constraints: 'requests>=2.32.0\n' }],
            signature: 'comfy-agent==0.2.3'
          })
        }
      ])
    })

    it('keeps trying a version that is not cached yet, without latching it', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = (args) => {
        installed.push(fs.readFileSync(args[0] as string, 'utf-8'))
        return { code: missesOverride(args) ? 2 : 0, output: '' }
      }

      await launchAndPrint()
      await launchAndPrint()
      installed = []
      await launchAndPrint()

      expect(
        installed,
        "not latched, so it is tried again: the cache check, the network, then core file's check and install"
      ).toEqual([OVERRIDDEN, OVERRIDDEN, CORE_WITH_GO, CORE_WITH_GO])
      expect(overrideState()).toBeUndefined()
      expect(prefetchHarness.requests.map((r) => r.request)).toEqual(
        Array(3).fill(
          expect.objectContaining({
            steps: [expect.objectContaining({ text: OVERRIDDEN })],
            signature: 'comfy-agent==0.2.3'
          })
        )
      )
    })

    it('never retires a version uv finds no solution for: an index may not have synced it yet', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = (args) => ({
        code: missesOverride(args) ? 1 : 0,
        output: missesOverride(args) ? 'error: No solution found when resolving dependencies\n' : ''
      })

      await launchAndPrint()
      await launchAndPrint()
      await launchAndPrint()

      expect(overrideEvents().map((e) => [e.decision, e.reason, e.failures])).toEqual([
        ['reverted', 'resolve_failed', null],
        ['reverted', 'resolve_failed', null],
        ['reverted', 'resolve_failed', null]
      ])
      expect(overrideEvents()[0]).toMatchObject({
        exit_code: 1,
        error_tail: 'error: No solution found when resolving dependencies'
      })
      expect(prefetchHarness.requests, 'no download can fix it').toEqual([])
      expect(overrideState(), 'nothing counted toward retiring it').toBeUndefined()
    })

    it('retires a version that fails to install on two launches, as before', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = (args) =>
        missesOverride(args)
          ? { code: 1, output: 'error: failed to remove file `x.pyd`: Access is denied.\n' }
          : { code: 0, output: '' }

      await launchAndPrint()
      await launchAndPrint()
      installed = []
      await launchAndPrint()

      expect(overrideEvents().map((e) => [e.decision, e.reason, e.failures])).toEqual([
        ['reverted', 'install_failed', null],
        ['reverted', 'install_failed', null],
        ['reverted', 'install_failed', 2],
        ['reverted', 'previously_failed', null]
      ])
      expect(prefetchHarness.requests, 'no download can fix it').toEqual([])
      expect(overrideState(), 'install failures, not agent start failures').toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 2,
        startFailures: 0
      })
    })

    it('stops retrying a version whose environment could not be listed twice', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.installed = 'error: no virtual environment found'

      await launchAndPrint()
      await launchAndPrint()
      await launchAndPrint()

      expect(overrideEvents().map((e) => [e.decision, e.reason])).toEqual([
        ['refused', 'check_failed'],
        ['refused', 'check_failed'],
        ['reverted', 'check_failed'],
        ['reverted', 'previously_failed']
      ])
    })

    it("reports each deferral with uv's outcome, and never a latch", async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = (args) => ({
        code: missesOverride(args) ? 2 : 0,
        output: missesOverride(args) ? 'error: Failed to download `comfy-agent`\n' : ''
      })

      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        await launchAndPrint()
        await launchAndPrint()
      } finally {
        vi.useRealTimers()
      }

      expect(overrideEvents(), 'a frozen clock leaves each network try the whole budget').toEqual(
        Array(2).fill(
          expect.objectContaining({
            decision: 'deferred',
            reason: 'not_cached',
            failures: null,
            install_outcome: 'exited',
            exit_code: 2,
            budget_ms: 20_000,
            error_tail: 'error: Failed to download `comfy-agent`',
            index: 'pypi'
          })
        )
      )
    })

    it("stops the install's background download before its own uv, and hands the miss back after", async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      const order: string[] = []
      pipHarness.respond = (args) => {
        if (String(args[4]).startsWith('.agent-prefetch-')) {
          const signal = args[6] as AbortSignal
          if (signal.aborted) return { code: 1, output: '' }
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              order.push('background stopped')
              resolve({ code: 1, output: '' })
            })
          ) as never
        }
        order.push('launch uv')
        return { code: missesOverride(args) ? 2 : 0, output: '' }
      }
      const accepted: boolean[] = []
      prefetchHarness.onStart = (request) =>
        accepted.push(prefetchAgentRequirements(request as PrefetchRequest, () => {}))
      const background: PrefetchRequest = {
        plan: {
          reqPath: agentReqPath(),
          uvPath: getUvPath(installDir),
          pythonPath: getVenvPythonPath(installDir),
          installPath: installDir
        },
        steps: [{ text: CORE_FILE }],
        signature: 'core',
        eager: true
      }
      try {
        expect(prefetchAgentRequirements(background, () => {})).toBe(true)
        await vi.waitFor(() => expect(pipHarness.calls).toHaveLength(1))

        await launchAndPrint()

        expect(order[0], 'the download lets go of the environment first').toBe('background stopped')
        expect(order.slice(1).length, 'then the launch installs').toBeGreaterThan(0)
        expect(
          accepted,
          "the miss is handed over once the launch's own hold is gone, so it is not dropped"
        ).toEqual([true])
      } finally {
        stopAgentPrefetches()
        ;(await holdAgentPrefetch(installDir))()
        _resetAgentPrefetchesForTest()
      }
    })

    it("starts the handed-back download only once the launch's frontend restore is done", async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.records!.set(ID, { id: ID, frontendVersionOverride: { version: '1.55.19' } })
      fs.writeFileSync(
        path.join(installDir, 'ComfyUI', 'requirements.txt'),
        'comfyui-frontend-package==1.55.18\n'
      )
      const order: string[] = []
      pipHarness.respond = (args) => {
        if (String(args[4]).startsWith('.launch-frontend-restore-')) {
          return new Promise((resolve) =>
            setTimeout(() => {
              order.push('frontend restored')
              resolve({ code: 0, output: '' })
            }, 0)
          ) as never
        }
        return { code: missesOverride(args) ? 2 : 0, output: '' }
      }
      prefetchHarness.onStart = () => order.push('download started')

      await launchAndPrint()

      expect(
        order,
        "the background download's uv would contend with the restore for the environment"
      ).toEqual(['frontend restored', 'download started'])
    })

    it('holds the background download off through a frontend restore on a launch without the agent', async () => {
      launchHarness.records!.set(ID, { id: ID, frontendVersionOverride: { version: '1.55.19' } })
      fs.writeFileSync(
        path.join(installDir, 'ComfyUI', 'requirements.txt'),
        'comfyui-frontend-package==1.55.18\n'
      )
      const order: string[] = []
      let refusedDuringRestore: boolean | undefined
      const background: PrefetchRequest = {
        plan: {
          reqPath: agentReqPath(),
          uvPath: getUvPath(installDir),
          pythonPath: getVenvPythonPath(installDir),
          installPath: installDir
        },
        steps: [{ text: CORE_FILE }],
        signature: 'core',
        eager: true
      }
      pipHarness.respond = (args) => {
        if (String(args[4]).startsWith('.agent-prefetch-')) {
          const signal = args[6] as AbortSignal
          if (signal.aborted) return { code: 1, output: '' }
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => {
              order.push('background stopped')
              resolve({ code: 1, output: '' })
            })
          ) as never
        }
        if (String(args[4]).startsWith('.launch-frontend-restore-')) {
          order.push('frontend restore')
          refusedDuringRestore = !prefetchAgentRequirements(background, () => {})
        }
        return { code: 0, output: '' }
      }
      try {
        expect(prefetchAgentRequirements(background, () => {})).toBe(true)
        await vi.waitFor(() => expect(pipHarness.calls).toHaveLength(1))

        await launchAndPrint()

        expect(order, "the restore's uv works on the same environment").toEqual([
          'background stopped',
          'frontend restore'
        ])
        expect(refusedDuringRestore, 'and none starts while it runs').toBe(true)
      } finally {
        stopAgentPrefetches()
        ;(await holdAgentPrefetch(installDir))()
        _resetAgentPrefetchesForTest()
      }
    })

    it('still hands a deferred override back when the launch is cancelled during core file', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.launchCommand = launchCommand()
      let overrideMissed = false
      pipHarness.respond = (args) => {
        if (missesOverride(args)) {
          overrideMissed ||= (args[8] as string[]).includes('--dry-run')
          return { code: 2, output: '' }
        }
        if (overrideMissed) _operationAborts.get(ID)?.abort()
        return { code: 0, output: '' }
      }
      const ctx = ctxFor(ID)
      ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never

      expect(await handleLaunch(ctx)).toEqual({ ok: false, cancelled: true })
      expect(overrideMissed, 'the cancel came after the override was deferred').toBe(true)
      expect(
        prefetchHarness.requests,
        'what the launch handed back is not dropped with it'
      ).toEqual([
        {
          installationId: ID,
          request: expect.objectContaining({ signature: 'comfy-agent==0.2.3' })
        }
      ])
    })

    it('still hands the download back when the launch is cancelled during the frontend restore', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.launchCommand = launchCommand()
      launchHarness.records!.set(ID, { id: ID, frontendVersionOverride: { version: '1.55.19' } })
      fs.writeFileSync(
        path.join(installDir, 'ComfyUI', 'requirements.txt'),
        'comfyui-frontend-package==1.55.18\n'
      )
      pipHarness.respond = (args) => {
        if (String(args[4]).startsWith('.launch-frontend-restore-')) {
          _operationAborts.get(ID)?.abort()
          return { code: 1, output: '' }
        }
        return { code: missesOverride(args) ? 2 : 0, output: '' }
      }
      const ctx = ctxFor(ID)
      ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never

      expect(await handleLaunch(ctx)).toEqual({ ok: false, cancelled: true })
      expect(
        prefetchHarness.requests,
        'what the launch handed back is not dropped with it'
      ).toEqual([
        {
          installationId: ID,
          request: expect.objectContaining({ signature: 'comfy-agent==0.2.3' })
        }
      ])
    })

    it.skipIf(process.platform === 'win32')(
      'clears what a killed Desktop left running in this install before its own install',
      async () => {
        serveCampaign({ 'comfy-agent': '0.2.3' })
        const record = path.join(installDir, `.agent-uv-${2 ** 22 + 1}.json`)
        fs.writeFileSync(record, JSON.stringify({ pid: 2 ** 22 + 1, startedAt: Date.now() }))
        const seenAtInstall: boolean[] = []
        pipHarness.respond = () => {
          seenAtInstall.push(fs.existsSync(record))
          return { code: 0, output: '' }
        }

        await launchAndPrint()

        expect(
          seenAtInstall[0],
          'the reaper ran first: an orphan would hold the lock this install waits on'
        ).toBe(false)
      }
    )

    it('watches no agent start for an override that is not cached', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      pipHarness.respond = (args) => ({ code: missesOverride(args) ? 2 : 0, output: '' })

      await launchAndPrint({ lines: ['[agent-event] agent_error reason=crashed'] })

      expect(overrideState(), "core's own agent failing is not the override's").toBeUndefined()
    })

    it('leaves the latch alone when the launch is cancelled during the override', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.launchCommand = launchCommand()
      pipHarness.duringInstall = () => _operationAborts.get(ID)?.abort()
      pipHarness.respond = () => ({ code: 1, output: '' })
      const ctx = ctxFor(ID)
      ctx.inst = { ...harnessInstall(), ...launchHarness.records!.get(ID), id: ID } as never

      expect(await handleLaunch(ctx)).toEqual({ ok: false, cancelled: true })
      await settle()
      expect(overrideState(), 'a cancel is not a failed install').toBeUndefined()
      expect(overrideEvents(), 'a cancelled launch reports no decision').toEqual([])
    })

    it('still launches when the outcome cannot be recorded', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })
      launchHarness.recordsUpdateThrows = true
      const warn = vi.spyOn(console, 'warn')

      await launchAndPrint({ lines: ['[agent-event] agent_error reason=crashed'] })

      expect(warn).toHaveBeenCalledWith(
        'agent requirements override: could not record the outcome:',
        expect.any(Error)
      )
    })

    it('reads the agent lines core logs to stdout too', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint({
        lines: ['[agent-event] health_check_failed reason=crashed'],
        stream: 'stdout'
      })

      expect(overrideState()).toEqual({
        signature: 'comfy-agent==0.2.3',
        failures: 1,
        startFailures: 1
      })
    })

    it('does not count an agent that exits during a slow start', async () => {
      serveCampaign({ 'comfy-agent': '0.2.3' })

      for (let i = 0; i < 3; i++) {
        await launchAndPrint({
          lines: [
            '[agent-event] agent_starting agent_version=0.2.3',
            '[agent-event] agent_waiting duration_ms=60000',
            '[agent-event] agent_exited code=0'
          ]
        })
      }

      expect(overrideState()).toBeUndefined()
      expect(installed.at(-1)).toBe(OVERRIDDEN)
    })

    it('counts no start failure against an override that did not go in', async () => {
      fs.writeFileSync(agentReqPath(), 'comfy-agent>=0.1\ncomfy-cli==1.21.0\n')
      serveCampaign({ 'comfy-agent': '0.2.3' })

      await launchAndPrint({ lines: ['[agent-event] agent_error reason=spawn_failed'] })

      expect(overrideEvents()).toEqual([
        expect.objectContaining({ decision: 'refused', reason: 'unsupported_line' })
      ])
      expect(overrideState()).toBeUndefined()
    })

    describe("with a frontend the last override put in, and core's placeholder agent", () => {
      const recordedFrontend = (): unknown =>
        (launchHarness.records!.get(ID) as { frontendVersionOverride?: unknown })
          .frontendVersionOverride

      beforeEach(() => {
        fs.writeFileSync(agentReqPath(), 'comfy-agent==0.0.0.dev0\ncomfy-cli==1.21.0\n')
        fs.writeFileSync(
          path.join(installDir, 'ComfyUI', 'requirements.txt'),
          'comfyui-frontend-package==1.57.4\n'
        )
        launchHarness.records!.set(ID, { id: ID, frontendVersionOverride: { version: '1.60.2' } })
        pipHarness.installed = JSON.stringify([
          { name: 'comfy-agent', version: '0.1.0rc5' },
          { name: 'comfy-cli', version: '1.21.0' },
          { name: 'comfyui-frontend-package', version: '1.60.2' }
        ])
      })

      it.each([
        [
          'fails to install',
          { 'comfy-agent': '0.2.3' },
          'install_failed',
          () =>
            (pipHarness.respond = (args) =>
              missesOverride(args)
                ? { code: 1, output: 'error: failed to remove file `x.pyd`: Access is denied.\n' }
                : { code: 0, output: '' })
        ],
        ['is refused', { 'not-an-agent-package': '1.0.0' }, 'unknown_package', () => {}],
        [
          'is not downloaded yet',
          { 'comfy-agent': '0.2.3' },
          'not_cached',
          () =>
            (pipHarness.respond = (args) => ({ code: missesOverride(args) ? 2 : 0, output: '' }))
        ]
      ])(
        'keeps the installed frontend with the kept agent when the override %s',
        async (_label, override, reason, arrange) => {
          serveCampaign(override)
          arrange()

          await launchAndPrint()

          expect(spawnArgs).toContain('--enable-agent')
          expect(overrideEvents()).toEqual([
            expect.objectContaining({ reason, kept_agent: 'comfy-agent==0.1.0rc5' })
          ])
          expect(frontendRestores(), "core's 1.57.4 is not put back").toEqual([])
          expect(
            recordedFrontend(),
            'so a later launch without the agent still restores it'
          ).toEqual({ version: '1.60.2' })
          expect(sent.join('')).toContain(
            'Keeping the installed comfyui-frontend-package with the agent'
          )
        }
      )

      it("keeps it even when it is older than core's own pin", async () => {
        launchHarness.records!.set(ID, { id: ID, frontendVersionOverride: { version: '1.55.0' } })
        pipHarness.installed = JSON.stringify([
          { name: 'comfy-agent', version: '0.1.0rc5' },
          { name: 'comfyui-frontend-package', version: '1.55.0' }
        ])
        serveCampaign({ 'not-an-agent-package': '1.0.0' })

        await launchAndPrint()

        expect(frontendRestores(), 'it is the frontend the kept agent was shipped with').toEqual([])
        expect(recordedFrontend()).toEqual({ version: '1.55.0' })
      })

      it("puts core's frontend back when no real agent was ever installed", async () => {
        serveCampaign({ 'not-an-agent-package': '1.0.0' })
        pipHarness.installed = JSON.stringify([
          { name: 'comfy-agent', version: '0.0.0.dev0' },
          { name: 'comfyui-frontend-package', version: '1.60.2' }
        ])

        await launchAndPrint()

        expect(overrideEvents()).toEqual([expect.objectContaining({ kept_agent: null })])
        expect(frontendRestores()).toHaveLength(1)
        expect(recordedFrontend()).toBeUndefined()
      })

      it('installs no frontend when no override ever moved it', async () => {
        launchHarness.records!.set(ID, { id: ID })
        serveCampaign({ 'not-an-agent-package': '1.0.0' })

        await launchAndPrint()

        expect(overrideEvents()).toEqual([
          expect.objectContaining({ kept_agent: 'comfy-agent==0.1.0rc5' })
        ])
        expect(frontendRestores()).toEqual([])
        expect(sent.join('')).not.toContain('Keeping the installed comfyui-frontend-package')
      })
    })
  })
  describe("a member whose campaign flag didn't answer in time", () => {
    const KEY = 'desktop_core_beta_agent'
    const member = { [KEY]: { '--enable-agent': { epoch: 1, enrolledAt: 1 } } }
    const keptEvents = (): unknown[] =>
      vi
        .mocked(telemetry.emit)
        .mock.calls.filter(
          ([name, props]) =>
            name === 'comfy.platform.agent_requirements_override' &&
            (props as Record<string, unknown>).decision === 'kept_installed'
        )
        .map(([, props]) => props)

    beforeEach(() => {
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen'],
        cwd: installDir,
        skipPortWait: true
      }
      fs.writeFileSync(agentReqPath(), 'comfy-agent==0.0.0.dev0\n')
      launchHarness.campaigns = {
        registry: [{ key: KEY, args: ['--enable-agent'] }],
        answers: new Map()
      }
      launchHarness.campaignRecords = member
      pipHarness.installed = JSON.stringify([{ name: 'comfy-agent', version: '0.1.0rc5' }])
    })

    afterEach(() => {
      launchHarness.campaigns = { registry: [], answers: new Map() }
      launchHarness.campaignRecords = {}
      pipHarness.installed = '[]'
    })

    it.each([
      ['on', true],
      ['off', false]
    ])('keeps the installed agent on with beta %s, installing nothing', async (label, beta) => {
      launchHarness.betaEnabled = beta
      const id = `agent-no-answer-kept-${label}`
      onTestFinished(() => {
        _runningSessions.delete(id)
      })
      const res = await handleLaunch(ctxFor(id))

      expect(res.ok).toBe(true)
      expect(spawnArgs).toContain('--enable-agent')
      expect(pipHarness.calls, "neither core's placeholder nor anything else").toEqual([])
      expect(keptEvents()).toEqual([
        expect.objectContaining({
          reason: 'no_answer',
          pins: null,
          kept_agent: 'comfy-agent==0.1.0rc5'
        })
      ])
      expect(sent.join('')).toContain('keeping the installed agent comfy-agent==0.1.0rc5')
      expect(_runningSessions.get(id), 'the kept launch registers its session').toBeDefined()
    })

    it('leaves the agent off on a core whose schema has no --enable-agent', async () => {
      launchHarness.schemaNames = ['listen', 'feature-flag']

      await handleLaunch(ctxFor('agent-no-answer-old-core'))

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    it('installs as before when the user typed --enable-agent themselves', async () => {
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--enable-agent', '--listen'],
        cwd: installDir,
        skipPortWait: true
      }

      await handleLaunch(ctxFor('agent-no-answer-hand-typed'))

      expect(spawnArgs.filter((arg) => arg === '--enable-agent')).toHaveLength(1)
      expect(keptEvents(), 'the install step decides, not the no-answer path').toEqual([])
      expect(pipHarness.calls).toHaveLength(1)
    })

    it('leaves the agent off when the installed version is one that failed to start, even after a Desktop upgrade', async () => {
      const ctx = ctxFor('agent-no-answer-start-failed')
      ctx.inst = {
        ...ctx.inst,
        agentRequirementsOverride: {
          signature: 'comfy-agent==0.1.0rc5',
          failures: 2,
          startFailures: 2,
          desktopVersion: `${getAppVersion()}-before-the-upgrade`
        }
      } as InstallationRecord

      await handleLaunch(ctx)

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    it('leaves the agent off when only the placeholder is installed', async () => {
      pipHarness.installed = JSON.stringify([{ name: 'comfy-agent', version: '0.0.0.dev0' }])

      await handleLaunch(ctxFor('agent-no-answer-placeholder'))

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    it.each([
      ['the campaign is unlisted', () => (launchHarness.campaigns.registry = [])],
      [
        'the campaign serves false',
        () => launchHarness.campaigns.answers.set(KEY, parseCampaignAnswer(false, null, Date.now()))
      ]
    ])('leaves the agent off when %s, which is a revoke', async (_label, revoke) => {
      revoke()

      await handleLaunch(ctxFor('agent-no-answer-revoked'))

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    it("leaves the agent off when the user opted out, even with a flag this core doesn't list", async () => {
      launchHarness.launchCommand = {
        cmd: process.execPath,
        args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen', '--disable-agent'],
        cwd: installDir,
        skipPortWait: true
      }
      await handleLaunch(ctxFor('agent-no-answer-opted-out'))

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    it('leaves the agent off when the Comfy Agent setting is off', async () => {
      switchAgent(false)

      expect((await handleLaunch(ctxFor('agent-no-answer-switched-off'))).ok).toBe(true)

      expect(spawnArgs).not.toContain('--enable-agent')
      expect(keptEvents()).toEqual([])
    })

    describe('with a frontend a previous override put in', () => {
      const withFrontend = (id: string): ActionContext => {
        const ctx = ctxFor(id)
        ctx.inst = { ...ctx.inst, frontendVersionOverride: { version: '1.60.2' } } as never
        return ctx
      }

      beforeEach(() => {
        fs.writeFileSync(
          path.join(installDir, 'ComfyUI', 'requirements.txt'),
          'comfyui-frontend-package==1.57.4\n'
        )
      })

      it('keeps that frontend with the kept agent', async () => {
        await handleLaunch(withFrontend('agent-no-answer-kept-frontend'))

        expect(spawnArgs).toContain('--enable-agent')
        expect(frontendRestores()).toEqual([])
        expect(sent.join('')).toContain(
          'Keeping the installed comfyui-frontend-package with the agent'
        )
      })

      it("puts core's frontend back when the user opted out of the agent", async () => {
        launchHarness.launchCommand = {
          cmd: process.execPath,
          args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen', '--disable-agent'],
          cwd: installDir,
          skipPortWait: true
        }

        await handleLaunch(withFrontend('agent-no-answer-opted-out-frontend'))

        expect(spawnArgs).not.toContain('--enable-agent')
        expect(frontendRestores()).toHaveLength(1)
      })
    })
  })
})

describe('agent install status strings', () => {
  const strings = (en as { launch: { agentRequirements?: Record<string, string> } }).launch
    .agentRequirements

  it('defines every key the mapper asks for', () => {
    expect(Object.keys(strings ?? {}).sort()).toEqual(['deferred', 'deferredUpdate', 'failed'])
  })
})

describe('launchedCoreCommit', () => {
  const RECORDED = '61E5E3B5A1B2C3D4E5F6A1B2C3D4E5F6A1B2C3D4'
  const LIVE = 'AB'.repeat(20)
  const inst = { comfyVersion: { commit: RECORDED } } as unknown as InstallationRecord

  it('names the live HEAD over the record', () => {
    expect(launchedCoreCommit(inst, { kind: 'head', commit: LIVE })).toBe(LIVE.toLowerCase())
  })

  it("falls back to the record's commit on a not-git install", () => {
    expect(launchedCoreCommit(inst, { kind: 'not-git' })).toBe(RECORDED.toLowerCase())
    expect(launchedCoreCommit({} as InstallationRecord, { kind: 'not-git' })).toBeNull()
  })

  it.each([
    ['a short ref', 'abc123'],
    ['a symbolic ref', 'ref: refs/heads/master'],
    ['oversized garbage', 'f'.repeat(4096)]
  ])('names nothing for a HEAD holding %s rather than a full SHA', (_label, commit) => {
    expect(launchedCoreCommit(inst, { kind: 'head', commit })).toBeNull()
  })

  it('names nothing for a git checkout whose HEAD would not read', () => {
    expect(
      launchedCoreCommit(inst, { kind: 'unreadable' }),
      'the record may be what went stale'
    ).toBeNull()
  })
})

describe('prior ComfyUI process handling at launch', () => {
  const PORT = 48300
  let installDir = ''
  let events: { event: string; properties?: Record<string, unknown> }[] = []
  let children: FakeChild[] = []

  const install = (): InstallationRecord =>
    ({
      id: 'prior-inst',
      name: 'Prior',
      sourceId: 'harness-source',
      installPath: installDir,
      version: '0.3.81',
      comfyVersion: {
        commit: '61e5e3b5a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
        baseTag: 'v0.3.81',
        commitsAhead: 0,
        baseTagVerified: true
      }
    }) as unknown as InstallationRecord

  const ctxFor = (
    installationId: string,
    actionData: Record<string, unknown> = {}
  ): ActionContext => ({
    event: {
      sender: { isDestroyed: () => false, send: () => {} }
    } as unknown as Electron.IpcMainInvokeEvent,
    installationId,
    inst: install(),
    actionData
  })

  function fakeChild(): FakeChild {
    const proc = new EventEmitter() as FakeChild
    proc.stdout = new EventEmitter()
    proc.stderr = new EventEmitter()
    proc.pid = 4343
    proc.killed = false
    proc.kill = () => true
    return proc
  }

  const setArgs = (...extra: string[]): void => {
    launchHarness.launchCommand = {
      cmd: process.execPath,
      args: ['-s', path.join(installDir, 'ComfyUI', 'main.py'), '--listen', ...extra],
      cwd: installDir,
      skipPortWait: false,
      port: PORT
    }
  }

  const eventsNamed = (name: string): Array<Record<string, unknown> | undefined> =>
    events.filter((e) => e.event === name).map((e) => e.properties)

  beforeEach(() => {
    installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prior-process-launch-'))
    fs.mkdirSync(path.join(installDir, 'ComfyUI'), { recursive: true })
    events = []
    children = []
    launchHarness.schemaThrows = false
    launchHarness.registryThrows = false
    launchHarness.betaEnabled = false
    launchHarness.betaEnabledThrows = false
    launchHarness.readSettled = null
    launchHarness.schemaNames = ['enable-assets', 'listen', 'port']
    launchHarness.grants = []
    launchHarness.duringResourceAcquire = null
    launchHarness.busyPorts = []
    launchHarness.busyPids = [31337]
    launchHarness.portLockPid = null
    launchHarness.portFreeWaits = []
    launchHarness.killExits = true
    launchHarness.waitForPort = async () => {}
    launchHarness.spawn = () => {
      const child = fakeChild()
      children.push(child)
      return child
    }
    ownership.prior = null
    ownership.priorCalls = []
    ownership.priorThrows = false
    ownership.onResolve = null
    ownership.holderIsInstall = false
    ownership.tracked = []
    dbLockLeftover.cleared = false
    dbLockLeftover.calls = 0
    setArgs('--enable-assets')
    const record = ((event: string, properties?: Record<string, unknown>) => {
      events.push({ event, properties })
    }) as unknown
    vi.spyOn(telemetry, 'emit').mockImplementation(record as typeof telemetry.emit)
    vi.spyOn(telemetry, 'capture').mockImplementation(record as typeof telemetry.capture)
  })

  afterEach(() => {
    for (const id of [..._runningSessions.keys()]) _runningSessions.delete(id)
    _pendingPorts.clear()
    launchHarness.busyPorts = null
    launchHarness.killExits = true
    vi.restoreAllMocks()
    fs.rmSync(installDir, { recursive: true, force: true })
  })

  const terminated = {
    action: 'terminated',
    proof: 'desktop_record',
    pid: 777,
    port: PORT,
    ageMs: 60_000,
    waitMs: 40,
    exitedInTime: true,
    blocked: null
  }

  describe('ComfyUI failure hardware', () => {
    const probe = vi.fn(async () => ({ gpu_model: 'NVIDIA GeForce RTX 5090', gpu_tier: 'high' }))

    beforeEach(() => {
      vi.spyOn(settingsModule, 'telemetryConsent').mockReturnValue(true)
      setHardwareProbe(probe.mockClear())
    })

    afterEach(() => setHardwareProbe(null))

    it.each([false, true])(
      'reports the selected device on the execution error and crash (skipPortWait=%s)',
      async (skipPortWait) => {
        launchHarness.launchCommand = { ...launchHarness.launchCommand!, skipPortWait }
        expect((await handleLaunch(ctxFor('gpu-crash'))).ok).toBe(true)
        const child = children[0]!
        child.stderr.emit(
          'data',
          Buffer.from(
            '[INFO] Total VRAM 16380 MB, total RAM 65536 MB\n' +
              '[INFO] Device: cuda:1 NVIDIA RTX 4080 : native\n' +
              '[INFO] Device: cuda:0 NVIDIA RTX 5090 : native\n' +
              'Traceback (most recent call last):\nRuntimeError: out of memory\n\nnext line\n'
          )
        )
        const gpu = {
          device_type: 'cuda',
          device_index: 1,
          device_count: 2,
          gpu_model: 'NVIDIA RTX 4080',
          vram_mb: 16380,
          vram_gb: 16
        }
        for (const name of [
          'comfy.platform.comfyui.accelerator_detected',
          'comfy.platform.execution.error'
        ]) {
          expect(eventsNamed(name)).toEqual([expect.objectContaining(gpu)])
        }
        child.emit('close', 1, null)
        await vi.waitFor(() =>
          expect(eventsNamed('comfy.platform.comfyui.exited')).toEqual([
            expect.objectContaining({ ...gpu, crashed: true })
          ])
        )
        expect(probe).toHaveBeenCalledTimes(1)
      }
    )

    it('leaves normal exits unchanged', async () => {
      expect((await handleLaunch(ctxFor('gpu-clean-exit'))).ok).toBe(true)
      const child = children[0]!
      child.stdout.emit('data', Buffer.from('Device: cuda:0 NVIDIA RTX 4080\n'))
      child.emit('close', 0, null)
      await vi.waitFor(() => expect(eventsNamed('comfy.platform.comfyui.exited')).toHaveLength(1))
      const [exit] = eventsNamed('comfy.platform.comfyui.exited')
      expect(exit).toMatchObject({ crashed: false })
      expect(exit).not.toHaveProperty('gpu_model')
      expect(exit).not.toHaveProperty('system_gpu_model')
    })

    it('uses the final device line on boot failure even without a trailing newline', async () => {
      launchHarness.waitForPort = async () => {
        children[0]!.stdout.emit(
          'data',
          Buffer.from('Device: xpu:0 Intel(R) Arc(TM) A770 Graphics')
        )
        throw new Error('boot timed out')
      }
      expect((await handleLaunch(ctxFor('gpu-boot-failed'))).ok).toBe(false)
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({ device_type: 'xpu', gpu_model: 'Intel(R) Arc(TM) A770 Graphics' })
      ])
    })

    it('keeps a pending traceback with its own GPU when a retry fails before device selection', async () => {
      launchHarness.waitForPort = async () => {
        if (children.length > 1) throw new Error('boot timed out')
        const first = children[0]!
        first.stderr.emit(
          'data',
          Buffer.from(
            'Device: cuda:1 NVIDIA RTX 4080\n' +
              'Traceback (most recent call last):\nOSError: [Errno 98] Address already in use\n'
          )
        )
        first.emit('close', 1, null)
        return new Promise<void>(() => {})
      }
      expect((await handleLaunch(ctxFor('gpu-retry'))).ok).toBe(false)
      expect(children).toHaveLength(2)
      expect(eventsNamed('comfy.platform.execution.error')).toEqual([
        expect.objectContaining({ gpu_model: 'NVIDIA RTX 4080' })
      ])
      const [failed] = eventsNamed('comfy.platform.comfyui.boot_failed')
      expect(failed).toMatchObject({ system_gpu_model: 'NVIDIA GeForce RTX 5090' })
      expect(failed).not.toHaveProperty('gpu_model')
      expect(failed).not.toHaveProperty('device_type')
      expect(probe).toHaveBeenCalledTimes(1)
    })
  })

  it('records every spawn under the session key, joined to the boot id', async () => {
    const res = await handleLaunch(ctxFor('prior-records'))

    expect(res.ok).toBe(true)
    expect(ownership.priorCalls).toEqual([
      { sessionKey: 'prior-records', opts: expect.objectContaining({ stopBusy: false }) }
    ])
    expect(ownership.tracked).toHaveLength(1)
    const [started] = eventsNamed('comfy.platform.comfyui.boot_started')
    expect(ownership.tracked[0]).toMatchObject({
      sessionKey: 'prior-records',
      installationId: 'prior-records',
      installPath: installDir,
      port: PORT,
      bootId: started?.boot_id
    })
    expect(started?.port_bumped_from).toBeNull()
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')).toHaveLength(0)
  })

  it('reports a terminated orphan and launches on the port it freed', async () => {
    ownership.prior = terminated

    const res = await handleLaunch(ctxFor('prior-terminated'))

    expect(res.ok).toBe(true)
    expect(res.port).toBe(PORT)
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')).toEqual([
      {
        installation_id: 'prior-terminated',
        action: 'terminated',
        proof: 'desktop_record',
        age_ms: 60_000,
        wait_ms: 40,
        exited_in_time: true,
        busy_override: false,
        lingering_count: 0,
        queue_unknown: false
      }
    ])
  })

  it('waits for a stopped orphan to release its port instead of moving to the next one', async () => {
    ownership.prior = terminated
    launchHarness.busyPorts = [PORT]

    const res = await handleLaunch(ctxFor('prior-port-lingers'))

    expect(launchHarness.portFreeWaits).toEqual([PORT])
    expect(res.ok).toBe(true)
    expect(res.port).toBe(PORT)
    const [started] = eventsNamed('comfy.platform.comfyui.boot_started')
    expect(started).toMatchObject({ port: PORT, port_bumped_from: null })
  })

  it('does not wait on the port of a process that is still there', async () => {
    ownership.prior = { ...terminated, action: 'left', exitedInTime: false }

    await handleLaunch(ctxFor('prior-left-no-wait'))

    expect(launchHarness.portFreeWaits).toEqual([])
  })

  it('names the process holding the port, not only the recorded launcher, when refusing', async () => {
    ownership.prior = { ...terminated, pid: 11944, exitedInTime: false, blocked: 'stuck' }
    launchHarness.busyPorts = [PORT]
    launchHarness.busyPids = [17348]
    const t = vi.spyOn(i18nModule, 't')

    await handleLaunch(ctxFor('prior-stuck-holder'))

    expect(t).toHaveBeenCalledWith('errors.priorProcessStuck', { pid: '11944, 17348' })
  })

  it('leaves a busy orphan alone and hands the choice to the user without spawning', async () => {
    ownership.prior = {
      ...terminated,
      action: 'busy_left',
      exitedInTime: false,
      blocked: 'busy',
      queue: { running: 1, pending: 2 }
    }

    const res = await handleLaunch(ctxFor('prior-busy'))

    expect(res.ok).toBe(false)
    expect(res.portConflict).toEqual({ port: PORT, pids: [777], isComfy: true, priorBusy: true })
    expect(children).toHaveLength(0)
    expect(_operationAborts.has('prior-busy')).toBe(false)
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')[0]).toMatchObject({
      action: 'busy_left'
    })
  })

  it('asks the user about an orphan that never answered, with its own message', async () => {
    ownership.prior = {
      ...terminated,
      action: 'busy_left',
      exitedInTime: false,
      blocked: 'busy',
      queueUnknown: true
    }

    const res = await handleLaunch(ctxFor('prior-unknown'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.priorProcessUnresponsive')
    expect(res.portConflict).toEqual({
      port: PORT,
      pids: [777],
      isComfy: true,
      priorBusy: true,
      priorUnknown: true
    })
    expect(children).toHaveLength(0)
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')[0]).toMatchObject({
      action: 'busy_left',
      queue_unknown: true
    })
  })

  it('reports a cancel during the busy check as cancelled, whatever the check found', async () => {
    ownership.prior = { ...terminated, action: 'busy_left', exitedInTime: false, blocked: 'busy' }
    ownership.onResolve = () => _operationAborts.get('prior-cancel-during-probe')?.abort()
    const res = await handleLaunch(ctxFor('prior-cancel-during-probe'))

    expect(res).toMatchObject({ ok: false, cancelled: true })
    expect(children).toHaveLength(0)
  })

  it('names the survivors when they serve no port, with their own prompt', async () => {
    ownership.prior = {
      ...terminated,
      action: 'busy_left',
      exitedInTime: false,
      blocked: 'busy',
      queueUnknown: true,
      survivorPids: [555, 556]
    }

    const res = await handleLaunch(ctxFor('prior-survivors'))

    expect(res.message).toBe('errors.priorSurvivorsRunning')
    expect(res.portConflict).toEqual({
      port: PORT,
      pids: [555, 556],
      isComfy: true,
      priorBusy: true,
      priorUnknown: true,
      priorSurvivors: true
    })
  })

  it('passes the user choice to stop a busy orphan through to the check', async () => {
    await handleLaunch(ctxFor('prior-stop-busy', { stopBusyPriorProcess: true }))

    expect(ownership.priorCalls[0]?.opts).toMatchObject({ stopBusy: true })
  })

  it('refuses to launch beside an orphan that outlived the kill', async () => {
    ownership.prior = { ...terminated, exitedInTime: false, blocked: 'stuck' }

    const res = await handleLaunch(ctxFor('prior-stuck'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.priorProcessStuck')
    expect(res.portConflict).toBeUndefined()
    expect(children).toHaveLength(0)
  })

  it('refuses to launch beside an orphan it could not re-verify', async () => {
    ownership.prior = { ...terminated, action: 'left', exitedInTime: false, blocked: 'unverified' }

    const res = await handleLaunch(ctxFor('prior-unverified'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.priorProcessUnverified')
    expect(children).toHaveLength(0)
  })

  it('names only the port holder when an owed exit scan blocks the launch', async () => {
    ownership.prior = {
      ...terminated,
      action: 'left',
      exitedInTime: false,
      blocked: 'unverified',
      scanOwed: true
    }

    const res = await handleLaunch(ctxFor('prior-scan-owed'))

    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/^errors\.priorScanUnavailable(Pid)?$/)
    expect(children).toHaveLength(0)
  })

  it('says to try again later when an owed scan blocks right after the exit', async () => {
    ownership.prior = {
      ...terminated,
      action: 'left',
      exitedInTime: false,
      blocked: 'unverified',
      scanOwed: true,
      scanRecent: true
    }

    const res = await handleLaunch(ctxFor('prior-scan-recent'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.priorScanRecent')
    expect(children).toHaveLength(0)
  })

  it('reports a left process once, even when it is also the port holder', async () => {
    ownership.prior = { ...terminated, action: 'left', exitedInTime: false, blocked: null }
    launchHarness.busyPorts = [PORT]
    ownership.holderIsInstall = true

    const res = await handleLaunch(ctxFor('prior-left-holder'))

    expect(res.portConflict).toEqual({ port: PORT, pids: [31337], isComfy: true })
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')).toHaveLength(1)
  })

  it('launches as before when the check itself fails', async () => {
    ownership.priorThrows = true
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const res = await handleLaunch(ctxFor('prior-throws'))

    expect(res.ok).toBe(true)
    expect(children).toHaveLength(1)
  })

  it('does not bump past its own install when assets make a second copy fatal', async () => {
    launchHarness.busyPorts = [PORT]
    ownership.holderIsInstall = true

    const res = await handleLaunch(ctxFor('prior-same-install'))

    expect(res.ok).toBe(false)
    expect(res.portConflict).toEqual({ port: PORT, pids: [31337], isComfy: true })
    expect(res.message).toBe('errors.portConflictSameInstall')
    expect(children).toHaveLength(0)
    expect(eventsNamed('comfy.platform.comfyui.prior_process_found')).toEqual([
      expect.objectContaining({ action: 'left', proof: 'none', age_ms: null })
    ])
  })

  it("recognises this install's ComfyUI from a port lock when no listener can be listed", async () => {
    launchHarness.busyPorts = [PORT]
    launchHarness.busyPids = []
    launchHarness.portLockPid = 40003
    ownership.holderIsInstall = (pid) => pid === 40003

    const res = await handleLaunch(ctxFor('prior-port-lock'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.portConflictSameInstall')
    expect(res.portConflict).not.toHaveProperty('nextPort')
    expect(children).toHaveLength(0)
  })

  it("finds this install's ComfyUI among several listeners on the port", async () => {
    launchHarness.busyPorts = [PORT]
    launchHarness.busyPids = [40001, 40002]
    ownership.holderIsInstall = (pid) => pid === 40002

    const res = await handleLaunch(ctxFor('prior-second-listener'))

    expect(res.ok).toBe(false)
    expect(res.portConflict).toEqual({ port: PORT, pids: [40001, 40002], isComfy: true })
    expect(children).toHaveLength(0)
  })

  it('does not offer the next port with an explicit --port when the holder is this install', async () => {
    setArgs('--enable-assets', '--port', String(PORT))
    launchHarness.launchCommand = { ...launchHarness.launchCommand!, port: PORT }
    launchHarness.busyPorts = [PORT]
    ownership.holderIsInstall = true

    const res = await handleLaunch({
      ...ctxFor('prior-explicit-port'),
      inst: { ...install(), launchArgs: `--enable-assets --port ${PORT}` } as InstallationRecord
    })

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.portConflictSameInstall')
    expect(res.portConflict).toEqual({ port: PORT, pids: [31337], isComfy: true })
    expect(children).toHaveLength(0)
  })

  it.each([
    ['assets are off', [], {}, true],
    ['the holder is not this install', ['--enable-assets'], {}, false],
    ['the caller asked for a bump', ['--enable-assets'], { autoPortOnConflict: true }, true]
  ] as const)('bumps as before when %s', async (_why, extra, actionData, sameInstall) => {
    setArgs(...extra)
    launchHarness.busyPorts = [PORT]
    ownership.holderIsInstall = sameInstall

    const res = await handleLaunch(ctxFor('prior-bump', { ...actionData }))

    expect(res.ok).toBe(true)
    expect(res.port).toBe(launchHarness.nextPort)
    const [started] = eventsNamed('comfy.platform.comfyui.boot_started')
    expect(started?.port_bumped_from).toBe(PORT)
  })

  const neighbourOn = (port: number, proc: ChildProcess | null): void => {
    _runningSessions.set('neighbour', {
      proc,
      port,
      mode: 'window',
      installationName: 'Studio',
      startedAt: Date.now()
    })
  }

  it('starts on the next port while the build that owns this one is restarting', async () => {
    neighbourOn(PORT, fakeChild() as unknown as ChildProcess)

    const res = await handleLaunch(ctxFor('port-of-restarting-neighbour'))

    expect(res.ok).toBe(true)
    expect(res.port).toBe(launchHarness.nextPort)
    const [started] = eventsNamed('comfy.platform.comfyui.boot_started')
    expect(started?.port_bumped_from).toBe(PORT)
  })

  it('checks the live port and discards a pending completion from a replaced process', async () => {
    neighbourOn(PORT, fakeChild() as unknown as ChildProcess)
    let sessionFile = ''
    launchHarness.spawn = (...args) => {
      sessionFile = (args[3] as Record<string, string>).__COMFY_CLI_SESSION__!
      const child = Object.assign(fakeChild(), { exitCode: null, signalCode: null })
      children.push(child)
      return child
    }
    const id = 'restarted-first-run'
    const result = await handleLaunch(ctxFor(id))
    expect(result.port).toBe(launchHarness.nextPort)
    const record = { ...install(), id }
    vi.spyOn(installationsModule, 'get').mockResolvedValue(record)
    const update = vi.spyOn(installationsModule, 'update').mockResolvedValue(record)
    vi.spyOn(telemetry, 'registerPersonPropertiesOnce').mockImplementation(() => {})
    const pending = Promise.withResolvers<Response>()
    const completed = () =>
      Response.json({ jobs: [{ id: 'one', status: 'completed', execution_end_time: Date.now() }] })
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(completed())
    const finish = () =>
      children
        .at(-1)!
        .stderr.emit('data', Buffer.from('got prompt\nPrompt executed in 0.5 seconds\n'))
    finish()
    await vi.waitFor(() =>
      expect(request).toHaveBeenCalledExactlyOnceWith(
        `http://127.0.0.1:${result.port}/api/jobs?status=completed&limit=1`,
        expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) })
      )
    )
    expect(sessionFile).toBeTruthy()
    fs.writeFileSync(`${sessionFile}.reboot`, '')
    children[0]!.emit('exit', 0, null)
    children[0]!.emit('close', 0, null)
    await vi.waitFor(() => expect(children).toHaveLength(2))
    pending.resolve(completed())
    await new Promise((resolve) => setImmediate(resolve))
    expect(update).not.toHaveBeenCalled()
    finish()
    await vi.waitFor(() =>
      expect(eventsNamed('comfy.platform.execution.first_completed')).toHaveLength(1)
    )
    expect(update).toHaveBeenCalledExactlyOnceWith(id, { firstRunAt: expect.any(String) })
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('does not query another server for a launch without a managed port', async () => {
    launchHarness.launchCommand = { ...launchHarness.launchCommand!, skipPortWait: true }
    expect((await handleLaunch(ctxFor('no-managed-port'))).ok).toBe(true)
    vi.spyOn(installationsModule, 'get').mockResolvedValue(install())
    const update = vi.spyOn(installationsModule, 'update').mockResolvedValue(install())
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'))
    children[0]!.stdout.emit('data', Buffer.from('Prompt executed in 0.2 seconds\n'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(request).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('names the restarting build when the installation asks before changing port', async () => {
    neighbourOn(PORT, fakeChild() as unknown as ChildProcess)

    const res = await handleLaunch({
      ...ctxFor('port-of-restarting-neighbour-ask'),
      inst: { ...install(), portConflict: 'ask' } as InstallationRecord
    })

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.portConflictLauncher')
    expect(res.portConflict).toEqual({
      port: PORT,
      pids: [],
      isComfy: true,
      nextPort: launchHarness.nextPort
    })
    expect(children).toHaveLength(0)
  })

  it('does not hold a port for a session that connects to a server Desktop did not start', async () => {
    neighbourOn(PORT, null)

    const res = await handleLaunch(ctxFor('port-of-remote-neighbour'))

    expect(res.ok).toBe(true)
    expect(res.port).toBe(PORT)
  })

  it('moves to the next port when an older core on Windows cannot bind', async () => {
    let attempt = 0
    launchHarness.waitForPort = async () => {
      attempt++
      if (attempt > 1) return
      const first = children[0]!
      first.stderr.emit(
        'data',
        Buffer.from(
          `OSError: [Errno 10048] error while attempting to bind on address ('127.0.0.1', ${PORT}): ` +
            'only one usage of each socket address (protocol/network address/port) is normally permitted\n'
        )
      )
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('port-taken-older-windows-core'))

    expect(res.ok).toBe(true)
    expect(res.port).toBe(launchHarness.nextPort)
    expect(children).toHaveLength(2)
  })

  it('waits on the boot with the quiet window and the spawned ComfyUI output clock', async () => {
    let options: WaitForPortOptions | undefined
    const stamps: number[] = []
    launchHarness.waitForPort = async (...args) => {
      if (options) return
      options = args[2] as WaitForPortOptions
      const now = vi.spyOn(Date, 'now').mockReturnValue(5_000_000)
      children[0]!.stderr.emit('data', Buffer.from('Loading custom node 37 of 120\n'))
      stamps.push(options?.lastOutputAt?.() ?? -1)
      now.mockReturnValue(5_060_000)
      children[0]!.stdout.emit('data', Buffer.from('still importing\n'))
      stamps.push(options?.lastOutputAt?.() ?? -1)
      now.mockRestore()
    }

    const res = await handleLaunch(ctxFor('prior-quiet-window'))

    expect(res.ok).toBe(true)
    expect(options).toMatchObject({
      timeoutMs: COMFY_BOOT_TIMEOUT_MS,
      quietMs: COMFY_BOOT_QUIET_MS
    })
    expect(stamps).toEqual([5_000_000, 5_060_000])
  })

  it('does not retry on top of a failed boot whose process outlived the kill', async () => {
    launchHarness.killExits = false
    launchHarness.waitForPort = async () => {
      const first = children[0]!
      first.stderr.emit('data', Buffer.from('OSError: [Errno 98] Address already in use\n'))
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('prior-kill-timeout'))

    expect(res.ok).toBe(false)
    expect(children).toHaveLength(1)
    expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toHaveLength(1)
  })

  it('does not blame the database lock when assets are off (ComfyUI only logs it then)', async () => {
    setArgs()
    launchHarness.waitForPort = async () => {
      const first = children[0]!
      first.stderr.emit(
        'data',
        Buffer.from(
          'Database is locked. Another ComfyUI process is already using this database.\n' +
            'Traceback (most recent call last):\nRuntimeError: CUDA error\n'
        )
      )
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('prior-lock-no-assets'))

    expect(res.ok).toBe(false)
    expect(res.message).not.toBe('errors.comfyDbLocked')
    const [failed] = eventsNamed('comfy.platform.comfyui.boot_failed')
    expect(failed?.error_class).not.toBe('comfyui_db_locked')
  })

  it('classifies a database-lock boot failure regardless of the last traceback', async () => {
    launchHarness.waitForPort = async () => {
      const first = children[0]!
      first.stderr.emit(
        'data',
        Buffer.from(
          'Database is locked. Another ComfyUI process is already using this database.\n' +
            'Traceback (most recent call last):\nImportError: custom node noise\n'
        )
      )
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('prior-db-locked'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.comfyDbLocked')
    await vi.waitFor(() =>
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({
          error_class: 'comfyui_db_locked',
          lock_holder_pid: null,
          lock_holder_source: 'unknown',
          lock_holder_same_install: null,
          lock_holder_name: null,
          lock_holder_runs_main_py: null,
          lock_holder_age_s: null
        })
      ])
    )
  })

  const lockedOnFirstBoot = (): void => {
    launchHarness.waitForPort = async () => {
      if (children.length > 1) return
      const first = children[0]!
      first.stderr.emit(
        'data',
        Buffer.from('Database is locked. Another ComfyUI process is already using this database.\n')
      )
      first.emit('close', 1, null)
      return new Promise<void>(() => {})
    }
  }

  it('stops a ComfyUI the Desktop update left holding the database and launches again', async () => {
    dbLockLeftover.cleared = true
    lockedOnFirstBoot()

    const res = await handleLaunch(ctxFor('update-leftover-cleared'))

    expect(res.ok).toBe(true)
    expect(children).toHaveLength(2)
    expect(dbLockLeftover.calls).toBe(1)
    expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([])
    expect(eventsNamed('comfy.platform.comfyui.boot_started').at(-1)).toMatchObject({
      db_lock_retry_count: 1
    })
    expect(eventsNamed('comfy.platform.comfyui.boot_completed')).toEqual([
      expect.objectContaining({ db_lock_retry_count: 1 })
    ])
  })

  it('keeps the database-lock failure when the holder is not an update leftover', async () => {
    lockedOnFirstBoot()

    const res = await handleLaunch(ctxFor('update-leftover-not-ours'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.comfyDbLocked')
    expect(children).toHaveLength(1)
    expect(dbLockLeftover.calls).toBe(1)
    await vi.waitFor(() =>
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({ error_class: 'comfyui_db_locked', db_lock_retry_count: 0 })
      ])
    )
  })

  it('retries a database lock at most once', async () => {
    dbLockLeftover.cleared = true
    launchHarness.waitForPort = async () => {
      const child = children.at(-1)!
      child.stderr.emit(
        'data',
        Buffer.from('Database is locked. Another ComfyUI process is already using this database.\n')
      )
      child.emit('close', 1, null)
      return new Promise<void>(() => {})
    }

    const res = await handleLaunch(ctxFor('update-leftover-once'))

    expect(res.ok).toBe(false)
    expect(res.message).toBe('errors.comfyDbLocked')
    expect(children).toHaveLength(2)
    expect(dbLockLeftover.calls).toBe(1)
  })

  it('does not look for an update leftover when assets are off', async () => {
    setArgs()
    dbLockLeftover.cleared = true
    lockedOnFirstBoot()

    await handleLaunch(ctxFor('update-leftover-assets-off'))

    expect(dbLockLeftover.calls).toBe(0)
    expect(children).toHaveLength(1)
  })

  const failBootWith = (stderr: string, exitCode = 1): void => {
    launchHarness.waitForPort = async () => {
      const first = children[0]!
      first.stderr.emit('data', Buffer.from(stderr))
      first.emit('close', exitCode, null)
      return new Promise<void>(() => {})
    }
  }
  const coreRefusal = (kind: string, ...message: string[]): string =>
    `INFO  [alembic.runtime.migration] Context impl SQLiteImpl.\n` +
    `\u001b[1m\u001b[31m[ERROR]\u001b[0m ASSETS_STARTUP_FAILED: ${kind}\n` +
    `${[...message, 'Or start ComfyUI without the assets system: --disable-assets'].join('\n')}\n`

  it('treats an assets-on-by-default core reporting the lock as the lock, without --enable-assets', async () => {
    setArgs()
    failBootWith(
      coreRefusal(
        'in_use',
        "Another ComfyUI is already using this database: '/x/user/comfyui.db'.",
        'Close the other ComfyUI and start this one again.'
      )
    )

    const res = await handleLaunch(ctxFor('assets-default-in-use'))

    expect(res.message).toBe('errors.comfyDbLocked')
    await vi.waitFor(() =>
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({
          error_class: 'comfyui_db_locked',
          assets_startup_failure: 'in_use',
          lock_holder_source: 'unknown'
        })
      ])
    )
  })

  it.each([
    ['corrupt', "The asset database '/x/user/comfyui.db' is corrupt (file is not a database)."],
    ['locked', "The asset database '/x/user/comfyui.db' is locked by another program."]
  ])("shows the core's own message for %s instead of the exit code", async (kind, what) => {
    setArgs()
    failBootWith(coreRefusal(kind, what, 'Move that file aside and start again.'))

    const res = await handleLaunch(ctxFor(`assets-default-${kind}`))

    expect(res.message).toBe(
      `${what}\nMove that file aside and start again.\n` +
        'Or start ComfyUI without the assets system: --disable-assets'
    )
    const [failed] = eventsNamed('comfy.platform.comfyui.boot_failed')
    expect(failed).toMatchObject({ assets_startup_failure: kind })
    expect(failed?.error_class).not.toBe('comfyui_db_locked')
  })

  it('keeps the exit code and stderr for a core that prints no marker', async () => {
    setArgs()
    failBootWith('Traceback (most recent call last):\nRuntimeError: CUDA error\n')

    const res = await handleLaunch(ctxFor('assets-no-marker'))

    expect(res.message).toBe(
      'Process exited with code 1\n\nTraceback (most recent call last):\nRuntimeError: CUDA error'
    )
    const [failed] = eventsNamed('comfy.platform.comfyui.boot_failed')
    expect(failed).toMatchObject({ assets_startup_failure: null })
  })

  describe('a DLL that fails to load at start', () => {
    const C10_NOT_FOUND =
      'OSError: [WinError 126] The specified module could not be found. Error loading ' +
      '"C:\\ComfyUI\\.venv\\Lib\\site-packages\\torch\\lib\\c10.dll" or one of its dependencies.\n'
    const HINT =
      '. The Microsoft Visual C++ Redistributable runtime files appear to be missing; ' +
      'installing the latest redistributable may fix this'

    afterEach(() => {
      vcRuntime.missing = []
      vcRuntime.auditThrows = false
    })

    it.each([
      [
        'torch c10.dll after a traceback',
        'Traceback (most recent call last):\n' +
          '  File "C:\\ComfyUI\\main.py", line 266, in <module>\n' +
          '    import torch\n' +
          C10_NOT_FOUND
      ],
      [
        'a localized DLL init failure',
        'OSError: [WinError 1114] 动态链接库(DLL)初始化例程失败。 Error loading "c10.dll".\n'
      ],
      ['an extension module', 'ImportError: DLL load failed while importing _C: not found\n'],
      [
        'a library loaded through ctypes',
        "FileNotFoundError: Could not find module 'aimdo.dll' (or one of its dependencies).\n"
      ]
    ])('adds the VC++ runtime hint for %s when the runtime is missing', async (_name, stderr) => {
      setArgs()
      vcRuntime.missing = ['vcruntime140_1.dll']
      failBootWith(stderr)

      const res = await handleLaunch(ctxFor('dll-runtime-missing'))

      expect(res.message).toBe(`Process exited with code 1${HINT}\n\n${stderr.trim()}`)
    })

    it('leaves the message alone when the runtime is present', async () => {
      setArgs()
      failBootWith(C10_NOT_FOUND)

      const res = await handleLaunch(ctxFor('dll-runtime-present'))

      expect(res.message).toBe(`Process exited with code 1\n\n${C10_NOT_FOUND.trim()}`)
    })

    it('leaves a failure that names no DLL alone even when the runtime is missing', async () => {
      setArgs()
      vcRuntime.missing = ['msvcp140.dll']
      failBootWith('Traceback (most recent call last):\nRuntimeError: CUDA error\n')

      const res = await handleLaunch(ctxFor('dll-other-failure'))

      expect(res.message).toBe(
        'Process exited with code 1\n\nTraceback (most recent call last):\nRuntimeError: CUDA error'
      )
    })

    it('adds no hint when the DLL message is not on an exception line', async () => {
      setArgs()
      vcRuntime.missing = ['msvcp140.dll']
      const stderr = "Could not find module 'aimdo.dll' (or one of its dependencies).\n"
      failBootWith(stderr)

      const res = await handleLaunch(ctxFor('dll-unprefixed'))

      expect(res.message).toBe(`Process exited with code 1\n\n${stderr.trim()}`)
    })

    it('ignores a DLL failure the start survived when another error ends it', async () => {
      setArgs()
      vcRuntime.missing = ['msvcp140.dll']
      const stderr =
        'ImportError: DLL load failed while importing _ext: module not found.\n' +
        'Cannot import custom_nodes/some_node module for custom nodes\n' +
        'Traceback (most recent call last):\nRuntimeError: CUDA error\n'
      failBootWith(stderr)

      const res = await handleLaunch(ctxFor('dll-survived'))

      expect(res.message).toBe(`Process exited with code 1\n\n${stderr.trim()}`)
    })

    it('leaves the message alone when the runtime check fails', async () => {
      setArgs()
      vcRuntime.auditThrows = true
      failBootWith(C10_NOT_FOUND)

      const res = await handleLaunch(ctxFor('dll-audit-throws'))

      expect(res.message).toBe(`Process exited with code 1\n\n${C10_NOT_FOUND.trim()}`)
    })

    it('keeps the hint on an access-violation exit', async () => {
      setArgs()
      vcRuntime.missing = ['vcruntime140.dll']
      failBootWith('Fatal Python error: Segmentation fault\n', 0xc0000005)

      const res = await handleLaunch(ctxFor('dll-access-violation'))

      expect(res.message).toBe(
        'Process exited with code 3221225477 / 0xC0000005 (memory access violation — usually a ' +
          `faulty or missing native library)${HINT}\n\nFatal Python error: Segmentation fault`
      )
    })

    it('adds no DLL hint to a native crash code that is not an access violation', async () => {
      setArgs()
      vcRuntime.missing = ['vcruntime140.dll']
      failBootWith(C10_NOT_FOUND, 0xc0000409)

      const res = await handleLaunch(ctxFor('dll-stack-overrun'))

      expect(res.message).toBe(
        `Process exited with code 3221226505 / 0xC0000409\n\n${C10_NOT_FOUND.trim()}`
      )
    })
  })

  describe('an asset database from a newer ComfyUI', () => {
    const NEWER_DB =
      'INFO  [alembic.runtime.migration] Context impl SQLiteImpl.\n' +
      "Failed to initialize database: Can't locate revision identified by '0009_created_at_from_mtime'\n" +
      'The --enable-assets flag requires a working database connection.\n'
    let spawnArgs: string[][] = []

    beforeEach(() => {
      setArgs()
      launchHarness.commits = {
        head: 'e'.repeat(40),
        ancestry: new Map([[ASSETS_MIN_CORE_COMMIT, true]])
      }
      spawnArgs = []
      launchHarness.spawn = (_cmd, args) => {
        spawnArgs.push([...(args as string[])])
        const child = fakeChild()
        children.push(child)
        return child
      }
    })

    afterEach(() => {
      launchHarness.commits = null
    })

    const attempts = (...stderr: string[]): void => {
      let attempt = 0
      launchHarness.waitForPort = async () => {
        const text = stderr[attempt++]
        if (text === undefined) return
        const child = children.at(-1)!
        child.stderr.emit('data', Buffer.from(text))
        child.emit('close', 1, null)
        return new Promise<void>(() => {})
      }
    }

    it("starts without Desktop's --enable-assets and says why", async () => {
      attempts(NEWER_DB)
      const id = 'assets-newer-db'

      const output: string[] = []
      const send = (channel: string, data: { text?: string }): void => {
        if (channel === 'comfy-output') output.push(data.text ?? '')
      }

      const res = await handleLaunch({
        ...ctxFor(id),
        event: {
          sender: { isDestroyed: () => false, send }
        } as unknown as Electron.IpcMainInvokeEvent
      })

      expect(res.ok).toBe(true)
      expect(spawnArgs.map((args) => args.includes('--enable-assets'))).toEqual([true, false])
      expect(output.join('')).toContain(
        '[assets] --enable-assets withheld: the asset database is from a newer ComfyUI\n'
      )
      expect(eventsNamed('comfy.platform.comfyui.boot_started')).toEqual([
        expect.objectContaining({ assets_enabled: true, assets_retry_count: 0 }),
        expect.objectContaining({ assets_enabled: false, assets_retry_count: 1 })
      ])
      expect(eventsNamed('comfy.platform.comfyui.boot_completed')).toEqual([
        expect.objectContaining({ assets_enabled: false, assets_retry_count: 1 })
      ])
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([])
      const bootIds = [
        ...eventsNamed('comfy.platform.comfyui.boot_started'),
        ...eventsNamed('comfy.platform.comfyui.boot_completed')
      ].map((props) => props?.boot_id)
      expect(new Set(bootIds).size).toBe(1)
      expect(bootIds[0]).toEqual(expect.any(String))
    })

    it('retries once only', async () => {
      attempts(NEWER_DB, NEWER_DB)

      const res = await handleLaunch(ctxFor('assets-newer-db-twice'))

      expect(res.ok).toBe(false)
      expect(children).toHaveLength(2)
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({ retry_count: 1, assets_retry_count: 1 })
      ])
    })

    it("keeps the user's own --enable-assets and fails as before", async () => {
      setArgs('--enable-assets')
      attempts(NEWER_DB)

      const res = await handleLaunch(ctxFor('assets-newer-db-user-flag'))

      expect(res.ok).toBe(false)
      expect(children).toHaveLength(1)
      expect(res.message).toContain("Can't locate revision identified by")
    })

    it('does not retry on any other startup failure', async () => {
      attempts('Traceback (most recent call last):\nRuntimeError: CUDA error\n')

      const res = await handleLaunch(ctxFor('assets-newer-db-other-error'))

      expect(res.ok).toBe(false)
      expect(children).toHaveLength(1)
      expect(eventsNamed('comfy.platform.comfyui.boot_failed')).toEqual([
        expect.objectContaining({ assets_enabled: true, assets_retry_count: 0 })
      ])
    })

    it('does not retry while the failed process is still alive', async () => {
      launchHarness.killExits = false
      attempts(NEWER_DB)

      const res = await handleLaunch(ctxFor('assets-newer-db-kill-timeout'))

      expect(res.ok).toBe(false)
      expect(children).toHaveLength(1)
    })

    it('does not retry a boot that timed out without exiting', async () => {
      launchHarness.waitForPort = async () => {
        children.at(-1)!.stderr.emit('data', Buffer.from(NEWER_DB))
        throw new Error('Timed out waiting for port')
      }

      const res = await handleLaunch(ctxFor('assets-newer-db-timeout'))

      expect(res.ok).toBe(false)
      expect(children).toHaveLength(1)
    })
  })

  describe('stopped while it restarts for model folders a custom node added', () => {
    let modelsDir = ''

    beforeEach(() => {
      modelsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-folder-restart-'))
      fs.mkdirSync(path.join(installDir, 'ComfyUI', 'models'), { recursive: true })
      launchHarness.waitForPort = async () => {
        fs.mkdirSync(path.join(installDir, 'ComfyUI', 'models', 'node_added_models'), {
          recursive: true
        })
      }
      launchHarness.spawn = () => {
        const child = fakeChild()
        child.pid = 0
        children.push(child)
        return child
      }
    })

    afterEach(() => {
      launchHarness.killGate = null
      fs.rmSync(modelsDir, { recursive: true, force: true })
    })

    it.each([
      {
        by: "Home's Cancel",
        id: 'model-restart-home-cancel',
        stop: (id: string): Promise<void> => {
          _operationAborts.get(id)?.abort()
          return stopRunning(id)
        }
      },
      {
        by: 'quitting Desktop',
        id: 'model-restart-quit',
        stop: async (): Promise<void> => cancelAll()
      }
    ])(
      'leaves no ComfyUI running untracked when $by arrives while the first process stops',
      async ({ id, stop }) => {
        const killed: unknown[] = []
        let releaseFirstKill = (): void => {}
        let firstKillHeld = (): void => {}
        const firstKillStarted = new Promise<void>((resolve) => (firstKillHeld = resolve))
        let firstKillGated = false
        launchHarness.killGate = (proc) => {
          killed.push(proc)
          if (proc !== children[0] || firstKillGated) return Promise.resolve()
          firstKillGated = true
          firstKillHeld()
          return new Promise<void>((resolve) => (releaseFirstKill = resolve))
        }
        const inst = {
          ...install(),
          useSharedModels: false,
          modelDirs: [modelsDir]
        } as unknown as InstallationRecord

        const launching = handleLaunch({ ...ctxFor(id), inst })
        await firstKillStarted
        await stop(id)
        releaseFirstKill()
        const res = await launching

        expect(
          children.filter((child) => !killed.includes(child)),
          'ComfyUI processes still running with nothing tracking them'
        ).toHaveLength(0)
        expect(_runningSessions.has(id)).toBe(false)
        expect(res).toMatchObject({ ok: false, cancelled: true })
      }
    )
  })
})

describe('isPortInUseOutput', () => {
  it.each([
    [
      'a current core',
      'Port 8188 is already in use on address 127.0.0.1. Please close the other application or use a different port with --port.'
    ],
    [
      'an older core on macOS or Linux',
      "OSError: [Errno 48] error while attempting to bind on address ('127.0.0.1', 8188): address already in use"
    ],
    [
      'an older core on Windows',
      "OSError: [Errno 10048] error while attempting to bind on address ('127.0.0.1', 8188): only one usage of each socket address (protocol/network address/port) is normally permitted"
    ],
    ['a Node server', 'Error: listen EADDRINUSE: 127.0.0.1:8188']
  ])('recognises the bind failure of %s', (_server, output) => {
    expect(isPortInUseOutput(output)).toBe(true)
  })

  it.each([
    ['a crash that mentions imports and memory in use', 'ImportError: viewport\nVRAM in use: 4 GB'],
    ['a normal start', 'To see the GUI go to: http://127.0.0.1:8188']
  ])('does not read %s as a taken port', (_case, output) => {
    expect(isPortInUseOutput(output)).toBe(false)
  })
})

describe('describePriorOutcome', () => {
  const base = {
    proof: 'desktop_record' as const,
    pid: 11944,
    port: 8188,
    ageMs: 1,
    waitMs: 1,
    blocked: null
  }
  it('names the survivors, not the dead child, in the log', () => {
    expect(
      describePriorOutcome({
        ...base,
        action: 'busy_left',
        exitedInTime: false,
        blocked: 'busy',
        queueUnknown: true,
        survivorPids: [555, 556]
      })
    ).toBe(
      "processes left by an earlier ComfyUI (pids 555, 556, proof desktop_record): left running: they do not answer on this installation's port, so whether they are working cannot be asked; launch refused (unknown)"
    )
    expect(
      describePriorOutcome({
        ...base,
        action: 'terminated',
        exitedInTime: true,
        lingering: 2,
        survivorPids: [555, 556]
      })
    ).toBe(
      'processes left by an earlier ComfyUI (pids 555, 556, proof desktop_record): stopped, and they exited'
    )
  })

  it.each([
    [{ action: 'terminated', exitedInTime: true }, 'stopped, and it exited'],
    [
      { action: 'terminated', exitedInTime: false, blocked: 'stuck' },
      'stopped, but it did not exit; launch refused (stuck)'
    ],
    [
      { action: 'left', exitedInTime: false, blocked: 'unverified' },
      'left running: not proven to be ours; launch refused (unverified)'
    ],
    [{ action: 'waited', exitedInTime: true }, 'it exited on its own'],
    [
      { action: 'busy_left', exitedInTime: false, blocked: 'busy', queueUnknown: true },
      'left running: it did not answer whether it is working on a prompt; launch refused (unknown)'
    ],
    [
      { action: 'terminated', exitedInTime: true, lingering: 2 },
      'stopped, and it exited; 2 surviving subprocess(es) stopped'
    ]
  ] as const)('%o', (outcome, text) => {
    expect(describePriorOutcome({ ...base, ...outcome })).toBe(
      `earlier ComfyUI (pid 11944, port 8188, proof desktop_record): ${text}`
    )
  })
})

describe('describeLockHolder', () => {
  it('names what the probe found', () => {
    expect(
      describeLockHolder({
        pid: 13708,
        source: 'restart_manager',
        sameInstall: true,
        name: 'python',
        runsMainPy: true,
        ageS: 192,
        startedMs: null,
        startToken: 'tok-13708'
      })
    ).toBe(
      'holder pid 13708, source restart_manager, same install true, name python, runs main.py true, running 192s'
    )
  })

  it('says so when nothing was found', () => {
    expect(describeLockHolder(null)).toBe('holder not identified')
  })
})
