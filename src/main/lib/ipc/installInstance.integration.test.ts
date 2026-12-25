import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clipboard } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'
import { execFileSync } from 'child_process'
import type { ChildProcess } from 'child_process'
import type { Readable } from 'stream'
import type * as ChildProcessModule from 'child_process'
import type * as DownloadModule from '../download'
import type * as ReleasesModule from '../comfyui-releases'
import type * as SnapshotsModule from '../snapshots'
import type * as MigrationModule from '../standaloneMigration'
import type * as AppLogModule from '../appLog'
import type * as CnrModule from '../cnr'
import type { DownloadProgress } from '../download'
import { translateMessage } from '../localeTestHelper'
import { FAILED_THEN_INSTALLED_CUSTOM_NODES } from '../../sources/standalone/__fixtures__/failedThenInstalledCustomNodes'
import type { ExtractProgress } from '../extract'
import type { InstallationRecord } from '../../installations'

const BUNDLED_TAG = 'v0.3.48'
const NEWEST_STABLE_TAG = 'v0.3.50'
const ARCHIVE = 'comfyui-standalone-test.tar.gz'
const ARCHIVE_BYTES = 3 * 1048576

const h = vi.hoisted(() => ({
  handle: vi.fn(),
  records: new Map<string, Record<string, unknown>>(),
  cacheDir: '',
  bundleDir: '',
  masterSha: '',
  updateScriptExitCode: 0,
  updateScriptRuns: [] as string[][],
  restoredSnapshots: [] as string[],
  settings: new Map<string, unknown>(),
  logDir: '',
  unreachableRegistryNodes: new Set<string>()
}))

vi.mock('../cnr', async (importOriginal) => ({
  ...(await importOriginal<typeof CnrModule>()),
  installCnrNode: vi.fn(async (nodeId: string, _version: unknown, customNodesDir: string) => {
    if (h.unreachableRegistryNodes.has(nodeId)) {
      throw new Error(`Failed to get install info for ${nodeId}@latest`)
    }
    fs.mkdirSync(path.join(customNodesDir, nodeId), { recursive: true })
    fs.writeFileSync(path.join(customNodesDir, nodeId, '__init__.py'), '')
    return ['__init__.py']
  })
}))

vi.mock('../appLog', async (importOriginal) => ({
  ...(await importOriginal<typeof AppLogModule>()),
  getAppLogDir: () => h.logDir
}))

vi.mock('../../popups/systemModal', () => ({
  hasSystemModal: vi.fn(() => false),
  openSystemModalAsync: vi.fn(async () => false)
}))

vi.mock('electron', () => ({
  clipboard: { writeText: vi.fn() },
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: h.handle, on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  session: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../i18n', async () => {
  const { lookupEnMessage } = await import('../localeTestHelper')
  return {
    t: (key: string, params?: Record<string, string | number>) =>
      lookupEnMessage(key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? '')),
    init: vi.fn(),
    getMessages: () => ({}),
    getLocale: () => 'en',
    getAvailableLocales: () => []
  }
})

vi.mock('../../settings', () => ({
  get: vi.fn((key: string): unknown => {
    if (key === 'cacheDir') return h.cacheDir
    if (key === 'maxCachedDownloads') return 5
    if (key === 'autoLaunchOnStartup') return h.settings.get(key) ?? 'none'
    return h.settings.get(key)
  }),
  set: vi.fn((key: string, value: unknown) => {
    h.settings.set(key, value)
  }),
  getTrackedSettingsTelemetryProperties: vi.fn(() => ({})),
  AUTO_LAUNCH_NONE: 'none',
  AUTO_LAUNCH_LAST: 'last',
  getAll: vi.fn(() => ({})),
  getMirrorConfig: vi.fn(() => ({ pypiMirror: undefined, useChineseMirrors: false })),
  defaults: { modelsDirs: ['/unused'], inputDir: '/unused', outputDir: '/unused' }
}))

vi.mock('../../installations', () => ({
  installationEvents: new EventEmitter(),
  CLOUD_SOURCE_ID: 'cloud',
  list: vi.fn(async () => Array.from(h.records.values())),
  listForCleanup: vi.fn(async () => Array.from(h.records.values())),
  get: vi.fn(async (id: string) => h.records.get(id) ?? null),
  update: vi.fn(async (id: string, data: Record<string, unknown>) => {
    const current = h.records.get(id)
    if (!current) return null
    const next = { ...current, ...data }
    h.records.set(id, next)
    return next
  }),
  remove: vi.fn(async (id: string) => {
    h.records.delete(id)
  })
}))

vi.mock('../download', async (importOriginal) => ({
  ...(await importOriginal<typeof DownloadModule>()),
  download: vi.fn(
    async (_url: string, dest: string, onProgress: ((p: DownloadProgress) => void) | null) => {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, 'archive bytes')
      onProgress?.({
        percent: 100,
        receivedBytes: 3 * 1048576,
        receivedMB: '3',
        totalMB: '3',
        speedMBs: 3,
        elapsedSecs: 1,
        etaSecs: 0
      })
      return dest
    }
  )
}))

vi.mock('../extract', () => ({
  extractNested: vi.fn(
    async (_archive: string, dest: string, onProgress?: ((p: ExtractProgress) => void) | null) => {
      onProgress?.({ percent: 50, elapsedSecs: 1, etaSecs: 1 })
      fs.cpSync(h.bundleDir, dest, { recursive: true })
      onProgress?.({ percent: 100, elapsedSecs: 2, etaSecs: 0 })
    }
  )
}))

vi.mock('../comfyui-releases', async (importOriginal) => ({
  ...(await importOriginal<typeof ReleasesModule>()),
  fetchLatestRelease: vi.fn(async (channel: string) =>
    channel === 'latest'
      ? { tag_name: h.masterSha.slice(0, 7), commitSha: h.masterSha }
      : { tag_name: 'v0.3.50' }
  )
}))

vi.mock('../snapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof SnapshotsModule>()),
  saveSnapshot: vi.fn(async (_installPath: string, _installation: unknown, trigger: string) => {
    return `${trigger}-snapshot.json`
  }),
  getSnapshotCount: vi.fn(async () => 1),
  deduplicatePreUpdateSnapshot: vi.fn(async () => false)
}))

