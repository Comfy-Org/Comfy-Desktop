import type { SnapshotDiffResult, SnapshotListData } from '../types/ipc'
import { formatRelativeFromMs, type Translator } from './datetime'

const _snapshotListCache = new Map<string, SnapshotListData>()
export function getCachedSnapshotList(installationId: string): SnapshotListData | null {
  return _snapshotListCache.get(installationId) ?? null
}
export function setCachedSnapshotList(installationId: string, data: SnapshotListData): void {
  _snapshotListCache.set(installationId, data)
}

export async function shareLatestSnapshot(
  installationId: string
): Promise<{ ok: true } | { ok: false; reason: 'none' | 'error'; message?: string }> {
  const list = await window.api.getSnapshots(installationId)
  const latest = list?.snapshots?.[0]?.filename
  if (!latest) return { ok: false, reason: 'none' }
  const result = await window.api.exportSnapshot(installationId, latest)
  if (result.ok) return { ok: true }
  if (result.message) return { ok: false, reason: 'error', message: result.message }
  return { ok: true }
}

const LEGACY_SENTINEL_LABELS = new Set(['before-update', 'after-update', 'after-restore'])

export function isDisplayableLabel(label: string | null | undefined): boolean {
  return !!label && !LEGACY_SENTINEL_LABELS.has(label)
}

export function triggerLabel(trigger: string, t: (key: string) => string): string {
  switch (trigger) {
    case 'boot':
      return t('snapshots.triggerBoot')
    case 'restart':
      return t('snapshots.triggerRestart')
    case 'manual':
      return t('snapshots.triggerManual')
    case 'pre-update':
      return t('snapshots.triggerPreUpdate')
    case 'post-update':
      return t('snapshots.triggerPostUpdate')
    case 'post-restore':
      return t('snapshots.triggerPostRestore')
    default:
      return trigger
  }
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString()
}

export function formatNodeVersion(node: { version?: string; commit?: string }): string {
  if (node.version) return node.version
  if (node.commit) return node.commit.slice(0, 7)
  return '—'
}

export function formatRelative(iso: string, t: Translator): string {
  return formatRelativeFromMs(new Date(iso).getTime(), t)
}

export function diffHasChanges(diff: SnapshotDiffResult): boolean {
  return (
    diff.comfyuiChanged ||
    diff.updateChannelChanged ||
    diff.nodesAdded.length > 0 ||
    diff.nodesRemoved.length > 0 ||
    diff.nodesChanged.length > 0 ||
    diff.pipsAdded.length > 0 ||
    diff.pipsRemoved.length > 0 ||
    diff.pipsChanged.length > 0
  )
}
