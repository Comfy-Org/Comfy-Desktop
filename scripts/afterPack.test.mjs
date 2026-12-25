import { createRequire } from 'node:module'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import localAfterPack from './afterPack.mjs'

const require = createRequire(import.meta.url)
const { scripts } = require('../package.json')
const releaseAfterPack = require(path.resolve(scripts['todesktop:afterPack']))

async function linuxOptions(afterPack, name, desktop) {
  const options = { desktop }
  await afterPack({
    electronPlatformName: 'linux',
    targets: [{ name, options }],
    packager: { getResourcesDir: () => import.meta.dirname }
  })
  return options
}

describe.each(['appImage', 'deb'])('Linux %s launcher', (name) => {
  it('writes flat fields for ToDesktop releases and preserves the existing entry', async () => {
    const { desktop, description } = await linuxOptions(releaseAfterPack, name, { Keywords: 'AI;' })
    expect(desktop).toEqual({ Name: 'Comfy', Keywords: 'AI;' })
    expect(description).toBe('Create and run ComfyUI workflows')
  })

  it('writes the name inside the desktop entry for local builds', async () => {
    const { desktop, description } = await linuxOptions(localAfterPack, name)
    expect(desktop).toEqual({ entry: { Name: 'Comfy' } })
    expect(description).toBe('Create and run ComfyUI workflows')
  })
})