vi.mock('../standaloneMigration', async (importOriginal) => ({
  ...(await importOriginal<typeof MigrationModule>()),
  restoreSnapshotIntoInstallation: vi.fn(
    async (
      _entry: unknown,
      stagedFile: string,
      _owned: boolean,
      tools: { sendProgress: (phase: string, detail: Record<string, unknown>) => void }
    ) => {
      h.restoredSnapshots.push(stagedFile)
      tools.sendProgress('restore-nodes', { percent: 100, status: 'Nodes restored' })
      tools.sendProgress('restore-pip', { percent: 100, status: 'Packages restored' })
    }
  )
}))

vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  const toolName = (command: string): string => path.basename(command).replace(/\.exe$/, '')

  const sitePackagesOf = (envRoot: string): string =>
    process.platform === 'win32'
      ? path.join(envRoot, 'Lib', 'site-packages')
      : path.join(envRoot, 'lib', 'python3.13', 'site-packages')

  const createVenv = (venvPath: string): void => {
    fs.mkdirSync(sitePackagesOf(venvPath), { recursive: true })
    const python =
      process.platform === 'win32'
        ? path.join(venvPath, 'Scripts', 'python.exe')
        : path.join(venvPath, 'bin', 'python3')
    fs.mkdirSync(path.dirname(python), { recursive: true })
    fs.writeFileSync(python, '')
  }

  const stream = (chunks: string[]): Readable => {
    const readable = new EventEmitter() as Readable
    process.nextTick(() => {
      for (const chunk of chunks) readable.emit('data', Buffer.from(chunk))
    })
    return readable
  }

  const finishedProcess = (stdout: string[], exitCode: number): ChildProcess => {
    const proc = new EventEmitter() as ChildProcess
    proc.stdout = stream(stdout)
    proc.stderr = stream([])
    proc.kill = () => true
    process.nextTick(() => process.nextTick(() => proc.emit('close', exitCode, null)))
    return proc
  }

  const git = (cwd: string, ...args: string[]): string =>
    actual.execFileSync('git', args, { cwd, stdio: 'pipe', windowsHide: true }).toString().trim()

  const runUpdateScript = (args: string[]): ChildProcess => {
    h.updateScriptRuns.push(args)
    const comfyuiDir = args[2]!
    if (h.updateScriptExitCode !== 0) {
      return finishedProcess(
        ['Fetching from origin...\n', '[ERROR] Failed to fetch from origin.\n'],
        h.updateScriptExitCode
      )
    }
    const tagFlag = args.indexOf('--tag')
    const target =
      tagFlag >= 0 ? args[tagFlag + 1]! : args.includes('--stable') ? 'v0.3.50' : 'master'
    const before = git(comfyuiDir, 'rev-parse', 'HEAD')
    git(comfyuiDir, 'checkout', '--detach', target)
    const after = git(comfyuiDir, 'rev-parse', 'HEAD')
    return finishedProcess(
      [
        `[PRE_UPDATE_HEAD] ${before}\n`,
        'Fetching from origin...\n',
        target === 'master' ? 'Resetting to origin/master…\n' : `Checking out tag: ${target}\n`,
        `[WRITING_TARGET] ${target}\n`,
        ...(target === 'master' ? [] : [`[CHECKED_OUT_TAG] ${target}\n`]),
        `[POST_UPDATE_HEAD] ${after}\n`,
        'Done!\n'
      ],
      0
    )
  }

  return {
    ...actual,
    execFile: vi.fn((...call: unknown[]) => {
      const [command, args] = call as [string, string[]]
      const done = call[call.length - 1] as (err: Error | null, out: string, err2: string) => void
      const tool = toolName(command)
      if (tool === 'uv' && args[0] === 'venv') {
        createVenv(args[3]!)
        process.nextTick(() => done(null, '', ''))
        return new EventEmitter() as ChildProcess
      }
      if (tool === 'xattr' || tool === 'codesign') {
        process.nextTick(() => done(null, '', ''))
        return new EventEmitter() as ChildProcess
      }
      return (actual.execFile as (...a: unknown[]) => ChildProcess)(...call)
    }),
    spawn: vi.fn((command: string, args?: readonly string[], options?: object) => {
      const tool = toolName(command)
      if (tool === 'python3' || tool === 'python') return runUpdateScript([...(args ?? [])])
      if (tool === 'uv') {
        return finishedProcess(
          ['Resolved 12 packages in 31ms\n', 'Installed 2 packages in 8ms\n'],
          0
        )
      }
      return actual.spawn(command, args as string[], options as Parameters<typeof actual.spawn>[2])
    })
  }
})

import { registerInstallationHandlers } from './registerInstallationHandlers'
import { comfyWindows, type ComfyWindowEntry } from '../../host/registry'
import { hasSystemModal, openSystemModalAsync } from '../../popups/systemModal'
import { _operationAborts } from './shared'
import { download } from '../download'
import { restoreSnapshotIntoInstallation } from '../standaloneMigration'
import * as installations from '../../installations'
import { getLogsBuffer } from '../logsBroadcast'
import { clearVersionCache } from '../version-resolve'
import { standalone } from '../../sources/standalone'
import { getVenvDir } from '../../sources/standalone/envPaths'
import { readInstallFailure, saveInstallFailure } from '../installFailureRecord'
import { INSTALL_MARKER_FILE } from '../installMarker'

interface ProgressEvent {
  installationId: string
  phase: string
  percent?: number
  status?: string
  steps?: { phase: string; label: string }[]
}

type InstallHandler = (
  event: { sender: Electron.WebContents },
  installationId: string,
  express?: boolean
) => Promise<{ ok: boolean; message?: string }>

function gitAvailable(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore', windowsHide: true })
    return true
  } catch {
    return false
  }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c',
      'user.email=test@example.com',
      '-c',
      'user.name=Test',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'tag.gpgsign=false',
      ...args
    ],
    { cwd, stdio: 'pipe', windowsHide: true }
  )
    .toString()
    .trim()
}

function sitePackagesOf(envRoot: string): string {
  return process.platform === 'win32'
    ? path.join(envRoot, 'Lib', 'site-packages')
    : path.join(envRoot, 'lib', 'python3.13', 'site-packages')
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
}

