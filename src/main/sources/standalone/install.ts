import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { downloadAndExtract, downloadAndExtractMulti, stepLog } from '../../lib/installer'
import type { InstallPhaseName, InstallPhaseStatus } from '../../lib/installer'
import * as mainTelemetry from '../../lib/telemetry'
import { buildErrorFields } from '@comfyorg/desktop-host-contract/src/shared/errorEvent'
import { copyDirWithProgress } from '../../lib/copy'
import {
  readGitHead,
  isGitAvailable,
  isPygit2Configured,
  tryConfigurePygit2Fallback,
  fetchTags
} from '../../lib/git'
import { resolveLocalVersion } from '../../lib/version-resolve'
import { formatTime } from '../../lib/util'
import { t } from '../../lib/i18n'
import * as snapshots from '../../lib/snapshots'
import { fetchLatestRelease } from '../../lib/comfyui-releases'
import { repairMacBinaries, codesignBinaries } from './macRepair'
import { runComfyUIUpdate } from './updateOrchestrator'
import { torchStackForNvidiaHardware } from './gpuFallback'
import {
  applyTorchStackTransaction,
  DiskSpaceError,
  preflightDiskSpace,
  preparePipStack
} from './torchStackTransaction'
import type { TorchStackEntry } from './torchStackCatalog'
import {
  MANIFEST_FILE,
  DEFAULT_LAUNCH_ARGS,
  getUvPath,
  getVenvDir,
  findSitePackages,
  getMasterPythonPath,
  writeComfyEnvironment
} from './envPaths'
import type { InstallationRecord } from '../../installations'
import { formatComfyVersion, tagsEqual, type ComfyVersion } from '../../lib/version'
import { resolveNestedComfyUIParent } from '../common/nestedRoot'
import type {
  GpuSetupNotice,
  InstallStep,
  InstallTools,
  PostInstallResult,
  PostInstallTools
} from '../../types/sources'
import {
  customNodeInstallSteps,
  installChosenCustomNodes,
  type CustomNodeOutcome
} from './customNodes'

const BULKY_PREFIXES = ['torch', 'nvidia', 'triton', 'cuda']

type InstallPhase =
  | InstallPhaseName
  | 'env_create'
  | 'package_copy'
  | 'torch_deps_sync'
  | 'torch_driver_fallback'
  | 'torch_gpu_fallback'

function emitInstallPhase(
  installation: InstallationRecord,
  phase: InstallPhase,
  status: InstallPhaseStatus | 'update_aborted' | 'cancelled',
  info: { durationMs?: number; error?: unknown } = {}
): void {
  try {
    const props: Record<string, string | number | null> = {
      installation_id: installation.id,
      variant: (installation.variant as string | undefined) ?? null,
      phase,
      status
    }
    if (typeof info.durationMs === 'number') props.duration_ms = info.durationMs
    if (status === 'error') {
      Object.assign(props, buildErrorFields(info.error))
    }
    mainTelemetry.emit(EVENTS.INSTALL.PHASE, props)
  } catch (err) {
    console.warn('Install phase telemetry emission failed:', err)
  }
}

async function withPostInstallPhase<T>(
  installation: InstallationRecord,
  phase: InstallPhase,
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  emitInstallPhase(installation, phase, 'start')
  const t0 = Date.now()
  try {
    const result = await fn()
    const status = signal?.aborted ? 'cancelled' : 'end'
    emitInstallPhase(installation, phase, status, { durationMs: Date.now() - t0 })
    return result
  } catch (err) {
    const status = signal?.aborted ? 'cancelled' : 'error'
    emitInstallPhase(installation, phase, status, { durationMs: Date.now() - t0, error: err })
    throw err
  }
}

