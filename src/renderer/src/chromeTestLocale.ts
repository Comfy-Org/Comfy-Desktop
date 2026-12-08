import { config } from '@vue/test-utils'
import { createChromeI18n } from './chromeI18n'
import sharedZh from '@locales/zh.json'
import zh from './locales/zh.json'

export function createChromeTestI18n(locale: 'en' | 'zh') {
  const i18n = createChromeI18n()
  i18n.global.mergeLocaleMessage('zh', sharedZh)
  i18n.global.mergeLocaleMessage('zh', zh)
  i18n.global.locale.value = locale
  return i18n
}

export function setChromeTestLocale(locale: 'en' | 'zh'): void {
  const i18n = config.global.plugins.find(
    (plugin): plugin is ReturnType<typeof createChromeI18n> =>
      typeof plugin === 'object' && plugin !== null && 'global' in plugin
  )
  if (!i18n) throw new Error('The Desktop chrome i18n plugin is missing')
  i18n.global.locale.value = locale
}
