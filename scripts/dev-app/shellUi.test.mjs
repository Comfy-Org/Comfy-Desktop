import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectShellUi } from './shellUi.mjs'

let root

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'desktop-shell-ui-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function installPublished(version) {
  const packageName = '@comfyorg/shell-ui'
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ devDependencies: { [packageName]: '0.1.26' } })
  )
  const installed = join(root, 'node_modules', packageName)
  mkdirSync(installed, { recursive: true })
  writeFileSync(join(installed, 'package.json'), JSON.stringify({ version }))
}

describe('Desktop dev shell source', () => {
  it('keeps the normal dev command and its Vite options', () => {
    expect(selectShellUi(['--watch', '--', '--shell-ui=example'], root)).toEqual({
      viteArgs: ['--watch', '--', '--shell-ui=example'],
      shellUiRoot: ''
    })
  })

  it('reports the published version and strips the source option', () => {
    installPublished('0.1.26')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(selectShellUi(['--shell-ui=published', '--watch'], root)).toEqual({
      viteArgs: ['--watch'],
      shellUiRoot: ''
    })
    expect(log).toHaveBeenCalledWith('Shell UI · published 0.1.26')
  })

  it('rejects an installed package that differs from the published pin', () => {
    installPublished('0.1.25')
    expect(() => selectShellUi(['--shell-ui=published'], root)).toThrow('Restore the published')
  })

  it.each([['--shell-ui'], ['--shell-ui=next'], ['--shell-ui=main', '--shell-ui=published']])(
    'rejects invalid source options %s',
    (...args) => {
      expect(() => selectShellUi(args, root)).toThrow('Choose one shell UI source')
    }
  )
})
