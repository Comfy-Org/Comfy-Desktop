import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const rule = 'telemetry/registered-event'
const filePath = 'src/main/index.ts'
const eslint = new ESLint({ fix: (message) => message.ruleId === rule })

async function lint(code: string) {
  const [result] = await eslint.lintText(code, { filePath })
  return { code: result!.output ?? code, errors: result!.messages.filter((m) => m.ruleId === rule) }
}

describe('authoring shared telemetry', () => {
  it.each(['desktop', 'platform', 'unified_platform'])(
    'fixes a known %s event and imports the registry once',
    async (prefix) => {
      const input = "telemetry.emit('comfy." + prefix + ".apps.app_opened', {})"
      const result = await lint(input)
      expect(result.errors).toEqual([])
      expect(result.code).toContain('import { EVENTS }')
      expect(result.code).toContain('telemetry.emit(EVENTS.APPS.APP_OPENED, {})')
      expect((await lint(result.code)).code).toBe(result.code)
    }
  )
  it.each([
    "const name = 'comfy.platform.apps.typo'",
    "telemetry.capture('apps.bad_name')",
    "emitTelemetryAction('comfy.platfrom.apps.opened')",
    "import { emit as send } from './lib/telemetry'; send('app_opened')",
    "const EVENTS = {}; telemetry.emit('comfy.desktop.sidebar.page_opened')",
    "telemetry.capture('comfy.desktop.apps.unknown')",
    'telemetry.emit(`comfy.platform.apps.${userInput}`)',
    "telemetry.emit(EVENTS.APPS.APP_OPENED, { client: 'web' })"
  ])('explains how to correct %s', async (input) => {
    expect((await lint(input)).errors[0]?.message).toContain('docs/guidance/telemetry.md')
  })
  it('leaves preferences and other analytics alone', async () => {
    const input =
      "useLocalStorage('comfy.desktop.sidebar.collapsed', false); capture('app:user_logged_in')"
    expect(await lint(input)).toEqual({ code: input, errors: [] })
  })
})

const modulePath = '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'

describe('safe telemetry fixes', () => {
  it('reuses the value import for literals and static templates', async () => {
    const header = `import { EVENTS } from '${modulePath}'\n`
    const input =
      header +
      "telemetry.emit('comfy.desktop.apps.app_opened'); captureTelemetry(`comfy.platform.templates.view`)"
    expect(await lint(input)).toEqual({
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
  ])('avoids an unsafe import with %s', async (header) => {
    const input = header + "; telemetry.capture('comfy.platform.templates.view')"
    const result = await lint(input)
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
    "import send from './telemetry'; send('ready')",
    "telemetry.capture(EVENTS.APPS.APP_OPENED, { ...props, app_id: 'a' })"
  ])('preserves %s', async (input) => {
    expect(await lint(input)).toEqual({ code: input, errors: [] })
  })

  it.each([
    "const lookup = { 'comfy.platform.apps.app_opened': 1 }",
    "type Name = 'comfy.platform.apps.app_opened'",
    "telemetry.emit(EVENTS.APPS.APP_OPENED, { ...props, 'client': 'desktop' })",
    "const [first] = 'comfy.platform.unregistered'",
    'telemetry.capture(`comfy.platform.apps.app_opened${suffix}`)',
    'telemetry.capture(`apps.${action}`)'
  ])('reports without rewriting %s', async (input) => {
    const result = await lint(input)
    expect(result.code).toBe(input)
    expect(result.errors).toHaveLength(1)
  })
})
