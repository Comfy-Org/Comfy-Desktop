import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import fs from 'fs'
import path from 'path'
import os from 'os'
import { fetchJSON } from './fetch'
import { download } from './download'
import { isSecurePublicDownloadUrl } from './downloadUrlPolicy'
import { extract } from './extract'
import * as telemetry from './telemetry'
import { buildErrorFields } from '@comfyorg/desktop-host-contract/src/shared/errorEvent'

interface CnrInstallInfo {
  downloadUrl: string
  version: string
}

const TRACKING_FILE = '.tracking'

export function isSafePathComponent(name: string): boolean {
  if (!name || name !== path.basename(name)) return false
  if (name === '.' || name === '..') return false
  return true
}

function walkDir(dir: string, base: string = ''): string[] {
  const results: string[] = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      results.push(...walkDir(path.join(dir, entry.name), rel))
    } else if (entry.name !== TRACKING_FILE) {
      results.push(rel)
    }
  }
  return results
}

export async function getCnrInstallInfo(
  nodeId: string,
  version?: string,
  signal?: AbortSignal
): Promise<CnrInstallInfo | null> {
  try {
    let url = `https://api.comfy.org/nodes/${encodeURIComponent(nodeId)}/install`
    if (version) {
      url += `?version=${encodeURIComponent(version)}`
    }
    const data = (await fetchJSON(url, { signal })) as Record<string, unknown>
    if (!data || typeof data.downloadUrl !== 'string' || typeof data.version !== 'string') {
      return null
    }
    return { downloadUrl: data.downloadUrl as string, version: data.version as string }
  } catch (err) {
    if (signal?.aborted) throw err
    return null
  }
}

export async function installCnrNode(
  nodeId: string,
  version: string | undefined,
  customNodesDir: string,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<string[]> {
  const startedAt = Date.now()
  let resolvedVersion = version ?? 'latest'
  try {
    if (!isSafePathComponent(nodeId)) {
      throw new Error(`Invalid node ID: ${nodeId}`)
    }

    const info = await getCnrInstallInfo(nodeId, version, signal)
    if (!info) {
      throw new Error(`Failed to get install info for ${nodeId}@${resolvedVersion}`)
    }
    resolvedVersion = info.version

    const installPath = path.join(customNodesDir, nodeId)
    const tmpZip = path.join(os.tmpdir(), `cnr-${nodeId}-${info.version}-${Date.now()}.zip`)

    try {
      sendOutput(`Downloading ${nodeId}@${info.version}...\n`)
      await download(info.downloadUrl, tmpZip, null, {
        validateUrl: isSecurePublicDownloadUrl,
        signal
      })

      sendOutput(`Extracting ${nodeId}@${info.version}...\n`)
      await fs.promises.mkdir(installPath, { recursive: true })
      await extract(tmpZip, installPath, null, { signal })

      const files = walkDir(installPath)
      await fs.promises.writeFile(path.join(installPath, TRACKING_FILE), files.join('\n') + '\n')

      sendOutput(`Installed ${nodeId}@${info.version}\n`)
      telemetry.capture(EVENTS.NODE.INSTALLED, {
        node_id: nodeId,
        version: info.version,
        action: 'install',
        result: 'success',
        duration_ms: Date.now() - startedAt,
        file_count: files.length
      })
      return files
    } finally {
      try {
        await fs.promises.unlink(tmpZip)
      } catch {}
    }
  } catch (err) {
    telemetry.capture(EVENTS.NODE.INSTALLED, {
      node_id: nodeId,
      version: resolvedVersion,
      action: 'install',
      result: 'failure',
      duration_ms: Date.now() - startedAt,
      ...buildErrorFields(err)
    })
    throw err
  }
}

export async function switchCnrVersion(
  nodeId: string,
  newVersion: string,
  nodePath: string,
  sendOutput: (text: string) => void
): Promise<string[]> {
  const startedAt = Date.now()
  let resolvedVersion = newVersion
  try {
    const info = await getCnrInstallInfo(nodeId, newVersion)
    if (!info) {
      throw new Error(`Failed to get install info for ${nodeId}@${newVersion}`)
    }
    resolvedVersion = info.version

    const trackingPath = path.join(nodePath, TRACKING_FILE)
    const oldFiles = new Set<string>()
    try {
      const content = await fs.promises.readFile(trackingPath, 'utf-8')
      for (const line of content.split('\n')) {
        const trimmed = line.trim()
        if (trimmed) oldFiles.add(trimmed)
      }
    } catch {}

    const stamp = Date.now()
    const tmpZip = path.join(os.tmpdir(), `cnr-${nodeId}-${newVersion}-${stamp}.zip`)
    const tmpExtract = path.join(os.tmpdir(), `cnr-${nodeId}-${newVersion}-${stamp}`)

    try {
      sendOutput(`Downloading ${nodeId}@${info.version}...\n`)
      await download(info.downloadUrl, tmpZip, null, { validateUrl: isSecurePublicDownloadUrl })

      sendOutput(`Extracting ${nodeId}@${info.version}...\n`)
      await fs.promises.mkdir(tmpExtract, { recursive: true })
      await extract(tmpZip, tmpExtract)

      const newFiles = walkDir(tmpExtract)
      const newFileSet = new Set(newFiles)

      await fs.promises.mkdir(nodePath, { recursive: true })
      await fs.promises.cp(tmpExtract, nodePath, { recursive: true, force: true })

      const garbageFiles: string[] = []
      const garbageDirs = new Set<string>()
      for (const oldFile of oldFiles) {
        if (!newFileSet.has(oldFile)) {
          garbageFiles.push(oldFile)
          let dir = oldFile
          while (true) {
            const parent = dir.substring(0, dir.lastIndexOf('/'))
            if (!parent) break
            garbageDirs.add(parent)
            dir = parent
          }
        }
      }

      for (const file of garbageFiles) {
        try {
          await fs.promises.unlink(path.join(nodePath, file.split('/').join(path.sep)))
        } catch {}
      }

      const sortedDirs = [...garbageDirs].sort((a, b) => b.length - a.length)
      for (const dir of sortedDirs) {
        try {
          await fs.promises.rmdir(path.join(nodePath, dir.split('/').join(path.sep)))
        } catch {}
      }

      await fs.promises.writeFile(path.join(nodePath, TRACKING_FILE), newFiles.join('\n') + '\n')

      sendOutput(`Switched ${nodeId} to ${info.version}\n`)
      telemetry.capture(EVENTS.NODE.INSTALLED, {
        node_id: nodeId,
        version: info.version,
        action: 'switch',
        result: 'success',
        duration_ms: Date.now() - startedAt,
        file_count: newFiles.length
      })
      return newFiles
    } finally {
      try {
        await fs.promises.unlink(tmpZip)
      } catch {}
      try {
        await fs.promises.rm(tmpExtract, { recursive: true, force: true })
      } catch {}
    }
  } catch (err) {
    telemetry.capture(EVENTS.NODE.INSTALLED, {
      node_id: nodeId,
      version: resolvedVersion,
      action: 'switch',
      result: 'failure',
      duration_ms: Date.now() - startedAt,
      ...buildErrorFields(err)
    })
    throw err
  }
}
