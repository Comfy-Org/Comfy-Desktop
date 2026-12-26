import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import {
  eventName,
  namingCode,
  namingHelpers,
  prefixRewrites,
  readNameTable,
  readRateTable,
  strings
} from './telemetry-event-changes-source.mjs'

const registryPath = 'packages/host-contract/src/tooling/telemetry-events.json'
const registrySource = 'telemetryEvents.ts'
const mirrorSource = 'datadogMirroredEvents.ts'
const volumePolicy = 'telemetryVolumePolicy.ts'
const sender = 'src/main/lib/telemetry.ts'
const rendererSnapshot = 'src/renderer/telemetryEvents.snapshot.json'
const notProducers = new Set([registrySource, mirrorSource, volumePolicy])
const builtPrefix = /^comfy\.(?:desktop|platform|unified_platform)(?:\.[a-z0-9_]+)+\.$/
const sendsEvent = /\bevent: string[\s\S]*(?:\.capture|captureEvent|deliverEvent)\(|\.capture\(\{/
const unread = {
  registry: 'The event registry has entries this check cannot read.',
  references: 'The code refers to events in a way this check cannot match to the registry.',
  renderer: 'The list of renderer events has entries this check cannot read.',
  sampling: 'The table of sampled events cannot be found or read.',
  dropped: 'The table of dropped events cannot be found or read.',
  mirror: 'The list of events copied to Datadog cannot be found or read.'
}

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

function pathOf(files, fileName) {
  return [...files.keys()].find((path) => path.endsWith(`/${fileName}`))
}

function named(files, fileName) {
  return files.get(pathOf(files, fileName))
}

function withoutStorageKeys(source) {
  return source
    .replace(/\buseLocalStorage(?:<[^(\n]*>)?\(\s*(['"`]).*?\1/g, '')
    .replace(/\bconst\s+\w+_KEY\s*=\s*(['"`]).*?\1/g, '')
    .replace(/\b(?:local|session)Storage\.\w+\(\s*(['"`]).*?\1/g, '')
    .replace(/\.(?:startsWith|includes)\(\s*(['"`]).*?\1/g, '')
}

function readJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function readRegistry(text) {
  const names = new Map()
  const invalid = new Set()
  if (text === undefined) return { names, invalid, state: 'missing' }
  const domains = readJson(text)
  if (!domains || typeof domains !== 'object') return { names, invalid, state: 'broken' }
  for (const [domain, actions] of Object.entries(domains))
    for (const [action, name] of Object.entries(actions ?? {})) {
      const key = `${domain}.${action}`
      if (/^[A-Z0-9_]+\.[A-Z0-9_]+$/.test(key) && eventName.test(name)) names.set(key, name)
      else invalid.add(key)
    }
  return { names, invalid, state: invalid.size ? 'partial' : 'read' }
}

function readRendererNames(text) {
  if (text === undefined) return { names: [], state: 'missing' }
  const entries = readJson(text)
  if (!Array.isArray(entries)) return { names: [], state: 'broken' }
  const names = entries.filter((name) => typeof name === 'string' && eventName.test(name))
  return { names, state: names.length === entries.length ? 'read' : 'partial' }
}

function resolveNames(source, registry) {
  const names = strings(source).filter((value) => eventName.test(value))
  for (const [, key] of source.matchAll(/\bEVENTS\.([A-Z0-9_]+\.[A-Z0-9_]+)\b/g))
    if (registry.has(key)) names.push(registry.get(key))
  return names
}

function unresolvedReferences(source, registry) {
  const keys = [...source.matchAll(/\bEVENTS\.([A-Z0-9_]+\.[A-Z0-9_]+)\b/g)].map(([, key]) => key)
  const dynamic = source.match(/\bEVENTS(?:\.\w+)?\[[^\]\n]*\]/g) ?? []
  return [...keys.filter((key) => !registry.has(key)), ...dynamic]
}

function applyRewrites(name, rules) {
  return rules.reduce(
    (current, [from, to]) => (current.startsWith(from) ? to + current.slice(from.length) : current),
    name
  )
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
  const registry = readRegistry(files.get(registryPath))
  const renderer = readRendererNames(files.get(rendererSnapshot))
  const sendRules = prefixRewrites(files.get(sender))
  const rendererRules = prefixRewrites(named(files, registrySource))
  const names = new Set()
  const built = new Set()
  const references = new Set()
  for (const [path, raw] of files) {
    if (!isProductSource(path)) continue
    const source = withoutStorageKeys(raw)
    const rules = path.startsWith('src/renderer/') ? [...rendererRules, ...sendRules] : sendRules
    for (const value of strings(source))
      if (builtPrefix.test(value)) built.add(`${applyRewrites(value, rules)}*`)
    if (notProducers.has(path.split('/').at(-1))) continue
    for (const name of resolveNames(source, registry.names)) names.add(applyRewrites(name, rules))
    for (const key of unresolvedReferences(source, registry.names)) references.add(key)
  }
  const rendererNames = renderer.names.map((name) =>
    applyRewrites(name, [...rendererRules, ...sendRules])
  )
  for (const name of rendererNames) names.add(name)
  const policy = named(files, volumePolicy)
  const mirror = named(files, mirrorSource)
  const mirrorCode = namingCode(mirror, /\bisDatadogMirroredEvent\b/)
  const mirrorRules = mirrorCode?.includes('shellUiEventName(') ? rendererRules : []
  const mirrored = readNameTable(mirror, 'DATADOG_MIRRORED_EVENT_NAMES', registry.names)
  return {
    names,
    built,
    references: [...references].sort().join('\n'),
    registry,
    registryText: files.get(registryPath),
    renderer: { ...renderer, names: new Set(rendererNames), text: files.get(rendererSnapshot) },
    dropped: readNameTable(policy, 'DROPPED_EVENTS', registry.names),
    sampled: readRateTable(policy, 'SAMPLED_EVENT_RATES', registry.names),
    mirrored: {
      ...mirrored,
      entries: mirrored.entries?.filter((name) => applyRewrites(name, mirrorRules) === name)
    },
    sentName: (name) => applyRewrites(name, sendRules),
    rules: JSON.stringify([sendRules, rendererRules]),
    code: new Map([
      [sender, namingCode(files.get(sender), sendsEvent) || null],
      ...[registrySource, volumePolicy]
        .filter((name) => pathOf(files, name))
        .map((name) => [name, namingCode(named(files, name))]),
      ...(mirror ? [[mirrorSource, mirrorCode]] : []),
      ...namingHelpers(files, sender)
    ]),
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

function createFindings() {
  const findings = { unreadable: new Set(), unchecked: new Set() }
  const add = (message, same) => findings[same ? 'unchecked' : 'unreadable'].add(message)
  return { ...findings, add }
}

function readablePair(base, head, message, findings) {
  const lost = base.state !== 'missing' && head.state === 'missing'
  if (!lost && base.state !== 'unreadable' && head.state !== 'unreadable')
    return [base.entries ?? [], head.entries ?? []]
  findings.add(message, base.state === head.state && base.text === head.text)
  return [[], []]
}

function checkCode(base, head, explained, findings) {
  for (const [file, after] of head.code) {
    const before = base.code.get(file)
    const message = `${file}: the code that names or sends events changed or cannot be read.`
    if (after === null) findings.add(message, before === null)
    else if (before !== undefined && before !== after && !explained) findings.add(message, false)
  }
}

function checkInputs(base, head, findings) {
  if ([base, head].some(({ registry }) => ['broken', 'partial'].includes(registry.state)))
    findings.add(unread.registry, base.registryText === head.registryText)
  if (base.registry.state !== 'missing' && head.registry.state === 'missing')
    findings.add(unread.registry, false)
  if ([base, head].some(({ renderer }) => ['broken', 'partial'].includes(renderer.state)))
    findings.add(unread.renderer, base.renderer.text === head.renderer.text)
  if (head.references) findings.add(unread.references, base.references === head.references)
}

function compareNames(base, head) {
  const renamed = []
  const removed = []
  const states = [base.registry.state, head.registry.state]
  if (states.includes('broken') || (states[0] !== 'missing' && states[1] === 'missing'))
    return { renamed, removed }
  const keys = new Map([...base.registry.names].map(([key, name]) => [base.sentName(name), key]))
  const headBySuffix = new Map([...head.names, ...head.built].map((name) => [suffix(name), name]))
  const headNameFor = (name) => {
    const registered = head.registry.names.get(keys.get(name))
    return registered && head.sentName(registered)
  }
  for (const name of [...base.names, ...base.built].sort()) {
    if (head.names.has(name) || head.built.has(name)) continue
    if ([...head.names].some((other) => covers(name, other))) continue
    if ([...head.built].some((pattern) => covers(pattern, name)) && !base.registry.names.size)
      continue
    if (head.registry.invalid.has(keys.get(name))) continue
    if (['broken', 'partial'].includes(head.renderer.state) && base.renderer.names.has(name))
      continue
    const next = headBySuffix.get(suffix(name)) ?? headNameFor(name)
    if (next && next !== name) renamed.push({ from: name, to: next })
    else removed.push(name)
  }
  return { renamed, removed }
}

function createMatcher(base, head) {
  const registered = new Map()
  for (const [key, name] of base.registry.names) registered.set(name, head.registry.names.get(key))
  return (before, after) => before === after || registered.get(before) === after
}

export function compareTelemetry(base, head) {
  const findings = createFindings()
  checkInputs(base, head, findings)
  const { renamed, removed } = compareNames(base, head)
  checkCode(base, head, base.rules !== head.rules && renamed.length > 0, findings)
  const sameEntry = createMatcher(base, head)
  const sameEvent = (before, after) =>
    sameEntry(before, after) || base.sentName(before) === head.sentName(after)
  const [baseDropped, headDropped] = readablePair(
    base.dropped,
    head.dropped,
    unread.dropped,
    findings
  )
  const dropped = headDropped
    .filter((after) => !baseDropped.some((before) => sameEvent(before, after)))
    .map(head.sentName)
    .sort()
  const [baseSampled, headSampled] = readablePair(
    base.sampled,
    head.sampled,
    unread.sampling,
    findings
  )
  const sampled = headSampled.map(([name, to]) => ({
    name: head.sentName(name),
    from: baseSampled.find(([before]) => sameEvent(before, name))?.[1] ?? 1,
    to
  }))
  for (const [before, from] of baseSampled) {
    const name = [...head.names].find((after) => sameEvent(before, after))
    if (name && !headSampled.some(([after]) => sameEvent(before, after)))
      sampled.push({ name, from, to: 1 })
  }
  const [baseMirrored, headMirrored] = readablePair(
    base.mirrored,
    head.mirrored,
    unread.mirror,
    findings
  )
  const unmirrored = baseMirrored
    .filter((before) => !headMirrored.some((after) => sameEntry(before, after)))
    .filter((name) => !removed.includes(base.sentName(name)))
    .sort()
  return {
    renamed,
    removed,
    dropped,
    sampled: sampled.filter(({ from, to }) => from !== to),
    unmirrored,
    properties: [...base.keys].filter((key) => !head.words.has(key)).sort(),
    unreadable: [...findings.unreadable],
    unchecked: [...findings.unchecked]
  }
}

export function hasChanges({ unchecked: _unchecked, ...changes }) {
  return Object.values(changes).some((found) => found.length > 0)
}

export function noChanges({ unchecked }) {
  return unchecked.length
    ? `No telemetry event changes found, but this check cannot read everything. ${unchecked.join(' ')}`
    : 'No telemetry event changes found.'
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
    ['Check by hand', [...changes.unreadable, ...changes.unchecked]]
  ]
  return sections.filter(([, lines]) => lines.length)
}

const pointer =
  'Charts and tools match events by name. Before this ships, ask a Comfy maintainer to run the internal event usage lookup and tell the owners it lists.'

function literal(text) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim()
}

function code(text) {
  const safe = literal(text)
  const longest = Math.max(0, ...(safe.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  return longest ? `${fence} ${safe} ${fence}` : `${fence}${safe}${fence}`
}

function escapeCommand(text) {
  return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')
}

export function markdown(changes) {
  const sections = describeChanges(changes).map(([title, lines]) => {
    const show = title === 'Check by hand' ? literal : code
    return `**${title}**\n\n${lines.map((line) => `- ${show(line)}`).join('\n')}`
  })
  const names = changes.renamed.map(({ from, to }) => `- ${code(from)} to ${code(to)}`).join('\n')
  if (names)
    sections.push(`<details><summary>Every renamed event</summary>\n\n${names}\n\n</details>`)
  return `### Telemetry events changed\n\nThis is a report. It does not block merging.\n\n${sections.join('\n\n')}\n\n${pointer}\n`
}

export function annotation(changes) {
  const lines = describeChanges(changes).map(([title, items]) => {
    const more = items.length > 5 ? '; more in the job summary' : ''
    return `${title}: ${items.slice(0, 5).map(literal).join('; ')}${more}`
  })
  return `::warning title=Telemetry events changed::${escapeCommand([...lines, pointer].join('\n'))}`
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
  if (!hasChanges(changes)) {
    const partial = env.GITHUB_ACTIONS && changes.unchecked.length
    const title = '::warning title=Telemetry event report is incomplete::'
    return `${partial ? title : ''}${noChanges(changes)}`
  }
  const report = markdown(changes)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, report)
  return env.GITHUB_ACTIONS ? annotation(changes) : report
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    log(run(process.cwd(), process.argv.slice(2)))
  } catch (error) {
    if (!process.env.GITHUB_ACTIONS) throw error
    const reason = escapeCommand(literal(error.message))
    log(`::warning title=Telemetry event report did not run::Check the events by hand. ${reason}`)
  }
}