async function installTorchForNvidiaHardware(
  installation: InstallationRecord,
  tools: PostInstallTools
): Promise<{ verifiedTorch?: TorchStackEntry; gpuSetupNotice?: GpuSetupNotice }> {
  const needed = await torchStackForNvidiaHardware(installation, tools.signal)
  if (tools.signal?.aborted) throw new Error('Cancelled')
  if (!needed) return {}
  const logSetup = stepLog(tools.sendOutput, 'setup')
  const { entry, mismatch } = needed
  if (!entry) {
    logSetup(
      `Keeping the bundled PyTorch: it needs NVIDIA driver ${mismatch.required} (found ${mismatch.detected}), and no CUDA 12 PyTorch fits this GPU`
    )
    return {}
  }
  const version = entry.packages.torch
  const status = mismatch
    ? t('standalone.setupTorchForDriver', { version })
    : t('standalone.setupTorchForGpu', { version })
  logSetup(status)
  tools.sendProgress('setup', { percent: -1, status })
  let canKeepBundle = !mismatch
  try {
    await withPostInstallPhase(
      installation,
      mismatch ? 'torch_driver_fallback' : 'torch_gpu_fallback',
      async () => {
        await preflightDiskSpace(installation, null, tools.signal, { pipSource: entry.source })
        if (tools.signal?.aborted) throw new Error('Cancelled')
        canKeepBundle = false
        const switched = await applyTorchStackTransaction(
          installation,
          preparePipStack(entry.packages, entry),
          {
            ...tools,
            installPackagesStatus: mismatch ? undefined : status,
            sendProgress: (_phase, data) =>
              tools.sendProgress('setup', data as { percent: number; status: string })
          }
        )
        if (!switched.ok && !tools.signal?.aborted) {
          if (mismatch) {
            throw new Error(
              t('standalone.setupTorchForDriverFailed', { message: switched.message })
            )
          }
          canKeepBundle = switched.restored === true
          throw new Error(switched.message)
        }
      },
      tools.signal
    )
  } catch (err) {
    if (!canKeepBundle || tools.signal?.aborted) throw err
    const reason = err instanceof Error ? err.message : String(err)
    logSetup(
      `Kept the bundled PyTorch. It cannot run on this GPU. Retry PyTorch ${version} under Manage → Overview → PyTorch → Change. ${reason}`
    )
    const gpuSetupNotice: GpuSetupNotice = { torchVersion: version }
    if (err instanceof DiskSpaceError) {
      gpuSetupNotice.diskShortfallBytes = err.requiredBytes - err.freeBytes
    }
    return { gpuSetupNotice }
  }
  if (tools.signal?.aborted) throw new Error('Cancelled')
  return { verifiedTorch: entry }
}

async function stripMasterPackages(installPath: string): Promise<void> {
  try {
    const sitePackages = findSitePackages(path.join(installPath, 'standalone-env'))
    if (!sitePackages || !fs.existsSync(sitePackages)) return

    const entries = await fs.promises.readdir(sitePackages, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const lower = entry.name.toLowerCase()
      if (BULKY_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
        await fs.promises.rm(path.join(sitePackages, entry.name), { recursive: true, force: true })
      }
    }
  } catch (err) {
    console.warn('Failed to strip master packages:', err)
  }
}

interface EnvCreationReport {
  copyStarted: () => void
  copyProgress: (copied: number, total: number, elapsedSecs: number, etaSecs: number) => void
  signingStarted: () => void
  output: (text: string) => void
}

