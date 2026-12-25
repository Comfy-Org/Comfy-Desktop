import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizePath, resolveConfig } from 'vite'
import { expect, it } from 'vitest'
import desktopConfig from '../../electron.vite.config'

for (const command of ['serve', 'build']) {
  it.for(['reka-ui', 'pinia'])(
    `resolves Desktop and linked Shell UI to the same %s during ${command}`,
    async (dependency, { onTestFinished }) => {
      const root = mkdtempSync(join(tmpdir(), 'desktop-renderer-'))
      onTestFinished(() => rmSync(root, { recursive: true, force: true }))
      const linked = join(root, 'linked')
      for (const base of [root, linked]) {
        const dir = join(base, 'node_modules', dependency)
        mkdirSync(dir, { recursive: true })
        writeFileSync(
          join(dir, 'package.json'),
          JSON.stringify({ name: dependency, main: 'index.js' })
        )
        writeFileSync(join(dir, 'index.js'), '')
        writeFileSync(join(base, 'renderer.js'), `import '${dependency}'`)
      }

      async function resolveImports(resolve) {
        const config = await resolveConfig(
          { root, configFile: false, envDir: false, resolve },
          command
        )
        const resolveId = config.createResolver()
        const desktop = await resolveId(dependency, normalizePath(join(root, 'renderer.js')))
        const shell = await resolveId(dependency, normalizePath(join(linked, 'renderer.js')))
        expect(desktop).toBeTruthy()
        expect(shell).toBeTruthy()
        return { desktop, shell }
      }

      const mode = command === 'build' ? 'production' : 'development'
      const { renderer } = desktopConfig({ command, mode })
      const separate = await resolveImports({ ...renderer.resolve, dedupe: [] })
      expect(separate.shell).not.toBe(separate.desktop)

      const { desktop, shell } = await resolveImports(renderer.resolve)
      expect(shell).toBe(desktop)
    }
  )
}