function buildBundle(root: string): void {
  const bundle = path.join(root, 'bundle')
  const env = path.join(bundle, 'standalone-env')
  const binDir = process.platform === 'win32' ? env : path.join(env, 'bin')
  writeFile(path.join(binDir, process.platform === 'win32' ? 'python.exe' : 'python3'), '')
  writeFile(path.join(binDir, process.platform === 'win32' ? 'uv.exe' : 'uv'), '')
  const sitePackages = sitePackagesOf(env)
  writeFile(path.join(sitePackages, 'torch', '__init__.py'), 'torch\n')
  writeFile(path.join(sitePackages, 'torch', '_C.so'), 'not a real binary\n')
  writeFile(path.join(sitePackages, 'nvidia', 'cudnn.py'), 'cudnn\n')
  writeFile(path.join(sitePackages, 'requests', '__init__.py'), 'requests\n')

  const comfyui = path.join(bundle, 'ComfyUI')
  fs.mkdirSync(comfyui, { recursive: true })
  git(comfyui, 'init')
  git(comfyui, 'symbolic-ref', 'HEAD', 'refs/heads/master')
  writeFile(path.join(comfyui, 'main.py'), 'print("ComfyUI")\n')
  writeFile(path.join(comfyui, 'requirements.txt'), 'torch\ncomfyui-frontend-package==1.0.0\n')
  git(comfyui, 'add', '.')
  git(comfyui, 'commit', '-m', 'release 0.3.48')
  git(comfyui, 'tag', BUNDLED_TAG)
  writeFile(path.join(comfyui, 'requirements.txt'), 'torch\ncomfyui-frontend-package==1.2.0\n')
  git(comfyui, 'add', '.')
  git(comfyui, 'commit', '-m', 'release 0.3.50')
  git(comfyui, 'tag', NEWEST_STABLE_TAG)
  writeFile(path.join(comfyui, 'nightly.py'), 'nightly = True\n')
  git(comfyui, 'add', '.')
  git(comfyui, 'commit', '-m', 'work after the release')
  h.masterSha = git(comfyui, 'rev-parse', 'HEAD')

  const origin = path.join(root, 'origin.git')
  git(root, 'clone', '--bare', comfyui, origin)
  git(comfyui, 'remote', 'add', 'origin', origin)
  git(comfyui, 'checkout', '--detach', BUNDLED_TAG)
  h.bundleDir = bundle
}

function standaloneRecord(
  id: string,
  installPath: string,
  pick: { release: 'stable' | 'latest' | 'v0.3.48-env1'; comfyVersion?: string }
): Record<string, unknown> {
  const variant = 'test-cpu'
  const url = `https://downloads.example.com/${ARCHIVE}`
  const data = standalone.buildInstallation({
    release: { value: pick.release, label: pick.release },
    ...(pick.comfyVersion
      ? { comfyVersion: { value: pick.comfyVersion, label: pick.comfyVersion } }
      : {}),
    variant: {
      value: variant,
      label: variant,
      data: {
        variantId: variant,
        manifest: { id: variant, comfyui_ref: '0.3.48', python_version: '3.13.12' },
        downloadUrl: url,
        downloadFiles: [{ url, filename: ARCHIVE, size: ARCHIVE_BYTES }],
        r2Release: {
          tag: 'v0.3.48-env1',
          comfyui_version: '0.3.48',
          comfyui_commit: 'abc123',
          build: 1,
          date: '2026-11-01T00:00:00Z',
          file: ARCHIVE,
          size: ARCHIVE_BYTES,
          python_version: '3.13.12',
          torch_version: '2.7.1'
        }
      }
    }
  })
  return {
    id,
    name: 'ComfyUI',
    sourceId: 'standalone',
    installPath,
    status: 'installing',
    createdAt: new Date(0).toISOString(),
    ...data
  }
}

let installCount = 0