async function createEnv(
  installation: InstallationRecord,
  report: EnvCreationReport,
  signal?: AbortSignal
): Promise<void> {
  const installPath = installation.installPath
  const uvPath = getUvPath(installPath)
  const masterPython = getMasterPythonPath(installPath)
  const venvPath = getVenvDir(installPath)
  await withPostInstallPhase(
    installation,
    'env_create',
    () =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new Error('Cancelled'))
        const proc = execFile(
          uvPath,
          ['venv', '--python', masterPython, venvPath],
          { cwd: installPath },
          (err, _stdout, stderr) => {
            if (signal?.aborted) return reject(new Error('Cancelled'))
            if (err) return reject(new Error(`Failed to create .venv: ${stderr || err.message}`))
            resolve()
          }
        )
        signal?.addEventListener(
          'abort',
          () => {
            try {
              proc.kill()
            } catch {}
          },
          { once: true }
        )
      })
  )

  try {
    const masterSitePackages = findSitePackages(path.join(installPath, 'standalone-env'))
    const envSitePackages = findSitePackages(venvPath)
    if (!masterSitePackages || !envSitePackages || !fs.existsSync(masterSitePackages)) {
      throw new Error('Could not locate site-packages for .venv.')
    }
    await withPostInstallPhase(installation, 'package_copy', async () => {
      report.copyStarted()
      await copyDirWithProgress(masterSitePackages, envSitePackages, report.copyProgress, {
        signal
      })
      if (process.platform === 'darwin') report.signingStarted()
      await codesignBinaries(envSitePackages, report.output)
    })
  } catch (err) {
    await fs.promises.rm(venvPath, { recursive: true, force: true }).catch(() => {})
    throw err
  }
}

export async function install(
  installation: InstallationRecord,
  tools: InstallTools
): Promise<void> {
  const installerCtx = {
    ...tools,
    onPhase: (
      phase: InstallPhaseName,
      status: InstallPhaseStatus,
      info?: { durationMs?: number; error?: unknown }
    ) => emitInstallPhase(installation, phase, status, info ?? {})
  }
  const files = installation.downloadFiles as
    Array<{ url: string; filename: string; size: number }> | undefined
  if (files && files.length > 0) {
    const cacheDir = `${installation.releaseTag as string}_${installation.variant as string}`
    await downloadAndExtractMulti(files, installation.installPath, cacheDir, installerCtx)
  } else if (installation.downloadUrl as string | undefined) {
    const downloadUrl = installation.downloadUrl as string
    const filename = downloadUrl.split('/').pop()!
    const cacheKey = `${installation.releaseTag as string}_${filename}`
    await downloadAndExtract(downloadUrl, installation.installPath, cacheKey, installerCtx)
  }
}

function versionStepLabel(installation: InstallationRecord): string {
  const pickedTag = installation.comfyVersionTag as string | undefined
  return pickedTag
    ? t('standalone.getComfyVersion', { version: pickedTag })
    : t('standalone.getLatestComfy')
}

export function installSteps(installation: InstallationRecord): InstallStep[] {
  return [
    { phase: 'download', label: t('common.download') },
    { phase: 'extract', label: t('common.extract') },
    { phase: 'setup', label: t('standalone.setupEnv') },
    ...(installation.autoUpdateComfyUI
      ? [{ phase: 'update', label: versionStepLabel(installation) }]
      : []),
    ...customNodeInstallSteps(installation)
  ]
}

export async function postInstall(
  installation: InstallationRecord,
  tools: PostInstallTools
): Promise<PostInstallResult> {
  const gpuSetupNotice = await setUpEnvironmentAndComfy(installation, tools)
  const outcomes = await installChosenCustomNodes(installation, tools)
  return { warnings: failedCustomNodeWarnings(outcomes), ...(gpuSetupNotice && { gpuSetupNotice }) }
}

function failedCustomNodeWarnings(outcomes: CustomNodeOutcome[]): string[] {
  return outcomes
    .filter((outcome) => !outcome.ok)
    .map((outcome) => (outcome.error ? `${outcome.name}: ${outcome.error}` : outcome.name))
}

