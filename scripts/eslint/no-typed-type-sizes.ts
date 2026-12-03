import { relative, resolve } from 'node:path'
import type { Rule } from 'eslint'

import baseline from './typed-type-sizes-baseline.json'

const root = resolve(import.meta.dirname, '../..')
const frozen: Record<string, number> = baseline

const TYPED_TYPE_SIZE =
  /(?<![\w-])(?:text-\[(?:length:)?[0-9.]+(?:px|rem|em|pt)\](?:\/\[[0-9.]+(?:px|rem|em|pt)?\])?|text-[a-z0-9-]+\/\[[0-9.]+(?:px|rem|em|pt)?\]|leading-\[[0-9.]+(?:px|rem|em|pt)?\])|(?<![\w-])(?:font-size|line-height)\s*:\s*[0-9.]+(?:px|rem|em|pt)?(?![\w.%])/g

export function findTypedTypeSizes(text: string) {
  return [...text.matchAll(TYPED_TYPE_SIZE)].map((match) => ({
    value: match[0],
    index: match.index
  }))
}

export function repoRelativePath(filename: string) {
  return relative(root, filename).split('\\').join('/')
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require theme type tokens instead of typed-in font sizes and line heights'
    },
    schema: [],
    messages: {
      typed:
        'Typed-in type size "{{value}}". Use a theme type token, such as text-ui. This file may keep {{allowed}} older ones, frozen in scripts/eslint/typed-type-sizes-baseline.json, and must not add more.'
    }
  },
  create(context) {
    const source = context.sourceCode
    const file = repoRelativePath(context.physicalFilename)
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
