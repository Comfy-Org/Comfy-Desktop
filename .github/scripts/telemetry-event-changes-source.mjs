export const eventName = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+$/
export const builtPrefix = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+\.$/

const relayedName = /^[\w$][\w$.:-]*(?: [\w$.:-]+)*$/
const reference = /^EVENTS\.([A-Z0-9_]+\.[A-Z0-9_]+)$/
const knownReplace =
  /\.replace\(\s*(?:\/\^comfy\\\.\w+\\\.\/|(['"`])comfy\.\w+\.\1)\s*,\s*(['"`])comfy\.\w+\.\2\s*\)/g
const knownSlice =
  /(\w+)\.startsWith\((\w+)\)\s*\?\s*`comfy\.\w+\.\$\{\1\.slice\(\2\.length\)\}`\s*:\s*\1/g
const rewritten = '<rewrite>'
const plainEvent = /^(?:\w+\.)?event$|^EVENTS\.[A-Z0-9_]+\.[A-Z0-9_]+$/
const typeName = /^(?:string|unknown|typeof\b.*|[A-Z][a-z]\w*)(?:\s*[|&].*)?$/s
const ignoredWords = new Set(
  'await const else event false if let name new null return string true typeof undefined'.split(' ')
)

export function strings(source) {
  return [...source.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)].map((match) => match[2])
}

function squash(source) {
  return source.replace(/\s+/g, ' ').trim()
}

function readExpression(source, start, stopAtComma) {
  let depth = 0
  let quote
  for (let index = start; index < source.length; index++) {
    const char = source[index]
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = undefined
      continue
    }
    if (`'"\``.includes(char)) quote = char
    else if ('([{'.includes(char)) depth++
    else if (')]}'.includes(char) && --depth < 0) return source.slice(start, index).trim()
    else if (depth === 0 && (char === ';' || (stopAtComma && char === ',')))
      return source.slice(start, index).trim()
    else if (
      depth === 0 &&
      char === '\n' &&
      source.slice(start, index).trim() &&
      !/^\s*[.?:&|+]/.test(source.slice(index))
    )
      return source.slice(start, index).trim()
  }
  return source.slice(start).trim()
}

function splitEntries(table) {
  const source = table.replaceAll('\n', ' ')
  const entries = []
  for (let start = 0; start < source.length;) {
    const entry = readExpression(source, start, true)
    if (entry) entries.push(entry)
    const comma = source.indexOf(',', source.indexOf(entry, start) + entry.length)
    start = comma === -1 ? source.length : comma + 1
  }
  return entries
}

function declaration(source, name) {
  const match = new RegExp(`\\bconst\\s+${name}\\b[^=]*=(?!=)\\s*`).exec(source)
  if (!match) return undefined
  const expression = readExpression(source, match.index + match[0].length, false)
  return { expression, end: match.index + match[0].length + expression.length, start: match.index }
}

function readTable(source, name, constructor, readEntry) {
  if (source === undefined) return { state: 'missing' }
  const found = declaration(source, name)
  if (!found) return { state: 'missing' }
  const shape = new RegExp(
    `^new ${constructor}(?:<[^>]*>)?\\(\\s*(?:\\[([\\s\\S]*)\\]\\s*,?)?\\s*\\)$`
  )
  const body = shape.exec(found.expression)
  const entries = body ? splitEntries(body[1] ?? '').map(readEntry) : [undefined]
  return entries.includes(undefined)
    ? { state: 'unreadable', text: squash(source) }
    : { state: 'read', entries }
}

function nameReader(registry) {
  return (token) => {
    const literal = /^(['"`])([^'"`]*)\1$/.exec(token)?.[2]
    if (literal !== undefined) return relayedName.test(literal) ? literal : undefined
    return registry.get(reference.exec(token)?.[1])
  }
}

export function readNameTable(source, name, registry) {
  return readTable(source, name, 'Set', nameReader(registry))
}

export function readRateTable(source, name, registry) {
  const readName = nameReader(registry)
  return readTable(source, name, 'Map', (entry) => {
    const [token, rate, ...rest] = /^\[[\s\S]*\]$/.test(entry)
      ? splitEntries(entry.slice(1, -1))
      : []
    const eventNameValue = token && readName(token)
    const constant = /^\w+$/.test(rate ?? '') ? declaration(source, rate)?.expression : undefined
    const value = [rate, constant].find((text) => /^\d*\.?\d+$/.test(text ?? ''))
    return eventNameValue && value && !rest.length ? [eventNameValue, Number(value)] : undefined
  })
}

export function withoutTables(source, names) {
  if (source === undefined) return undefined
  const rates = names.flatMap(
    (name) => declaration(source, name)?.expression.match(/\b\w+\b/g) ?? []
  )
  const cuts = [...names, ...new Set(rates.filter((word) => /[A-Z]/.test(word)))]
    .map((name) => declaration(source, name))
    .filter(Boolean)
    .sort((a, b) => b.start - a.start)
  const rest = cuts.reduce((text, { start, end }) => text.slice(0, start) + text.slice(end), source)
  return squash(rest.replace(/^import\b[\s\S]*?from\s+['"][^'"]+['"];?$/gm, ''))
}

export function prefixRewrites(source = '') {
  const rules = []
  for (const [, from, to] of source.matchAll(
    /\.replace\(\s*(?:\/\^comfy\\\.(\w+)\\\.\/|['"`]comfy\.\w+\.['"`])\s*,\s*['"`](comfy\.\w+\.)['"`]\s*\)/g
  ))
    if (from) rules.push([`comfy.${from}.`, to])
  for (const [, from, to] of source.matchAll(
    /\.replace\(\s*['"`](comfy\.\w+\.)['"`]\s*,\s*['"`](comfy\.\w+\.)['"`]\s*\)/g
  ))
    rules.push([from, to])
  const sliced = /`(comfy\.\w+\.)\$\{\s*\w+\.slice\(/.exec(source)?.[1]
  const legacy =
    /\bconst\s+\w*PREFIX\w*\s*=\s*['"`](comfy\.\w+\.)['"`]/.exec(source)?.[1] ??
    /\.startsWith\(\s*['"`](comfy\.\w+\.)['"`]\s*\)/.exec(source)?.[1]
  if (sliced && legacy && sliced !== legacy) rules.push([legacy, sliced])
  return rules
}

function definitionIn(source, name) {
  const start = new RegExp(`\\bfunction\\s+${name}\\b`).exec(source)?.index
  if (start === undefined) return declaration(source, name)?.expression
  const end = source.indexOf('\n}', start)
  return end === -1 ? source.slice(start) : source.slice(start, end + 2)
}

function markRewrites(source) {
  return source.replace(knownReplace, rewritten).replace(knownSlice, `$1${rewritten}`)
}

function importedFrom(source, name) {
  for (const [, list, specifier] of source.matchAll(
    /^import\s+(?:type\s+)?(?:\w+\s*,\s*)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/gm
  ))
    for (const item of list.split(',')) {
      const [original, alias = original] = item
        .replace(/^\s*type\s+/, '')
        .trim()
        .split(/\s+as\s+/)
      if (alias === name) return { original, specifier }
    }
  return undefined
}

function createResolver(files) {
  const byModule = new Map()
  for (const path of files.keys()) {
    const module = path
      .replace(/(?:\/index)?\.\w+$/, '')
      .split('/')
      .at(-1)
    byModule.set(module, [...(byModule.get(module) ?? []), path])
  }
  const definitions = new Map()
  const define = (name, home) => {
    const key = `${home} ${name}`
    if (definitions.has(key)) return definitions.get(key)
    definitions.set(key, undefined)
    const source = files.get(home) ?? ''
    const local = definitionIn(source, name)
    let found = local && { text: markRewrites(local), home }
    const imported = local ? undefined : importedFrom(source, name)
    for (const path of byModule.get(imported?.specifier.split('/').at(-1)) ?? [])
      found ??= define(imported.original, path)
    definitions.set(key, found)
    return found
  }
  const inline = (expression, home) =>
    markRewrites(expression).replace(/\b(\w+)\(([\w.]+)\)/g, (call, name, argument) => {
      const body = /\{\s*return (\w+)((?:<rewrite>)*)\s*\}$/.exec(define(name, home)?.text ?? '')
      return body ? argument + body[2] : call
    })
  const expand = (text, home, seen = new Set()) => {
    const words =
      text.replace(/(['"`])(?:(?!\1)[^\\]|\\.)*\1/g, '').match(/(?<![.\w])[A-Za-z_]\w*(?!\s*:)/g) ??
      []
    const parts = []
    for (const word of new Set(words)) {
      if (ignoredWords.has(word) || word === 'EVENTS' || seen.has(`${home} ${word}`)) continue
      seen.add(`${home} ${word}`)
      const found = define(word, home)
      if (found)
        parts.push(`${word}: ${squash(found.text)}`, ...expand(found.text, found.home, seen))
    }
    return parts
  }
  return { inline, expand, define }
}

function sentExpressions(source) {
  const read = (pattern) =>
    [...source.matchAll(pattern)].map((match) =>
      readExpression(source, match.index + match[0].length, true)
    )
  const senders = [...source.matchAll(/\bfunction (\w+)\(\s*event: string/g)].map(
    ([, name]) => name
  )
  return [
    ...read(/\bevent\s*:\s*/g).filter((text) => !typeName.test(text)),
    ...read(/\bevent(?:\s*:\s*\w+)?\s*(?:\?\?|\|\|)?=(?![=>])\s*/g),
    ...read(/\bclient!?\??\.capture\((?!\s*\{)/g),
    ...senders.flatMap((name) => read(new RegExp(`(?<!function )(?<![.\\w])${name}\\(`, 'g')))
  ]
}

function hasUnknownCall(expression, define, home) {
  const calls = [...expression.matchAll(/(?:\b(\w+)\.)?\b(\w+)\(/g)]
  return calls.some(([, owner, name]) => (owner ? owner !== 'event' : !define(name, home)))
}

export function readNameFlow(files, sender, rules) {
  const source = files.get(sender)
  if (source === undefined) return undefined
  const { inline, expand, define } = createResolver(files)
  const expressions = sentExpressions(source).map((text) => inline(text, sender))
  const isPlain = (text) => plainEvent.test(text.replaceAll(rewritten, ''))
  const computed = expressions.filter((text) => !isPlain(text))
  const rewrites = expressions.filter((text) => isPlain(text) && text.includes(rewritten))
  return {
    computed: [...new Set(computed.flatMap((text) => [squash(text), ...expand(text, sender)]))]
      .sort()
      .join('\n'),
    rewrites: rewrites.sort().join('\n'),
    unknownCall: computed.some((text) => hasUnknownCall(text, define, sender)),
    unknownRewrite: rewrites.length > 0 && !rules.length
  }
}

export function readHelpers(files, home, names) {
  const { define, expand } = createResolver(files)
  return new Map(
    names.map((name) => {
      const text = home && define(name, home)?.text
      const seen = new Set([`${home} ${name}`])
      return [name, text && [squash(text), ...expand(text, home, seen)].join('\n')]
    })
  )
}
