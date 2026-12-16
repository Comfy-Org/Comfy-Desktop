import { relative, resolve } from 'node:path'
import type { Rule } from 'eslint'
import type { AST } from 'vue-eslint-parser'
import exceptions from './ui-copy-exceptions.json'

const root = resolve(import.meta.dirname, '../..')
const existing: Record<string, Record<string, number>> = exceptions
const fields = new Set([
  'title',
  'alt',
  'placeholder',
  'label',
  'tooltip',
  'description',
  'emptyMessage',
  'actionLabel',
  'buttonLabel',
  'buttons',
  'cancelLabel',
  'confirmLabel',
  'primaryLabel',
  'secondaryLabel',
  'toolTip',
  'ariaRoleDescription',
  'ariaValueText',
  'ariaLabel',
  'ariaDescription',
  'ariaPlaceholder',
  'ariaRoledescription',
  'ariaValuetext'
])
const technical =
  /^(?:https?:\/\/\S+|--[\w-]+|[a-zA-Z_][\w-]*(?:\.[\w-]+)+|Comfy(?:UI| Desktop|Builder)|GitHub|Hugging Face|PyTorch|Intel XPU|CPU|GPU|CUDA|ROCm|JSON|PNG|SVG|API|URL)$/u
const dialogs = new Set([
  'showMessageBox',
  'showMessageBoxSync',
  'showOpenDialog',
  'showSaveDialog',
  'alert',
  'confirm',
  'prompt'
])
type PropertyNode = Extract<Rule.Node, { type: 'Property' }>
type Member = Extract<Rule.Node, { type: 'ObjectExpression' }>['properties'][number]
type Value = PropertyNode['value'] | AST.Node | null

function isField(name: string): boolean {
  return fields.has(name.replace(/-([a-z])/g, (_: string, letter: string) => letter.toUpperCase()))
}

function keyOf(node: Member) {
  if (node.type !== 'Property' || node.computed) return
  if (node.key.type === 'Identifier') return node.key.name
  if (node.key.type === 'Literal' && typeof node.key.value === 'string') return node.key.value
}

function isFailure(members: Member[]): boolean {
  return members.some(
    (p) =>
      p.type === 'Property' &&
      keyOf(p) === 'ok' &&
      p.value.type === 'Literal' &&
      p.value.value === false
  )
}

function isDiagnostic(node: PropertyNode): boolean {
  const call = node.parent?.parent
  return (
    call?.type === 'CallExpression' &&
    call.callee.type === 'MemberExpression' &&
    call.callee.object.type === 'Identifier' &&
    ['console', 'logger'].includes(call.callee.object.name)
  )
}

function isDialog(node: PropertyNode) {
  if (
    node.parent?.type === 'ObjectExpression' &&
    node.parent.properties.some((p) => keyOf(p) === 'buttons')
  )
    return true
  const call = node.parent?.parent
  if (call?.type !== 'CallExpression') return false
  const { callee } = call
  if (callee.type === 'Identifier') return dialogs.has(callee.name)
  return (
    callee.type === 'MemberExpression' &&
    callee.property.type === 'Identifier' &&
    dialogs.has(callee.property.name)
  )
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      translate:
        'Translate this Desktop text with t() and add it to both locales. Keep diagnostics and names in parameters.'
    }
  },
  create(context) {
    const file = relative(root, context.physicalFilename).replaceAll('\\', '/')
    const remaining = new Map(Object.entries(existing[file] ?? {}))

    function check(node: Value | undefined, key: string): void {
      if (!node) return
      if (node.type === 'ConditionalExpression') {
        check(node.consequent, key)
        check(node.alternate, key)
        return
      }
      if (node.type === 'LogicalExpression') return check(node.right, key)
      if (node.type === 'BinaryExpression' && node.operator === '+') {
        if (node.left.type !== 'PrivateIdentifier') check(node.left, key)
        check(node.right, key)
        return
      }
      if (node.type === 'ArrayExpression') {
        for (const item of node.elements) if (item?.type !== 'SpreadElement') check(item, key)
        return
      }
      const value =
        node.type === 'TemplateLiteral'
          ? node.quasis.map((q) => q.value.cooked ?? q.value.raw).join('{}')
          : node.type === 'Literal' || node.type === 'VLiteral' || node.type === 'VText'
            ? node.value
            : undefined
      if (typeof value !== 'string' || !node.loc) return
      const text = value.trim()
      if (!/\p{L}/u.test(text) || technical.test(text)) return
      const entry = `${key}: ${text}`
      const count = remaining.get(entry) ?? 0
      if (count > 0) {
        remaining.set(entry, count - 1)
        return
      }
      context.report({ loc: node.loc, messageId: 'translate' })
    }

    const script: Rule.RuleListener = {
      Property(node) {
        if (node.parent?.type !== 'ObjectExpression') return
        const key = keyOf(node)
        if (!key || isDiagnostic(node)) return
        const members = node.parent.properties
        if (key === 'label' && members.some((m) => keyOf(m) === 'labelKey')) return
        if (
          isField(key) ||
          (key === 'message' && isFailure(members)) ||
          ((key === 'message' || key === 'detail') && isDialog(node))
        ) {
          check(node.value, key)
        }
      },
      CallExpression(node) {
        const { callee } = node
        if (callee.type !== 'MemberExpression' || callee.property.type !== 'Identifier') return
        const name = callee.property.name
        if (name !== 'showErrorBox' && name !== 'setToolTip') return
        for (const arg of node.arguments) if (arg.type !== 'SpreadElement') check(arg, name)
      }
    }

    const define = context.sourceCode.parserServices.defineTemplateBodyVisitor as
      | ((template: Record<string, unknown>, script: Rule.RuleListener) => Rule.RuleListener)
      | undefined
    if (!define) return script
    return define(
      {
        VText(node: AST.VText) {
          check(node, 'text')
        },
        VAttribute(node: AST.VAttribute | AST.VDirective) {
          if (!node.directive) {
            const key = node.key.rawName
            if (isField(key) || key === 'message') check(node.value, key)
            return
          }
          const name = node.key.name.name
          const arg = node.key.argument
          const expr = node.value?.expression
          if (name === 'tooltip' && expr?.type === 'ObjectExpression') {
            for (const prop of expr.properties) {
              if (
                prop.type === 'Property' &&
                prop.key.type === 'Identifier' &&
                prop.key.name === 'value'
              )
                check(prop.value, name)
            }
          }
          if (name === 'tooltip' || name === 'text') check(expr, name)
          if (
            name === 'bind' &&
            arg?.type === 'VIdentifier' &&
            (isField(arg.rawName) || arg.rawName === 'message')
          )
            check(expr, arg.rawName)
        },
        VExpressionContainer(node: AST.VExpressionContainer) {
          if (node.parent.type === 'VElement') check(node.expression, 'text')
        }
      },
      script
    )
  }
} satisfies Rule.RuleModule
