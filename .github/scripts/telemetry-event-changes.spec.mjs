import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  annotation,
  compareTelemetry,
  describeChanges,
  hasChanges,
  markdown,
  prefixRewrites,
  telemetryAt
} from './telemetry-event-changes.mjs'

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
        "return event.replace(/^comfy\\.desktop\\./, 'comfy.platform.')\n" +
        send('event: sentName(event)')
    }
    const changes = compare(base, head)
    assert.deepEqual(changes.renamed, [
      { from: 'comfy.desktop.agent.*', to: 'comfy.platform.agent.*' },
      { from: 'comfy.desktop.app.opened', to: 'comfy.platform.app.opened' }
    ])
    assert.deepEqual(changes.removed, [])
    assert.equal(changes.sendingUnclear, false)
  })

  it('reads a prefix rewrite written with a constant and slice', () => {
    const source =
      "const LEGACY_PREFIX = 'comfy.desktop.'\nreturn `comfy.platform.${name.slice(LEGACY_PREFIX.length)}`"
    assert.deepEqual(prefixRewrites(source), [['comfy.desktop.', 'comfy.platform.']])
  })

  it('asks for a manual check when the sent name is computed in a way it cannot read', () => {
    const head = desktop({ [senderPath]: send('event: lookUpName(event)') })
    assert.equal(compare(desktop(), head).sendingUnclear, true)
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
    const base = desktop({ [mirrorPath]: '[EVENTS.APPS.RUN_STARTED, EVENTS.APPS.RUN_FINISHED]' })
    const head = desktop({ [mirrorPath]: '[EVENTS.APPS.RUN_STARTED]' })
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
})
