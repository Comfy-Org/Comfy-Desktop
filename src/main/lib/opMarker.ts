import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { hasTrackedChanges, readGitHead, rollbackComfySource } from './git'
import * as telemetry from './telemetry'
import { t } from './i18n'

const MARKER_NAME = '.comfyui-op-in-progress.json'

export interface OpMarker {
  op: 'update' | 'restore'
  preHead: string
  startedAt: number
  postHead?: string
  recoveryAttempts?: number
  backupBranch?: string
}

const MAX_RECOVERY_ATTEMPTS = 3

function unfinishedUpdate(): string {
  return t('buildUpdate.incomplete', { update: t('standalone.updateNow') })
}

function markerPath(installPath: string): string {
  return path.join(installPath, MARKER_NAME)
}

export function backupBranchHint(branchName: string | undefined): string {
  return branchName ? `\n${t('buildUpdate.backupBranch', { branch: branchName })}` : ''
}

export function rollbackStatusMessage(
  rolledBack: boolean,
  headSha: string,
  backupBranch: string | undefined
): string {
  return rolledBack
    ? t('buildUpdate.rolledBack', { commit: headSha.slice(0, 7) })
    : `${t('buildUpdate.rollbackFailed')}${backupBranchHint(backupBranch)}`
}

export async function writeOpMarker(installPath: string, marker: OpMarker): Promise<void> {
  const target = markerPath(installPath)
  const tmp = `${target}.${crypto.randomUUID()}.tmp`
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(marker), 'utf-8')
    await fs.promises.rename(tmp, target)
  } catch (err) {
    console.warn('Failed to write op-in-progress marker:', err)
    await fs.promises.rm(tmp, { force: true }).catch(() => {})
  }
}

export function readOpMarker(installPath: string): OpMarker | null {
  try {
    const m = JSON.parse(fs.readFileSync(markerPath(installPath), 'utf-8')) as OpMarker
    if ((m.op === 'update' || m.op === 'restore') && typeof m.preHead === 'string' && m.preHead) {
      return m
    }
  } catch {}
  return null
}

export async function clearOpMarker(installPath: string): Promise<void> {
  try {
    await fs.promises.unlink(markerPath(installPath))
  } catch {}
}

export async function completeOpMarker(installPath: string): Promise<void> {
  const marker = readOpMarker(installPath)
  if (marker && !marker.postHead) {
    const postHead = readGitHead(path.join(installPath, 'ComfyUI')) ?? marker.preHead
    await writeOpMarker(installPath, { ...marker, postHead })
  }
  await clearOpMarker(installPath)
}

export async function recoverInterruptedComfyOp(
  installPath: string,
  sendOutput?: (text: string) => void,
  onRollback?: () => void
): Promise<boolean> {
  const marker = readOpMarker(installPath)
  if (!marker) return false

  if (marker.postHead) {
    await clearOpMarker(installPath)
    return true
  }

  const comfyuiDir = path.join(installPath, 'ComfyUI')
  if (readGitHead(comfyuiDir) !== marker.preHead) {
    sendOutput?.(
      `\n${marker.op === 'restore' ? t('buildUpdate.restoreRecovery') : t('buildUpdate.updateRecovery')}\n`
    )
    const ok = await rollbackComfySource(comfyuiDir, marker.preHead, sendOutput)
    if (!ok || readGitHead(comfyuiDir) !== marker.preHead) {
      const attempts = (marker.recoveryAttempts ?? 0) + 1
      const gaveUp = attempts >= MAX_RECOVERY_ATTEMPTS && marker.op !== 'update'
      telemetry.emit(EVENTS.RECOVERY.FAILED, { op: marker.op, attempts, gave_up: gaveUp })
      const backupHint = backupBranchHint(marker.backupBranch)
      if (gaveUp) {
        console.warn(
          `Giving up rolling ComfyUI source back after ${attempts} attempts; dropping recovery marker.`
        )
        sendOutput?.(`\n⚠ ${t('buildUpdate.restoreAbandoned', { attempts })}${backupHint}\n`)
        await clearOpMarker(installPath)
        return true
      }
      await writeOpMarker(installPath, { ...marker, recoveryAttempts: attempts })
      throw new Error(
        marker.op === 'update'
          ? `${unfinishedUpdate()}${backupHint}`
          : `${t('buildUpdate.restoreRetry', { commit: marker.preHead.slice(0, 7) })}${backupHint}`
      )
    }
    telemetry.emit(EVENTS.RECOVERY.ROLLED_BACK, { op: marker.op })
    onRollback?.()
  }
  if (marker.op === 'update' && (await hasTrackedChanges(comfyuiDir)) !== false) {
    throw new Error(`${unfinishedUpdate()}${backupBranchHint(marker.backupBranch)}`)
  }
  await clearOpMarker(installPath)
  return true
}
