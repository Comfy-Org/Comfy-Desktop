import { describe, expect, it } from 'vitest'
import { EVENTS, appPageEventName } from './telemetryEvents'

describe('shared event names', () => {
  it('keeps each registered key paired with one distinct name', async () => {
    const names = Object.values(EVENTS).flatMap((group) => Object.values(group))
    expect(new Set(names).size).toBe(names.length)
    for (const name of names)
      expect(name).toMatch(/^comfy\.platform\.[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/)
    await expect(JSON.stringify(EVENTS, null, 2) + '\n').toMatchFileSnapshot(
      '../tooling/telemetry-events.json'
    )
  })
  it('gives hosted and native runs the same name', () => {
    expect(appPageEventName('run_finished')).toBe(EVENTS.APPS.RUN_FINISHED)
    expect(appPageEventName('click')).toBe('comfy.platform.apps.click')
    expect(appPageEventName('a'.repeat(48))).toBe('comfy.platform.apps.' + 'a'.repeat(48))
  })
  it.each([
    null,
    1,
    '',
    'Run',
    'a.b',
    'a'.repeat(49),
    'app_opened',
    'setup',
    'app_page_failed',
    'error'
  ])('rejects invalid or host-only page action %j', (name) => {
    expect(appPageEventName(name)).toBeNull()
  })
})
