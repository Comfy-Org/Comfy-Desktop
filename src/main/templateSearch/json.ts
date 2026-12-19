import fs from 'fs'
import path from 'path'

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export async function readJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.promises.readFile(filePath, 'utf8'))
  } catch {
    return null
  }
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.promises.mkdir(dir, { recursive: true })
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${Date.now().toString(36)}.tmp`
  )
  try {
    await fs.promises.writeFile(tempPath, JSON.stringify(value), 'utf8')
    await fs.promises.rename(tempPath, filePath)
  } catch (err) {
    await fs.promises.rm(tempPath, { force: true }).catch(() => {})
    throw err
  }
}
