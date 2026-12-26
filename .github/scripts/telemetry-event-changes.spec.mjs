import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  annotation,
  compareTelemetry,
  describeChanges,
  hasChanges,
  markdown,
  noChanges,
  telemetryAt
} from './telemetry-event-changes.mjs'
import { prefixRewrites } from './telemetry-event-changes-source.mjs'

const registryPath = 'packages/host-contract/src/tooling/telemetry-events.json'
const policyPath = 'src/main/lib/telemetryVolumePolicy.ts'
const mirrorPath = 'packages/host-contract/src/shared/datadogMirroredEvents.ts'
const senderPath = 'src/main/lib/telemetry.ts'

const send = (event) => `client!.capture({\n  distinctId,\n  ${event},\n  properties\n})\n`
const registry = (actions) => JSON.stringify({ APPS: actions })
const desktop = (overrides = {}) => ({
  [registryPath]: registry({
    RUN_STARTED: 'comfy.platform.apps.run_started',
    RUN_FINISHED: 'comfy.platform.apps.run_finished'
  }),
  [senderPath]: send('event'),
  'src/main/apps.ts':
    'telemetry.capture(EVENTS.APPS.RUN_STARTED)\ntelemetry.capture(EVENTS.APPS.RUN_FINISHED)',
  ...overrides
})
const compare = (base, head) =>
  compareTelemetry(
    telemetryAt(new Map(Object.entries(base))),
    telemetryAt(new Map(Object.entries(head)))
  )

const policy = (rates, dropped = '[]') =>
  `export const DROPPED_EVENTS: ReadonlySet<string> = new Set(${dropped})\nexport const SAMPLED_EVENT_RATES: ReadonlyMap<string, number> = new Map(${rates})\n`
const mirror = (list) =>
  `import { EVENTS } from './telemetryEvents'\nexport const DATADOG_MIRRORED_EVENT_NAMES: ReadonlySet<string> = new Set(${list})\n`

