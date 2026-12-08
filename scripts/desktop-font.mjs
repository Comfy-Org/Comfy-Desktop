import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const name = 'fonts/PPFormula-Extrabold.otf'
const file = fileURLToPath(new URL('../resources/' + name, import.meta.url))

export function desktopFont() {
  return {
    name: 'desktop-font',
    configureServer(server) {
      server.middlewares.use('/' + name, (_request, response, next) => {
        if (!existsSync(file)) return next()
        response.setHeader('Content-Type', 'font/otf')
        response.end(readFileSync(file))
      })
    },
    generateBundle() {
      if (existsSync(file))
        this.emitFile({ type: 'asset', fileName: name, source: readFileSync(file) })
    }
  }
}
