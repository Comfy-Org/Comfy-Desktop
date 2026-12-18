import type { LocalBuildContents } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import { localModelName, nodeIdentity } from './buildContents'
import { deployModelDraft } from './deployModels'

interface LocalSelection {
  kind: 'share' | 'run' | 'managed'
  installationId: string | null
  name: string
  removedNodes: string[]
  removedModels: string[]
  runsOnCloud: boolean
  targetOs: string[]
}

function kept(
  shown: { name: string; type: string; sizeBytes: number }[],
  current: { name: string; type: string; sizeBytes?: number }[],
  removed: string[]
) {
  const reviewed = new Map(shown.map((item) => [item.name, item]))
  const names = new Set(current.map((item) => item.name))
  if (
    reviewed.size !== shown.length ||
    names.size !== reviewed.size ||
    names.size !== current.length ||
    current.some(({ name, type, sizeBytes }) => {
      const item = reviewed.get(name)
      return (
        !item || item.type !== type || (sizeBytes !== undefined && sizeBytes !== item.sizeBytes)
      )
    }) ||
    removed.some((name) => !names.delete(name))
  )
    throw new Error('The build changed. Review it again.')
  return names
}

export async function prepareLocalShare(
  preview: {
    installationId: string
    contents: LocalBuildContents
    nodeIdentities: ReadonlyMap<string, string>
  },
  snapshot: SnapshotUploadEnvelope,
  request: LocalSelection,
  jobs: Parameters<typeof deployModelDraft>[2] & {
    onNode?: (name: string, type: 'git' | 'cnr' | 'file') => Promise<void>
  },
  signal: AbortSignal
) {
  signal.throwIfAborted()
  const install = snapshot.snapshots[0]
  if (
    request.kind === 'managed' ||
    request.installationId !== preview.installationId ||
    !request.name.trim() ||
    (!request.runsOnCloud && !request.targetOs.includes('windows')) ||
    !install ||
    snapshot.snapshots.length !== 1 ||
    snapshot.modelsTruncated
  )
    throw new Error('Invalid local build selection.')
  const enabled = install.customNodes.filter((node) => node.enabled)
  const nodes = kept(
    preview.contents.nodes,
    enabled.map(({ dirName, type }) => ({ name: dirName, type })),
    request.removedNodes
  )
  const customNodes = enabled.filter((node) => nodes.has(node.dirName))
  if (customNodes.some((node) => preview.nodeIdentities.get(node.dirName) !== nodeIdentity(node)))
    throw new Error('The build changed. Review it again.')
  const models = kept(
    preview.contents.models,
    snapshot.models.map((model) => ({
      name: localModelName(model),
      type: model.folder,
      sizeBytes: model.size
    })),
    request.removedModels
  )
  const ids = snapshot.models.flatMap((model, index) =>
    models.has(localModelName(model)) ? [String(index)] : []
  )
  for (const node of customNodes) {
    signal.throwIfAborted()
    await jobs.onNode?.(node.dirName, node.type)
  }
  signal.throwIfAborted()
  const selected = {
    ...snapshot,
    installationName: request.name.trim(),
    snapshots: [{ ...install, customNodes }]
  }
  return deployModelDraft(selected, { ids }, jobs, signal)
}
