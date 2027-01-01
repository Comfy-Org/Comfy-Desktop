interface Messages {
  [key: string]: string | Messages
}

interface LocaleInfo {
  value: string
  label: string
}

const localeFiles = import.meta.glob<Messages>(
  '../../../node_modules/@comfyorg/shell-ui/locales/*.json',
  {
    eager: true,
    import: 'default'
  }
)
const desktopLocales = import.meta.glob<Messages>('../../renderer/src/locales/*.json', {
  eager: true,
  import: 'default'
})
const locales = new Map(
  Object.entries(localeFiles).map(([file, data]) => {
    const locale = file.slice(file.lastIndexOf('/') + 1, -'.json'.length)
    return [
      locale,
      deepMerge(data, desktopLocales[`../../renderer/src/locales/${locale}.json`] || {})
    ]
  })
)

let currentLocale = 'en'
let fallback: Messages = {}
let messages: Messages = {}

function deepMerge(base: Messages, override: Messages): Messages {
  const result: Messages = { ...base }
  for (const key of Object.keys(override)) {
    const resultVal = result[key]
    const overrideVal = override[key]
    if (
      typeof resultVal === 'object' &&
      resultVal !== null &&
      !Array.isArray(resultVal) &&
      typeof overrideVal === 'object' &&
      overrideVal !== null &&
      !Array.isArray(overrideVal)
    ) {
      result[key] = deepMerge(resultVal as Messages, overrideVal as Messages)
    } else if (overrideVal !== undefined) {
      result[key] = overrideVal
    }
  }
  return result
}

function resolveSystemLocale(
  locale: string,
  availableLocales: Iterable<string> = locales.keys()
): string {
  try {
    const requested = new Intl.Locale(locale.replaceAll('_', '-'))
    const available = new Set(availableLocales)
    if (available.has(requested.baseName)) return requested.baseName
    if (
      requested.language === 'zh' &&
      requested.maximize().script === 'Hant' &&
      available.has('zh-TW')
    ) {
      return 'zh-TW'
    }
    return available.has(requested.language) ? requested.language : 'en'
  } catch {
    return 'en'
  }
}

function init(locale?: string): void {
  currentLocale = locale || 'en'
  fallback = locales.get('en') || {}
  const localeMessages = currentLocale !== 'en' ? locales.get(currentLocale) : null
  if (currentLocale !== 'en' && !localeMessages) {
    currentLocale = 'en'
  }
  messages = localeMessages ? deepMerge(fallback, localeMessages) : fallback
}

function lookup(tree: Messages, key: string): string {
  const parts = key.split('.')
  let val: Messages | string | undefined = tree
  for (const p of parts) {
    if (val == null || typeof val !== 'object') return key
    val = val[p]
  }
  return typeof val === 'string' ? val : key
}

export function translationsFor(key: string): string[] {
  return Array.from(locales.values(), (tree) => lookup(tree, key))
}

function t(key: string, params?: Record<string, string | number>): string {
  return interpolate(lookup(messages, key), params)
}

export function tForLocale(
  locale: string,
  key: string,
  params?: Record<string, string | number>
): string {
  return interpolate(lookup(locales.get(locale) ?? fallback, key), params)
}

function interpolate(val: string, params?: Record<string, string | number>): string {
  if (params) {
    return val.replace(/\{(\w+)\}/g, (_, k: string) => {
      const replacement = params[k]
      return replacement !== undefined ? String(replacement) : `{${k}}`
    })
  }
  return val
}

function getMessages(): Messages {
  return messages
}

function getLocale(): string {
  return currentLocale
}

function getAvailableLocales(): LocaleInfo[] {
  return Array.from(locales, ([value, messages]) => ({
    value,
    label: typeof messages._label === 'string' ? messages._label : value
  }))
}

export { init, t, getMessages, getLocale, getAvailableLocales, resolveSystemLocale }
export type { Messages, LocaleInfo }
