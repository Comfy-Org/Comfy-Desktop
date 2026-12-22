import { createHash } from 'node:crypto'
import { lstat, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import type { LocalBuildContents } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { InstallationRecord } from '../installations'
import type { LaunchCommand } from '../types/sources'
import { MAX_SCANNED_ENTRIES, MODEL_FILE_EXTENSIONS } from '../lib/installModelList'
import { unsupportedModelReason } from './deployModels'
import { scanShareModels } from './shareFiles'
import { hasTrackedChanges, hasUnpushedCommits, withoutPygit2Breaker } from '../lib/git'
import { scanCustomNodes, type ScannedNode } from '../lib/nodes'
import { comfyStartDir, lastArgValue, resolveFolderArg } from '../lib/startupArgFolders'
import { parseArgs } from '../lib/util'
import { formatComfyVersion } from '../lib/version'
import { runPool } from '../sources/standalone/templateDownloadCore'

const CHANGE_CHECK_CONCURRENCY = 6

const excluded = new Set([
  '__pycache__',
  'custom_nodes',
  'input',
  'output',
  'models',
  'temp',
  'user',
  'venv'
])

function localSizeReader() {
  let remaining = MAX_SCANNED_ENTRIES
  return async function size(target: string): Promise<number> {
    if (--remaining < 0) throw new Error('Local build too large to inspect.')
    const info = await lstat(target)
    if (info.isFile()) return info.size
    if (!info.isDirectory()) return 0
    let total = 0
    for (const name of await readdir(target)) {
      if (
        name.startsWith('.') ||
        excluded.has(name.toLowerCase()) ||
        MODEL_FILE_EXTENSIONS.has(path.extname(name).toLowerCase())
      )
        continue
      total += await size(path.join(target, name))
    }
    return total
  }
}

export function nodeIdentity({ id, version, commit, url }: ScannedNode): string {
  return createHash('sha256')
    .update(JSON.stringify([id, version, commit, url]))
    .digest('hex')
}

export function localModelName(model: { folder: string; name: string }): string {
  return model.folder + '/' + model.name
}

async function hasLocalChanges({ type, url }: ScannedNode, target: string): Promise<boolean> {
  if (type !== 'git' || !url) return false
  return withoutPygit2Breaker(
    async () => !!((await hasTrackedChanges(target)) || (await hasUnpushedCommits(target)))
  )
}

export async function inspectLocalBuild(
  inst: InstallationRecord,
  shared: string[],
  launch: LaunchCommand | null
): Promise<LocalBuildContents> {
  return (await inspectShare(inst, shared, launch)).contents
}

export async function inspectShare(
  inst: InstallationRecord,
  shared: string[],
  launch: LaunchCommand | null
) {
  const coreDir = comfyStartDir(inst)
  const args = launch?.args ?? parseArgs(typeof inst.launchArgs === 'string' ? inst.launchArgs : '')
  const adopted = inst.adopted && typeof inst.adoptedBaseDir === 'string' ? inst.adoptedBaseDir : ''
  const configured = lastArgValue(args, '--base-directory')
  const base = configured ?? adopted
  const root = base ? resolveFolderArg(base, () => launch?.cwd ?? coreDir) : coreDir
  if (!(await stat(path.join(coreDir, 'main.py'))).isFile() || !(await stat(root)).isDirectory()) {
    throw new Error('Invalid local build.')
  }
  const packs = await scanCustomNodes(root, true)
  const { inventory, read, checkFile } = await scanShareModels(inst, shared, () =>
    adopted && !configured ? { ...launch, args: ['--base-directory', root, ...args] } : launch
  )
  const size = localSizeReader()
  const enabled = packs.filter((pack) => pack.enabled)
  const changed = new Set<string>()
  await runPool(enabled, CHANGE_CHECK_CONCURRENCY, async (pack) => {
    if (await hasLocalChanges(pack, path.join(root, 'custom_nodes', pack.dirName)))
      changed.add(pack.dirName)
  })
  const nodes = []
  const nodeIdentities = new Map<string, string>()
  for (const pack of enabled) {
    nodeIdentities.set(pack.dirName, nodeIdentity(pack))
    nodes.push({
      name: pack.dirName,
      type: pack.type,
      sizeBytes: await size(path.join(root, 'custom_nodes', pack.dirName)),
      lastUsedDaysAgo: null,
      ...(changed.has(pack.dirName) && { localChanges: true })
    })
  }
  const models = inventory.models.map((model) => ({
    name: localModelName(model),
    type: model.folder,
    sizeBytes: model.size,
    lastUsedDaysAgo: null,
    unsupported: unsupportedModelReason(model)
  }))
  if (new Set(models.map((item) => item.name)).size !== models.length) {
    throw new Error('Ambiguous model selection.')
  }
  const contents: LocalBuildContents = {
    comfyuiVersion: inst.comfyVersion
      ? formatComfyVersion(inst.comfyVersion, 'short')
      : typeof inst.version === 'string'
        ? inst.version
        : 'unknown',
    baseSizeBytes: await size(coreDir),
    nodes,
    models
  }
  return { contents, inventory, read, checkFile, nodeIdentities, coreDir, customNodeRoot: root }
}
