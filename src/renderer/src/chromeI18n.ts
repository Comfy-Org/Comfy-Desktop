import { createI18n } from 'vue-i18n'
import { appI18nOptions } from '@renderer/lib/i18nOptions'
import en from './locales/en.json'
import zh from './locales/zh.json'
import zhTW from './locales/zh-TW.json'

export function createChromeI18n() {
  const i18n = createI18n({
    ...appI18nOptions,
    messages: { ...appI18nOptions.messages, zh: {}, 'zh-TW': {} }
  })
  i18n.global.mergeLocaleMessage('en', en)
  i18n.global.mergeLocaleMessage('zh', zh)
  i18n.global.mergeLocaleMessage('zh-TW', zhTW)
  return i18n
}
