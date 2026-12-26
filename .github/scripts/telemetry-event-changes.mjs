import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const registryPath = 'packages/host-contract/src/tooling/telemetry-events.json'
const registrySource = 'telemetryEvents.ts'
const mirrorSource = 'datadogMirroredEvents.ts'
const volumePolicy = 'telemetryVolumePolicy.ts'
const sender = 'src/main/lib/telemetry.ts'
const rendererSnapshot = 'src/renderer/telemetryEvents.snapshot.json'
const notProducers = new Set([registrySource, mirrorSource, volumePolicy])
const eventName = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+$/
const builtPrefix = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+\.$/

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function isProductSource(path) {
  return (
    /^(src|packages)\/.*\.(ts|vue|mjs)$/.test(path) &&
    !/\.(test|spec|d)\.(ts|mjs)$|\/(tests|preview|tooling)\//.test(path)
  )
}

export function readTree(cwd, ref) {
  const paths = git(cwd, 'ls-tree', '-r', '-z', '--name-only', ref, '--', 'src', 'packages')
    .split('\0')
    .filter((path) => isProductSource(path) || path === registryPath || path === rendererSnapshot)
  const files = new Map()
  if (!paths.length) return files
  const output = execFileSync('git', ['cat-file', '--batch'], {
    cwd,
    input: paths.map((path) => `${ref}:${path}\n`).join(''),
    maxBuffer: 512 * 1024 * 1024
  })
  let offset = 0
  for (const path of paths) {
    const end = output.indexOf(10, offset)
    const size = Number(output.toString('utf8', offset, end).split(' ')[2])
    files.set(path, output.toString('utf8', end + 1, end + 1 + size))
    offset = end + 2 + size
  }
  return files
}

function named(files, fileName) {
  return [...files].find(([path]) => path.endsWith(`/${fileName}`))?.[1] ?? ''
}

