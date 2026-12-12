import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveLocalShellBuild } from './localBuild'

let checkout: string
let renderer: string

beforeEach(async () => {
  checkout = await mkdtemp(path.join(tmpdir(), 'local-desktop-shell-'))
  renderer = path.join(checkout, 'out', 'renderer')
  await mkdir(renderer, { recursive: true })
  await writeFile(
    path.join(checkout, 'package.json'),
    JSON.stringify({ name: 'comfyui-desktop-2', version: '1.2.5' })
  )
  await Promise.all(
    ['panel', 'comfyTitlePopup', 'comfySystemModal'].map((entry) =>
      writeFile(path.join(renderer, `${entry}.html`), '<main>Local preview</main>')
    )
  )
})

afterEach(async () => {
  await rm(checkout, { recursive: true, force: true })
})

describe('local Desktop renderer', () => {
  it('opens a built checkout matching the installed Desktop version', async () => {
    await expect(resolveLocalShellBuild(checkout, '1.2.5')).resolves.toBe(renderer)
  })

  it('rejects a build from a different Desktop version', async () => {
    await expect(resolveLocalShellBuild(checkout, '1.2.6')).resolves.toBeNull()
  })

  it('rejects a checkout without a complete renderer build', async () => {
    await rm(path.join(renderer, 'comfySystemModal.html'))
    await expect(resolveLocalShellBuild(checkout, '1.2.5')).resolves.toBeNull()
  })
})
