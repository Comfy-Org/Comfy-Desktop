import { posix } from 'node:path'

export const eventName = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+$/

const relayedName = /^[\w$][\w$.:-]*(?: [\w$.:-]+)*$/

export function strings(source) {
  return [...source.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)].map((match) => match[2])
}

export function prefixRewrites(source = '') {
  const rules = []
  for (const [, pattern, literal, to] of source.matchAll(
    /\.replace\(\s*(?:\/\^comfy\\\.(\w+)\\\.\/|['"`]comfy\.(\w+)\.['"`])\s*,\s*['"`](comfy\.\w+\.)['"`]\s*\)/g
  ))
    rules.push([`comfy.${pattern ?? literal}.`, to])
  const sliced = /`(comfy\.\w+\.)\$\{\s*\w+\.slice\(/.exec(source)?.[1]
  const legacy = /\bconst\s+\w*PREFIX\w*\s*=\s*['"`](comfy\.\w+\.)['"`]/.exec(source)?.[1]
  if (sliced && legacy && sliced !== legacy) rules.push([legacy, sliced])
  return rules
}

function readTable(source, name, readEntries) {
  if (!new RegExp(`\\bconst\\s+${name}\\b`).test(source ?? '')) return { state: 'missing' }
  const body = new RegExp(
    `\\bconst\\s+${name}\\b[^=]*=\\s*new \\w+(?:<[^>]*>)?\\(\\s*(?:\\[([\\s\\S]*?)\\]\\s*,?\\s*)?\\)(?=;?[ \\t]*(?:\\n(?!\\s*\\.)|$))`
  ).exec(source)
  const entries = body ? readEntries(body[1] ?? '') : [undefined]
  return entries.includes(undefined) ? { state: 'unreadable', text: source } : { entries }
}

function readName(token, registry) {
  const literal = /^(['"`])([^'"`]*)\1$/.exec(token)?.[2]
  if (literal === undefined) return registry.get(token.replace(/^EVENTS\./, ''))
  return relayedName.test(literal) ? literal : undefined
}

export function readNameTable(source, name, registry) {
  return readTable(source, name, (body) => {
    const tokens = body.split(',').map((token) => token.trim())
    return [...new Set(tokens.filter(Boolean).map((token) => readName(token, registry)))]
  })
}

export function readRateTable(source, name, registry) {
  const pair = /\[\s*([^,[\]]+?)\s*,\s*([\w.]+)\s*,?\s*\]/g
  return readTable(source, name, (body) => {
    const rates = new Map()
    for (const [, token, rate] of body.matchAll(pair)) {
      const constant = new RegExp(`^const ${rate} = ([\\d.]+)$`, 'm').exec(source)?.[1]
      rates.set(readName(token, registry), Number(constant ?? rate))
    }
    const readable =
      !body.replace(pair, '').replace(/[\s,]/g, '') &&
      [...rates].every(([event, rate]) => event && Number.isFinite(rate))
    return readable ? [...rates] : [undefined]
  })
}

function withoutLayout(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '')
    .replace(/\s+/g, '')
}

export function namingCode(source, uses = /./) {
  if (source === undefined) return ''
  const functions = source.match(/^(?:export )?(?:async )?function [\s\S]*?^\}/gm) ?? []
  const constants = source.match(/^(?:export )?const [A-Z][A-Z0-9_]* = ['"`].*$/gm) ?? []
  const used = functions.filter((text) => uses.test(text))
  return used.length ? withoutLayout([...used, ...constants].join('\n')) : ''
}

export function namingHelpers(files, home) {
  const source = files.get(home) ?? ''
  const calls = [
    ...source.matchAll(/\bevent\s*[:=]\s*(?!event\.)([\w.]+)\(/g),
    ...source.matchAll(/(?<!\bif )\(\s*([\w.]+)\(event\)/g)
  ].map(([, name]) => name)
  const helpers = new Map()
  for (const name of new Set(calls)) {
    if (new RegExp(`\\bfunction ${name}\\(`).test(source)) continue
    const specifier = new RegExp(
      `^import \\{[^}]*\\b${name.split('.')[0]}\\b[^}]*\\} from ['"]([\\w@./-]+)['"]`,
      'm'
    ).exec(source)?.[1]
    const path = specifier?.startsWith('.')
      ? posix.join(posix.dirname(home), specifier)
      : specifier?.replace('@comfyorg/desktop-host-contract/', 'packages/host-contract/')
    const file = [`${path}.ts`, `${path}/index.ts`].find((candidate) => files.has(candidate))
    helpers.set(file ?? 'an unknown helper', file ? withoutLayout(files.get(file)) : null)
  }
  return helpers
}