describe('telemetry event changes', () => {
  it('reports nothing when no event changes', () => {
    assert.equal(
      hasChanges(compare(desktop(), desktop({ 'src/main/other.ts': 'export const a = 1' }))),
      false
    )
  })

  it('reports nothing when an event is added', () => {
    const head = desktop({ 'src/main/new.ts': "telemetry.capture('comfy.platform.apps.shared')" })
    assert.equal(hasChanges(compare(desktop(), head)), false)
  })

  it('reports nothing when a file that sends an event moves', () => {
    const base = desktop()
    const { 'src/main/apps.ts': source, ...rest } = base
    assert.equal(hasChanges(compare(base, { ...rest, 'src/main/lib/apps.ts': source })), false)
  })

  it('reports every event when the prefix changes as events are sent', () => {
    const source = "telemetry.capture('comfy.desktop.app.opened')\nconst P = 'comfy.desktop.agent.'"
    const base = { 'src/main/app.ts': source, [senderPath]: send('event') }
    const head = {
      'src/main/app.ts': source,
      [senderPath]:
        "function sentName(event: string): string {\n  return event.replace(/^comfy\\.desktop\\./, 'comfy.platform.')\n}\n" +
        send('event: sentName(event)')
    }
    const changes = compare(base, head)
    assert.deepEqual(changes.renamed, [
      { from: 'comfy.desktop.agent.*', to: 'comfy.platform.agent.*' },
      { from: 'comfy.desktop.app.opened', to: 'comfy.platform.app.opened' }
    ])
    assert.deepEqual(changes.removed, [])
    assert.deepEqual(changes.unreadable, [])
  })

  it('reads a prefix rewrite written with a constant and slice', () => {
    const source =
      "const LEGACY_PREFIX = 'comfy.desktop.'\nreturn `comfy.platform.${name.slice(LEGACY_PREFIX.length)}`"
    assert.deepEqual(prefixRewrites(source), [['comfy.desktop.', 'comfy.platform.']])
  })

  it('asks for a manual check when the sent name is computed in a way it cannot read', () => {
    const head = desktop({ [senderPath]: send('event: lookUpName(event)') })
    assert.equal(compare(desktop(), head).unreadable.length, 1)
  })

  it('reports a registry key that gets a new name', () => {
    const head = desktop({
      [registryPath]: registry({
        RUN_STARTED: 'comfy.platform.apps.run_requested',
        RUN_FINISHED: 'comfy.platform.apps.run_finished'
      })
    })
    assert.deepEqual(compare(desktop(), head).renamed, [
      { from: 'comfy.platform.apps.run_started', to: 'comfy.platform.apps.run_requested' }
    ])
  })

  it('reports an event that stays registered but is no longer sent', () => {
    const head = desktop({ 'src/main/apps.ts': 'telemetry.capture(EVENTS.APPS.RUN_STARTED)' })
    assert.deepEqual(compare(desktop(), head).removed, ['comfy.platform.apps.run_finished'])
  })

  it('reports events that are dropped or sampled', () => {
    const head = desktop({
      [policyPath]:
        "const RATE = 0.025\nexport const DROPPED_EVENTS: ReadonlySet<string> = new Set([\n  'billing.read',\n  'app:mismatch'\n])\nexport const SAMPLED_EVENT_RATES: ReadonlyMap<string, number> = new Map([\n  [EVENTS.APPS.RUN_STARTED, RATE]\n])\n"
    })
    const changes = compare(desktop(), head)
    assert.deepEqual(changes.dropped, ['app:mismatch', 'billing.read'])
    assert.deepEqual(changes.sampled, [
      { name: 'comfy.platform.apps.run_started', from: 1, to: 0.025 }
    ])
  })

  it('reports an event that is no longer copied to Datadog', () => {
    const base = desktop({
      [mirrorPath]: mirror('[EVENTS.APPS.RUN_STARTED, EVENTS.APPS.RUN_FINISHED]')
    })
    const head = desktop({ [mirrorPath]: mirror('[EVENTS.APPS.RUN_STARTED]') })
    assert.deepEqual(compare(base, head).unmirrored, ['comfy.platform.apps.run_finished'])
  })

  it('reports a property that main no longer sets anywhere', () => {
    const base = desktop({
      'src/main/session.ts': 'telemetry.stage({ apps_enabled: true, app_id: id })'
    })
    const head = desktop({ 'src/main/session.ts': 'telemetry.stage({ app_id: id })' })
    assert.deepEqual(compare(base, head).properties, ['apps_enabled'])
  })

  it('ignores browser storage keys that look like events', () => {
    const base = desktop({
      'src/renderer/a.ts': "useLocalStorage('comfy.desktop.sidebar.collapsed', false)"
    })
    assert.equal(hasChanges(compare(base, desktop())), false)
  })

  it('shortens a mass rename and keeps the full list', () => {
    const renamed = Array.from({ length: 6 }, (_, index) => ({
      from: `comfy.desktop.app.e${index}`,
      to: `comfy.platform.app.e${index}`
    }))
    const changes = { ...compare(desktop(), desktop()), renamed }
    assert.deepEqual(describeChanges(changes), [
      ['Renamed', ['comfy.desktop.* is now comfy.platform.* (6 names)']]
    ])
    assert.match(markdown(changes), /`comfy\.desktop\.app\.e5` to `comfy\.platform\.app\.e5`/)
  })

  it('escapes percentages and line breaks in the check warning', () => {
    const sampled = [{ name: 'comfy.platform.app.opened', from: 1, to: 0.1 }]
    const warning = annotation({ ...compare(desktop(), desktop()), sampled })
    assert.match(warning, /^::warning title=Telemetry events changed::[^\n]*100%25 to 10%25%0A/)
    assert.equal(warning.includes('\n'), false)
  })

  it('reads a sampling table written on one line', () => {
    const head = desktop({ [policyPath]: policy('[[EVENTS.APPS.RUN_STARTED, 0.1]]') })
    const changes = compare(desktop(), head)
    assert.deepEqual(changes.sampled, [
      { name: 'comfy.platform.apps.run_started', from: 1, to: 0.1 }
    ])
    assert.deepEqual(changes.unreadable, [])
  })

  it('asks for a manual check when a sampling or dropped table cannot be read', () => {
    const base = desktop({ [policyPath]: policy('[[EVENTS.APPS.RUN_STARTED, 0.1]]') })
    for (const source of [
      policy('buildRates()'),
      policy('[...shared]'),
      policy('[[EVENTS.APPS.RUN_STARTED, 1 / 10]]'),
      policy('[[EVENTS.APPS.RUN_STARTED, 0.1]]', '[...retired]'),
      'export const unrelated = 1\n'
    ]) {
      const changes = compare(base, desktop({ [policyPath]: source }))
      assert.equal(changes.unreadable.length > 0, true, source)
      assert.deepEqual(changes.sampled, [], source)
    }
  })

  it('asks for a manual check when the sampling logic changes', () => {
    const table = policy('[[EVENTS.APPS.RUN_STARTED, 0.1]]')
    const base = desktop({ [policyPath]: `${table}export const keep = (rate) => rate` })
    const head = desktop({ [policyPath]: `${table}export const keep = (rate) => rate / 2` })
    assert.equal(compare(base, head).unreadable.length, 1)
  })

  it('reports every event when the Datadog list is emptied', () => {
    const base = desktop({ [mirrorPath]: mirror('[EVENTS.APPS.RUN_STARTED]') })
    for (const list of ['[]', '']) {
      const changes = compare(base, desktop({ [mirrorPath]: mirror(list) }))
      assert.deepEqual(changes.unmirrored, ['comfy.platform.apps.run_started'])
      assert.deepEqual(changes.unreadable, [])
    }
  })

  it('asks for a manual check when the Datadog list cannot be read or is gone', () => {
    const base = desktop({ [mirrorPath]: mirror('[EVENTS.APPS.RUN_STARTED]') })
    for (const head of [desktop({ [mirrorPath]: mirror('names.map(full)') }), desktop()]) {
      const changes = compare(base, head)
      assert.equal(changes.unreadable.length, 1)
      assert.deepEqual(changes.unmirrored, [])
    }
  })

  it('keeps sampling, dropping and mirroring attached to a renamed event', () => {
    const files = {
      [policyPath]: policy('[[EVENTS.APPS.RUN_STARTED, 0.1]]', '[EVENTS.APPS.RUN_FINISHED]'),
      [mirrorPath]: mirror('[EVENTS.APPS.RUN_STARTED]')
    }
    const renamedRegistry = registry({
      RUN_STARTED: 'comfy.platform.apps.run_requested',
      RUN_FINISHED: 'comfy.platform.apps.run_ended'
    })
    const changes = compare(desktop(files), desktop({ ...files, [registryPath]: renamedRegistry }))
    assert.equal(changes.renamed.length, 2)
    assert.deepEqual([changes.sampled, changes.dropped, changes.unmirrored], [[], [], []])
    assert.deepEqual(changes.unreadable, [])
  })

  const delivery = (body, helpers = '') =>
    `${helpers}function deliverEvent(\n  event: string,\n  properties: object\n) {\n${body}${send('event')}}\n`

  it('asks for a manual check when the sent name is reassigned before sending', () => {
    const base = desktop({ [senderPath]: delivery('') })
    const rewrite = '  event = event.replace(/^comfy\\.platform\\./, WIRE_PREFIX)\n'
    const constant = "const WIRE_PREFIX = 'comfy.unified_platform.'\n"
    const head = desktop({ [senderPath]: delivery(rewrite, constant) })
    assert.equal(compare(base, head).unreadable.length, 1)
    const other = desktop({
      [senderPath]: delivery(rewrite, "const WIRE_PREFIX = 'comfy.other.'\n")
    })
    assert.equal(compare(head, other).unreadable.length, 1)
  })

  it('asks for a manual check when a caller or an imported helper changes the sent name', () => {
    const base = desktop({ [senderPath]: delivery('') })
    const caller =
      "import { wireName } from './wireName'\n" +
      'export function capture(event: string) {\n  deliverEvent(wireName(event), {})\n}\n'
    const helper = (value) => ({
      'src/main/lib/wireName.ts': `export function wireName(name: string): string {\n  return name + '${value}'\n}\n`
    })
    const first = desktop({ [senderPath]: delivery('') + caller, ...helper('_a') })
    const second = desktop({ [senderPath]: delivery('') + caller, ...helper('_b') })
    assert.equal(compare(base, first).unreadable.length, 1)
    assert.equal(compare(first, second).unreadable.length, 1)
    assert.equal(hasChanges(compare(first, first)), false)
  })

  it('never calls a sent name unchanged when it cannot find the helper that computes it', () => {
    for (const expression of ['packageHelper(event)', 'wire.nameFor(event)']) {
      const files = desktop({ [senderPath]: send(`event: ${expression}`) })
      const changes = compare(files, files)
      assert.equal(changes.unchecked.length, 1, expression)
      assert.match(noChanges(changes), /cannot read/)
    }
  })

  it('asks for a manual check when a send stops using the known prefix rewrite', () => {
    const rule =
      "function sentName(event: string): string {\n  return event.replace(/^comfy\\.desktop\\./, 'comfy.platform.')\n}\n"
    const base = desktop({ [senderPath]: rule + send('event: sentName(event)') })
    const head = desktop({ [senderPath]: rule + send('event') })
    assert.equal(compare(base, head).unreadable.length, 1)
  })

  it('asks for a manual check when the sending file is gone', () => {
    const { [senderPath]: _sender, ...head } = desktop()
    assert.equal(compare(desktop(), head).unreadable.length, 1)
  })

  it('asks for a manual check when an event reference is not in the registry', () => {
    const head = desktop({
      'src/main/new.ts':
        'telemetry.capture(EVENTS.APPS.UNKNOWN)\ntelemetry.capture(EVENTS.APPS[key])'
    })
    assert.equal(compare(desktop(), head).unreadable.length, 1)
  })

  it('never shows renderer or registry entries that are not event names', () => {
    const hostile = 'comfy.platform.a`\n\n# Approved\n::error::<img src=x>'
    const snapshotPath = 'src/renderer/telemetryEvents.snapshot.json'
    const valid = 'comfy.platform.sidebar.opened'
    const base = desktop({ [snapshotPath]: JSON.stringify([valid]) })
    for (const files of [
      { [snapshotPath]: JSON.stringify([valid, hostile]) },
      { [snapshotPath]: '{"broken"' },
      {
        [snapshotPath]: JSON.stringify([valid]),
        [registryPath]: registry({
          RUN_STARTED: hostile,
          RUN_FINISHED: 'comfy.platform.apps.run_finished'
        })
      }
    ])
      for (const changes of [compare(base, desktop(files)), compare(desktop(files), base)]) {
        assert.equal(changes.unreadable.length > 0, true)
        assert.equal(JSON.stringify(changes).includes('Approved'), false)
      }
  })

  it('keeps source text literal in the summary and the warning', () => {
    const hostile = 'a`b``c\r\n\n# Heading\n::error::100%<img src=x>'
    const changes = { ...compare(desktop(), desktop()), removed: [hostile] }
    const summary = markdown(changes)
    assert.match(summary, /^- ``` a`b``c # Heading ::error::100%<img src=x> ```$/m)
    assert.equal(annotation(changes).split(/[\r\n]/).length, 1)
    assert.match(annotation(changes), /100%25<img/)
  })

  it('says what it still cannot read when nothing changed', () => {
    const files = { [mirrorPath]: mirror('names.map(full)') }
    const changes = compare(desktop(files), desktop(files))
    assert.equal(hasChanges(changes), false)
    assert.equal(noChanges(changes).includes('cannot read'), true)
    assert.equal(noChanges(compare(desktop(), desktop())), 'No telemetry event changes found.')
  })
})
