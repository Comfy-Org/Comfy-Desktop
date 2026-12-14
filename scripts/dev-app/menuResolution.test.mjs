import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizePath, resolveConfig } from 'vite'
import { expect, it } from 'vitest'
import desktopConfig from '../../electron.vite.config'

it('resolves menu roots and items to one copy of Reka UI', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-menu-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const linked = join(root, 'linked')
  for (const base of [root, linked]) {
    const dir = join(base, 'node_modules', 'reka-ui')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'reka-ui', main: 'index.js' }))
    writeFileSync(join(dir, 'index.js'), '')
  }

  const menuFile = normalizePath(join(root, 'Menu.js'))
  const itemFile = normalizePath(join(linked, 'Item.js'))
  writeFileSync(menuFile, "import 'reka-ui'")
  writeFileSync(itemFile, "import 'reka-ui'")

  async function resolveMenus(resolve) {
    const config = await resolveConfig(
      { root, configFile: false, envFile: false, resolve },
      'serve'
    )
    const resolveId = config.createResolver()
    const menu = await resolveId('reka-ui', menuFile)
    const item = await resolveId('reka-ui', itemFile)
    expect(menu).toBeTruthy()
    expect(item).toBeTruthy()
    return { menu, item }
  }

  const { renderer } = desktopConfig({ command: 'serve', mode: 'development' })
  const separate = await resolveMenus({ ...renderer.resolve, dedupe: [] })
  expect(separate.item).not.toBe(separate.menu)

  const { menu, item } = await resolveMenus(renderer.resolve)
  expect(item).toBe(menu)
})
