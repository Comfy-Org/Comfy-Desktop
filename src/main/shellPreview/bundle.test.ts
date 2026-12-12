import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { c } from 'tar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { unpackShellPreview } from './bundle'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const publicPem = publicKey.export({ format: 'pem', type: 'spki' }).toString()
const commit = 'd'.repeat(40)
const version = '1.2.6'
let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'shell-preview-bundle-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function signedPreview(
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
  const archive = await readFile(file)
  return Buffer.concat([sign(null, archive, privateKey), archive])
}

describe('installed Desktop Shell UI preview', () => {
  it('extracts a CI-signed bundle for the exact Desktop version', async () => {
    const preview = await unpackShellPreview(await signedPreview(), publicPem, version, root)
    expect(preview.commit).toBe(commit)
    expect(await readFile(path.join(preview.directory, 'panel.html'), 'utf8')).toContain('Preview')
  })

  it.each([
    ['Panel.html', false],
    ['panel.html', true]
  ] as const)('rejects invalid entry %s (directory %s)', async (name, directory) => {
    await expect(
      unpackShellPreview(await signedPreview([], name, directory), publicPem, version, root)
    ).rejects.toThrow('Invalid Shell UI preview files')
  })

  it('rejects modified bundle bytes before extraction', async () => {
    const bundle = await signedPreview()
    bundle.writeUInt8(bundle.readUInt8(bundle.length - 1) ^ 1, bundle.length - 1)
    await expect(unpackShellPreview(bundle, publicPem, version, root)).rejects.toThrow('signature')
    expect((await readdir(root)).some((name) => name.startsWith('renderer-'))).toBe(false)
  })

  it('rejects an otherwise valid preview built for a different Desktop release', async () => {
    await expect(
      unpackShellPreview(await signedPreview(), publicPem, '1.2.7', root)
    ).rejects.toThrow('Incompatible')
    expect((await readdir(root)).some((name) => name.startsWith('renderer-'))).toBe(false)
  })

  it('rejects symbolic links in a signed archive', async () => {
    await symlink('panel.html', path.join(root, 'alias.html'))
    await expect(
      unpackShellPreview(await signedPreview(['alias.html']), publicPem, version, root)
    ).rejects.toThrow('Invalid Shell UI preview files')
  })
})
