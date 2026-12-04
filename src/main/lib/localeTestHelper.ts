import fs from 'fs'
import path from 'path'

type TestLocale = 'en' | 'zh'

type Tree = Record<string, unknown>

function readJson(file: string): Tree {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf-8')) as Tree
}

function isTree(value: unknown): value is Tree {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function mergeTrees(base: Tree, override: Tree): Tree {
  const merged: Tree = { ...base }
  for (const [key, value] of Object.entries(override)) {
    const current = merged[key]
    merged[key] = isTree(current) && isTree(value) ? mergeTrees(current, value) : value
  }
  return merged
}

function readLocale(locale: TestLocale): Tree {
  return mergeTrees(
    readJson(`../../../node_modules/@comfyorg/shell-ui/locales/${locale}.json`),
    readJson(`../../renderer/src/locales/${locale}.json`)
  )
}

const messagesByLocale: Record<TestLocale, Record<string, unknown>> = {
  en: readLocale('en'),
  zh: readLocale('zh')
}

function lookupMessage(locale: TestLocale, key: string): string {
  let val: unknown = messagesByLocale[locale]
  for (const part of key.split('.')) {
    if (val == null || typeof val !== 'object') return key
    val = (val as Record<string, unknown>)[part]
  }
  return typeof val === 'string' ? val : key
}

export function lookupEnMessage(key: string): string {
  return lookupMessage('en', key)
}

export function translateMessage(
  locale: TestLocale,
  key: string,
  params?: Record<string, string | number>
): string {
  const message = lookupMessage(locale, key)
  if (!params) return message
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    params[name] !== undefined ? String(params[name]) : placeholder
  )
}
