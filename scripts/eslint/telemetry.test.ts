import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { describe, expect, it } from 'vitest'
import telemetry from '../../packages/host-contract/src/tooling/telemetry.mjs'

const linter = new Linter()

function lint(code: string) {
  const result = linter.verifyAndFix(code, {
    languageOptions: { parser },
    plugins: { telemetry },
    rules: { 'telemetry/registered-event': 'error' }
  })
  return { code: result.output, errors: result.messages }
}

describe('authoring shared telemetry', () => {
  it.each(['desktop', 'platform', 'unified_platform'])(
    'fixes a known %s event and imports the registry once',
    (prefix) => {
      const input = "telemetry.emit('comfy." + prefix + ".apps.app_opened', {})"
      const result = lint(input)
      expect(result.errors).toEqual([])
      expect(result.code).toContain('import { EVENTS }')
      expect(result.code).toContain('telemetry.emit(EVENTS.APPS.APP_OPENED, {})')
      expect(lint(result.code).code).toBe(result.code)
    }
  )
  it.each([
    "const name = 'comfy.platform.apps.typo'",
    "telemetry.capture('apps.bad_name')",
    "const prefix = 'comfy.platform.'",
    "telemetry.capture('comfy.platform.')",
    "captureTelemetry('comfy.platform.')",
    "event.startsWith('comfy.desktop.')",
    "emitTelemetryAction('comfy.platfrom.apps.opened')",
    "import { emit as send } from './lib/telemetry'; send('app_opened')",
    "const EVENTS = {}; telemetry.emit('comfy.desktop.sidebar.page_opened')",
    "telemetry.capture('comfy.desktop.apps.unknown')",
    'telemetry.emit(`comfy.platform.apps.${userInput}`)',
    "telemetry.emit(EVENTS.APPS.APP_OPENED, { client: 'web' })"
  ])('explains how to correct %s', (input) => {
    expect(lint(input).errors[0]?.message).toContain('docs/guidance/telemetry.md')
  })
  it('leaves preferences and other analytics alone', () => {
    const input =
      "useLocalStorage('comfy.desktop.sidebar.collapsed', false); capture('app:user_logged_in')"
    expect(lint(input)).toEqual({ code: input, errors: [] })
  })
})

const modulePath = '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'

describe('safe telemetry fixes', () => {
  it('reuses the value import for literals and static templates', () => {
    const header = `import { EVENTS } from '${modulePath}'\n`
    const input =
      header +
      "telemetry.emit('comfy.desktop.apps.app_opened'); captureTelemetry(`comfy.platform.templates.view`)"
    expect(lint(input)).toEqual({
      code:
        header + 'telemetry.emit(EVENTS.APPS.APP_OPENED); captureTelemetry(EVENTS.TEMPLATES.VIEW)',
      errors: []
    })
  })

  it.each([
    `import type { EVENTS } from '${modulePath}'`,
    `import { type EVENTS } from '${modulePath}'`,
    `import { other as EVENTS } from '${modulePath}'`,
    "import { EVENTS } from './other'",
    'const EVENTS = {}',
    "'use strict'"
  ])('avoids an unsafe import with %s', (header) => {
    const input = header + "; telemetry.capture('comfy.platform.templates.view')"
    const result = lint(input)
    expect(result.code).toBe(input)
    expect(result.errors[0]?.message).toContain('EVENTS.TEMPLATES.VIEW')
  })

  it.each([
    "const STORE_KEY = 'comfy.desktop.sidebar.collapsed'",
    "const SAMPLE_BUCKET_SALT = 'comfy.desktop.telemetry.sample.v1:'",
    "event.startsWith('comfy.platform.')",
    "bus.emit('ready', { client: 'local' })",
    "telemetry.flush('ready')",
    "getBus()('ready')",
    "import { emit as send } from './telemetry'; function f(send: Function) { send('ready') }",
    "import send from './telemetry'; send('ready')",
    "telemetry.capture(EVENTS.APPS.APP_OPENED, { ...props, app_id: 'a' })"
  ])('preserves %s', (input) => {
    expect(lint(input)).toEqual({ code: input, errors: [] })
  })

  it.each([
    'const name = String.raw`comfy.platform.apps.app_opened`',
    `import { EVENTS } from '${modulePath}'\n` + 'const name = tag`comfy.platform.apps.app_opened`',
    "const lookup = { 'comfy.platform.apps.app_opened': 1 }",
    "type Name = 'comfy.platform.apps.app_opened'",
    "telemetry.emit(EVENTS.APPS.APP_OPENED, { ...props, 'client': 'desktop' })",
    "const [first] = 'comfy.platform.unregistered'",
    'telemetry.capture(`comfy.platform.apps.app_opened${suffix}`)',
    'telemetry.capture(`apps.${action}`)'
  ])('reports without rewriting %s', (input) => {
    const result = lint(input)
    expect(result.code).toBe(input)
    expect(result.errors).toHaveLength(1)
  })
})
