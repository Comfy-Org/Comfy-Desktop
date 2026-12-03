const EXTENSION = /\.[A-Za-z0-9]{1,5}$/
const AFTER_SEPARATOR = /(?<=[_\-./])/

export function fileNameParts(name: string): string[] {
  const ext = name.match(EXTENSION)?.[0] ?? ''
  const stem = ext ? name.slice(0, -ext.length) : name
  const parts = stem.split(AFTER_SEPARATOR).filter(Boolean)
  if (!parts.length) return [name]
  parts[parts.length - 1] += ext
  return parts
}