async function setUpEnvironmentAndComfy(
  installation: InstallationRecord,
  { sendProgress, sendOutput, update, signal }: PostInstallTools
): Promise<GpuSetupNotice | undefined> {
  const logSetup = stepLog(sendOutput, 'setup')
  const reportSetup: PostInstallTools['sendProgress'] = (_step, data) => sendProgress('setup', data)
  const standaloneEnvDir = path.join(installation.installPath, 'standalone-env')
  if (process.platform !== 'win32') {
    const binDir = path.join(standaloneEnvDir, 'bin')
    try {
      const entries = fs.readdirSync(binDir)
      for (const entry of entries) {
        const fullPath = path.join(binDir, entry)
        try {
          fs.chmodSync(fullPath, 0o755)
        } catch {}
      }
    } catch {}
  }
  if (process.platform === 'darwin') {
    logSetup('Clearing quarantine flags and signing the bundled Python')
  }
  await repairMacBinaries(installation.installPath, reportSetup, sendOutput)
  if (signal?.aborted) throw new Error('Cancelled')
  logSetup('Creating the Python environment')
  sendProgress('setup', { percent: 0, status: 'Creating Python environment…' })
  await createEnv(
    installation,
    {
      copyStarted: () => logSetup('Copying the bundled packages into it'),
      copyProgress: (copied, total, elapsedSecs, etaSecs) => {
        const percent = Math.round((copied / total) * 100)
        const elapsed = formatTime(elapsedSecs)
        const eta = etaSecs >= 0 ? formatTime(etaSecs) : '—'
        sendProgress('setup', {
          percent,
          status: `Copying packages… ${copied} / ${total} files  ·  ${elapsed} elapsed  ·  ${eta} remaining`
        })
      },
      signingStarted: () => {
        logSetup('Signing the copied binaries')
        sendProgress('setup', { percent: -1, status: t('standalone.setupSigning') })
      },
      output: sendOutput
    },
    signal
  )
  if (signal?.aborted) throw new Error('Cancelled')
  logSetup('Removing duplicate copies of the large packages')
  sendProgress('setup', { percent: -1, status: t('standalone.setupRemovingDuplicates') })
  await stripMasterPackages(installation.installPath)
  const { verifiedTorch, gpuSetupNotice } = await installTorchForNvidiaHardware(installation, {
    sendProgress,
    sendOutput,
    update,
    signal
  })
  if (verifiedTorch) {
    installation = { ...installation, lastVerifiedTorchStack: verifiedTorch } as InstallationRecord
  }

  if (!isPygit2Configured() && !(await isGitAvailable())) {
    logSetup('Git is not installed, so setting up the bundled pygit2 instead')
    await tryConfigurePygit2Fallback(installation.installPath)
  }
  const comfyuiDir = path.join(installation.installPath, 'ComfyUI')
  await writeComfyEnvironment(comfyuiDir)
  logSetup('Fetching the ComfyUI version tags')
  sendProgress('setup', { percent: -1, status: 'Fetching version tags…' })
  if (!(await fetchTags(comfyuiDir))) logSetup('Could not fetch the ComfyUI version tags')
  const headCommit = readGitHead(comfyuiDir)
  if (headCommit) {
    const ref = installation.version as string | undefined
    const comfyVersion = await resolveLocalVersion(comfyuiDir, headCommit, ref)
    await update({ comfyVersion })
    installation = { ...installation, comfyVersion } as InstallationRecord
    logSetup(`This download contains ComfyUI ${formatComfyVersion(comfyVersion, 'short')}`)
  }

  sendProgress('setup', { percent: -1, status: t('standalone.setupSavingSnapshot') })
  try {
    const filename = await snapshots.saveSnapshot(installation.installPath, installation, 'boot')
    const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
    await update({ lastSnapshot: filename, snapshotCount })
    logSetup('Saved a snapshot of the fresh install')
  } catch (err) {
    console.warn('Initial snapshot failed:', err)
    logSetup(`Could not save a snapshot of the fresh install: ${(err as Error).message}`)
  }

  if (!installation.autoUpdateComfyUI) return gpuSetupNotice

  const logUpdate = stepLog(sendOutput, 'update')
  const keepDownloadedVersion = (): void => {
    const downloaded = installation.comfyVersion as ComfyVersion | undefined
    if (downloaded) {
      const version = formatComfyVersion(downloaded, 'short')
      logUpdate(`Staying on ComfyUI ${version} from the download`)
      sendProgress('update', {
        percent: 100,
        status: t('standalone.getComfyKeptVersion', { version })
      })
      return
    }
    logUpdate('Staying on the ComfyUI from the download')
    sendProgress('update', { percent: 100, status: t('standalone.getComfyKept') })
  }

  if (!fs.existsSync(path.join(comfyuiDir, '.git'))) {
    logUpdate(
      'The ComfyUI in this download is not a git checkout, so its version cannot be changed'
    )
    keepDownloadedVersion()
    return gpuSetupNotice
  }

  if (signal?.aborted) throw new Error('Cancelled')
  const channel: 'stable' | 'latest' =
    (installation.updateChannel as 'stable' | 'latest' | undefined) ?? 'stable'
  const pickedTag = installation.comfyVersionTag as string | undefined
  const target = pickedTag
    ? `ComfyUI ${pickedTag}`
    : channel === 'latest'
      ? 'the latest ComfyUI commit'
      : 'the latest stable ComfyUI release'
  logUpdate(`Checking for ${target}`)
  sendProgress('update', { percent: -1, status: t('standalone.getComfyChecking') })

  try {
    const latestRelease = await fetchLatestRelease(channel, { refresh: true })
    const latestTag = latestRelease?.tag_name as string | undefined
    const current = installation.comfyVersion as ComfyVersion | undefined
    const onLatestTag =
      !!latestTag && tagsEqual(current?.baseTag, latestTag) && current?.commitsAhead === 0
    const onPickedTag =
      !!pickedTag && tagsEqual(current?.baseTag, pickedTag) && current?.commitsAhead === 0
    const found = !pickedTag && latestTag ? `${target} (${latestTag})` : target

    if (!latestTag && !pickedTag) {
      logUpdate(`Could not look up ${target}`)
      keepDownloadedVersion()
    } else if (pickedTag ? onPickedTag : onLatestTag) {
      logUpdate(`The download already has ${found}`)
      sendProgress('update', { percent: 100, status: t('standalone.getComfyIncluded') })
    } else {
      logUpdate(`Getting ${found}`)
      sendProgress('update', { percent: -1, status: t('standalone.getComfyFetching') })
      const result = await withPostInstallPhase(installation, 'torch_deps_sync', () =>
        runComfyUIUpdate({
          installPath: installation.installPath,
          installation,
          channel,
          ...(pickedTag ? { targetTag: pickedTag } : {}),
          update,
          sendProgress: (_step, data) =>
            sendProgress('update', data as { percent: number; status: string }),
          sendOutput,
          signal,
          forceDepsSync: true
        })
      )
      installation = result.installation
      if (result.ok) {
        const version = result.comfyVersion
          ? formatComfyVersion(result.comfyVersion, 'short')
          : undefined
        logUpdate(version ? `Now on ComfyUI ${version}` : `Got ${found}`)
        sendProgress('update', {
          percent: 100,
          status: version ? t('standalone.getComfyDone', { version }) : t('common.done')
        })
      } else {
        if (!signal?.aborted) emitInstallPhase(installation, 'torch_deps_sync', 'update_aborted')
        const reason = result.message?.split('\n')[0]
        console.warn(`Auto-update to ${channel} failed: ${reason ?? 'no reason given'}`)
        logUpdate(`Could not get ${found}${reason ? `: ${reason}` : ''}`)
        keepDownloadedVersion()
      }
    }
  } catch (err) {
    if ((err as Error).message === 'Cancelled') throw err
    console.warn(`Auto-update to ${channel} failed:`, err)
    logUpdate(`Could not get ${target}: ${(err as Error).message}`)
    keepDownloadedVersion()
  }
  return gpuSetupNotice
}

