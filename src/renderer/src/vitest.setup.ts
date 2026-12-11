import { beforeAll } from 'vitest'
import { config } from '@vue/test-utils'

beforeAll(async () => {
  const { createChromeTestI18n } = await import('./chromeTestLocale')
  const plugins = config.global.plugins.filter(
    (plugin) => !(typeof plugin === 'object' && plugin !== null && 'global' in plugin)
  )
  config.global.plugins = [...plugins, createChromeTestI18n('en')]
})
