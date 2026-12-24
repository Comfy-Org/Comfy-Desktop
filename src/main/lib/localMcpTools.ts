import fs from 'fs'
import os from 'os'
import path from 'path'
import type { InstallationRecord } from '../installations'
import { normalizePackageName, parseInstalled } from './agentRequirementsOverride'
import { runUvPipDetailed } from './pip'
import { stripAnsi } from './stderrTail'
import type { PipMirrorConfig } from './pip'
import { getActivePythonPath, getActiveUvPath } from './pythonEnv'

export interface LocalMcpTools {
  comfyMcp: string
  comfy: string
}

const COMFY_MCP = 'comfy-mcp'
const COMFY_CLI_REQUIREMENT = 'comfy-cli-slim>=1.14.0'
const COMFY_CLI_DISTRIBUTIONS = new Set(['comfy-cli', 'comfy-cli-slim'])

const COMFY_CLI_LAUNCHERS = ['comfy', 'comfy-cli-slim']

export function localMcpToolPaths(
  pythonPath: string,
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = fs.existsSync
): LocalMcpTools | null {
  const binDir = path.dirname(pythonPath)
  const suffix = platform === 'win32' ? '.exe' : ''
  const launcher = (name: string): string => path.join(binDir, `${name}${suffix}`)
  const comfyMcp = launcher('comfy-mcp')
  const comfy = COMFY_CLI_LAUNCHERS.map(launcher).find(exists)
  return exists(comfyMcp) && comfy !== undefined ? { comfyMcp, comfy } : null
}

export interface LocalMcpInstallPlan {
  requirements: string[]
  constraints: string
}

export function planLocalMcpInstall(pipListOutput: string): LocalMcpInstallPlan | null {
  const installed = parseInstalled(pipListOutput)
  if (!installed) return null
  const names = new Set(installed.map(({ name }) => normalizePackageName(name)))
  const hasComfyCli = [...COMFY_CLI_DISTRIBUTIONS].some((name) => names.has(name))
  const requirements = [
    ...(names.has(COMFY_MCP) ? [] : [COMFY_MCP]),
    ...(hasComfyCli ? [] : [COMFY_CLI_REQUIREMENT])
  ]
  const constraints = installed
    .filter(({ name }) => normalizePackageName(name) !== COMFY_MCP)
    .map(({ name, version }) => `${name}==${version}\n`)
    .join('')
  return { requirements, constraints }
}

const ignoreOutput = (): void => {}

const LOGGED_OUTPUT_CHARS = 2000
const LIST_TIMEOUT_MS = 60_000
const INSTALL_TIMEOUT_MS = 600_000

function logFailure(step: string, output: string): void {
  console.warn(
    `local MCP tools: uv pip ${step} failed:`,
    stripAnsi(output).slice(-LOGGED_OUTPUT_CHARS)
  )
}

async function installLocalMcpTools(
  installation: InstallationRecord,
  mirrors: PipMirrorConfig
): Promise<LocalMcpTools | null> {
  const pythonPath = getActivePythonPath(installation)
  if (!pythonPath) return null
  const present = localMcpToolPaths(pythonPath)
  if (present) return present
  const uvPath = getActiveUvPath(installation)
  if (!fs.existsSync(uvPath)) return null
  const cwd = installation.installPath
  const listed = await runUvPipDetailed(
    uvPath,
    ['pip', 'list', '--format', 'json', '--python', pythonPath],
    cwd,
    ignoreOutput,
    AbortSignal.timeout(LIST_TIMEOUT_MS)
  )
  if (listed.code !== 0) {
    logFailure('list', listed.output)
    return null
  }
  const plan = planLocalMcpInstall(listed.output)
  if (!plan) return null
  if (plan.requirements.length > 0) {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'comfy-local-mcp-'))
    const constraintsPath = path.join(dir, 'constraints.txt')
    try {
      await fs.promises.writeFile(constraintsPath, plan.constraints, 'utf-8')
      const result = await runUvPipDetailed(
        uvPath,
        ['pip', 'install', ...plan.requirements, '--python', pythonPath, '-c', constraintsPath],
        cwd,
        ignoreOutput,
        AbortSignal.timeout(INSTALL_TIMEOUT_MS),
        undefined,
        undefined,
        mirrors
      )
      if (result.code !== 0) {
        logFailure('install', result.output)
        return null
      }
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  }
  return localMcpToolPaths(pythonPath)
}

const running = new Map<string, Promise<LocalMcpTools | null>>()
const installing = new Map<string, Promise<unknown>>()
const failed = new Set<string>()

interface Hold {
  count: number
  released: Promise<void>
  release: () => void
}
const holds = new Map<string, Hold>()

async function installWhenUnheld(
  installation: InstallationRecord,
  mirrors: PipMirrorConfig
): Promise<LocalMcpTools | null> {
  const pythonPath = getActivePythonPath(installation)
  const present = pythonPath ? localMcpToolPaths(pythonPath) : null
  if (present) return present
  for (let hold = holds.get(installation.id); hold; hold = holds.get(installation.id)) {
    await hold.released
  }
  const install = installLocalMcpTools(installation, mirrors)
  installing.set(installation.id, install)
  try {
    return await install
  } finally {
    installing.delete(installation.id)
  }
}

export function ensureLocalMcpTools(
  installation: InstallationRecord,
  mirrors: PipMirrorConfig
): Promise<LocalMcpTools | null> {
  if (failed.has(installation.id)) return Promise.resolve(null)
  const existing = running.get(installation.id)
  if (existing) return existing
  const job = installWhenUnheld(installation, mirrors)
    .catch((err: unknown) => {
      console.warn('local MCP tools: install threw:', err)
      return null
    })
    .then((tools) => {
      if (tools === null) failed.add(installation.id)
      return tools
    })
    .finally(() => running.delete(installation.id))
  running.set(installation.id, job)
  return job
}

function abortedBy(signal: AbortSignal | undefined): {
  aborted: Promise<void>
  dispose: () => void
} {
  if (!signal) return { aborted: new Promise<void>(() => {}), dispose: () => {} }
  let onAbort = (): void => {}
  const aborted = new Promise<void>((resolve) => (onAbort = resolve))
  signal.addEventListener('abort', onAbort, { once: true })
  return { aborted, dispose: () => signal.removeEventListener('abort', onAbort) }
}

export async function holdLocalMcpTools(
  installationId: string,
  signal?: AbortSignal
): Promise<() => void> {
  signal?.throwIfAborted()
  let hold = holds.get(installationId)
  if (!hold) {
    let release = (): void => {}
    const released = new Promise<void>((resolve) => (release = resolve))
    hold = { count: 0, released, release }
    holds.set(installationId, hold)
  }
  hold.count += 1
  const active = hold
  let done = false
  const release = (): void => {
    if (done) return
    done = true
    active.count -= 1
    if (active.count > 0) return
    if (holds.get(installationId) === active) holds.delete(installationId)
    active.release()
  }
  const cancel = abortedBy(signal)
  try {
    await Promise.race([installing.get(installationId)?.catch(() => {}), cancel.aborted])
  } finally {
    cancel.dispose()
  }
  if (signal?.aborted) {
    release()
    signal.throwIfAborted()
  }
  return release
}

export function forgetLocalMcpFailures(): void {
  failed.clear()
}
