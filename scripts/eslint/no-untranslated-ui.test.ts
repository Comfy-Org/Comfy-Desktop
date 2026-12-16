import path from 'node:path'
import { Linter } from 'eslint'
import { describe, expect, it } from 'vitest'
import { parser as tsParser } from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'
import rule from './no-untranslated-ui'

const linter = new Linter()
const ruleId = 'desktop/no-untranslated-ui'
const root = path.resolve(import.meta.dirname, '../..')

function lint(source: string, file = 'src/main/dialog.ts') {
  const languageOptions = file.endsWith('.vue')
    ? { parser: vueParser, parserOptions: { parser: tsParser } }
    : { parser: tsParser }
  const messages = linter.verify(
    source,
    {
      files: ['**/*.{ts,vue}'],
      languageOptions,
      plugins: { desktop: { rules: { 'no-untranslated-ui': rule } } },
      rules: { [ruleId]: 'error' }
    },
    { filename: path.join(root, file) }
  )
  return messages.map((m) => m.ruleId ?? m.message)
}

describe('Desktop interface text', () => {
  it.each([
    "Menu.buildFromTemplate([{label:'Manage builds'}])",
    'const item = {label: `Open ${name}`}',
    "dialog.showMessageBox({buttons:[t('modal.ok'), 'Later']})",
    "dialog.showMessageBoxSync(parent, {message:'Are you sure?'})",
    "dialog.showMessageBox({detail:'Remove the build?'})",
    "const prompt = {buttons:[t('modal.ok')],message:'File missing'}",
    "dialog.showErrorBox(t('errors.title'), 'Try again')",
    "const options={buttonLabel: 'Next'}",
    "const prompt={cancelLabel:'Go back'}",
    "tray.setToolTip('Show Desktop')",
    "const item = {tooltip:'Open ' + name}",
    "const label = {title: busy ? 'Working' : t('app.ready')}",
    "const field={placeholder:hint ?? 'Choose a file'}",
    "const result={ok:false,message:err instanceof Error ? err.message : 'Something went wrong'}",
    'const result={ok:false,message: `Cannot open ${file}`}',
    "const action = {'aria-label': 'Confirm'}"
  ])('requires translations for %s', (source) => expect(lint(source)).toEqual([ruleId]))

  it.each([
    '<button>Start build</button>',
    '<img alt="Build icon"/>',
    '<button aria-label="Close"/>',
    '<input placeholder="Filter…"/>',
    '<Button confirm-label="Add"/>',
    '<button title="Cancel"/>',
    '<span tooltip="Open logs"/>',
    `<button v-tooltip.left="'Copy path'"/>`,
    `<button v-tooltip="{value:'Open settings'}"/>`,
    `<span :aria-label="open ? 'Close' : t('modal.ok')"/>`,
    '<span>{{ `Failed: ${message}` }}</span>',
    `<p v-text="'Choose a build'"/>`,
    '<script setup lang="ts">const a = {title:"Install"}</script>'
  ])('checks Vue text, bindings and scripts in %s', (source) => {
    const sfc = source.startsWith('<script') ? source : `<template>${source}</template>`
    expect(lint(sfc, 'src/renderer/src/Button.vue')).toEqual([ruleId])
  })

  it('allows translations, identifiers, technical values, names and diagnostics', () => {
    expect(
      lint(`
   const actions = [
     {label: t('actions.launch')}, {label: name}, {label:'CPU'},
     {label: 'English fallback',labelKey:'fileMenu.existing'},
     {role:'togglefullscreen'}, {label:'--listen'}, {title: 'https://example.org'}
   ]
   dialog.showMessageBox({message: t('common.retry'), buttons: [t('modal.ok'), name]})
   const result = {ok:false, message:t('errors.failure',{detail:err.message})}
   console.debug({label:'Worker status',title:'Diagnostics'})
   console.warn('Download failed',{message:'Diagnostic only'})
   throw new Error('No connection')
  `)
    ).toEqual([])
    expect(
      lint(
        `<template>
   <button v-tooltip="hint" :aria-label="t('common.close')" data-testid="close">
     {{ name }} · {{ active ? t('common.close') : t('modal.ok') }}
   </button>
   <input placeholder="--input-directory"/>
  </template>`,
        'src/renderer/src/Button.vue'
      )
    ).toEqual([])
  })

  it('keeps existing exceptions specific to the file, field, text and number of occurrences', () => {
    const main = 'src/main/index.ts'
    const item = "{ok:false,message:'Unknown source.'}"
    expect(lint(`const items=[${item},${item}]`, main)).toEqual([])
    expect(lint(`const items=[${item},${item},${item}]`, main)).toEqual([ruleId])
    expect(lint(`const item=${item}`)).toEqual([ruleId])
    expect(lint("const item={title:'Unknown source.'}", main)).toEqual([ruleId])
    expect(lint("const item={ok:false,message:'New failure.'}", main)).toEqual([ruleId])
  })

  it('catches a regression in a translated developer command', () => {
    expect(lint("const item={label:'Toggle Developer Tools'}", 'src/main/menu.ts')).toEqual([
      ruleId
    ])
  })
})