function findStandaloneRoot(dirPath: string): string | null {
  const hasMarkers = (root: string): boolean =>
    fs.existsSync(path.join(root, 'standalone-env')) &&
    fs.existsSync(path.join(root, 'ComfyUI', 'main.py'))
  if (hasMarkers(dirPath)) return dirPath
  return resolveNestedComfyUIParent(dirPath, hasMarkers)
}

export async function probeInstallation(dirPath: string): Promise<Record<string, unknown> | null> {
  const root = findStandaloneRoot(dirPath)
  if (!root) return null
  const hasVenv = fs.existsSync(path.join(root, 'ComfyUI', '.venv'))
  const hasLegacyEnvs = fs.existsSync(path.join(root, 'envs'))
  const hasGit = fs.existsSync(path.join(root, 'ComfyUI', '.git'))

  let version = 'unknown'
  let releaseTag = ''
  let variant = ''
  let pythonVersion = ''
  try {
    const data = JSON.parse(fs.readFileSync(path.join(root, MANIFEST_FILE), 'utf8')) as Record<
      string,
      string
    >
    version = data.comfyui_ref || version
    releaseTag = data.version || releaseTag
    variant = data.id || variant
    pythonVersion = data.python_version || pythonVersion
  } catch {}

  let comfyVersion: ComfyVersion | undefined
  if (hasGit) {
    const comfyuiDir = path.join(root, 'ComfyUI')
    const commit = readGitHead(comfyuiDir)
    if (commit) {
      const manifestTag = version !== 'unknown' ? version : undefined
      comfyVersion = await resolveLocalVersion(comfyuiDir, commit, manifestTag)
    }
  }

  return {
    version,
    ...(comfyVersion ? { comfyVersion } : {}),
    releaseTag,
    variant,
    pythonVersion,
    hasGit,
    installPath: root,
    launchArgs: DEFAULT_LAUNCH_ARGS,
    launchMode: 'window',
    ...(hasLegacyEnvs && !hasVenv ? { needsEnvMigration: true } : {})
  }
}

