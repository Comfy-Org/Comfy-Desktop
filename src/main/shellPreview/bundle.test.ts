import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync, gunzipSync } from 'node:zlib'
import { c, Header } from 'tar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unpackShellPreview } from './bundle'

const commit = 'd'.repeat(40)
const version = '1.2.6'
let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'shell-preview-bundle-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function previewArchive(
  extra: string[] = [],
  panel = 'panel.html',
  directory = false
): Promise<Buffer> {
  const files = [panel, 'comfyTitlePopup.html', 'comfySystemModal.html']
  for (const file of files)
    if (directory && file === panel) await mkdir(path.join(root, file))
    else await writeFile(path.join(root, file), '<main>Preview</main>')
  await writeFile(
    path.join(root, 'preview.json'),
    JSON.stringify({ schema: 1, desktopVersion: version, platformCommit: commit })
  )
  const file = path.join(root, 'preview.tar.gz')
  await c({ cwd: root, file, gzip: true }, [...files, 'preview.json', ...extra])
  return readFile(file)
}

describe('installed Desktop Shell UI preview', () => {
  it('extracts a plain tar.gz archive for the exact Desktop version', async () => {
    const preview = await unpackShellPreview(await previewArchive(), version, root)
    expect(preview.commit).toBe(commit)
    expect(await readFile(path.join(preview.directory, 'panel.html'), 'utf8')).toContain('Preview')
  })

  it.each([
    ['Panel.html', false],
    ['panel.html', true]
  ] as const)('rejects invalid entry %s (directory %s)', async (name, directory) => {
    await expect(
      unpackShellPreview(await previewArchive([], name, directory), version, root)
    ).rejects.toThrow('Invalid Shell UI preview files')
  })

  it('counts metadata records toward the archive entry limit', async () => {
    const record = Buffer.alloc(1024)
    new Header({ path: 'pax', type: 'GlobalExtendedHeader', size: 11 }).encode(record)
    record.write('11 uid=100\n', 512)
    const tar = gunzipSync(await previewArchive())
    const archive = gzipSync(Buffer.concat([...Array<Buffer>(20_000).fill(record), tar]))
    await expect(unpackShellPreview(archive, version, root)).rejects.toThrow(
      'Invalid Shell UI preview files'
    )
    expect((await readdir(root)).some((name) => name.startsWith('renderer-'))).toBe(false)
  })

  it('rejects corrupt gzip data and cleans up the renderer', async () => {
    const bundle = await previewArchive()
    bundle.writeUInt8(bundle.readUInt8(bundle.length - 1) ^ 1, bundle.length - 1)
    await expect(unpackShellPreview(bundle, version, root)).rejects.toThrow()
    expect((await readdir(root)).some((name) => name.startsWith('renderer-'))).toBe(false)
  })

  it('rejects an otherwise valid preview built for a different Desktop release', async () => {
    await expect(unpackShellPreview(await previewArchive(), '1.2.7', root)).rejects.toThrow(
      'Incompatible'
    )
    expect((await readdir(root)).some((name) => name.startsWith('renderer-'))).toBe(false)
  })

  it('rejects symbolic links in a preview archive', async () => {
    await symlink('panel.html', path.join(root, 'alias.html'))
    await expect(
      unpackShellPreview(await previewArchive(['alias.html']), version, root)
    ).rejects.toThrow('Invalid Shell UI preview files')
  })
})
