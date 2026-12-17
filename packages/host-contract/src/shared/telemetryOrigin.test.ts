import { describe, expect, expectTypeOf, it } from 'vitest'

import {
  asDesktopRendererRole,
  asTelemetryOrigin,
  telemetryAttributionOf,
  withDefaultTelemetryOrigin,
  withTelemetryOrigin,
  type DesktopRendererRole,
  type TelemetryOrigin
} from './telemetryOrigin'

describe('telemetryAttributionOf', () => {
  it('returns only the validated origin and Desktop window role', () => {
    expect(
      telemetryAttributionOf({ telemetry_origin: 'desktop_renderer', origin_role: 'panel', a: 1 })
    ).toEqual({ telemetry_origin: 'desktop_renderer', origin_role: 'panel' })
  })

  it('drops the role for origins other than a Desktop window, and everything for unknown ones', () => {
    expect(
      telemetryAttributionOf({ telemetry_origin: 'hosted_frontend', origin_role: 'panel' })
    ).toEqual({ telemetry_origin: 'hosted_frontend' })
    expect(telemetryAttributionOf({ telemetry_origin: 'web', origin_role: 'panel' })).toEqual({})
  })
})

describe('attribution result types', () => {
  it('types the origin and role by what the helpers write, not what the input claimed', () => {
    const replaced = withTelemetryOrigin({ origin_role: 'anything', a: 1 }, 'hosted_frontend')
    expectTypeOf(replaced.telemetry_origin).toEqualTypeOf<TelemetryOrigin>()
    expectTypeOf(replaced.origin_role).toEqualTypeOf<DesktopRendererRole | undefined>()
    expectTypeOf(replaced.a).toEqualTypeOf<number>()

    const defaulted = withDefaultTelemetryOrigin({ origin_role: 'anything' }, 'desktop_main')
    expectTypeOf(defaulted.origin_role).toEqualTypeOf<string | DesktopRendererRole | undefined>()
  })
})

describe('asTelemetryOrigin', () => {
  it('accepts each known origin', () => {
    for (const origin of [
      'desktop_main',
      'desktop_renderer',
      'hosted_frontend',
      'app_page',
      'unknown'
    ]) {
      expect(asTelemetryOrigin(origin)).toBe(origin)
    }
  })

  it('rejects anything else', () => {
    expect(asTelemetryOrigin('frontend')).toBeNull()
    expect(asTelemetryOrigin(undefined)).toBeNull()
    expect(asTelemetryOrigin(1)).toBeNull()
  })
})

describe('asDesktopRendererRole', () => {
  it('accepts the Desktop window roles and rejects others', () => {
    expect(asDesktopRendererRole('panel')).toBe('panel')
    expect(asDesktopRendererRole('title-bar')).toBe('title-bar')
    expect(asDesktopRendererRole('title-menu')).toBe('title-menu')
    expect(asDesktopRendererRole('comfy-view')).toBeNull()
  })
})

describe('withTelemetryOrigin', () => {
  it('overwrites an origin the sender claimed', () => {
    expect(
      withTelemetryOrigin({ telemetry_origin: 'desktop_main', a: 1 }, 'hosted_frontend')
    ).toEqual({ telemetry_origin: 'hosted_frontend', a: 1 })
  })

  it('keeps a valid Desktop window role only for Desktop renderer origins', () => {
    expect(withTelemetryOrigin({}, 'desktop_renderer', 'panel')).toEqual({
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
    expect(withTelemetryOrigin({ origin_role: 'panel' }, 'hosted_frontend', 'panel')).toEqual({
      telemetry_origin: 'hosted_frontend'
    })
    expect(withTelemetryOrigin({ origin_role: 'x' }, 'desktop_renderer', 'x')).toEqual({
      telemetry_origin: 'desktop_renderer'
    })
  })

  it('does not change the object it was given', () => {
    const properties = { a: 1 }
    withTelemetryOrigin(properties, 'desktop_main')
    expect(properties).toEqual({ a: 1 })
  })
})

describe('withDefaultTelemetryOrigin', () => {
  it('keeps an origin that is already valid', () => {
    const properties = { telemetry_origin: 'hosted_frontend', a: 1 }
    expect(withDefaultTelemetryOrigin(properties, 'desktop_main')).toBe(properties)
  })

  it('removes a role that does not belong to the reporting component', () => {
    expect(
      withDefaultTelemetryOrigin(
        { telemetry_origin: 'hosted_frontend', origin_role: 'panel' },
        'desktop_main'
      )
    ).toEqual({ telemetry_origin: 'hosted_frontend' })
  })

  it('applies the default when the origin is missing or unknown', () => {
    expect(withDefaultTelemetryOrigin({ a: 1 }, 'desktop_main')).toEqual({
      a: 1,
      telemetry_origin: 'desktop_main'
    })
    expect(withDefaultTelemetryOrigin({ telemetry_origin: 'web' }, 'desktop_main')).toEqual({
      telemetry_origin: 'desktop_main'
    })
  })
})
