type JsonRecord = Record<string, unknown>

export function runsOnCloud(data: JsonRecord): boolean {
  return data.works_on_cloud === true
}

export function needsCustomNodes(data: JsonRecord): boolean {
  const nodes = data.requires_custom_nodes
  if (nodes === undefined || nodes === null || nodes === false) return false
  return !Array.isArray(nodes) || nodes.length > 0
}
