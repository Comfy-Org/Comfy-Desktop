import { createPublicKey, verify } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { t, x } from 'tar'

export const MAX_PREVIEW_BYTES = 64 * 1024 * 1024
export const PREVIEW_ENTRIES = ['panel', 'comfyTitlePopup', 'comfySystemModal'] as const
const SIGNATURE_BYTES = 64
const MAX_EXTRACTED_BYTES = 256 * 1024 * 1024

export interface ShellPreview {
  directory: string
  commit: string
}

export async function unpackShellPreview(
  bundle: Buffer,
  publicKeyPem: string,
  desktopVersion: string,
  cache: string
): Promise<ShellPreview> {
  if (bundle.length <= SIGNATURE_BYTES || bundle.length > MAX_PREVIEW_BYTES) {
    throw new Error('Invalid Shell UI preview size')
  }
  const key = createPublicKey(publicKeyPem)
  const archive = bundle.subarray(SIGNATURE_BYTES)
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, archive, key, bundle.subarray(0, SIGNATURE_BYTES))
  ) {
    throw new Error('Invalid Shell UI preview signature')
  }

  await mkdir(cache, { recursive: true, mode: 0o700 })
  const directory = await mkdtemp(path.join(cache, 'renderer-'))
  try {
    const archivePath = path.join(directory, 'bundle.tar.gz')
    await writeFile(archivePath, archive, { mode: 0o600 })
    const missing = new Set(PREVIEW_ENTRIES.map((entry) => `${entry}.html`))
    const seen = new Set<string>()
    let bytes = 0
    let invalid = false
    await t({
      file: archivePath,
      strict: true,
      onReadEntry(entry) {
        const name = entry.path.replace(/^\.\//, '').replace(/\/$/, '')
        if (entry.type === 'File') missing.delete(name)
        bytes += entry.size
        if (
          (entry.type !== 'File' && entry.type !== 'Directory') ||
          path.posix.isAbsolute(name) ||
          /[\\:\0]/.test(name) ||
          name.split('/').includes('..') ||
          name.toLowerCase() === 'bundle.tar.gz' ||
          (entry.type === 'File' && (!name || name === '.')) ||
          seen.has(name.toLowerCase()) ||
          bytes > MAX_EXTRACTED_BYTES ||
          seen.size >= 20_000
        ) {
          invalid = true
        }
        seen.add(name.toLowerCase())
      }
    })
    if (invalid || missing.size > 0) {
      throw new Error('Invalid Shell UI preview files')
    }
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
    return { directory, commit: metadata.platformCommit }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
