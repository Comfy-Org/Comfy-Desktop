import { createServer, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import type * as I18n from '../src/main/lib/i18n'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'

export async function renderAuthorizationPages(watchFile?: (file: string) => void) {
  const { default: tailwindcss } = await import('@tailwindcss/vite')
  const server = await createServer({
    configFile: false,
    plugins: [vue(), tailwindcss()],
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }
  })
  try {
    const { default: Page } = await server.ssrLoadModule(
      '/src/renderer/src/browserSignIn/AuthorizationComplete.vue'
    )
    const i18n = (await server.ssrLoadModule('/src/main/lib/i18n.ts')) as typeof I18n
    const pages: Record<string, string> = {}
    for (const { value: locale } of i18n.getAvailableLocales()) {
      i18n.init(locale)
      const page = h(Page, {
        locale,
        title: i18n.t('browserSignIn.complete'),
        message: i18n.t('browserSignIn.completeHint')
      })
      pages[locale] = '<!doctype html>' + (await renderToString(page))
    }
    for (const file of server.environments.ssr.moduleGraph.fileToModulesMap.keys()) {
      watchFile?.(file)
    }
    return pages
  } finally {
    await server.close()
  }
}

export function authorizationPages(): Plugin {
  const id = 'virtual:authorization-pages'
  return {
    name: 'authorization-pages',
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    async load(source) {
      if (source !== '\0' + id) return
      const pages = await renderAuthorizationPages((file) => this.addWatchFile(file))
      return `export default ${JSON.stringify(pages)}`
    }
  }
}
