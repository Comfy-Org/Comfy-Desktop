import { createI18n } from 'vue-i18n'
import { appI18nOptions } from '@renderer/lib/i18nOptions'
import en from './locales/en.json'
import zh from './locales/zh.json'

export function createChromeI18n() {
  const i18n = createI18n({ ...appI18nOptions, messages: { ...appI18nOptions.messages, zh: {} } })
  i18n.global.mergeLocaleMessage('en', en)
  i18n.global.mergeLocaleMessage('zh', zh)
  return i18n
}
