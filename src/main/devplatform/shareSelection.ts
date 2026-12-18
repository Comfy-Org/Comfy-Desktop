import type { LocalBuildContents } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import { localModelName } from './buildContents'
import { deployModelDraft } from './deployModels'

interface LocalSelection {
  kind: 'share' | 'run' | 'managed'
  installationId: string | null
  name: string
  removedNodes: string[]
  removedModels: string[]
  searchLargeNames?: string[]
  runsOnCloud: boolean
  targetOs: string[]
}

function kept(
  shown: { name: string; sizeBytes: number }[],
  current: { name: string; sizeBytes?: number }[],
  removed: string[]
) {
  const sizes = new Map(shown.map((item) => [item.name, item.sizeBytes]))
  const names = new Set(current.map((item) => item.name))
  if (
    sizes.size !== shown.length ||
    names.size !== sizes.size ||
    names.size !== current.length ||
    current.some(
      ({ name, sizeBytes }) =>
        !sizes.has(name) || (sizeBytes !== undefined && sizeBytes !== sizes.get(name))
    ) ||
    removed.some((name) => !names.delete(name))
  )
    throw new Error('The build changed. Review it again.')
  return names
}

export async function prepareLocalShare(
  preview: { installationId: string; contents: LocalBuildContents },
  snapshot: SnapshotUploadEnvelope,
  request: LocalSelection,
  jobs: Omit<Parameters<typeof deployModelDraft>[2], 'confirmSearch'> & {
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
    enabled.map(({ dirName }) => ({ name: dirName })),
    request.removedNodes
  )
  const models = kept(
    preview.contents.models,
    snapshot.models.map((model) => ({
      name: localModelName(model),
      sizeBytes: model.size
    })),
    request.removedModels
  )
  const ids = snapshot.models.flatMap((model, index) =>
    models.has(localModelName(model)) ? [String(index)] : []
  )
  const customNodes = enabled.filter((node) => nodes.has(node.dirName))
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
  const large = new Set(request.searchLargeNames)
  const remaining = new Set<string>()
  return deployModelDraft(
    selected,
    { ids, searchLarge: large.size > 0 },
    {
      ...jobs,
      async approve(files, budget) {
        const approval = await jobs.approve(files, budget)
        if (
          approval.action === 'continue' &&
          approval.searchRemaining &&
          !approval.uploadIds.length
        )
          for (const name of approval.searchNames ?? []) remaining.add(name)
        return approval
      },
      async confirmSearch(stage, proposed) {
        const allowed = stage === 'large' ? large : remaining
        return proposed.every((name) => allowed.has(name))
      }
    },
    signal
  )
}
