import { execFileSync } from 'node:child_process'
import { log } from 'node:console'
import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

import {
  builtPrefix,
  eventName,
  prefixRewrites,
  readHelpers,
  readNameFlow,
  readNameTable,
  readRateTable,
  strings,
  withoutTables
} from './telemetry-event-changes-source.mjs'

const registryPath = 'packages/host-contract/src/tooling/telemetry-events.json'
const registrySource = 'telemetryEvents.ts'
const mirrorSource = 'datadogMirroredEvents.ts'
const volumePolicy = 'telemetryVolumePolicy.ts'
const sender = 'src/main/lib/telemetry.ts'
const rendererSnapshot = 'src/renderer/telemetryEvents.snapshot.json'
const notProducers = new Set([registrySource, mirrorSource, volumePolicy])
const unread = {
  registry: 'The event registry has entries this check cannot read.',
  references: 'The code refers to events in a way this check cannot match to the registry.',
  renderer: 'The list of renderer events has entries this check cannot read.',
  sending: 'The code that works out the sent event name changed or cannot be read.',
  shared: 'A helper that works out shared event names changed.',
  sampling: 'The table of sampled events cannot be found or read.',
  dropped: 'The table of dropped events cannot be found or read.',
  volume: 'The code that decides which events are sampled or dropped changed.',
  mirror: 'The list of events copied to Datadog cannot be found or read.',
  mirrorRule: 'The code that decides which events are copied to Datadog changed.'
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
  return {
    names,
    built,
    references: [...references].sort().join('\n'),
    registry,
    registryText: files.get(registryPath),
    renderer: { ...renderer, names: new Set(rendererNames), text: files.get(rendererSnapshot) },
    dropped: readNameTable(policy, 'DROPPED_EVENTS', registry.names),
    sampled: readRateTable(policy, 'SAMPLED_EVENT_RATES', registry.names),
    volumeRest: withoutTables(policy, ['DROPPED_EVENTS', 'SAMPLED_EVENT_RATES']),
    mirrored: readNameTable(mirror, 'DATADOG_MIRRORED_EVENT_NAMES', registry.names),
    mirrorRule: readHelpers(files, pathOf(files, mirrorSource), ['isDatadogMirroredEvent'])
      .get('isDatadogMirroredEvent')
      ?.split('\n')[0],
    sentName: (name) => applyRewrites(name, sendRules),
    sendRules,
    flow: readNameFlow(files, sender, sendRules),
    helpers: readHelpers(files, pathOf(files, registrySource), [
      'shellUiEventName',
      'appPageEventName'
    ]),
    rendererRules,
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
  const changed = new Set()
  const unchanged = new Set()
  return {
    changed,
    unchanged,
    add(message, sameOnBothSides) {
      if (sameOnBothSides) unchanged.add(message)
      else changed.add(message)
    }
  }
}

function readablePair(base, head, message, findings) {
  if (base.state === 'unreadable' || head.state === 'unreadable') {
    findings.add(message, base.state === head.state && base.text === head.text)
    return undefined
  }
  if (base.state === 'read' && head.state === 'missing') {
    findings.add(message, false)
    return undefined
  }
  return [base.entries ?? [], head.entries ?? []]
}

function checkSending(base, head, findings) {
  if (!base.flow && !head.flow) return
  const sameRules = JSON.stringify(base.sendRules) === JSON.stringify(head.sendRules)
  if (
    !base.flow ||
    !head.flow ||
    head.flow.unknownRewrite ||
    base.flow.computed !== head.flow.computed ||
    (sameRules && base.flow.rewrites !== head.flow.rewrites)
  )
    findings.add(unread.sending, false)
  else if (head.flow.unknownCall) findings.add(unread.sending, true)
}

function checkHelpers(base, head, findings) {
  const readable = ({ helpers, rendererRules }) => {
    const text = helpers.get('shellUiEventName')
    return !text || (/\{ return \w+<rewrite> \}/.test(text) && rendererRules.length > 0)
  }
  const shellChanged = base.helpers.get('shellUiEventName') !== head.helpers.get('shellUiEventName')
  const pageName = base.helpers.get('appPageEventName')
  if (
    (shellChanged && !(readable(base) && readable(head))) ||
    (pageName && pageName !== head.helpers.get('appPageEventName'))
  )
    findings.add(unread.shared, false)
}

function checkInputs(base, head, findings) {
  if ([base, head].some(({ registry }) => ['broken', 'partial'].includes(registry.state)))
    findings.add(unread.registry, base.registryText === head.registryText)
  if (base.registry.state !== 'missing' && head.registry.state === 'missing')
    findings.add(unread.registry, false)
  if ([base, head].some(({ renderer }) => ['broken', 'partial'].includes(renderer.state)))
    findings.add(unread.renderer, base.renderer.text === head.renderer.text)
  if (head.references) findings.add(unread.references, base.references === head.references)
  if (base.volumeRest !== undefined && head.volumeRest !== undefined)
    if (base.volumeRest !== head.volumeRest) findings.add(unread.volume, false)
  if (base.mirrorRule && base.mirrorRule !== head.mirrorRule) findings.add(unread.mirrorRule, false)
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

function createSuccessor(base, head, renamed) {
  const successors = new Map(renamed.map(({ from, to }) => [from, to]))
  for (const [key, name] of base.registry.names) {
    const next = head.registry.names.get(key)
    if (next) successors.set(base.sentName(name), head.sentName(next))
  }
  return (name) => suffix(successors.get(base.sentName(name)) ?? base.sentName(name))
}

export function compareTelemetry(base, head) {
  const findings = createFindings()
  checkInputs(base, head, findings)
  checkSending(base, head, findings)
  checkHelpers(base, head, findings)
  const { renamed, removed } = compareNames(base, head)
  const successor = createSuccessor(base, head, renamed)
  const [baseDropped, headDropped] =
    readablePair(base.dropped, head.dropped, unread.dropped, findings) ?? []
  const alreadyDropped = new Set((baseDropped ?? []).map(successor))
  const dropped = (headDropped ?? [])
    .map(head.sentName)
    .filter((name) => !alreadyDropped.has(suffix(name)))
    .sort()
  const [baseSampled, headSampled] =
    readablePair(base.sampled, head.sampled, unread.sampling, findings) ?? []
  const baseRates = new Map((baseSampled ?? []).map(([name, rate]) => [successor(name), rate]))
  const headRates = new Set((headSampled ?? []).map(([name]) => suffix(head.sentName(name))))
  const sampled = (headSampled ?? [])
    .map(([name, to]) => ({
      name: head.sentName(name),
      from: baseRates.get(suffix(head.sentName(name))) ?? 1,
      to
    }))
    .filter(({ from, to }) => from !== to)
  for (const [ending, from] of baseRates) {
    const name = [...head.names].find((candidate) => suffix(candidate) === ending)
    if (headSampled && !headRates.has(ending) && name) sampled.push({ name, from, to: 1 })
  }
  const [baseMirrored, headMirrored] =
    readablePair(base.mirrored, head.mirrored, unread.mirror, findings) ?? []
  const stillMirrored = new Set((headMirrored ?? []).map((name) => suffix(head.sentName(name))))
  const unmirrored = (baseMirrored ?? [])
    .filter((name) => !stillMirrored.has(successor(name)))
    .map(base.sentName)
    .filter((name) => !removed.includes(name))
    .sort()
  const properties = [...base.keys].filter((key) => !head.words.has(key)).sort()
  return {
    renamed,
    removed,
    dropped,
    sampled,
    unmirrored,
    properties,
    unreadable: [...findings.changed],
    unchecked: [...findings.unchanged]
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