describe.skipIf(!gitAvailable())('installing a standalone build', () => {
  let root: string
  let installId: string
  let installPath: string
  let sent: { channel: string; payload: Record<string, unknown> }[]
  let sender: Electron.WebContents

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'install-journey-')))
    installId = `build-${++installCount}`
    installPath = path.join(root, 'ComfyUI Build')
    h.cacheDir = path.join(root, 'cache')
    h.records.clear()
    h.updateScriptExitCode = 0
    h.updateScriptRuns = []
    h.restoredSnapshots = []
    h.settings.clear()
    h.unreachableRegistryNodes.clear()
    h.logDir = path.join(root, 'logs')
    buildBundle(root)
    clearVersionCache()
    sent = []
    sender = {
      isDestroyed: () => false,
      send: (channel: string, payload: Record<string, unknown>) => {
        sent.push({ channel, payload })
      }
    } as unknown as Electron.WebContents
    h.handle.mockClear()
    registerInstallationHandlers()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    fs.rmSync(root, { recursive: true, force: true })
  })

  function picked(pick: Parameters<typeof standaloneRecord>[2]): Record<string, unknown> {
    return standaloneRecord(installId, installPath, pick)
  }

  async function install(
    record: Record<string, unknown>
  ): Promise<{ ok: boolean; message?: string }> {
    h.records.set(installId, record)
    const registered = h.handle.mock.calls.find(([channel]) => channel === 'install-instance')
    expect(registered, 'install-instance is registered').toBeDefined()
    return (registered![1] as InstallHandler)({ sender }, installId)
  }

  function progressEvents(): ProgressEvent[] {
    return sent
      .filter((message) => message.channel === 'install-progress')
      .map((message) => message.payload as unknown as ProgressEvent)
  }

  function stepList(): { phase: string; label: string }[] {
    const lists = progressEvents().filter((event) => event.phase === 'steps')
    expect(lists, 'the step list is sent once').toHaveLength(1)
    return lists[0]!.steps!
  }

  function reportedPhases(): string[] {
    return [
      ...new Set(
        progressEvents()
          .map((event) => event.phase)
          .filter((phase) => phase !== 'steps' && phase !== 'done')
      )
    ]
  }

  function statusesOf(phase: string): string[] {
    return progressEvents()
      .filter((event) => event.phase === phase)
      .map((event) => event.status ?? '')
  }

  function log(): string {
    return sent
      .filter((message) => message.channel === 'comfy-output')
      .map((message) => message.payload.text as string)
      .join('')
  }

  function record(): InstallationRecord {
    return h.records.get(installId) as unknown as InstallationRecord
  }

  async function tryAgain(): Promise<{ ok: boolean; message?: string }> {
    const registered = h.handle.mock.calls.find(([channel]) => channel === 'reinstall-build')
    expect(registered, 'reinstall-build is registered').toBeDefined()
    return (registered![1] as InstallHandler)({ sender }, installId)
  }

  function setAsideFolders(): string[] {
    return fs.readdirSync(root).filter((name) => /^ComfyUI Build\.failed-\d+$/.test(name))
  }

  describe('trying a failed install again', () => {
    const firstAttempt = (): string => path.join(installPath, 'first-attempt.txt')

    afterEach(() => {
      if (vi.isMockFunction(fs.promises.rename)) vi.mocked(fs.promises.rename).mockRestore()
    })

    async function failFirstInstall(): Promise<void> {
      vi.mocked(download).mockRejectedValueOnce(new Error('read ECONNRESET'))
      const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))
      expect(result.ok).toBe(false)
      expect(record().status).toBe('failed')
      fs.writeFileSync(firstAttempt(), 'left by the first attempt\n')
    }

    async function offersDelete(): Promise<boolean> {
      const handler = h.handle.mock.calls.find(
        ([channel]) => channel === 'get-list-actions'
      )![1] as (event: unknown, id: string) => Promise<Array<{ id: string }>>
      return (await handler({}, installId)).some((action) => action.id === 'delete')
    }

    it('preserves a previous build added inside a failed install', async () => {
      await failFirstInstall()
      const previous = path.join(installPath, 'previous')
      fs.mkdirSync(previous)
      fs.writeFileSync(path.join(previous, INSTALL_MARKER_FILE), 'tracked')
      h.records.set('previous', {
        ...record(),
        id: 'previous',
        status: 'installed',
        installPath: previous
      })

      expect(await offersDelete()).toBe(false)
      expect(await tryAgain()).toMatchObject({ ok: false })
      expect(fs.existsSync(path.join(previous, INSTALL_MARKER_FILE))).toBe(true)
      expect(fs.existsSync(firstAttempt())).toBe(true)
    })

    it('offers deletion only while Desktop owns the failed fresh install', async () => {
      await failFirstInstall()
      expect(await offersDelete()).toBe(true)
      const failed = record()
      h.records.set(installId, { ...failed, installedOnce: true })
      expect(await offersDelete()).toBe(false)
      h.records.set(installId, { ...failed, adopted: true })
      expect(await offersDelete()).toBe(false)
      h.records.set(installId, { ...failed })
      fs.writeFileSync(path.join(installPath, INSTALL_MARKER_FILE), 'tracked')
      expect(await offersDelete()).toBe(false)
      fs.rmSync(path.join(installPath, INSTALL_MARKER_FILE))
      expect(await offersDelete()).toBe(false)
    })

    it('keeps the old settings menu from offering an unverified uninstall', async () => {
      await failFirstInstall()
      const getDetails = h.handle.mock.calls.find(
        ([channel]) => channel === 'get-detail-sections'
      )![1] as (event: unknown, id: string) => Promise<Array<{ actions?: Array<{ id: string }> }>>
      const sections = await getDetails({}, installId)
      const ids = sections.flatMap((section) => section.actions?.map((action) => action.id) ?? [])
      expect(ids).toContain('remove')
      expect(ids).not.toContain('delete')
    })

    it('saves why a fresh install failed, with the step and the log', async () => {
      await failFirstInstall()

      const saved = readInstallFailure(installId)
      expect(saved?.message).toContain('ECONNRESET')
      expect(saved?.failedPhase).toBe('download')
      expect(saved?.steps.map((step) => step.phase)).toEqual(stepList().map((step) => step.phase))
    })

    it('installs again from an empty folder and removes the first attempt', async () => {
      await failFirstInstall()

      expect(await tryAgain()).toEqual({ ok: true })

      expect(record().status).toBe('installed')
      expect(record().installedOnce, 'the build is known to have installed').toBe(true)
      expect(fs.existsSync(firstAttempt())).toBe(false)
      expect(fs.existsSync(path.join(installPath, 'ComfyUI', 'main.py'))).toBe(true)
      expect(readInstallFailure(installId), 'a working build has no saved failure').toBeNull()
      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
    })

    it('keeps the retry as the failed build when trying again fails too', async () => {
      await failFirstInstall()
      vi.mocked(download).mockRejectedValueOnce(new Error('ENOSPC: no space left on device'))

      const result = await tryAgain()

      expect(result.ok).toBe(false)
      expect(record().status).toBe('failed')
      expect(fs.existsSync(firstAttempt()), 'the first attempt is not put back').toBe(false)
      expect(fs.readFileSync(path.join(installPath, INSTALL_MARKER_FILE), 'utf-8')).toBe(installId)
      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
      expect(readInstallFailure(installId)?.message, 'it shows the latest attempt').toContain(
        'ENOSPC'
      )
    })

    it('can be tried again after a retry that failed', async () => {
      await failFirstInstall()
      vi.mocked(download).mockRejectedValueOnce(new Error('ENOSPC: no space left on device'))
      await tryAgain()

      expect(await tryAgain()).toEqual({ ok: true })

      expect(record().status).toBe('installed')
      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
    })

    it('keeps the build in the list as failed when the retry is cancelled', async () => {
      await failFirstInstall()
      vi.mocked(download).mockImplementationOnce(async () => {
        _operationAborts.get(installId)!.abort()
        throw new Error('The download was cancelled')
      })

      const result = await tryAgain()

      expect(result).toEqual({ ok: false, cancelled: true })
      expect(h.records.has(installId), 'the build stays in the list').toBe(true)
      expect(record().status).toBe('failed')
      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
      expect(readInstallFailure(installId)?.message, 'Try again is still offered').toContain(
        'ECONNRESET'
      )
    })

    it('counts a retry as a new install even when the first attempt saved its version', async () => {
      await failFirstInstall()
      h.records.set(installId, {
        ...record(),
        comfyVersion: { baseTag: BUNDLED_TAG, commitsAhead: 0 },
        lastSnapshot: 'install-snapshot.json',
        snapshotCount: 1
      })

      expect(await tryAgain()).toEqual({ ok: true })

      expect(h.settings.get('autoLaunchOnStartup'), 'first-build Auto start still runs').toBe(
        installId
      )
    })

    it('refuses a build whose failure was not a fresh install, and touches nothing', async () => {
      fs.mkdirSync(installPath, { recursive: true })
      fs.writeFileSync(path.join(installPath, INSTALL_MARKER_FILE), installId)
      fs.writeFileSync(path.join(installPath, 'custom-node.py'), 'user work\n')
      h.records.set(installId, {
        ...picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }),
        status: 'failed'
      })
      vi.mocked(download).mockClear()

      const result = await tryAgain()

      expect(result.ok).toBe(false)
      expect(fs.readFileSync(path.join(installPath, 'custom-node.py'), 'utf-8')).toBe('user work\n')
      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
      expect(vi.mocked(download)).not.toHaveBeenCalled()
    })

    it('refuses a build that is not marked failed, even with a saved failure', async () => {
      h.records.set(installId, {
        ...picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }),
        status: 'installed'
      })
      saveInstallFailure(installId, {
        message: 'old',
        steps: [],
        failedPhase: null,
        log: '',
        at: 0
      })
      vi.mocked(download).mockClear()

      expect((await tryAgain()).ok).toBe(false)
      expect(vi.mocked(download)).not.toHaveBeenCalled()
    })

    it('refuses a failed build that installed once, even with a saved failure', async () => {
      fs.mkdirSync(installPath, { recursive: true })
      fs.writeFileSync(path.join(installPath, INSTALL_MARKER_FILE), installId)
      fs.writeFileSync(path.join(installPath, 'custom-node.py'), 'user work\n')
      h.records.set(installId, {
        ...picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }),
        status: 'failed',
        installedOnce: true
      })
      saveInstallFailure(installId, {
        message: 'left over from before the build worked',
        steps: [],
        failedPhase: null,
        log: '',
        at: 0
      })
      vi.mocked(download).mockClear()

      const result = await tryAgain()

      expect(result.ok).toBe(false)
      expect(fs.readFileSync(path.join(installPath, 'custom-node.py'), 'utf-8')).toBe('user work\n')
      expect(setAsideFolders()).toEqual([])
      expect(vi.mocked(download)).not.toHaveBeenCalled()
    })

    it('refuses to move a folder this build did not create', async () => {
      await failFirstInstall()
      fs.writeFileSync(path.join(installPath, INSTALL_MARKER_FILE), 'someone-else')

      const result = await tryAgain()

      expect(result.ok).toBe(false)
      expect(result.message).toBe(
        translateMessage('en', 'errors.retryInstallFolderNotOwned', { path: installPath })
      )
      expect(result.message).toContain(installPath)
      expect(fs.existsSync(firstAttempt())).toBe(true)
      expect(record().status).toBe('failed')
    })

    it('keeps everything when the failed install cannot be moved out of the way', async () => {
      await failFirstInstall()
      vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(
        Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' })
      )

      const result = await tryAgain()

      expect(result.ok).toBe(false)
      expect(result.message).toContain('EXDEV')
      expect(fs.existsSync(firstAttempt())).toBe(true)
      expect(record().status).toBe('failed')
      expect(readInstallFailure(installId)?.message).toContain('ECONNRESET')
    })

    it('refuses a second Try again while the first is still moving the old attempt aside', async () => {
      await failFirstInstall()
      vi.mocked(download).mockRejectedValueOnce(new Error('read ECONNRESET'))
      let second: { ok: boolean; message?: string } | undefined
      const rename = fs.promises.rename.bind(fs.promises)
      vi.spyOn(fs.promises, 'rename').mockImplementationOnce(async (from, to) => {
        second = await tryAgain()
        return rename(from, to)
      })

      await tryAgain()

      expect(second?.ok).toBe(false)
      expect(second?.message, 'the busy build refused it').toContain(
        'Another operation is already running'
      )
    })

    it('refuses a second Try again while the retry is installing', async () => {
      await failFirstInstall()
      let second: { ok: boolean; message?: string } | undefined
      vi.mocked(download).mockImplementationOnce(async () => {
        second = await tryAgain()
        throw new Error('read ECONNRESET')
      })

      await tryAgain()

      expect(second?.ok).toBe(false)
    })

    it('frees the build as soon as the retry has installed', async () => {
      await failFirstInstall()
      const settings = vi.mocked(await import('../../settings'))
      const saveSetting = settings.set.getMockImplementation()!
      let busyOnceInstalled: boolean | undefined
      settings.set.mockImplementation((key, value) => {
        if (key === 'autoLaunchOnStartup') busyOnceInstalled = _operationAborts.has(installId)
        saveSetting(key, value)
      })

      let result: { ok: boolean }
      try {
        result = await tryAgain()
      } finally {
        settings.set.mockImplementation(saveSetting)
      }

      expect(result).toEqual({ ok: true })
      expect(busyOnceInstalled).toBe(false)
    })

    it('keeps the build busy from moving the first attempt aside until the retry ends', async () => {
      await failFirstInstall()
      const busy: Record<string, boolean> = {}
      const rename = fs.promises.rename.bind(fs.promises)
      vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
        if (String(to).includes('.failed-')) busy.movingAside = _operationAborts.has(installId)
        return rename(from, to)
      })
      vi.mocked(download).mockImplementationOnce(async () => {
        busy.installing = _operationAborts.has(installId)
        throw new Error('read ECONNRESET')
      })

      await tryAgain()

      expect(busy).toEqual({ movingAside: true, installing: true })
      expect(_operationAborts.has(installId), 'free again afterwards').toBe(false)
    })

    it('clears an earlier attempt left behind before trying again', async () => {
      await failFirstInstall()
      const earlier = path.join(root, 'ComfyUI Build.failed-1')
      fs.mkdirSync(earlier)
      fs.writeFileSync(path.join(earlier, INSTALL_MARKER_FILE), installId)
      vi.mocked(download).mockRejectedValueOnce(new Error('read ECONNRESET'))

      await tryAgain()

      await vi.waitFor(() => expect(setAsideFolders()).toEqual([]))
    })

    it('saves the failure when the build folder cannot be created', async () => {
      const blocker = path.join(root, 'not-a-folder')
      fs.writeFileSync(blocker, '')
      installPath = path.join(blocker, 'ComfyUI Build')

      const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

      expect(result.ok).toBe(false)
      expect(record().status).toBe('failed')
      expect(readInstallFailure(installId)).not.toBeNull()
    })
  })

  describe('installing the chosen custom nodes', () => {
    const scenario = FAILED_THEN_INSTALLED_CUSTOM_NODES
    const chosen = scenario.choices

    function customNodeProgress(): Record<string, unknown>[] {
      return progressEvents()
        .filter((event) => event.phase.startsWith('custom-node:'))
        .map(({ installationId: _id, ...event }) => event)
    }

    it('fails the install with every failed node, kept on the build, when one failed before one installed', async () => {
      for (const nodeId of scenario.unreachableRegistryNodes) h.unreachableRegistryNodes.add(nodeId)

      const result = await install({
        ...picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }),
        customNodes: chosen
      })

      expect(result, 'the progress screen only shows a message on a failed result').toEqual(
        scenario.result
      )
      expect(stepList()).toEqual(expect.arrayContaining([...scenario.steps]))
      expect(customNodeProgress()).toEqual(scenario.progress)
      expect(
        progressEvents().some((event) => event.phase === 'done'),
        'the steps are not marked done'
      ).toBe(false)
      expect(record().status, 'ComfyUI itself stays usable').toBe('installed')
      expect(fs.existsSync(path.join(installPath, 'ComfyUI', 'custom_nodes', 'good-pack'))).toBe(
        true
      )
      expect(
        h.settings.get('autoLaunchOnStartup') ?? 'none',
        'the build does not start over the failure'
      ).toBe('none')
      expect(
        getLogsBuffer(installId).join(''),
        'the build’s saved log keeps the failure'
      ).toContain(scenario.result.message)
    })

    it('finishes without a message when every chosen node installs', async () => {
      const result = await install({
        ...picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }),
        customNodes: chosen
      })

      expect(result).toEqual({ ok: true })
    })
  })

  describe('Auto start after the first build installs', () => {
    const autoStart = (): unknown => h.settings.get('autoLaunchOnStartup') ?? 'none'
    const otherBuild = (id: string, sourceId: string): Record<string, unknown> => ({
      id,
      name: id,
      sourceId,
      installPath: path.join(root, id),
      status: 'installed',
      createdAt: new Date(0).toISOString()
    })

    describe('when the GPU setup can be retried', () => {
      const parent = { isDestroyed: vi.fn(() => false) }
      const theme = { bg: '#000000', text: '#ffffff' }
      const gpuSetupNotice = { torchVersion: '2.12.1+cu126', diskShortfallBytes: 1024 ** 3 + 1 }

      beforeEach(() => {
        vi.spyOn(standalone, 'postInstall').mockResolvedValue({ gpuSetupNotice })
        vi.mocked(clipboard.writeText).mockReset()
        vi.mocked(openSystemModalAsync).mockReset().mockResolvedValue(false)
        vi.mocked(hasSystemModal).mockReturnValue(false)
        parent.isDestroyed.mockReturnValue(false)
        comfyWindows.set(2, {
          window: { isDestroyed: () => false },
          panelView: { webContents: {} },
          lastTheme: theme
        } as unknown as ComfyWindowEntry)
        comfyWindows.set(1, {
          window: parent,
          panelView: { webContents: sender },
          lastTheme: theme
        } as unknown as ComfyWindowEntry)
      })

      afterEach(() => {
        comfyWindows.delete(1)
        comfyWindows.delete(2)
        vi.restoreAllMocks()
      })

      it('saves the build and awaits its own panel before returning a successful launch result', async () => {
        const answer = Promise.withResolvers<boolean>()
        const shown = Promise.withResolvers<void>()
        vi.mocked(openSystemModalAsync).mockImplementationOnce(() => {
          shown.resolve()
          return answer.promise
        })
        const pending = install(picked({ release: 'stable' }))
        expect(await Promise.race([pending, shown.promise])).toBeUndefined()
        expect(record()).toMatchObject({ status: 'installed', installedOnce: true })
        expect(record()).not.toHaveProperty('gpuSetupNotice')
        expect(autoStart()).toBe(installId)
        expect(_operationAborts.has(installId)).toBe(false)
        expect(openSystemModalAsync).toHaveBeenCalledWith({
          parent,
          spec: expect.objectContaining({
            title: 'GPU setup didn’t finish',
            message: expect.stringContaining('1.1 GB'),
            confirmLabel: 'Copy steps and continue',
            cancelLabel: 'Continue',
            secondaryLabel: 'Continue',
            theme
          })
        })
        expect(clipboard.writeText).not.toHaveBeenCalled()
        answer.resolve(true)
        expect(await pending).toEqual({ ok: true })
        expect(clipboard.writeText).toHaveBeenCalledOnce()
        const steps = vi.mocked(clipboard.writeText).mock.calls[0]![0]
        expect(steps).toContain('1.1 GB')
        expect(steps).toContain('Manage')
        expect(steps).toContain('Overview')
        expect(steps).toContain('Change PyTorch')
        expect(steps).toContain('CUDA 12.6')
        expect(steps).toContain('2.12.1+cu126')
        expect(steps).not.toContain(installPath)
      })

      it.each(['busy', 'missing', 'destroyed'])(
        'does not disturb another dialog or window when the panel is %s',
        async (state) => {
          if (state === 'busy') vi.mocked(hasSystemModal).mockReturnValue(true)
          if (state === 'missing') comfyWindows.delete(1)
          if (state === 'destroyed') parent.isDestroyed.mockReturnValue(true)
          expect(await install(picked({ release: 'stable' }))).toEqual({ ok: true })
          expect(openSystemModalAsync).not.toHaveBeenCalled()
          expect(clipboard.writeText).not.toHaveBeenCalled()
        }
      )

      it('skips the notice if the install is cancelled before handoff', async () => {
        vi.mocked(standalone.postInstall!).mockImplementationOnce(async () => {
          _operationAborts.get(installId)?.abort()
          return { gpuSetupNotice }
        })
        await install(picked({ release: 'stable' }))
        expect(openSystemModalAsync).not.toHaveBeenCalled()
        expect(clipboard.writeText).not.toHaveBeenCalled()
      })

      it.each(['dismissed', 'host closed', 'dialog error', 'clipboard error'])(
        'keeps success on %s',
        async (outcome) => {
          if (outcome === 'host closed') {
            vi.mocked(openSystemModalAsync).mockImplementationOnce(async () => {
              parent.isDestroyed.mockReturnValue(true)
              return true
            })
          }
          if (outcome === 'dialog error')
            vi.mocked(openSystemModalAsync).mockRejectedValueOnce(new Error('gone'))
          if (outcome === 'clipboard error') {
            vi.mocked(openSystemModalAsync).mockResolvedValueOnce(true)
            vi.mocked(clipboard.writeText).mockImplementationOnce(() => {
              throw new Error('unavailable')
            })
          }
          expect(await install(picked({ release: 'stable' }))).toEqual({ ok: true })
          expect(openSystemModalAsync).toHaveBeenCalledOnce()
          expect(clipboard.writeText).toHaveBeenCalledTimes(outcome === 'clipboard error' ? 1 : 0)
          expect(record().status).toBe('installed')
          expect(autoStart()).toBe(installId)
        }
      )
    })

    it('starts the first build with Desktop once it installs', async () => {
      h.records.set('cloud', otherBuild('cloud', 'cloud'))

      expect(await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))).toEqual(
        {
          ok: true
        }
      )

      expect(autoStart()).toBe(installId)
      expect(
        h.settings.get('autoStartAwaitingFirstStart'),
        'its first start decides whether Auto start stays on'
      ).toBe(installId)
    })

    it('leaves Auto start off when another build is already installed', async () => {
      h.records.set('older', otherBuild('older', 'standalone'))

      await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

      expect(autoStart()).toBe('none')
    })

    it('keeps a build the user already picked for Auto start', async () => {
      h.settings.set('autoLaunchOnStartup', 'updating')
      h.records.set('updating', { ...otherBuild('updating', 'standalone'), status: 'updating' })

      await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

      expect(autoStart()).toBe('updating')
    })

    it('still reports a finished install when the Auto start setting cannot be saved', async () => {
      const settings = vi.mocked(await import('../../settings'))
      const saveSetting = settings.set.getMockImplementation()!
      settings.set.mockImplementation((key, value) => {
        if (key === 'autoStartAwaitingFirstStart')
          throw new Error('ENOSPC: no space left on device')
        saveSetting(key, value)
      })
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})

      const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))
      warned.mockRestore()
      settings.set.mockImplementation(saveSetting)

      expect(result).toEqual({ ok: true })
      expect(record().status).toBe('installed')
    })

    it('leaves Auto start off when the install fails', async () => {
      vi.mocked(download).mockRejectedValueOnce(new Error('The network went away'))

      const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

      expect(result.ok).toBe(false)
      expect(autoStart()).toBe('none')
    })

    it('leaves Auto start off when the snapshot it was asked to restore fails', async () => {
      const staged = path.join(root, 'staged-snapshot.json')
      fs.writeFileSync(staged, '{}')
      vi.mocked(restoreSnapshotIntoInstallation).mockRejectedValueOnce(
        new Error('The snapshot could not be restored')
      )

      const result = await install({
        ...picked({ release: 'v0.3.48-env1' }),
        pendingSnapshotRestore: staged
      })

      expect(result.ok).toBe(false)
      expect(autoStart()).toBe('none')
    })

    it('keeps a build the user picks for Auto start while the build list is being read', async () => {
      h.records.set('updating', { ...otherBuild('updating', 'standalone'), status: 'updating' })
      const list = vi.mocked(installations.list)
      const readList = list.getMockImplementation()!
      list.mockImplementationOnce(async () => {
        const builds = await readList()
        h.settings.set('autoLaunchOnStartup', 'updating')
        return builds
      })

      await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

      expect(autoStart()).toBe('updating')
    })
  })

  describe('Nodes 2.0 for a new install', () => {
    const settingsFile = (): string =>
      path.join(installPath, 'ComfyUI', 'user', 'default', 'comfy.settings.json')

    it('turns Nodes 2.0 on in the frontend settings of a fresh install', async () => {
      expect(await install(picked({ release: 'v0.3.48-env1' }))).toEqual({ ok: true })

      expect(JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'))).toEqual({
        'Comfy.VueNodes.Enabled': true
      })
    })

    it('keeps a Nodes 2.0 value the download already sets', async () => {
      writeFile(
        path.join(h.bundleDir, 'ComfyUI', 'user', 'default', 'comfy.settings.json'),
        JSON.stringify({ 'Comfy.VueNodes.Enabled': false })
      )

      await install(picked({ release: 'v0.3.48-env1' }))

      expect(JSON.parse(fs.readFileSync(settingsFile(), 'utf-8'))).toEqual({
        'Comfy.VueNodes.Enabled': false
      })
    })
  })

  it('lists four steps for the default install and names the version it will get', async () => {
    const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

    expect(result).toEqual({ ok: true })
    expect(stepList()).toEqual([
      { phase: 'download', label: 'Download' },
      { phase: 'extract', label: 'Extract' },
      { phase: 'setup', label: 'Set up environment' },
      { phase: 'update', label: 'Get ComfyUI v0.3.50' }
    ])
    expect(reportedPhases()).toEqual(['download', 'extract', 'setup', 'update'])
    expect(statusesOf('update').at(-1)).toBe('Now on ComfyUI v0.3.50')
    expect(record().status).toBe('installed')
    expect(record().comfyVersion).toMatchObject({ baseTag: NEWEST_STABLE_TAG, commitsAhead: 0 })
  })

  it('writes what each step does to the log the window shows', async () => {
    await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

    const lines = log().split('\n')
    expect(lines).toContain(`[download] Downloading ${ARCHIVE} (3 MB)`)
    expect(lines).toContain(`[extract] Extracting ${ARCHIVE}`)
    expect(lines).toContain('[setup] Creating the Python environment')
    expect(lines).toContain('[setup] Copying the bundled packages into it')
    expect(lines).toContain('[setup] Removing duplicate copies of the large packages')
    expect(lines).toContain('[setup] This download contains ComfyUI v0.3.48')
    expect(lines).toContain('[update] Getting ComfyUI v0.3.50')
    expect(lines, 'the update script’s own output').toContain('Checking out tag: v0.3.50')
    expect(lines, 'uv’s own output').toContain('Resolved 12 packages in 31ms')
    expect(lines).toContain('[update] Now on ComfyUI v0.3.50')
    expect(getLogsBuffer(installId).join(''), 'the build’s saved log').toBe(log())
  })

  it('keeps the housekeeping after the package copy inside Set up environment', async () => {
    await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))

    const setup = statusesOf('setup')
    const lastCopyTick = setup.findLastIndex((status) => status.startsWith('Copying packages…'))
    expect(lastCopyTick).toBeGreaterThan(-1)
    expect(setup.slice(lastCopyTick + 1)).toEqual([
      ...(process.platform === 'darwin' ? ['Signing the copied binaries…'] : []),
      'Removing duplicate packages…',
      'Fetching version tags…',
      'Saving a snapshot of the fresh install…'
    ])
    const masterPackages = sitePackagesOf(path.join(installPath, 'standalone-env'))
    const venvPackages = sitePackagesOf(getVenvDir(installPath))
    expect(fs.existsSync(path.join(venvPackages, 'torch', '__init__.py'))).toBe(true)
    expect(fs.existsSync(path.join(venvPackages, 'requests', '__init__.py'))).toBe(true)
    expect(fs.existsSync(path.join(masterPackages, 'torch'))).toBe(false)
    expect(fs.existsSync(path.join(masterPackages, 'nvidia'))).toBe(false)
    expect(fs.existsSync(path.join(masterPackages, 'requests'))).toBe(true)
  })

  it('names a pinned version and never calls it the latest', async () => {
    await install(picked({ release: 'stable', comfyVersion: BUNDLED_TAG }))

    expect(stepList().at(-1)).toEqual({ phase: 'update', label: 'Get ComfyUI v0.3.48' })
    expect(statusesOf('update').at(-1)).toBe('Already included in this download')
    expect(h.updateScriptRuns, 'nothing to fetch when the download already has it').toEqual([])
    expect(record().comfyVersion).toMatchObject({ baseTag: BUNDLED_TAG, commitsAhead: 0 })
    const shown = [...stepList().map((step) => step.label), ...statusesOf('update')].join('\n')
    expect(shown).not.toMatch(/latest/i)
    expect(log()).toContain('[update] The download already has ComfyUI v0.3.48')
  })

  it('says "latest" and never "stable" on the Latest channel', async () => {
    await install(picked({ release: 'latest' }))

    expect(stepList().at(-1)).toEqual({ phase: 'update', label: 'Get the latest ComfyUI' })
    expect(reportedPhases()).toEqual(['download', 'extract', 'setup', 'update'])
    const shown = [...stepList().map((step) => step.label), ...statusesOf('update')].join('\n')
    expect(shown).not.toMatch(/stable/i)
    expect(h.updateScriptRuns).toHaveLength(1)
    expect(h.updateScriptRuns[0]).not.toContain('--stable')
    expect(h.updateScriptRuns[0]).not.toContain('--tag')
    expect(record().comfyVersion).toMatchObject({ commit: h.masterSha })
    expect(statusesOf('update').at(-1)).toBe('Now on ComfyUI v0.3.50+1')
  })

  it('leaves the version step out when the build keeps the ComfyUI it came with', async () => {
    const result = await install(picked({ release: 'v0.3.48-env1' }))

    expect(result).toEqual({ ok: true })
    expect(stepList().map((step) => step.phase)).toEqual(['download', 'extract', 'setup'])
    expect(reportedPhases()).toEqual(['download', 'extract', 'setup'])
    expect(log()).not.toContain('[update]')
    expect(h.updateScriptRuns).toEqual([])
  })

  it('adds the two restore steps after the install steps when a snapshot is waiting', async () => {
    const staged = path.join(root, 'staged-snapshot.json')
    fs.writeFileSync(staged, '{}')
    const result = await install({
      ...picked({ release: 'v0.3.48-env1' }),
      pendingSnapshotRestore: staged
    })

    expect(result).toEqual({ ok: true })
    expect(stepList()).toEqual([
      { phase: 'download', label: 'Download' },
      { phase: 'extract', label: 'Extract' },
      { phase: 'setup', label: 'Set up environment' },
      { phase: 'restore-nodes', label: 'Restore nodes' },
      { phase: 'restore-pip', label: 'Restore packages' }
    ])
    expect(reportedPhases()).toEqual([
      'download',
      'extract',
      'setup',
      'restore-nodes',
      'restore-pip'
    ])
    expect(h.restoredSnapshots).toEqual([staged])
  })

  it('finishes on the downloaded version and says why when the new one cannot be fetched', async () => {
    h.updateScriptExitCode = 1
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))
    warned.mockRestore()

    expect(result).toEqual({ ok: true })
    expect(statusesOf('update').at(-1)).toBe(
      "Couldn't get it. Staying on ComfyUI v0.3.48 from this download."
    )
    const lines = log().split('\n')
    expect(lines, 'the script’s own error').toContain('[ERROR] Failed to fetch from origin.')
    expect(lines).toContain(
      '[update] Could not get ComfyUI v0.3.50: Update process failed with exit code 1.'
    )
    expect(lines).toContain('[update] Staying on ComfyUI v0.3.48 from the download')
    expect(record().status).toBe('installed')
    expect(record().comfyVersion).toMatchObject({ baseTag: BUNDLED_TAG, commitsAhead: 0 })
  })

  it.skipIf(process.platform === 'win32')(
    'reports signing the bundled Python on a Mac under Set up environment',
    async () => {
      const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
      Object.defineProperty(process, 'platform', { ...realPlatform, value: 'darwin' })
      try {
        await install(picked({ release: 'stable', comfyVersion: NEWEST_STABLE_TAG }))
      } finally {
        Object.defineProperty(process, 'platform', realPlatform)
      }

      expect(reportedPhases()).toEqual(['download', 'extract', 'setup', 'update'])
      const setup = statusesOf('setup')
      expect(setup.slice(0, 3)).toEqual([
        'Removing quarantine flags…',
        'Codesigning binaries…',
        'Creating Python environment…'
      ])
      expect(setup).toContain('Signing the copied binaries…')
      expect(log()).toContain('[setup] Clearing quarantine flags and signing the bundled Python')
    }
  )
})
