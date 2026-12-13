import fs from 'fs'
import path from 'path'

export function realPathOf(p: string): string {
  const resolved = path.resolve(p)
  try {
    return fs.realpathSync(resolved)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    const parent = path.dirname(resolved)
    return parent === resolved ? resolved : path.join(realPathOf(parent), path.basename(resolved))
  }
}

function comparable(p: string): string {
  return path.resolve(p).toLowerCase()
}

export function isSameOrInside(child: string, parent: string): boolean {
  const rel = path.relative(comparable(parent), comparable(child))
  if (rel === '') return true
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

export function samePath(a: string, b: string): boolean {
  return comparable(a) === comparable(b)
}
