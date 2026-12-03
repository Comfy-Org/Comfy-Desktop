import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Linter } from 'eslint'
import { parser as tsParser } from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'
import { describe, expect, it } from 'vitest'

import rule, { findTypedTypeSizes } from './no-typed-type-sizes'
import baseline from './typed-type-sizes-baseline.json'

const root = resolve(import.meta.dirname, '../..')
const ruleId = 'desktop/no-typed-type-sizes'
const linter = new Linter()
const plugins = { desktop: { rules: { 'no-typed-type-sizes': rule } } }
const configs = [
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { ecmaVersion: 'latest', parser: tsParser }
    },
    plugins,
    rules: { [ruleId]: 'error' }
  },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tsParser },
    plugins,
    rules: { [ruleId]: 'error' }
  }
] satisfies Linter.Config[]

function lint(source: string, file = 'src/renderer/src/NewComponent.vue') {
  return linter.verify(source, configs, { filename: resolve(root, file) })
}

describe('no typed-in type sizes', () => {
  it.each([
    'text-[13px]',
    'md:text-[12px]',
    'text-[0.8125rem]',
    'text-[12px]/[16px]',
    'text-xs/[18px]',
    'text-xxs/[14px]',
    'leading-[1.4]',
    'leading-[18px]',
    'text-[length:13px]',
    'text-ui',
    'md:text-heading',
    'text-subtitle',
    'text-title',
    'text-display',
    'text-ui/[18px]'
  ])('rejects the class %s', (value) => {
    const messages = lint(`<template><p class="${value}">a</p></template>`)
    expect(messages.map(({ ruleId, message }) => ({ ruleId, message }))).toEqual([
      { ruleId, message: expect.stringContaining('Use a design system text step') }
    ])
  })

  it('rejects font-size and line-height numbers in TypeScript strings', () => {
    const messages = lint(
      "export const css = 'p { font-size: 13px; line-height: 1.5 }'\n",
      'src/main/NewWindow.ts'
    )
    expect(messages.map(({ line, column }) => ({ line, column }))).toEqual([
      { line: 1, column: 25 },
      { line: 1, column: 42 }
    ])
  })

  it.each([
    'text-sm',
    'text-xs',
    'text-base',
    'text-2xs',
    'text-sm/5',
    'leading-none',
    'leading-[inherit]',
    'leading-[normal]',
    'text-[length:var(--fs-body)]',
    'text-[var(--titlebar-icon)]',
    'text-[#e5e5e5]',
    'text-white/[0.5]',
    'text-base-foreground/[0.6]',
    'bg-ui/[0.5]',
    'text-title-foreground',
    'text-ui-muted'
  ])('allows %s', (value) => {
    expect(lint(`<template><p class="${value}">a</p></template>`)).toEqual([])
  })

  it('allows CSS that reads a variable or inherits', () => {
    expect(
      lint(
        "export const css = 'p { font-size: var(--text-ui); line-height: inherit }'\n",
        'src/main/A.ts'
      )
    ).toEqual([])
  })

  it('lets a frozen file keep its older sizes but not add one', () => {
    const [file, allowed] = Object.entries(baseline)[0] ?? ['', 0]
    const source = readFileSync(resolve(root, file), 'utf8')
    const fileType = file.endsWith('.vue') ? 'vue' : 'ts'
    expect(lint(source, file)).toEqual([])
    const added =
      fileType === 'vue'
        ? source.replace('</template>', '<p class="text-[13px]">a</p></template>')
        : `${source}\nexport const added = 'text-[13px]'\n`
    const messages = lint(added, file)
    expect(messages.map(({ message }) => message)).toEqual([
      expect.stringContaining(`may keep ${allowed} older ones`)
    ])
  })

  it('keeps the frozen list exact, so removed sizes cannot come back', () => {
    const stale = Object.entries(baseline).flatMap(([file, allowed]) => {
      if (!existsSync(resolve(root, file)))
        return [`${file}: file is gone, remove it from the list`]
      const actual = findTypedTypeSizes(readFileSync(resolve(root, file), 'utf8')).length
      return actual === allowed ? [] : [`${file}: frozen ${allowed}, found ${actual}`]
    })
    expect(stale, 'Lower these counts in scripts/eslint/typed-type-sizes-baseline.json').toEqual([])
  })
})
