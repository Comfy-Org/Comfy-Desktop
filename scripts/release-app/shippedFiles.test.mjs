import { createPackage } from '@electron/asar'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { unexpectedFiles } from './shippedFiles.mjs'

async function buildArchive(files, onTestFinished) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'release-asar-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  const source = path.join(folder, 'app')
  const archive = path.join(folder, 'app.asar')
  for (const file of files) {
    const target = path.join(source, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, 'fixture')
  }
  await createPackage(source, archive)
  return archive
}

it('allows tracked paths, bundled code, dependencies and fetched fonts', async ({
  onTestFinished
}) => {
  const tracked = ['package.json', 'assets/icon.png']
  const archive = await buildArchive(
    [...tracked, 'out/main/index.js', 'node_modules/semver/index.js', 'resources/fonts/Brand.otf'],
    onTestFinished
  )
  expect(unexpectedFiles(archive, tracked)).toEqual([])
})

it('accepts the generated template search sidecar but reports its neighbors', async ({
  onTestFinished
}) => {
  const archive = await buildArchive(
    ['lib/fta-sidecar.pyz', 'lib/fta-sidecar.pyz.bak', 'lib/extra.json'],
    onTestFinished
  )
  expect(unexpectedFiles(archive, []).sort()).toEqual(['lib/extra.json', 'lib/fta-sidecar.pyz.bak'])
})

it('reports build leftovers, including in directories with similar names', async ({
  onTestFinished
}) => {
  const files = ['todesktop-build.log', 'output/extra.json', 'resources/fonts-old/extra.ttf']
  const archive = await buildArchive(['package.json', ...files], onTestFinished)
  expect(unexpectedFiles(archive, ['package.json']).sort()).toEqual(files.sort())
})
