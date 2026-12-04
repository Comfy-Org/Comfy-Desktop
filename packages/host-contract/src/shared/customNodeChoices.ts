export type CustomNodeChoice =
  { kind: 'registry'; id: string; name: string } | { kind: 'git'; url: string; name: string }

export interface CuratedCustomNode {
  id: string
  name: string
  descriptionKey: string
}

export const CURATED_CUSTOM_NODES: readonly CuratedCustomNode[] = [
  {
    id: 'comfyui-kjnodes',
    name: 'KJNodes',
    descriptionKey: 'newInstall.customNodes.curated.kjnodes'
  },
  {
    id: 'comfyui-videohelpersuite',
    name: 'Video Helper Suite',
    descriptionKey: 'newInstall.customNodes.curated.videoHelperSuite'
  },
  {
    id: 'comfyui-impact-pack',
    name: 'Impact Pack',
    descriptionKey: 'newInstall.customNodes.curated.impactPack'
  },
  {
    id: 'comfyui_controlnet_aux',
    name: 'ControlNet Auxiliary Preprocessors',
    descriptionKey: 'newInstall.customNodes.curated.controlnetAux'
  }
]

export const MAX_CUSTOM_NODE_CHOICES = 12

const REGISTRY_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/i
export function isRegistryNodeId(id: string): boolean {
  return REGISTRY_ID.test(id)
}

const REPO_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/

export function parseCustomNodeGitUrl(raw: string): { url: string; name: string } | null {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  if (parsed.search || parsed.hash) return null
  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length !== 2) return null
  const owner = segments[0]!
  const repo = segments[1]!.replace(/\.git$/i, '')
  if (!REPO_SEGMENT.test(owner) || !REPO_SEGMENT.test(repo) || /^\.+$/.test(repo)) return null
  return { url: `https://${parsed.host.toLowerCase()}/${owner}/${repo}`, name: repo }
}

export function customNodeChoiceKey(choice: CustomNodeChoice): string {
  return choice.kind === 'registry' ? `registry:${choice.id}` : `git:${choice.url.toLowerCase()}`
}

function normalizeOne(value: unknown): CustomNodeChoice | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.kind === 'registry' && typeof record.id === 'string' && isRegistryNodeId(record.id)) {
    const curated = CURATED_CUSTOM_NODES.find((node) => node.id === record.id)
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 100) : ''
    return { kind: 'registry', id: record.id, name: curated?.name ?? (name || record.id) }
  }
  if (record.kind === 'git' && typeof record.url === 'string') {
    const parsed = parseCustomNodeGitUrl(record.url)
    return parsed ? { kind: 'git', ...parsed } : null
  }
  return null
}

export function normalizeCustomNodeChoices(value: unknown): CustomNodeChoice[] {
  if (!Array.isArray(value)) return []
  const takenFolders = new Set<string>()
  const choices: CustomNodeChoice[] = []
  for (const item of value) {
    const choice = normalizeOne(item)
    if (!choice) continue
    const folder = customNodeDirName(choice).toLowerCase()
    if (takenFolders.has(folder)) continue
    takenFolders.add(folder)
    choices.push(choice)
    if (choices.length >= MAX_CUSTOM_NODE_CHOICES) break
  }
  return choices
}

export function customNodeDirName(choice: CustomNodeChoice): string {
  return choice.kind === 'registry' ? choice.id : choice.name
}

export function customNodeStepPhase(choice: CustomNodeChoice): string {
  return `custom-node:${customNodeDirName(choice)}`
}
