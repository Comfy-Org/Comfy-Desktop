type JsonRecord = Record<string, unknown>

export function runsOnCloud(data: JsonRecord): boolean {
  return data.works_on_cloud === true
}

export function listsCustomNodes(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false
  return !Array.isArray(value) || value.length > 0
}

export function needsCustomNodes(data: JsonRecord): boolean {
  return listsCustomNodes(data.requires_custom_nodes)
}
