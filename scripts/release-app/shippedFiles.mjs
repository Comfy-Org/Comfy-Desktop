import { getRawHeader } from '@electron/asar'

const builtFolders = ['out/', 'node_modules/', 'resources/fonts/']

function pathsBelow(folder, prefix = '') {
  return Object.entries(folder).flatMap(([name, entry]) =>
    entry.files ? pathsBelow(entry.files, `${prefix}${name}/`) : [`${prefix}${name}`]
  )
}

export function unexpectedFiles(archive, tracked) {
  const expected = new Set([...tracked, 'lib/fta-sidecar.pyz'])
  const shipped = pathsBelow(getRawHeader(archive).header.files)
  return shipped.filter(
    (file) => !expected.has(file) && !builtFolders.some((folder) => file.startsWith(folder))
  )
}
