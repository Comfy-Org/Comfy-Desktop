import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMFY_DESKTOP_HOST_CHANNELS } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

describe('hostedHomePreload', () => {
  const source = readFileSync(path.join(__dirname, 'hostedHomePreload.ts'), 'utf8')

  it('imports no runtime code, since a sandboxed preload cannot load a shared chunk', () => {
    const imports = [...source.matchAll(/^import (?!type )[^\n]* from '([^']+)'/gm)].map(
      (m) => m[1]
    )
    expect(imports).toEqual(['electron'])
  })

  it('names the same channels as main', () => {
    for (const channel of Object.values(COMFY_DESKTOP_HOST_CHANNELS)) {
      expect(source).toContain(`'${channel}'`)
    }
  })
})
