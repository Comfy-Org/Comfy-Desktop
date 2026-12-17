import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { Parser, x } from 'tar'

const decompress = promisify(gunzip)

export const MAX_PREVIEW_BYTES = 64 * 1024 * 1024
export const PREVIEW_ENTRIES = ['panel', 'comfyTitlePopup', 'comfySystemModal'] as const
const MAX_ENTRIES = 20_000
const MAX_EXTRACTED_BYTES = 256 * 1024 * 1024

export interface ShellPreview {
  directory: string
  commit: string
}

export async function unpackShellPreview(
  bundle: Buffer,
  desktopVersion: string,
  cache: string,
  signal?: AbortSignal
): Promise<ShellPreview> {
  if (bundle.length === 0 || bundle.length > MAX_PREVIEW_BYTES) {
    throw new Error('Invalid Shell UI preview size')
  }

  signal?.throwIfAborted()
  const archive = await decompress(bundle, {
    maxOutputLength: Math.min(MAX_EXTRACTED_BYTES, bundle.length * 1000)
  })
  signal?.throwIfAborted()
  if (!/^[.a-zA-Z0-9_-]/.test(archive.toString('latin1', 0, 1))) {
    throw new Error('Invalid Shell UI preview files')
  }
  await mkdir(cache, { recursive: true, mode: 0o700 })
  const directory = await mkdtemp(path.join(cache, 'renderer-'))
  try {
    const missing = new Set(PREVIEW_ENTRIES.map((entry) => `${entry}.html`))
    const seen = new Set<string>()
    let entries = 0
    await new Promise<void>((resolve, reject) => {
      signal?.throwIfAborted()
      const parser = new Parser({ strict: true })
      function rejectArchive() {
        parser.abort(new Error('Invalid Shell UI preview files'))
      }
      parser.on('ignoredEntry', rejectArchive)
      parser.on('meta', () => {
        if (++entries > MAX_ENTRIES) rejectArchive()
      })
      parser.on('error', reject)
      parser.once('end', resolve)
      parser.on('entry', (entry) => {
        const name = entry.path.replace(/^\.\//, '').replace(/\/$/, '')
        if (entry.type === 'File') missing.delete(name)
        if (
          (entry.type !== 'File' && entry.type !== 'Directory') ||
          path.posix.isAbsolute(name) ||
          /[\\:\0]/.test(name) ||
          name.split('/').includes('..') ||
          name.toLowerCase() === 'bundle.tar' ||
          (entry.type === 'File' && (!name || name === '.')) ||
          seen.has(name.toLowerCase()) ||
          ++entries > MAX_ENTRIES
        ) {
          rejectArchive()
          return
        }
        seen.add(name.toLowerCase())
        entry.resume()
      })
      parser.end(archive)
    })
    if (missing.size > 0) {
      throw new Error('Invalid Shell UI preview files')
    }
    signal?.throwIfAborted()
    const archivePath = path.join(directory, 'bundle.tar')
    await writeFile(archivePath, archive, { mode: 0o600, signal })
    await x({ file: archivePath, cwd: directory, strict: true, noChmod: true })
    await rm(archivePath)
    const metadata: unknown = JSON.parse(
      await readFile(path.join(directory, 'preview.json'), 'utf8')
    )
    if (
      !metadata ||
      typeof metadata !== 'object' ||
      !('schema' in metadata) ||
      metadata.schema !== 1 ||
      !('desktopVersion' in metadata) ||
      metadata.desktopVersion !== desktopVersion ||
      !('platformCommit' in metadata) ||
      typeof metadata.platformCommit !== 'string' ||
      !/^[a-f0-9]{40}$/.test(metadata.platformCommit)
    ) {
      throw new Error('Incompatible Shell UI preview')
    }
    signal?.throwIfAborted()
    return { directory, commit: metadata.platformCommit }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
