import fs from 'fs'
import path from 'path'
import { stepLog } from '../../lib/installer'
import { t } from '../../lib/i18n'
import { installCnrNode, isSafePathComponent } from '../../lib/cnr'
import { gitClone, isGitAvailable, isPygit2Configured } from '../../lib/git'
import { rewriteCloneUrl } from '../../lib/github-mirror'
import { installFilteredRequirements, pipFreeze, type PipMirrorConfig } from '../../lib/pip'
import { getActivePythonPath, getActiveUvPath } from '../../lib/pythonEnv'
import {
  buildProtectedConstraints,
  runRequiredNodeInstallScript
} from '../../lib/snapshots/restore'
import * as settings from '../../settings'
import {
  customNodeChoiceKey,
  customNodeDirName,
  customNodeStepPhase,
  normalizeCustomNodeChoices,
  type CustomNodeChoice
} from '@comfyorg/desktop-host-contract/src/shared/customNodeChoices'
import type { InstallationRecord } from '../../installations'
import type { InstallStep, PostInstallTools } from '../../types/sources'

export interface CustomNodeOutcome {
  key: string
  name: string
  ok: boolean
  error?: string
}

const CONSTRAINTS_FILE = '.custom-node-constraints.txt'

export function chosenCustomNodes(installation: InstallationRecord): CustomNodeChoice[] {
  return normalizeCustomNodeChoices(installation.customNodes)
}

export function customNodeInstallSteps(installation: InstallationRecord): InstallStep[] {
  return chosenCustomNodes(installation).map((choice) => ({
    phase: customNodeStepPhase(choice),
    label: t('standalone.customNodeStep', { name: choice.name })
  }))
}

function firstLine(message: string): string {
  return message.trim().split('\n').filter(Boolean).pop() ?? message
}

interface NodeInstallContext {
  customNodesDir: string
  sendOutput: (text: string) => void
  signal?: AbortSignal
  gitReady: () => Promise<boolean>
}

async function fetchNode(choice: CustomNodeChoice, ctx: NodeInstallContext): Promise<string> {
  const dirName = customNodeDirName(choice)
  if (!isSafePathComponent(dirName)) throw new Error(`Invalid folder name: ${dirName}`)
  const dest = path.join(ctx.customNodesDir, dirName)
  if (fs.existsSync(dest)) throw new Error(`custom_nodes already has a folder named ${dirName}`)

  if (choice.kind === 'registry') {
    try {
      await installCnrNode(choice.id, undefined, ctx.customNodesDir, ctx.sendOutput, ctx.signal)
    } catch (err) {
      await fs.promises.rm(dest, { recursive: true, force: true }).catch(() => {})
      throw err
    }
    return dest
  }

  if (!(await ctx.gitReady())) throw new Error('Git is not available on this computer')
  const cloneUrl = rewriteCloneUrl(choice.url, settings.get('useChineseMirrors') === true)
  const result = await gitClone(cloneUrl, dest, ctx.sendOutput, ctx.signal)
  if (result.exitCode !== 0 || ctx.signal?.aborted) {
    await fs.promises.rm(dest, { recursive: true, force: true }).catch(() => {})
    const detail = firstLine(result.stderr || result.stdout || '')
    throw new Error(`git clone failed (exit ${result.exitCode})${detail ? `: ${detail}` : ''}`)
  }
  return dest
}

interface PythonContext {
  installPath: string
  uvPath: string
  pythonPath: string
  mirrors: PipMirrorConfig
  constraintArgs: () => Promise<string[] | undefined>
}

async function installNodeDependencies(
  nodePath: string,
  python: PythonContext,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const reqPath = path.join(nodePath, 'requirements.txt')
  if (fs.existsSync(reqPath)) {
    const code = await installFilteredRequirements(
      reqPath,
      python.uvPath,
      python.pythonPath,
      python.installPath,
      `.custom-node-reqs-${path.basename(nodePath)}.txt`,
      sendOutput,
      signal,
      python.mirrors,
      await python.constraintArgs()
    )
    if (code !== 0) throw new Error(`Installing its requirements failed (exit ${code})`)
  }
  await runRequiredNodeInstallScript(nodePath, python.pythonPath, sendOutput, signal)
}

function onceAsync<T>(fn: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () => (pending ??= fn())
}

export async function installChosenCustomNodes(
  installation: InstallationRecord,
  { sendProgress, sendOutput, update, signal }: PostInstallTools
): Promise<CustomNodeOutcome[]> {
  const choices = chosenCustomNodes(installation)
  if (choices.length === 0) return []

  const log = stepLog(sendOutput, 'custom-nodes')
  const installPath = installation.installPath
  const customNodesDir = path.join(installPath, 'ComfyUI', 'custom_nodes')
  await fs.promises.mkdir(customNodesDir, { recursive: true })

  const uvPath = getActiveUvPath(installation)
  const pythonPath = getActivePythonPath(installation)
  const constraintPath = path.join(installPath, CONSTRAINTS_FILE)
  const python: PythonContext | null =
    pythonPath && fs.existsSync(uvPath)
      ? {
          installPath,
          uvPath,
          pythonPath,
          mirrors: settings.getMirrorConfig(),
          constraintArgs: onceAsync(async () => {
            const lines = buildProtectedConstraints(await pipFreeze(uvPath, pythonPath))
            if (lines.length === 0) return undefined
            await fs.promises.writeFile(constraintPath, lines.join('\n'), 'utf-8')
            return ['--constraint', constraintPath]
          })
        }
      : null

  const ctx: NodeInstallContext = {
    customNodesDir,
    sendOutput,
    signal,
    gitReady: onceAsync(async () => isPygit2Configured() || (await isGitAvailable()))
  }

  const outcomes: CustomNodeOutcome[] = []
  try {
    for (const choice of choices) {
      if (signal?.aborted) throw new Error('Cancelled')
      const phase = customNodeStepPhase(choice)
      const outcome: CustomNodeOutcome = {
        key: customNodeChoiceKey(choice),
        name: choice.name,
        ok: false
      }
      log(`Installing ${choice.name}`)
      sendProgress(phase, { percent: -1, status: t('standalone.customNodeFetching') })
      try {
        const nodePath = await fetchNode(choice, ctx)
        if (!python) throw new Error("This build's Python environment was not found")
        sendProgress(phase, { percent: -1, status: t('standalone.customNodeDependencies') })
        await installNodeDependencies(nodePath, python, sendOutput, signal)
        if (signal?.aborted) throw new Error('Cancelled')
        outcome.ok = true
        log(`Installed ${choice.name}`)
        sendProgress(phase, { percent: 100, status: t('standalone.customNodeInstalled') })
      } catch (err) {
        if (signal?.aborted) throw new Error('Cancelled', { cause: err })
        const reason = firstLine((err as Error).message)
        outcome.error = reason
        log(`Could not install ${choice.name}: ${reason}`)
        sendProgress(phase, {
          percent: 100,
          status: t('standalone.customNodeFailed', { reason }),
          error: true
        })
      }
      outcomes.push(outcome)
    }
  } finally {
    await fs.promises.unlink(constraintPath).catch(() => {})
  }

  await update({ customNodeResults: outcomes })
  return outcomes
}
