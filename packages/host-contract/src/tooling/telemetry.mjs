import { URL } from 'node:url'
import { readFileSync } from 'node:fs'

const registry = '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
const baseline = JSON.parse(
  readFileSync(new URL('./telemetry-events.json', import.meta.url), 'utf8')
)
const keys = new Map()
for (const [domain, actions] of Object.entries(baseline)) {
  for (const [action, name] of Object.entries(actions)) {
    keys.set(name, `EVENTS.${domain}.${action}`)
  }
}

const guide = 'See docs/guidance/telemetry.md.'
const prefix = /^comfy\.(?:platform|desktop|unified_platform)\./
const calls = new Set([
  'emitTelemetryAction',
  'captureTelemetry',
  'captureDesktopEvent',
  'trackTelemetryAction',
  'emitTelemetry',
  'trackedStep'
])

function isProducer(callee, source) {
  if (callee.type === 'MemberExpression') {
    const name = callee.property.name
    return (
      calls.has(name) ||
      (['telemetry', 'mainTelemetry'].includes(callee.object.name) &&
        ['emit', 'capture', 'stageStartupEvent'].includes(name))
    )
  }
  if (callee.type !== 'Identifier') return false
  if (calls.has(callee.name)) return true
  return isImportedProducer(callee, source)
}

function isImportedProducer(callee, source) {
  const definition = findBinding(source, callee, callee.name)
  return (
    definition?.type === 'ImportBinding' &&
    definition.parent.source.value.endsWith('/telemetry') &&
    ['emit', 'capture', 'stageStartupEvent', 'emitTelemetryAction', 'trackedStep'].includes(
      definition.node.imported?.name
    )
  )
}

function isNonEvent(parent, value) {
  if (value === 'comfy.platform.' && parent.callee?.property?.name === 'startsWith') return true
  if (parent.type === 'VariableDeclarator') {
    return parent.id.name?.endsWith('_KEY') || parent.id.name === 'SAMPLE_BUCKET_SALT'
  }
  return parent.type === 'CallExpression' && parent.callee.name === 'useLocalStorage'
}

function findBinding(source, node, name) {
  const binding = source.getScope(node)
  for (let scope = binding; scope; scope = scope.upper) {
    const variable = scope.set.get(name)
    if (!variable) continue
    return variable.defs[0]
  }
}

function isRegistryImport(definition) {
  return (
    definition.type === 'ImportBinding' &&
    definition.node.type === 'ImportSpecifier' &&
    definition.parent.source.value === registry &&
    definition.parent.importKind !== 'type' &&
    definition.node.importKind !== 'type' &&
    definition.node.imported.name === 'EVENTS'
  )
}

function fixName(source, node, key) {
  if (
    node.parent.type === 'TaggedTemplateExpression' ||
    node.parent.type === 'TSLiteralType' ||
    node.parent.key === node
  )
    return null
  const definition = findBinding(source, node, 'EVENTS')
  if (definition) {
    if (!isRegistryImport(definition)) return null
    return (fixer) => fixer.replaceText(node, key)
  }
  const first = source.ast.body[0]
  if (first.directive) return null
  return (fixer) => [
    fixer.insertTextBefore(first, `import { EVENTS } from '${registry}'\n`),
    fixer.replaceText(node, key)
  ]
}

function checkName(context, node, value, dynamic = false) {
  if (typeof value !== 'string' || !prefix.test(value) || isNonEvent(node.parent, value)) return
  const key = !dynamic && keys.get(value.replace(prefix, 'comfy.platform.'))
  if (!key) {
    context.report({
      node,
      message: `Unregistered telemetry name "${value}". Use EVENTS or a validated event factory. ${guide}`
    })
    return
  }
  context.report({
    node,
    message: `Use ${key} from ${registry}. ${guide}`,
    fix: fixName(context.sourceCode, node, key)
  })
}

function checkCall(context, node) {
  const [event, properties] = node.arguments
  if (!event || !isProducer(node.callee, context.sourceCode)) return
  const literal = event.type === 'TemplateLiteral' ? event.quasis[0].value.cooked : event.value
  if (typeof literal === 'string' && !prefix.test(literal)) {
    context.report({ node: event, message: `Use a registered EVENTS name. ${guide}` })
  }
  if (properties?.type === 'ObjectExpression') checkClient(context, properties)
}

function checkClient(context, properties) {
  const client = properties.properties.find((field) =>
    field.key?.type === 'Identifier' ? field.key.name === 'client' : field.key?.value === 'client'
  )
  if (client) context.report({ node: client, message: `Remove client. The host sets it. ${guide}` })
}

function create(context) {
  return {
    Literal(node) {
      checkName(context, node, node.value)
    },
    TemplateLiteral(node) {
      const [first] = node.quasis
      checkName(context, node, first.value.cooked, !first.tail)
    },
    CallExpression(node) {
      checkCall(context, node)
    }
  }
}

export default {
  rules: { 'registered-event': { meta: { type: 'problem', fixable: 'code', schema: [] }, create } }
}