export async function migrateEnvLayout(
  installPath: string,
  update: (data: Record<string, unknown>) => Promise<unknown>,
  sendProgress?: (step: string, data: { percent: number; status: string }) => void
): Promise<boolean> {
  const venvDir = getVenvDir(installPath)
  if (fs.existsSync(venvDir)) return false

  const legacyEnvDir = path.join(installPath, 'envs', 'default')
  if (!fs.existsSync(legacyEnvDir)) return false

  sendProgress?.('migration', { percent: 0, status: 'Migrating environment layout…' })

  await fs.promises.rename(legacyEnvDir, venvDir)

  const cfgPath = path.join(venvDir, 'pyvenv.cfg')
  if (fs.existsSync(cfgPath)) {
    let content = await fs.promises.readFile(cfgPath, 'utf-8')
    const oldEnvPath = path.join(installPath, 'envs', 'default')
    content = content.replaceAll(oldEnvPath, venvDir)
    await fs.promises.writeFile(cfgPath, content, 'utf-8')
  }

  if (process.platform !== 'win32') {
    const binDir = path.join(venvDir, 'bin')
    if (fs.existsSync(binDir)) {
      const entries = await fs.promises.readdir(binDir, { withFileTypes: true })
      const oldEnvPath = path.join(installPath, 'envs', 'default')
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const filePath = path.join(binDir, entry.name)
        try {
          let content = await fs.promises.readFile(filePath, 'utf-8')
          if (content.startsWith('#!') && content.includes(oldEnvPath)) {
            content = content.replaceAll(oldEnvPath, venvDir)
            await fs.promises.writeFile(filePath, content, 'utf-8')
          }
        } catch {}
      }
    }
  }

  if (process.platform === 'darwin') {
    sendProgress?.('migration', { percent: 50, status: 'Codesigning migrated binaries…' })
    await codesignBinaries(venvDir)
  }

  const envsDir = path.join(installPath, 'envs')
  try {
    const remaining = await fs.promises.readdir(envsDir)
    if (remaining.length === 0) {
      await fs.promises.rmdir(envsDir)
    }
  } catch {}

  await update({ activeEnv: undefined, envMethods: undefined, needsEnvMigration: undefined })

  sendProgress?.('migration', { percent: 100, status: 'Migration complete' })
  return true
}