function withoutStorageKeys(source) {
  return source
    .replace(/\buseLocalStorage(?:<[^(\n]*>)?\(\s*(['"`]).*?\1/g, '')
    .replace(/\bconst\s+\w+_KEY\s*=\s*(['"`]).*?\1/g, '')
    .replace(/\b(?:local|session)Storage\.\w+\(\s*(['"`]).*?\1/g, '')
    .replace(/\.(?:startsWith|includes)\(\s*(['"`]).*?\1/g, '')
}

function strings(source) {
  return [...source.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)].map((match) => match[2])
}

function registeredNames(files) {
  const names = new Map()
  for (const [domain, actions] of Object.entries(JSON.parse(files.get(registryPath) ?? '{}')))
    for (const [action, name] of Object.entries(actions)) names.set(`${domain}.${action}`, name)
  return names
}

function resolveNames(source, registry) {
  const names = strings(source).filter((value) => eventName.test(value))
  for (const [, key] of source.matchAll(/\bEVENTS\.([A-Z0-9_]+\.[A-Z0-9_]+)\b/g))
    if (registry.has(key)) names.push(registry.get(key))
  return names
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

function applyRewrites(name, rules) {
  return rules.reduce(
    (current, [from, to]) => (current.startsWith(from) ? to + current.slice(from.length) : current),
    name
  )
}

function sendExpressions(source = '') {
  return [
    ...source.matchAll(/\bclient!?\.capture\(\{[\s\S]{0,200}?\bevent\s*(?::\s*([^\n]+?))?,\n/g)
  ]
    .map((match) => match[1] ?? 'event')
    .sort()
    .join('\n')
}

function volumeRules(source = '', registry) {
  const constants = new Map(
    [...source.matchAll(/\bconst\s+(\w+)\s*=\s*([\d.]+)\s*$/gm)].map(([, name, value]) => [
      name,
      Number(value)
    ])
  )
  const resolve = (token) => registry.get(token.replace(/^EVENTS\./, '')) ?? token
  const dropped = /DROPPED_EVENTS[^=]*=\s*new Set\(\[([\s\S]*?)\]\)/.exec(source)?.[1] ?? ''
  const sampled = /SAMPLED_EVENT_RATES[^=]*=\s*new Map\(\[([\s\S]*?)\n\]\)/.exec(source)?.[1] ?? ''
  const rates = new Map()
  for (const [, name, rate] of sampled.matchAll(/\[\s*([^,\]]+?)\s*,\s*([\w.]+)\s*\]/g))
    rates.set(resolve(name.replace(/^'|'$/g, '')), constants.get(rate) ?? Number(rate))
  const registered = dropped.match(/EVENTS\.[A-Z0-9_]+\.[A-Z0-9_]+/g) ?? []
  return { dropped: new Set([...strings(dropped), ...registered].map(resolve)), rates }
}

function snakeCaseKeys(files) {
  const keys = new Set()
  for (const [path, source] of files) {
    if (!path.startsWith('src/main/') || !/telemetry/i.test(source)) continue
    for (const [, key] of source.matchAll(/(?:^|[{,(])\s*([a-z]+(?:_[a-z0-9]+)+)\??:/gm))
      keys.add(key)
  }
  return keys
}

function wordsIn(files) {
  const words = new Set()
  for (const [path, source] of files)
    if (isProductSource(path))
      for (const word of source.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? []) words.add(word)
  return words
}

export function telemetryAt(files) {
  const registry = registeredNames(files)
  const sendRules = prefixRewrites(files.get(sender))
  const rendererRules = prefixRewrites(named(files, registrySource))
  const names = new Set()
  const built = new Set()
  for (const [path, raw] of files) {
    if (!isProductSource(path)) continue
    const source = withoutStorageKeys(raw)
    const rules = path.startsWith('src/renderer/') ? [...rendererRules, ...sendRules] : sendRules
    for (const value of strings(source))
      if (builtPrefix.test(value)) built.add(`${applyRewrites(value, rules)}*`)
    if (notProducers.has(path.split('/').at(-1))) continue
    for (const name of resolveNames(source, registry)) names.add(applyRewrites(name, rules))
  }
  for (const name of JSON.parse(files.get(rendererSnapshot) ?? '[]'))
    names.add(applyRewrites(name, [...rendererRules, ...sendRules]))
  const { dropped, rates } = volumeRules(named(files, volumePolicy), registry)
  const mirror = named(files, mirrorSource)
  const sentName = (name) => applyRewrites(name, sendRules)
  return {
    names,
    built,
    dropped: new Set([...dropped].map(sentName)),
    rates: new Map([...rates].map(([name, rate]) => [sentName(name), rate])),
    mirrored: /\bEVENTS\./.test(mirror) ? new Set(resolveNames(mirror, registry)) : null,
    registry: new Map([...registry].map(([key, name]) => [key, sentName(name)])),
    sendRules,
    sendExpression: sendExpressions(files.get(sender)),
    keys: snakeCaseKeys(files),
    words: wordsIn(files)
  }
}

function suffix(name) {
  return name.replace(/^comfy\.\w+\./, '')
}

function covers(pattern, name) {
  return pattern.endsWith('*') && name.startsWith(pattern.slice(0, -1))
}

export function compareTelemetry(base, head) {
  const headBySuffix = new Map([...head.names, ...head.built].map((name) => [suffix(name), name]))
  const headKeys = new Map([...base.registry].map(([key, name]) => [name, head.registry.get(key)]))
  const renamed = []
  const removed = []
  for (const name of [...base.names, ...base.built].sort()) {
    if (head.names.has(name) || head.built.has(name)) continue
    if ([...head.names].some((other) => covers(name, other))) continue
    if ([...head.built].some((pattern) => covers(pattern, name)) && !base.registry.size) continue
    const next = headBySuffix.get(suffix(name)) ?? headKeys.get(name)
    if (next && next !== name) renamed.push({ from: name, to: next })
    else removed.push(name)
  }
  const dropped = [...head.dropped].filter((name) => !base.dropped.has(name)).sort()
  const baseRates = new Map([...base.rates].map(([name, rate]) => [suffix(name), rate]))
  const headRates = new Set([...head.rates.keys()].map(suffix))
  const sampled = [...head.rates]
    .map(([name, rate]) => ({ name, from: baseRates.get(suffix(name)) ?? 1, to: rate }))
    .filter(({ from, to }) => from !== to)
  for (const [name, from] of base.rates)
    if (!headRates.has(suffix(name)) && head.names.has(name)) sampled.push({ name, from, to: 1 })
  const stillMirrored = new Set([...(head.mirrored ?? [])].map(suffix))
  const unmirrored = [...((head.mirrored && base.mirrored) || [])]
    .filter((name) => !stillMirrored.has(suffix(name)) && !removed.includes(name))
    .sort()
  const properties = [...base.keys].filter((key) => !head.words.has(key)).sort()
  const sendingUnclear =
    base.sendExpression !== head.sendExpression &&
    JSON.stringify(base.sendRules) === JSON.stringify(head.sendRules)
  return { renamed, removed, dropped, sampled, unmirrored, properties, sendingUnclear }
}

export function hasChanges(changes) {
  return Object.values(changes).some((value) => (Array.isArray(value) ? value.length : value))
}

function groupRenames(renamed) {
  const groups = Map.groupBy(renamed, ({ from, to }) =>
    suffix(from) === suffix(to)
      ? `${from.slice(0, -suffix(from).length)}* is now ${to.slice(0, -suffix(to).length)}*`
      : ''
  )
  return [...groups].flatMap(([move, events]) =>
    move && events.length > 5
      ? [`${move} (${events.length} names)`]
      : events.map(({ from, to }) => `${from} is now ${to}`)
  )
}

function percent(rate) {
  return `${Number((rate * 100).toFixed(2))}%`
}

export function describeChanges(changes) {
  const sections = [
    ['Renamed', groupRenames(changes.renamed)],
    ['No longer sent', [...changes.removed, ...changes.dropped]],
    [
      'Sent by a different share of installations',
      changes.sampled.map(({ name, from, to }) => `${name}: ${percent(from)} to ${percent(to)}`)
    ],
    ['No longer copied to Datadog', changes.unmirrored],
    ['Properties the code no longer sets, which events may have carried', changes.properties],
    [
      'Check by hand',
      changes.sendingUnclear
        ? ['The code that sends events changed in a way this check cannot read.']
        : []
    ]
  ]
  return sections.filter(([, lines]) => lines.length)
}

const pointer =
  'Charts and tools match events by name. Before this ships, ask a Comfy maintainer to run the internal event usage lookup and tell the owners it lists.'

export function markdown(changes) {
  const sections = describeChanges(changes).map(
    ([title, lines]) => `**${title}**\n\n${lines.map((line) => `- \`${line}\``).join('\n')}`
  )
  const names = changes.renamed.map(({ from, to }) => `- \`${from}\` to \`${to}\``).join('\n')
  if (names)
    sections.push(`<details><summary>Every renamed event</summary>\n\n${names}\n\n</details>`)
  return `### Telemetry events changed\n\nThis is a report. It does not block merging.\n\n${sections.join('\n\n')}\n\n${pointer}\n`
}

export function annotation(changes) {
  const lines = describeChanges(changes).map(([title, items]) => {
    const more = items.length > 5 ? '; more in the job summary' : ''
    return `${title}: ${items.slice(0, 5).join('; ')}${more}`
  })
  const message = [...lines, pointer].join('\n').replaceAll('%', '%25').replaceAll('\n', '%0A')
  return `::warning title=Telemetry events changed::${message}`
}

export function run(cwd, argv, env = process.env) {
  const option = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
  const base = option('--base') ?? 'HEAD^1'
  const head = option('--head') ?? 'HEAD'
  const changes = compareTelemetry(
    telemetryAt(readTree(cwd, base)),
    telemetryAt(readTree(cwd, head))
  )
  if (argv.includes('--json')) return JSON.stringify(changes, null, 2)
  if (!hasChanges(changes)) return 'No telemetry event changes found.'
  const report = markdown(changes)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, report)
  return env.GITHUB_ACTIONS ? annotation(changes) : report
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    log(run(process.cwd(), process.argv.slice(2)))
  } catch (error) {
    if (!process.env.GITHUB_ACTIONS) throw error
    log(`::warning title=Telemetry event report did not run::${error.message.split('\n')[0]}`)
  }
}
