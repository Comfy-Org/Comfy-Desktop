import { relative, resolve } from 'node:path'
import type { Rule } from 'eslint'

import baseline from './typed-type-sizes-baseline.json'

const root = resolve(import.meta.dirname, '../..')
const frozen: Record<string, number> = baseline

const DESKTOP_ONLY_STEP = '(?:ui|heading|subtitle|title|display)'
const TYPE_STEP = `(?:[2-9]?xs|x{2,3}s|sm|base|lg|[2-9]?xl|${DESKTOP_ONLY_STEP})`
const LENGTH = '[0-9.]+(?:px|rem|em|pt)'
const LINE_HEIGHT = '[0-9.]+(?:px|rem|em|pt)?'
const TYPED_TYPE_SIZE = new RegExp(
  [
    `(?<![\\w-])text-\\[(?:length:)?${LENGTH}\\](?:\\/\\[${LINE_HEIGHT}\\])?`,
    `(?<![\\w-])text-${TYPE_STEP}\\/\\[${LINE_HEIGHT}\\]`,
    `(?<![\\w-])text-${DESKTOP_ONLY_STEP}(?![\\w-])`,
    `(?<![\\w-])leading-\\[${LINE_HEIGHT}\\]`,
    `(?<![\\w-])(?:font-size|line-height)\\s*:\\s*${LINE_HEIGHT}(?![\\w.%])`
  ].join('|'),
  'g'
)

export function findTypedTypeSizes(text: string) {
  return [...text.matchAll(TYPED_TYPE_SIZE)].map((match) => ({
    value: match[0],
    index: match.index
  }))
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require design system text steps instead of typed-in or Desktop-only font sizes and line heights'
    },
    schema: [],
    messages: {
      typed:
        'Type size "{{value}}" is typed in or Desktop-only. Use a design system text step such as text-xs, text-sm or text-base instead; see scripts/eslint/README.md. This file may keep {{allowed}} older ones, frozen in scripts/eslint/typed-type-sizes-baseline.json, and must not add more.'
    }
  },
  create(context) {
    const source = context.sourceCode
    const file = relative(root, context.physicalFilename).split('\\').join('/')
    const allowed = frozen[file] ?? 0

    return {
      Program() {
        const found = findTypedTypeSizes(source.text)
        if (found.length <= allowed) return
        for (const { value, index } of found.slice(allowed)) {
          context.report({
            loc: {
              start: source.getLocFromIndex(index),
              end: source.getLocFromIndex(index + value.length)
            },
            messageId: 'typed',
            data: { value, allowed: String(allowed) }
          })
        }
      }
    }
  }
} satisfies Rule.RuleModule
